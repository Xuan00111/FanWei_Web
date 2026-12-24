"""Opt-in email notifications. Outbox rows contain references, never addresses or credentials."""
import json
import os
import smtplib
import ssl
from datetime import datetime, timedelta, timezone
from email.errors import HeaderParseError
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate
from hashlib import sha256
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

from sqlalchemy import func, select

from app.core.common import project_staff
from app.core.config import settings
from app.core.models import Delivery, Participant, Project, Report, Task, User
from app.core.schemas import RosterItem
from app.platform.directory import EmployeeContact, Publication
from app.platform.integrations import link_to
from app.platform.notice_text import assignment_text, report_text, review_text

ZONE = timezone(timedelta(hours=8))
TITLES = {"launch": "请指定评价人", "assignment": "指定评价人提醒", "release": "测评邀请",
          "answer": "问卷作答提醒", "anomaly": "异常答卷待复核", "return": "请重新作答", "report": "报告已授权"}


class MailError(Exception):
    """Safe message for the delivery log. Never include provider replies."""


def profiles(variable="SENDEX_MAIL_CONFIG"):
    location = os.getenv(variable)
    if settings.internal and not location:
        return {}
    path = Path(location) if location else Path(__file__).resolve().parents[3] / "mail.local.json"
    if not location and not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError
        return data
    except (OSError, ValueError):
        raise MailError("发件配置无法读取，请检查 mail.local.json") from None


def account(key):
    if settings.demo and os.getenv("SENDEX_MAIL_SIMULATE") == "1":
        return None
    data = profiles("SENDEX_ACCOUNT_MAIL_CONFIG") if key == "accounts" else profiles()
    if settings.demo and data.get("enabled", False) is False:
        return None
    if data.get("enabled") is not True:
        raise MailError("未启用邮件发送")
    cfg = data.get(key)
    if not isinstance(cfg, dict):
        raise MailError("未配置所选发件邮箱")
    try:
        for field in ("host", "address", "password"):
            if not isinstance(cfg.get(field), str) or not cfg[field].strip():
                raise ValueError
        if not RosterItem.valid_email(cfg["address"]) or cfg.get("security") not in ("ssl", "starttls"):
            raise ValueError
        cfg["address"].encode("ascii")
        Address(addr_spec=cfg["address"])
        if type(cfg["port"]) is not int or not 1 <= cfg["port"] <= 65535:
            raise ValueError
        if not isinstance(cfg.get("username", ""), str):
            raise ValueError
        url = data.get("public_url") or settings.public_url
        parts = urlsplit(url)
        if not parts.hostname or parts.username is not None or parts.query or parts.fragment or (
                parts.scheme != "https" and not (settings.demo and parts.scheme == "http"
                                                  and parts.hostname in {"127.0.0.1", "localhost"})):
            raise ValueError
        return {**cfg, "url": url.rstrip("/") + "/"}
    except (TypeError, ValueError, KeyError, AttributeError, HeaderParseError):
        raise MailError("发件配置不完整，请核对地址、端口、加密方式和访问网址") from None


def readiness(key):
    try:
        return "ready" if account(key) else "simulated"
    except MailError:
        return "missing"


def send(cfg, recipient, title, body, key):
    msg = EmailMessage()
    msg["From"], msg["To"] = cfg["address"], recipient
    msg["Subject"] = " ".join(title.splitlines())
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = f"<{sha256(key.encode()).hexdigest()}@{cfg['address'].split('@')[-1]}>"
    msg.set_content(body, charset="utf-8")
    context = ssl.create_default_context()
    use_ssl = cfg["security"] == "ssl"
    client = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
    with client(cfg["host"], cfg["port"], timeout=10, **({"context": context} if use_ssl else {})) as smtp:
        if not use_ssl:
            smtp.starttls(context=context)
        smtp.login(cfg.get("username") or cfg["address"], cfg["password"])
        smtp.send_message(msg)


