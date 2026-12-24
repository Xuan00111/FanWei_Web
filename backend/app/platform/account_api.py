"""Employee self-service and administrator actions for the internal deployment."""
import secrets
import time
from typing import Literal
from urllib.parse import urlencode

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core.common import audit
from app.core.config import settings
from app.core.db import SessionLocal, database, identifier, timestamp
from app.core.models import Audit, EmployeeProfile, Login, User
from app.core.schemas import RosterItem
from app.platform import accounts as ac, auth, mail
from app.platform.directory import DirectoryVersion, EmployeeContact

router = APIRouter(tags=["internal"])
REJECTED = "工号、邮箱或密码不正确，或账号暂不可用"
RECOVERY = "若账号已绑定唯一且验证过的邮箱，我们会发送重置链接。未收到邮件时请联系管理员领取线下重置码。"


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Identifier(Input):
    identifier: str = Field(min_length=1, max_length=254)


class LoginInput(Identifier):
    password: str = Field(min_length=1, max_length=128, repr=False)


class Redemption(Input):
    employee_no: str = Field(min_length=1, max_length=64)
    purpose: Literal["activate", "reset", "verify"]
    code: str = Field(min_length=1, max_length=100, repr=False)
    password: str = Field(default="", max_length=128, repr=False)


class Change(Input):
    current: str = Field(min_length=1, max_length=128, repr=False)
    password: str = Field(min_length=1, max_length=128, repr=False)


class Action(Input):
    users: list[str] = Field(min_length=1, max_length=100)
    numbers: dict[str, str] = Field(default_factory=dict, max_length=100)
    action: Literal["oa", "local", "activate", "reset", "verify", "revoke", "unlock", "disable", "enable", "email"]
    channel: Literal["offline", "mail"] = "offline"
    email: str | None = Field(default=None, max_length=254)
    confirmed: bool = False


def limit(db, request, scope, identifier_text, ceiling):
    """Atomic counters shared by workers. No plaintext identifiers or IP addresses in the table."""
    bucket = int(time.time()) // 900
    source = request.client.host if request.client else "local"
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    blocked = False
    for label, value, maximum in (("source", source, 120), ("person", identifier_text.strip().lower(), ceiling)):
        key = auth.sha(f"{bucket}|{scope}|{label}|{value}")
        query = insert(ac.Limit).values(key=key, bucket=bucket, hits=1)
        query = query.on_conflict_do_update(index_elements=["key"], set_={"hits": ac.Limit.hits + 1})
        if db.scalar(query.returning(ac.Limit.hits)) > maximum:
            blocked = True
            break
    if secrets.randbelow(32) == 0:
        db.execute(delete(ac.Limit).where(ac.Limit.bucket < bucket - 1))
    db.commit()
    if blocked:
        raise HTTPException(429, "操作过于频繁，请稍后重试")


@router.post("/auth/login")
def login(data: LoginInput, request: Request, response: Response, db: Session = Depends(database)):
    limit(db, request, "login", data.identifier, 20)
    uid = ac.lookup(db, data.identifier)
    account = ac.locked_account(db, uid) if uid else None
    user = db.get(User, uid) if uid else None
    now = timestamp()
    ready = (user and user.active and account and not account.disabled and account.password_hash
             and ac.lookup(db, data.identifier) == uid
             and (not account.locked_until or account.locked_until <= now))
    verified = ac.matches(account.password_hash if ready else None, data.password)
    if not ready or not verified:
        if ready:
            account.failures += 1
            if account.failures >= 5:
                account.locked_until, account.failures = ac.after(15), 0
                audit(db, uid, "临时锁定", uid, "连续尝试失败，15 分钟后自动解除")
            audit(db, uid, "登录失败", uid)
        db.commit()
        raise HTTPException(401, REJECTED)
    ac.unlock(account)
    if ac.HASHER.check_needs_rehash(account.password_hash):
        with ac.HASH_SLOTS:
            account.password_hash = ac.HASHER.hash(data.password)
    previous = request.cookies.get(auth.COOKIE)
    if previous:
        db.execute(delete(Login).where(Login.token_hash == auth.sha(previous)))
    account.last_login = now
    audit(db, uid, "账号登录", uid, "邮箱" if "@" in data.identifier else "工号")
    auth.open_session(response, db, user)
    return auth.public_user(user)


