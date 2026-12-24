"""Internal site only. A roster entry, a password and a one-use grant have different lifetimes."""
import os
import secrets
from collections import Counter
from datetime import datetime, timedelta, timezone
from threading import BoundedSemaphore
from urllib.parse import urlsplit

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import HTTPException
from sqlalchemy import ForeignKey, String, delete, inspect, select, update
from sqlalchemy.orm import Mapped, mapped_column

from app.core.common import audit
from app.core.config import settings
from app.core.db import Base, timestamp
from app.core.models import EmployeeProfile, Login, ProjectOfficer, Report, User
from app.platform.auth import sha
from app.platform.directory import DirectoryVersion, EmployeeContact

HASHER = PasswordHasher(type=Type.ID, memory_cost=32768, time_cost=3, parallelism=1)
# Cap simultaneous Argon2 allocations on small shared hosts.
HASH_SLOTS = BoundedSemaphore(2)
DUMMY = HASHER.hash(secrets.token_urlsafe(32))
ATTRIBUTES = ("region", "team_name", "job_title", "english_name")
PURPOSES = {"activate": "首次注册", "reset": "重置密码", "verify": "验证邮箱"}
INVALID = "工号或凭证无效，请核对信息或联系管理员重新签发"


class Installation(Base):
    __tablename__ = "internal_installation"
    id: Mapped[int] = mapped_column(primary_key=True)
    first_admin: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=timestamp)


class Employment(Base):
    __tablename__ = "internal_employment"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    region: Mapped[str | None]
    team_name: Mapped[str | None]
    job_title: Mapped[str | None]
    english_name: Mapped[str | None]


class Account(Base):
    __tablename__ = "internal_accounts"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    disabled: Mapped[bool] = mapped_column(default=False)
    password_hash: Mapped[str | None]
    approved_at: Mapped[str | None]
    activated_at: Mapped[str | None]
    verified_email: Mapped[str | None] = mapped_column(String(254), unique=True)
    verified_at: Mapped[str | None]
    failures: Mapped[int] = mapped_column(default=0)
    locked_until: Mapped[str | None]
    last_login: Mapped[str | None]


class OAMember(Base):
    """Only an explicit administrator decision binds a roster account to OA."""
    __tablename__ = "internal_oa_members"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    employee_no: Mapped[str] = mapped_column(String(64), unique=True)


OA_ROLES = ("employee", "manager", "hr")


def oa_participants():
    return (select(OAMember.user_id).join(Account, Account.user_id == OAMember.user_id)
            .join(EmployeeProfile, EmployeeProfile.user_id == OAMember.user_id)
            .join(User, User.id == OAMember.user_id)
            .where(User.active.is_(True), Account.disabled.is_(False),
                   Account.password_hash.is_(None), User.role.in_(OA_ROLES),
                   EmployeeProfile.employee_no == OAMember.employee_no))


def classify(db, user, account, operation, actor, expected):
    from app.core.models import Participant, Project, Task
    from app.platform.oa_login import valid_employee
    uid = user.id
    profile = db.get(EmployeeProfile, uid)
    member = db.get(OAMember, uid)
    if not settings.dual or not profile or not valid_employee(profile.employee_no) or expected != profile.employee_no:
        raise HTTPException(409, f"人员 {uid} 的工号或登录配置不匹配，请刷新核对")
    if not user.active or account.disabled:
        raise HTTPException(409, f"工号 {expected} 已离职或停用")
    if user.role not in OA_ROLES:
        raise HTTPException(409, f"工号 {expected} 为超级管理员，不能核准 OA 登录")
    if operation == "oa" and member:
        if member.employee_no != expected:
            raise HTTPException(409, f"工号 {expected} 与原 OA 绑定不符")
        return False
    if operation == "local" and not member:
        raise HTTPException(409, "账号已经使用独立登录，请刷新")
    if user.role != "hr" and db.scalar(select(ProjectOfficer.user_id).where(ProjectOfficer.user_id == uid).limit(1)):
        raise HTTPException(409, f"工号 {expected} 的项目经办权限与角色不一致，请核对")
    if member:
        involved = select(Participant.project_id).where(Participant.subject_id == uid).union(
            select(Task.project_id).where(Task.rater_id == uid))
        statuses = db.scalars(select(Project.status).where(
            Project.id.in_(involved)).order_by(Project.id).with_for_update())
        if "active" in statuses:
            raise HTTPException(409, "该人员仍有进行中的测评，请在相关项目关闭后再转为独立账号")
    invalidate(db, uid)
    account.password_hash = account.approved_at = account.activated_at = None
    account.verified_email = account.verified_at = None
    unlock(account)
    if member:
        db.delete(member)
        audit(db, actor, "转为独立账号", uid, "禁止参评，须重新邀请")
    else:
        db.add(OAMember(user_id=uid, employee_no=expected))
        audit(db, actor, "核准 OA 登录与参评", uid)
    return True


