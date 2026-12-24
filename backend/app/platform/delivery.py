from hashlib import sha256
from datetime import datetime, timedelta, timezone

import httpx
from app.platform import mail, e9
from app.core.config import settings
from sqlalchemy import String, cast, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.core.common import locked_project, project_staff, reviewers
from app.reports import grants
from app.reports import reader_plans
from app.core.db import SessionLocal, timestamp, identifier
from app.platform.integrations import deliver, link_to
from app.platform.notice_text import report_text
from app.core.models import Delivery, Participant, Project, Report, Task, User

def _internal_e9_recipient(db, kind, recipient):
    from app.platform.directory import can_participate
    return (settings.dual and settings.oa_e9_enabled and kind in e9.EVENTS
            and can_participate(db, recipient))


def _enqueue_once(db, key, kind, recipient, payload):
    if (settings.internal and kind != "email" and payload.get("channel") != "off"
            and (payload.get("channel") == "inbox" or not _internal_e9_recipient(db, kind, recipient))):
        channel = "off" if payload.get("channel") == "oa_only" else "inbox"
        payload = {**payload, "channel": channel, "channels": [channel]}
    if db.get(Delivery, key) is not None:
        return False
    try:
        with db.begin_nested():
            # Keep a skipped receipt so later changes cannot send OA completion
            # or cancellation for a task whose original invitation was disabled.
            status = "skipped" if payload.get("channel") == "off" else "queued"
            db.add(Delivery(id=key, kind=kind, recipient_id=recipient, payload=payload, status=status))
            db.flush()
    except IntegrityError:
        if db.get(Delivery, key) is None:
            raise
        return False
    return True


def review_pending(task):
    # C decides validity. A must not infer it from flags or the attempt number.
    return task.status == "submitted" and task.disposition == "pending"


def enqueue(db: Session, key: str, kind: str, recipient: str, payload: dict):
    if kind in {"task_cancel", "task_complete"}:
        original = db.get(Delivery, f"task:{payload['task_id']}:{payload['attempt']}")
        if original and kind == "task_cancel" and original.status == "queued" and not original.attempts:
            project = db.get(Project, payload["project_id"])
            if project and project.start_at and project.start_at > timestamp():
                original.status = "skipped"
                payload = {**payload, "channel": "off"}
        if original and original.payload.get("channel") in {"inbox", "off"}:
            payload = {**payload, "channel": "inbox"}
    if not _enqueue_once(db, key, kind, recipient, payload) or kind != "task_complete":
        return
    # The task owner records this event in the submission transaction. Reuse
    # existing HR keys if the caller already enqueued a flagged-answer alert.
    task = db.get(Task, payload["task_id"])
    if (not task or task.rater_id != recipient or task.attempt != payload.get("attempt")
            or not review_pending(task)):
        return
    from app.assessment.workflow import notification_policy
    channel = notification_policy(db, task.project_id).get("anomaly_channel", "oa")
    for uid in reviewers(db, task.project_id):
        if task.flags:
            mail.queue(db, db.get(Project, task.project_id), "anomaly", uid, key, task=task)
        if channel == "off":
            continue
        _enqueue_once(db, f"anomaly:{task.id}:{task.attempt}:{uid}", "anomaly_review", uid, {
            "project_id": task.project_id, "task_id": task.id, "attempt": task.attempt,
            **({"channel": channel} if channel != "oa" else {}),
            "url": link_to("scores", task.id, project=task.project_id),
        })


def notify_report(db, project, report, grant, batch, mode):
    from app.assessment.workflow import notification_policy
    policy = notification_policy(db, project.id)
    channel = policy.get("report_channel", "oa")
    # Each activation has a distinct identity. A retry reuses the stored job.
    grant.notification_id = f"report:{report.id}:{identifier()}"
    url = link_to("my-report", report.id)
    title, message = report_text(db, project, report, db.get(User, grant.recipient_id), url)
    emailed = mail.queue(db, project, "report", grant.recipient_id, grant.notification_id,
                         report=report, batch=batch, policy=policy)
    enqueue(db, grant.notification_id, "report_release", grant.recipient_id, {
        "batch_id": batch, "project_id": project.id, "report_id": report.id, "version": report.version,
        **({"channel": channel} if channel != "oa" else {}),
        **({"title": title} if title else {}), "mode": mode, "message": message, "url": url})
    return channel != "off" or emailed