@router.post("/auth/redeem")
def redeem(data: Redemption, request: Request, db: Session = Depends(database)):
    limit(db, request, "redeem", data.employee_no, 12)
    uid = ac.lookup(db, data.employee_no) if "@" not in data.employee_no else None
    if not uid:
        raise HTTPException(400, ac.INVALID)
    ac.consume(db, uid, data.code, data.purpose, data.password)
    oa_verified = data.purpose == "verify" and settings.dual and db.get(ac.OAMember, uid) is not None
    db.commit()
    return {"ok": True, **({"oa": True} if oa_verified else {})}


@router.post("/auth/password")
def change_password(data: Change, request: Request, response: Response,
                    db: Session = Depends(database), user: User = Depends(auth.current_user)):
    limit(db, request, "password", user.id, 8)
    account = ac.locked_account(db, user.id)
    if not ac.matches(account.password_hash, data.current):
        raise HTTPException(400, "原密码不正确")
    if data.password == data.current:
        raise HTTPException(400, "新密码不能与原密码相同")
    account.password_hash = ac.password_hash(data.password)
    ac.invalidate(db, user.id)
    ac.unlock(account)
    audit(db, user.id, "修改密码", user.id, "已退出全部设备")
    db.commit()
    response.delete_cookie(auth.COOKIE)
    return {"ok": True}


def send_ticket(uid, purpose, secret, email):
    # Tokens reside only in memory and in the recipient's URL fragment, never in the outbox.
    with SessionLocal() as db:
        ticket = db.get(ac.Ticket, uid)
        if not ticket or ticket.digest != auth.sha(secret) or ticket.used_at or ticket.expires_at <= timestamp():
            return
        db.commit()
        url = settings.public_url + "/#" + urlencode({"account": purpose, "code": secret})
        title = "Sendex 360 · " + ac.PURPOSES[purpose]
        duration = "24 小时" if purpose == "activate" else "15 分钟"
        body = (f"请在 {duration} 内打开链接，输入本人工号完成{ac.PURPOSES[purpose]}。\n\n{url}\n\n"
                "链接仅可使用一次，请勿转发。如非本人申请，请联系管理员。")
        try:
            state, _ = mail.dispatch((mail.account("accounts"), email, title, body), identifier())
        except (mail.MailError, UnicodeError, ValueError):
            state = "failed"
        if state != "sent":
            db.execute(delete(ac.Ticket).where(ac.Ticket.digest == auth.sha(secret)))
        audit(db, "system:accounts", "账号邮件已发送" if state == "sent" else "账号邮件发送失败",
              uid, ac.PURPOSES[purpose])
        db.commit()


def recover(identifier_text):
    with SessionLocal() as db:
        uid = ac.lookup(db, identifier_text)
        if not uid:
            return
        account = ac.locked_account(db, uid)
        ticket = db.get(ac.Ticket, uid)
        if (not account or not account.verified_email or ac.lookup(db, identifier_text) != uid
                or (ticket and not ticket.used_at and ticket.expires_at > timestamp()
                    and (not ticket.email or ticket.purpose != "reset"))):
            return
        try:
            secret, _, email = ac.issue(db, db.get(User, uid), account, "reset", True, uid)
        except HTTPException:
            return
        db.commit()
    send_ticket(uid, "reset", secret, email)


@router.post("/auth/forgot")
def forgot(data: Identifier, request: Request, tasks: BackgroundTasks, db: Session = Depends(database)):
    limit(db, request, "forgot", data.identifier, 4)
    if mail.readiness("accounts") == "ready":
        tasks.add_task(recover, data.identifier)
    return {"message": RECOVERY}


@router.get("/accounts")
def accounts(db: Session = Depends(database), _: User = Depends(auth.admin)):
    counts = ac.frequencies(db)
    query = (select(User, EmployeeProfile, EmployeeContact, ac.Employment, ac.Account, ac.Ticket)
             .select_from(User).outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
             .outerjoin(EmployeeContact, EmployeeContact.user_id == User.id)
             .outerjoin(ac.Employment, ac.Employment.user_id == User.id)
             .join(ac.Account, ac.Account.user_id == User.id)
             .outerjoin(ac.Ticket, ac.Ticket.user_id == User.id).order_by(EmployeeProfile.employee_no))
    members = set(db.scalars(select(ac.OAMember.user_id))) if settings.dual else set()
    items, now = [], timestamp()
    for user, profile, contact, details, account, ticket in db.execute(query):
        email = (contact.email or "") if contact else ""
        shared = bool(email and counts[email.lower()] > 1)
        pending = ticket and not ticket.used_at and ticket.expires_at > now
        state = ("disabled" if account.disabled or not user.active else
                 "oa" if user.id in members else
                 "locked" if account.locked_until and account.locked_until > now else
                 "active" if account.password_hash else "invited" if pending else "pending")
        items.append({**auth.public_user(user), "employee_no": profile.employee_no if profile else None,
                      **{k: getattr(details, k, None) for k in ac.ATTRIBUTES},
                      **({"oa": user.id in members} if settings.dual else {}),
                      "status": state, "email": email, "shared": shared,
                      "verified": bool(email and not shared and account.verified_email == email.lower()),
                      "last_login": account.last_login, "approved_at": account.approved_at,
                      "verified_at": account.verified_at, "activated_at": account.activated_at,
                      "locked_until": account.locked_until if state == "locked" else None,
                      "ticket": ({"purpose": ticket.purpose, "expires_at": ticket.expires_at,
                                  "channel": "mail" if ticket.email else "offline"} if pending else None)})
    return {"items": items, "mail_ready": mail.readiness("accounts") == "ready"}