def dispatch(envelope, key):
    if envelope[0] is None:
        return "simulated", None
    try:
        send(*envelope, key)
    except smtplib.SMTPAuthenticationError:
        return "failed", "SMTP 登录失败，请检查发件账号及授权码"
    except smtplib.SMTPRecipientsRefused:
        return "failed", "收件地址被拒绝，请核对花名册"
    except (OSError, ValueError, smtplib.SMTPException, KeyError):
        return "failed", "邮件发送失败，请核对 SMTP 配置和网络后再重试"
    return "sent", None


def queue(db, project, event, recipient, ref, *, task=None, subject=None, report=None,
          manual=False, note="", reason="", batch=None, policy=None):
    from app.assessment.workflow import notification_policy
    from app.platform.delivery import _enqueue_once

    if policy is None:
        policy = notification_policy(db, project.id)
    if not manual and event not in policy.get("email_events", []):
        return False
    payload = {"project_id": project.id, "channel": "email", "event": event,
               "sender": policy.get("mail_owner", "company"), "manual": manual}
    if task:
        payload.update(task_id=task.id, attempt=task.attempt)
    if subject:
        payload["subject_id"] = subject
    if report:
        payload.update(report_id=report.id, original_key=ref)
    if note:
        payload["note"] = note
    if reason:
        payload["reason"] = reason
    if batch:
        payload["batch_id"] = batch
    if event in ("answer", "assignment"):
        token = f"{project.id}:{event}:{task.id if task else subject}:{task.attempt if task else recipient}"
        prefix = "mail-remind:" + sha256(token.encode()).hexdigest() + ":"
        cutoff = datetime.now(timezone.utc) - timedelta(hours=policy.get("cooldown_hours", 24))
        if db.scalar(select(Delivery.id).where(Delivery.id.startswith(prefix),
                Delivery.created_at > cutoff.isoformat(timespec="seconds"),
                Delivery.status != "skipped").limit(1)):
            return False
    else:
        prefix = "mail:"
    key = prefix + sha256(json.dumps([project.id, event, recipient, ref]).encode()).hexdigest()
    return _enqueue_once(db, key, "email", recipient, payload)


def active(db, job):
    """Recheck the intended recipient and the exact task round on dispatch and retry."""
    from app.assessment.workflow import notification_policy
    from app.reports import grants
    from app.assessment.policy import deadline

    p = job.payload
    event = p["event"]
    project, user = db.get(Project, p["project_id"]), db.get(User, job.recipient_id)
    if not user or not user.active or not project:
        return False
    policy = notification_policy(db, project.id)
    if not p["manual"] and event not in policy.get("email_events", []):
        return False
    if p["sender"] != policy.get("mail_owner", "company"):
        return False
    if p["sender"] != "company":
        owner = db.get(User, p["sender"].removeprefix("hr:"))
        if not owner or owner.role != "hr" or not project_staff(db, owner, project.id):
            return False
    if event == "report":
        report = db.get(Report, p["report_id"])
        grant = db.get(grants.Grant, (p["report_id"], user.id))
        return bool(report and report.project_id == project.id and grant and
                    grant.notification_id == p["original_key"] and grants.has_grant(db, report, user.id))
    from app.platform.directory import can_participate
    if event in ("launch", "assignment"):
        if not can_participate(db, user.id, p["subject_id"]):
            return False
        subject = db.get(User, p["subject_id"])
        person = db.get(Participant, (project.id, p["subject_id"]))
        return bool(project.status == "active" and (not project.end_at or
                    datetime.fromisoformat(project.end_at) > datetime.now(timezone.utc))
                    and subject and subject.active and subject.manager_id == user.id and subject.id != user.id
                    and user.role in {"manager", "admin", "hr"} and person and person.review in {"draft", "returned"})
    task = db.get(Task, p["task_id"])
    if not task or task.project_id != project.id or task.attempt != p["attempt"]:
        return False
    if event == "anomaly":
        return (user.role == "hr" and project_staff(db, user, project.id) and
                task.status == "submitted" and task.disposition == "pending")
    if not can_participate(db, user.id, task.subject_id):
        return False
    end = deadline(db, project, task)
    expired = end and datetime.fromisoformat(end) <= datetime.now(timezone.utc)
    if project.start_at and datetime.fromisoformat(project.start_at) > datetime.now(timezone.utc):
        return False
    if expired and (event != "answer" or p["manual"] or not policy.get("email_overdue", True)):
        return False
    if not expired and db.get(Delivery, f"cancel:{task.id}:{task.attempt}"):
        return False
    person = db.get(Participant, (project.id, task.subject_id))
    return (project.status == "active" and task.rater_id == user.id and task.status == "pending"
            and person and person.review == "approved")