def release(db, project, report, actor, mode, batch_id=None, expected_grants=None):
    if report.status == "published":
        return {"status": "already_sent"}
    if report.status != "confirmed" or not report.confirmed_at or not report.confirmed_by:
        return {"status": "not_confirmed"}
    if project.open_at and project.open_at > timestamp():
        return {"status": "not_open"}
    person = db.get(Participant, (project.id, report.subject_id))
    if not person or report.project_id != project.id:
        return {"status": "unknown"}
    if mode == "auto" and (project.send_mode != "auto" or person.manual_only):
        return {"status": "manual_only"}
    audience_version = grants.revision(db, report)
    pending = [g for g in grants.entries(db, report).values() if g.status == "pending"]
    if not pending:
        return {"status": "report_grant_required"}
    if mode == "manual" and expected_grants != audience_version:
        return {"status": "grant_revision_conflict"}
    eligible = grants.candidates(db, report)
    if any(g.recipient_id not in eligible for g in pending):
        return {"status": "invalid_report_recipient"}
    grants.advance(db, report, audience_version)
    report.status, report.published_at = "published", timestamp()
    batch = batch_id or identifier()
    notified = 0
    for grant in pending:
        grant.status = "active"
        queued = notify_report(db, project, report, grant, batch, mode)
        notified += int(queued)
        grants.log(db, actor, report, "报告开放并排队通知" if queued else "报告开放（通知已停用）", grant.recipient_id, result=mode)
    return {"status": "queued", "authorized_count": len(pending), "notification_count": notified}


def auto_release(db: Session, project: Project):
    if project.send_mode == "auto" and (not project.open_at or project.open_at <= timestamp()):
        for report in db.scalars(select(Report).where(Report.project_id == project.id, Report.status == "confirmed").with_for_update()):
            release(db, project, report, "system", "auto")

def cancel_pending_tasks(db: Session, project_id: str):
    """Withdraw issued, unanswered invitations once, including after scheduled expiry."""
    suffix = Task.id + ":" + cast(Task.attempt, String)
    issued = select(Delivery.id).where(Delivery.id == "task:" + suffix).exists()
    cancelled = select(Delivery.id).where(Delivery.id == "cancel:" + suffix).exists()
    tasks = select(Task).where(Task.project_id == project_id, Task.status == "pending", issued, ~cancelled)
    for task in db.scalars(tasks):
        enqueue(db, f"cancel:{task.id}:{task.attempt}", "task_cancel", task.rater_id, {
            "project_id": project_id, "task_id": task.id, "attempt": task.attempt,
        })


def finish_relations(db, project, subject, kind):
    """Match each original OA message, including reminders, by its unique key."""
    jobs = db.scalars(select(Delivery).where(
        Delivery.kind == kind, Delivery.payload["project_id"].as_string() == project,
        Delivery.payload["subject_id"].as_string() == subject)).all()
    for job in jobs:
        key = "done:" + sha256(job.id.encode()).hexdigest()
        if job.status == "queued" and job.attempts == 0:
            job.status = "skipped"
        elif job.status != "skipped":
            enqueue(db, key, kind + "_complete", job.recipient_id, {
                **({"channel": "inbox"} if job.payload.get("channel") == "inbox" else {}),
                "project_id": project, "subject_id": subject, "original_key": job.id,
            })


def pending_reminder(db, recipient, payload):
    from app.assessment.policy import deadline
    project = db.get(Project, payload["project_id"])
    now = timestamp()
    if (not project or project.status != "active"
            or (project.start_at and project.start_at > now)):
        return None
    attempts = payload.get("attempts", {})
    tasks = db.scalars(select(Task).where(Task.id.in_(payload["task_ids"]), Task.project_id == project.id,
                                           Task.rater_id == recipient, Task.status == "pending").order_by(Task.id))
    from app.platform.directory import can_participate
    def relevant(task):
        if not can_participate(db, recipient, task.subject_id):
            return False
        end = deadline(db, project, task)
        if not payload.get("overdue"):
            return not end or end > now
        from app.assessment.workflow import notification_policy
        policy = notification_policy(db, project.id)
        person = db.get(Participant, (project.id, task.subject_id))
        return (end and end <= now and person and person.review == "approved"
                and policy.get("answers_overdue") and policy.get("answer_channel") != "off")

    ids = [t.id for t in tasks if t.attempt == attempts.get(t.id, payload.get("attempt", 1))
           and relevant(t)]
    if not ids:
        return None
    if payload.get("overdue"):
        return payload
    current = {**payload, "task_ids": ids, "task_id": ids[0], "url": link_to("survey", ids[0])}
    if attempts:
        current["attempts"] = {key: attempts[key] for key in ids if key in attempts}
    return current