class Ticket(Base):
    # There is at most one current credential per employee. The audit trail retains the events.
    __tablename__ = "internal_tickets"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    purpose: Mapped[str]
    email: Mapped[str | None]
    issued_at: Mapped[str]
    expires_at: Mapped[str]
    used_at: Mapped[str | None]


class Limit(Base):
    __tablename__ = "internal_attempts"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    bucket: Mapped[int] = mapped_column(index=True)
    hits: Mapped[int]


def check_config():
    local = os.getenv("SENDEX_LOCAL_ONLY") == "1"
    url = urlsplit(settings.public_url)
    if (not settings.internal or settings.demo or os.getenv("DEMO_MODE", "").lower() != "false"
            or settings.sso_issuer or settings.sso_client_id or settings.sso_client_secret
            or settings.oa_roster_url or settings.oa_daily_sync or settings.oa_delivery_url
            or settings.oa_token or settings.oa_jwt_enabled
            or settings.dual != settings.oa_token_enabled
            or (not settings.dual and (settings.oa_token_secret or settings.oa_e9_enabled))
            or settings.oa_jwt_key or (settings.oa_e9_secret and not settings.oa_e9_enabled)
            or os.getenv("BOOTSTRAP_ADMIN_ID")):
        raise RuntimeError("请核对内部版隔离配置，只有双入口支持 OA 登录和 E9 消息")
    if settings.oa_e9_enabled:
        from app.platform import e9
        if local or not e9.ready(settings):
            raise RuntimeError("双入口 E9 推送仅支持已配置 OA 登录和消息凭据的正式环境")
    if (not os.getenv("PUBLIC_URL") or not url.hostname or url.username is not None
            or url.path or url.query or url.fragment):
        raise RuntimeError("请配置内部版专用 PUBLIC_URL（仅域名和端口）")
    if local:
        if (url.scheme != "http" or url.hostname != "127.0.0.1" or os.getenv("DATABASE_HOST")
                or not os.getenv("DATABASE_URL", "").startswith("sqlite:///")):
            raise RuntimeError("本机验收只允许回环地址及独立 SQLite 库")
    elif (url.scheme != "https" or not settings.secure_cookie or not (
            os.getenv("DATABASE_HOST") or settings.database_url.startswith("postgresql+psycopg://"))):
        raise RuntimeError("私有云内部版要求 HTTPS、安全 Cookie 及独立 PostgreSQL 库")


def check_installation(engine):
    check_config()
    if inspect(engine).has_table(Installation.__tablename__):
        with engine.connect() as conn:
            if conn.scalar(select(Installation.first_admin).where(Installation.id == 1)):
                return
    raise RuntimeError("该库未初始化为内部版，请先在独立空库执行内部版初始化命令")