def assignment_deadline(db, project):
    publication = db.get(Publication, project.id)
    if not publication:
        return "项目规定的指定期限"
    day = datetime.fromisoformat(publication.captured_at).astimezone(ZONE).date()
    remaining = 3
    while remaining:
        day += timedelta(days=1)
        if day.weekday() < 5:
            remaining -= 1
    return f"{day} 24:00（北京时间）"


def assignment_limits(project):
    rules = project.rules
    minimum = rules.get("relation_min", {})
    return (f"上级 1 人、平级至少 {minimum.get('peer', 0)} 人、下属至少 {minimum.get('down', 0)} 人，"
              f"含本人自评共不超过 {rules.get('max_raters', 25)} 人。")


def render(db, job):
    from app.assessment.policy import deadline
    from app.assessment.workflow import task_notice

    p = job.payload
    project, user = db.get(Project, p["project_id"]), db.get(User, job.recipient_id)
    event = p["event"]
    task = db.get(Task, p["task_id"]) if p.get("task_id") else None
    report = db.get(Report, p["report_id"]) if event == "report" else None
    sid = task.subject_id if task else report.subject_id if report else p["subject_id"]
    subject = db.get(User, sid)
    title = ""
    if event in ("launch", "assignment"):
        action, url = "进入指定", link_to("todo", sid, project=project.id)
        title, text = assignment_text(project, user.name, subject.name, assignment_deadline(db, project),
                                      url, assignment_limits(project), reminder=event == "assignment")
    elif event == "report":
        action, url = "查看报告", link_to("my-report", report.id)
        title, text = report_text(db, project, report, user, url)
    elif event == "anomaly":
        action, url = "处理异常答卷", link_to("scores", task.id, project=project.id)
        title, text = review_text(project, user.name, db.get(User, task.rater_id).name, url)
    else:
        end = deadline(db, project, task)
        if end and datetime.fromisoformat(end) <= datetime.now(timezone.utc):
            text = f"您对{subject.name}的评价已逾期，请联系测评管理员确认补交安排。"
            action, url = "查看任务", link_to("tasks", "")
        else:
            notice = task_notice(project, task, subject.name, end, db=db, reminder=event == "answer",
                                 return_reason=p.get("reason", ""))
            title, text, url = notice.get("title", ""), notice["message"], notice["url"]
            action = {"release":"进入作答", "return":"重新作答", "answer":"继续作答"}[event]
            if event == "release" and task.relation != "self" and "匿名" not in text:
                text += "\n您的评价将以匿名方式呈现。"
    if p.get("note"):
        text += "\n" + p["note"]
    parts = []
    if not text.startswith(user.name):
        parts.append(f"{user.name}，您好！")
    if project.name not in text:
        parts.append(f"《{project.name}》")
    parts.append(text)
    if url not in text:
        parts.append(f"{action}：{url}")
    if "感谢" not in text:
        parts.append("感谢您的支持！")
    body = "\n\n".join(parts)
    if settings.dual:
        from app.platform.accounts import OAMember
        from app.platform import oa_login
        from app.platform.auth import notice_query
        from app.platform.directory import can_participate
        if db.get(OAMember, user.id):
            if not can_participate(db, user.id):
                raise MailError("请核对收件人的 OA 登录资格和绑定工号")
            # Rebuild only our own action link. Never forward template-supplied destinations.
            params = dict(parse_qsl(urlsplit(url).query))
            target = notice_query(params["page"], params.get("id", ""), params.get("project", ""))
            if not target or not oa_login.ready(settings):
                raise MailError("无法生成 OA 入口，请核对登录配置和通知目标")
            body = body.replace(url, oa_login.entry_link(settings, target, False))
    return title or f"【{project.name}】{TITLES[event]}", body