def current_payload(db, job):
    """Revalidate actionable messages on every send, including a manual retry.

    Completion and cancellation belong to the original attempt even when a
    replacement or a later submission already exists.
    """
    from app.platform.directory import can_participate
    payload = job.payload
    if job.kind == "email":
        return payload if mail.active(db, job) else None
    if job.kind == "report_release":
        report = db.get(Report, payload["report_id"])
        if not grants.has_grant(db, report, job.recipient_id):
            return None
        grant = db.get(grants.Grant, (report.id, job.recipient_id))
        return payload if grant.notification_id == job.id else None
    if job.kind == "relation_assignment":
        if not can_participate(db, job.recipient_id, payload["subject_id"]):
            return None
        manager = db.get(User, job.recipient_id)
        subject = db.get(User, payload["subject_id"])
        project = db.get(Project, payload["project_id"])
        person = db.get(Participant, (payload["project_id"], payload["subject_id"]))
        if (not manager or not manager.active or manager.role not in {"hr", "manager", "admin"}
                or not subject or not subject.active or subject.manager_id != manager.id
                or not person or person.review not in {"draft", "returned"}
                or not project or project.status != "active" or (project.end_at and project.end_at <= timestamp())
                or db.get(Delivery, "done:" + sha256(job.id.encode()).hexdigest())):
            return None
    if job.kind == "relation_exemption_review":
        recipient = db.get(User, job.recipient_id)
        if not recipient or not project_staff(db, recipient, payload["project_id"]):
            return None
    if job.kind not in ("task_create", "task_reminder", "anomaly_review"):
        return payload
    user = db.get(User, job.recipient_id)
    if not user or not user.active:
        return None
    if job.kind == "task_reminder":
        return pending_reminder(db, user.id, payload)
    if not payload.get("task_id") or type(payload.get("attempt")) is not int:
        return None
    task = db.get(Task, payload["task_id"])
    if (not task or task.project_id != payload.get("project_id")
            or task.attempt != payload.get("attempt")):
        return None
    if job.kind == "anomaly_review":
        if (user.role != "hr" or not project_staff(db, user, task.project_id)
                or not review_pending(task) or not payload.get("url")):
            return None
        # Never forward questionnaire contents or review notes to OA.
        return {k: payload[k] for k in ("project_id", "task_id", "attempt", "url")}
    if not can_participate(db, user.id, task.subject_id):
        return None
    if (task.rater_id != user.id or task.status != "pending"
            or db.get(Delivery, f"cancel:{task.id}:{task.attempt}")):
        return None
    from app.assessment.policy import deadline
    project = db.get(Project, task.project_id)
    now = timestamp()
    if not project or project.status != "active" or (project.start_at and project.start_at > now):
        return None
    # Expiry of issued OA tasks is handled by the existing cancel event. A deferred
    # invitation must not be released if the worker missed the whole survey window.
    if project.start_at and job.created_at < project.start_at:
        end = deadline(db, project, task)
        if end and end <= now:
            return None
    return payload