def after(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat(timespec="seconds")


def password_hash(password):
    if not (15 <= len(password.strip()) and len(password) <= 128):
        raise HTTPException(400, "请设置 15 至 128 位密码，可使用中英文长句")
    with HASH_SLOTS:
        return HASHER.hash(password)


def matches(digest, password):
    try:
        with HASH_SLOTS:
            return HASHER.verify(digest or DUMMY, password) and bool(digest)
    except (VerificationError, InvalidHashError):
        return False


def usable(db, uid):
    account = db.get(Account, uid)
    return bool(account and not account.disabled and account.password_hash)


def lookup(db, identifier_text):
    value = identifier_text.strip()
    if "@" in value:
        return db.scalar(select(Account.user_id).where(Account.verified_email == value.lower()))
    return db.scalar(select(EmployeeProfile.user_id).where(EmployeeProfile.employee_no == value))


def address(db, uid):
    contact = db.get(EmployeeContact, uid)
    return (contact.email or "").lower() if contact else ""


def frequencies(db):
    return Counter(value.lower() for value in db.scalars(select(EmployeeContact.email)) if value)


def locked_account(db, uid):
    return db.scalar(select(Account).where(Account.user_id == uid).with_for_update()
                     .execution_options(populate_existing=True))


def lock_directory(db, actor=None):
    # Serialise role, contact, roster and administrator changes in the same order.
    db.scalar(select(DirectoryVersion).where(DirectoryVersion.id == 1).with_for_update())
    if actor:
        current = db.get(User, actor.id, populate_existing=True)
        if not current or not current.active or current.role != "admin" or not usable(db, current.id):
            raise HTTPException(403, "权限已变化，请重新登录")


def require_admin(db):
    db.flush()
    if not db.scalar(select(User.id).join(Account).join(EmployeeProfile, EmployeeProfile.user_id == User.id)
                     .where(User.active.is_(True), User.role == "admin", Account.disabled.is_(False),
                            Account.password_hash.is_not(None), EmployeeProfile.employee_no.is_not(None)).limit(1)):
        raise HTTPException(409, "至少保留一名在职且已激活的超级管理员")


def invalidate(db, uid):
    if settings.dual:
        from app.platform.oa_token import Ticket as OATicket
        db.execute(delete(OATicket).where(OATicket.user_id == uid))
    db.execute(delete(Login).where(Login.user_id == uid))
    db.execute(delete(Ticket).where(Ticket.user_id == uid))


def unlock(account):
    account.failures, account.locked_until = 0, None


def disable(db, user, account, actor):
    from app.reports import grants
    from app.reports.reader_plans import invalidate_officers

    invalidate(db, user.id)
    invalidate_officers(db, [user.id])
    db.execute(delete(ProjectOfficer).where(ProjectOfficer.user_id == user.id))
    for grant in db.scalars(select(grants.Grant).where(grants.Grant.recipient_id == user.id,
                            grants.Grant.status.in_(("active", "pending")))):
        report = db.get(Report, grant.report_id)
        grants.advance(db, report)
        grants.revoke(db, report, grant, actor, "停用账号撤销报告授权")
    account.disabled = True
    account.password_hash = account.approved_at = account.activated_at = None
    account.verified_at = account.verified_email = None
    unlock(account)
    audit(db, actor, "停用账号", user.id, f"撤销原权限 {user.role}，复用前须重新核准")
    user.role = "employee"


def clear_email(db, account):
    account.verified_at = account.verified_email = None
    db.execute(delete(Ticket).where(Ticket.user_id == account.user_id))


def reconcile_emails(db, actor):
    # A later import can make an already verified address shared, even for an omitted employee.
    db.flush()
    counts = frequencies(db)
    contacts = dict(db.execute(select(EmployeeContact.user_id, EmployeeContact.email)).all())
    for account in db.scalars(select(Account).where(Account.verified_email.is_not(None))):
        if counts[account.verified_email] != 1 or account.verified_email != (contacts.get(account.user_id) or "").lower():
            clear_email(db, account)
            audit(db, actor, "撤销邮箱验证", account.user_id, "邮箱已修改或不再唯一")
    for ticket in db.scalars(select(Ticket).where(Ticket.email.is_not(None), Ticket.used_at.is_(None))):
        if counts[ticket.email] != 1 or ticket.email != (contacts.get(ticket.user_id) or "").lower():
            db.delete(ticket)


def roster_applied(db, rows, people, before, actor):
    for row in rows:
        person = people[row.id]
        profile = db.get(EmployeeProfile, row.id)
        number = profile.employee_no if profile else None
        if not number or "@" in number:
            raise HTTPException(400, f"人员 {row.id} 须填写不含 @ 的唯一工号")
        old = (before or {}).get(row.id)
        account = locked_account(db, row.id)
        if not account:
            account = Account(user_id=row.id, disabled=not person.active)
            db.add(account)
        if old and old["employee_no"] != number:
            invalidate(db, row.id)
            audit(db, actor, "变更工号", row.id, "原会话与凭证已撤销")
        if old and (old["email"] or "").lower() != address(db, row.id):
            clear_email(db, account)
            audit(db, actor, "变更邮箱", row.id, "须重新验证")
        if not person.active and not account.disabled:
            disable(db, person, account, actor)
        details = db.get(Employment, row.id)
        if not details:
            details = Employment(user_id=row.id)
            db.add(details)
        for key in row.model_fields_set.intersection(ATTRIBUTES):
            setattr(details, key, getattr(row, key))
    reconcile_emails(db, actor)
    if db.get(Installation, 1):
        require_admin(db)


def issue(db, user, account, purpose, by_mail, actor):
    if not user.active or not account or account.disabled:
        raise HTTPException(409, "请先核准在职状态并启用账号")
    if settings.dual and db.get(OAMember, user.id):
        if purpose != "verify" or not db.scalar(oa_participants().where(OAMember.user_id == user.id)):
            raise HTTPException(409, "已核准的 OA 账号只能验证通知邮箱，仍须通过 OA 登录")
    elif bool(account.password_hash) == (purpose == "activate"):
        raise HTTPException(409, "账号状态已变化，请刷新后重试")
    if purpose == "verify" and not by_mail:
        raise HTTPException(400, "邮箱验证需要本人收取验证邮件")
    email = address(db, user.id) if by_mail else None
    if by_mail:
        if not email or frequencies(db)[email] != 1:
            raise HTTPException(409, "邮箱缺失或多人共用，请核验身份后使用线下码")
        if purpose == "reset" and email != account.verified_email:
            raise HTTPException(409, "邮箱未通过验证，请使用线下重置码")
    now = timestamp()
    secret = secrets.token_urlsafe(32) if by_mail else secrets.token_hex(8).upper()
    expires = after(1440 if by_mail and purpose == "activate" else 15)
    if purpose == "activate":
        account.approved_at = now
    db.merge(Ticket(user_id=user.id, digest=sha(secret), purpose=purpose, email=email,
                    issued_at=now, expires_at=expires, used_at=None))
    audit(db, actor, "签发" + PURPOSES[purpose], user.id, "邮件" if by_mail else "线下核验")
    return secret, expires, email


def consume(db, uid, secret, purpose, password):
    account = locked_account(db, uid)
    user = db.get(User, uid)
    digest, now = sha(secret.strip()), timestamp()
    ticket = db.get(Ticket, uid)
    if (not user or not user.active or not account or account.disabled or not ticket
            or not secrets.compare_digest(ticket.digest, digest)
            or ticket.purpose != purpose or ticket.expires_at <= now or ticket.used_at
            or (purpose == "verify" and not ticket.email)
            or (ticket.email and (address(db, uid) != ticket.email or frequencies(db)[ticket.email] != 1))):
        raise HTTPException(400, INVALID)
    if settings.dual and db.get(OAMember, uid):
        # OA users can prove ownership of a mailbox but cannot acquire a local password.
        if purpose != "verify" or not db.scalar(oa_participants().where(OAMember.user_id == uid)):
            raise HTTPException(400, INVALID)
    elif not account.approved_at or bool(account.password_hash) == (purpose == "activate"):
        raise HTTPException(400, INVALID)
    # Compare-and-set also protects the local SQLite preview (which ignores SELECT FOR UPDATE).
    applied = db.execute(update(Ticket).where(Ticket.user_id == uid, Ticket.digest == digest,
                         Ticket.used_at.is_(None), Ticket.expires_at > now).values(used_at=now))
    if applied.rowcount != 1:
        raise HTTPException(400, INVALID)
    if ticket.email:
        account.verified_email, account.verified_at = ticket.email, now
    if purpose != "verify":
        account.password_hash = password_hash(password)
        account.activated_at = account.activated_at or now
        unlock(account)
        db.execute(delete(Login).where(Login.user_id == uid))
    audit(db, uid, "完成" + PURPOSES[purpose], uid, "邮件" if ticket.email else "线下核验")