def pending_mailboxes(db, project_id):
    """Count distinct pending raters without disclosing addresses or verification by name."""
    from app.platform.accounts import Account

    pending = select(Task.rater_id).where(Task.project_id == project_id, Task.status == "pending")
    enabled = User.active.is_(True) & Account.disabled.is_(False)
    has_email = func.coalesce(EmployeeContact.email, "") != ""
    verified = Account.verified_email == func.lower(EmployeeContact.email)
    total, active, present, matched = db.execute(
        select(func.count(), func.count().filter(enabled), func.count().filter(enabled & has_email),
               func.count().filter(enabled & has_email & verified))
        .select_from(User).outerjoin(Account, Account.user_id == User.id)
        .outerjoin(EmployeeContact, EmployeeContact.user_id == User.id)
        .where(User.id.in_(pending))
    ).one()
    return {"total": total, "inactive": total - active, "missing": active - present,
            "unverified": present - matched, "verified": matched}


def prepare(db, job):
    if not active(db, job):
        return None
    contact = db.get(EmployeeContact, job.recipient_id)
    if not contact or not contact.email:
        raise MailError("花名册缺少企业邮箱，补录后可重试")
    if settings.internal:
        from app.platform.accounts import Account
        recipient = db.get(Account, job.recipient_id)
        if not recipient or recipient.disabled:
            raise MailError("收件账号未启用，请管理员核对账号状态")
        if recipient.verified_email != contact.email.lower():
            raise MailError("收件邮箱尚未验证，请管理员在账号管理中核对企业邮箱并发送验证邮件，验证后再重试")
    try:
        address = RosterItem.valid_email(contact.email)
        address.encode("ascii")
        Address(addr_spec=address)
    except (ValueError, AttributeError, HeaderParseError):
        raise MailError("收件地址无效，请核对花名册") from None
    cfg = account(job.payload["sender"])
    title, body = render(db, job)
    if cfg:
        body = body.replace(settings.public_url.rstrip("/") + "/?", cfg["url"] + "?")
    return cfg, address, title, body


def schedule(db, project, policy, now):
    from app.assessment.policy import deadline
    from app.assessment.workflow import direct_manager

    events = policy.get("email_events", [])
    local = now.astimezone(ZONE)
    if local.hour != 9 or not {"assignment", "answer"}.intersection(events):
        return
    day = local.date()
    if "assignment" in events and (not project.end_at or datetime.fromisoformat(project.end_at) > now):
        for person in db.scalars(select(Participant).where(Participant.project_id == project.id,
                                                        Participant.review.in_(("draft", "returned")))):
            manager = direct_manager(db, person.subject_id)
            if manager:
                queue(db, project, "assignment", manager.id, f"{person.subject_id}:{day}",
                      subject=person.subject_id, policy=policy)
    if "answer" in events and (not project.start_at or datetime.fromisoformat(project.start_at) <= now):
        tasks = select(Task).join(Participant, (Participant.project_id == Task.project_id) &
                                   (Participant.subject_id == Task.subject_id)).where(
            Task.project_id == project.id, Task.status == "pending", Participant.review == "approved")
        for task in db.scalars(tasks):
            if policy.get("answer_relations") and task.relation not in policy["answer_relations"]:
                continue
            end = deadline(db, project, task)
            if not end:
                continue
            due = datetime.fromisoformat(end).astimezone(ZONE)
            left = (due.date() - day).days
            if left in policy.get("email_days", [7, 2, 1]) or (due < local and policy.get("email_overdue", True)):
                queue(db, project, "answer", task.rater_id, f"{task.id}:{task.attempt}:{day}", task=task, policy=policy)