def cycle_once():
    with SessionLocal() as db:
        projects = set(db.scalars(select(Project.id).where(Project.send_mode == "auto"))) | reader_plans.due_projects(db)
    for project in projects:
        with SessionLocal.begin() as db:
            config = locked_project(db, project)
            reader_plans.process_due(db, config)
            auto_release(db, config)

    now = timestamp()
    ready = or_(
        (Delivery.status == "queued") & (Delivery.lease_until.is_(None) | (Delivery.lease_until <= now)),
        (Delivery.status == "sending") & (Delivery.lease_until < now),
    )
    # Keep early invitations queued without consuming attempts or blocking other projects.
    invitation = (Delivery.kind == "task_create") | (
        (Delivery.kind == "email") & Delivery.payload["event"].as_string().in_(("release", "return")))
    waiting = select(Project.id).where(Project.id == Delivery.payload["project_id"].as_string(),
                                       Project.status == "active", Project.start_at > now).exists()
    with SessionLocal() as db:
        keys = list(db.scalars(select(Delivery.id).where(ready, ~(invitation & waiting))
                               .order_by(Delivery.created_at).limit(20)))
    for key in keys:
        lease = (datetime.now(timezone.utc) + timedelta(seconds=45)).isoformat(timespec="seconds")
        with SessionLocal.begin() as db:
            # A crashed worker may have posted before it lost the lease. E9's
            # notification endpoint does not promise idempotent resubmission.
            if settings.oa_e9_enabled:
                uncertain = db.execute(update(Delivery).where(
                    Delivery.id == key, Delivery.status == "sending", Delivery.lease_until < now,
                    Delivery.kind.in_(e9.EVENTS), Delivery.payload["channel"].as_string().is_distinct_from("inbox")
                ).values(status="failed", lease_until=None, error="投递中断，重试前请核对 OA 日志"))
                if uncertain.rowcount:
                    continue
            claimed = db.execute(update(Delivery).where(Delivery.id == key, ready)
                .values(status="sending", lease_until=lease, attempts=Delivery.attempts + 1)).rowcount
            if not claimed:
                continue
            job = db.get(Delivery, key)
            kind, recipient, attempts = job.kind, job.recipient_id, job.attempts
            if kind == "email":
                try:
                    envelope = mail.prepare(db, job)
                except mail.MailError as exc:
                    job.status, job.lease_until, job.error = "failed", None, str(exc)
                    continue
            inbox_only = job.payload.get("channel") == "inbox"
            # A queued message can outlive an OA approval or a configuration change.
            if (settings.internal and kind != "email" and not inbox_only
                    and not _internal_e9_recipient(db, kind, recipient)):
                if job.payload.get("channel") == "oa_only":
                    job.status, job.lease_until, job.error = "skipped", None, None
                    job.attempts -= 1
                    continue
                job.payload = {**job.payload, "channel": "inbox", "channels": ["inbox"]}
                inbox_only = True
            payload = envelope if kind == "email" else current_payload(db, job)
            native = settings.oa_e9_enabled and kind != "email" and not inbox_only
            if native and kind not in e9.EVENTS:
                # Keep internal receipts visible. Do not create or close OA workflows.
                inbox_only = True
                native = False
            if payload is None:
                job.status, job.lease_until, job.error = "skipped", None, None
                job.attempts -= 1
                continue
            if native:
                try:
                    recipient = e9.recipient_code(db, recipient)
                except e9.PushError as exc:
                    job.status, job.lease_until, job.error = "failed", None, str(exc)
                    continue
        retry_at = None
        try:
            if kind == "email":
                state, error = mail.dispatch(payload, key)
            elif native:
                state, error = e9.send(settings, kind, recipient, payload), None
            else:
                state, error = ("sent" if inbox_only else deliver(kind, recipient, payload, key)), None
        except e9.PushError as exc:
            state, error = "failed", str(exc)
        except (ValueError, httpx.HTTPError) as exc:
            state, error = "failed", "通知接口调用失败或尚未配置"
            transient = isinstance(exc, httpx.TransportError) or (
                isinstance(exc, httpx.HTTPStatusError) and
                (exc.response.status_code == 429 or exc.response.status_code >= 500)
            )
            if transient and attempts < 3:
                state, error = "queued", "暂时无法投递，等待自动重试"
                delay = timedelta(seconds=5 if attempts == 1 else 30)
                retry_at = (datetime.now(timezone.utc) + delay).isoformat(timespec="seconds")
        with SessionLocal.begin() as db:
            db.execute(update(Delivery).where(Delivery.id == key, Delivery.lease_until == lease)
                .values(status=state, error=error, lease_until=retry_at, sent_at=timestamp() if error is None else None))