@router.get("/accounts/history")
def history(user_id: str, db: Session = Depends(database), _: User = Depends(auth.admin)):
    query = (select(Audit).where(Audit.reference == user_id).order_by(Audit.id.desc()).limit(50))
    return [{k: getattr(item, k) for k in ("created_at", "action", "actor", "detail")}
            for item in db.scalars(query)]


@router.post("/accounts/actions")
def manage(data: Action, tasks: BackgroundTasks, db: Session = Depends(database), actor: User = Depends(auth.admin)):
    ids = sorted(set(data.users))
    operation, by_mail = data.action, data.channel == "mail"
    if len(ids) != len(data.users) or (len(ids) > 1 and not (
            operation in ("disable", "oa") or (operation == "activate" and by_mail))):
        raise HTTPException(400, "仅支持批量核准 OA、邮件邀请和停用，名单请勿重复")
    if not data.confirmed:
        raise HTTPException(400, "请先核对人员及操作")
    if operation in ac.PURPOSES and by_mail and mail.readiness("accounts") != "ready":
        raise HTTPException(409, "未配置账号发件邮箱，请使用线下码")
    ac.lock_directory(db, actor)
    result, deliveries = {"count": len(ids)}, []
    for uid in ids:
        user = db.scalar(select(User).where(User.id == uid).with_for_update())
        account = ac.locked_account(db, uid)
        if not user or not account:
            raise HTTPException(404, "账号不存在")
        if uid == actor.id and operation in ("disable", "reset", "activate", "enable"):
            raise HTTPException(409, "不能对自己执行该操作，请使用个人密码管理")
        if operation in ("oa", "local"):
            changed = ac.classify(db, user, account, operation, actor.id, data.numbers.get(uid))
            if not changed:
                result["count"] -= 1
                result["skipped"] = result.get("skipped", 0) + 1
        elif operation in ac.PURPOSES:
            if operation == "verify" and data.email is not None and data.email.strip().lower() != ac.address(db, uid):
                raise HTTPException(409, "收件邮箱已变化，请刷新并核对地址")
            secret, expires, email = ac.issue(db, user, account, operation, by_mail, actor.id)
            if by_mail:
                deliveries.append((uid, operation, secret, email))
            else:
                result.update(code=secret, expires_at=expires)
        elif operation == "revoke":
            db.execute(delete(ac.Ticket).where(ac.Ticket.user_id == uid))
            if not account.password_hash:
                account.approved_at = None
            audit(db, actor.id, "撤销未使用凭证", uid)
        elif operation == "disable":
            if account.disabled:
                raise HTTPException(409, "名单包含已停用账号，请重新核对")
            ac.disable(db, user, account, actor.id)
        elif operation == "enable":
            if not user.active or not account.disabled:
                raise HTTPException(409, "仅可重新启用已停用的在职人员")
            account.disabled = False
            audit(db, actor.id, "重新启用账号", uid, "待重新邀请，需单独授予权限")
        elif operation == "unlock":
            ac.unlock(account)
            audit(db, actor.id, "解除锁定", uid)
        elif operation == "email":
            try:
                value = RosterItem.valid_email((data.email or "").strip())
            except ValueError:
                raise HTTPException(400, "请核对邮箱格式") from None
            ac.clear_email(db, account)
            db.merge(EmployeeContact(user_id=uid, email=value))
            db.merge(DirectoryVersion(id=1, revision=identifier(), synced_at=timestamp()))
            ac.reconcile_emails(db, actor.id)
            audit(db, actor.id, "变更邮箱", uid, "原地址失效，须重新验证")
    ac.require_admin(db)
    db.commit()
    for delivery in deliveries:
        tasks.add_task(send_ticket, *delivery)
    return result
