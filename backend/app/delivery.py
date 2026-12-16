from hashlib import sha256
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import String, cast, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from .common import audit, locked_project
from .db import SessionLocal, timestamp
from .integrations import deliver, link_to
from .models import Delivery, Participant, Project, Report, Task

def enqueue(db: Session, key: str, kind: str, recipient: str, payload: dict):
    if db.get(Delivery, key) is None:
        try:
            with db.begin_nested():
                db.add(Delivery(id=key, kind=kind, recipient_id=recipient, payload=payload))
                db.flush()
        except IntegrityError:
            if db.get(Delivery, key) is None:
                raise

def release(db: Session, project: Project, report: Report, actor: str, mode: str, batch_id: str | None = None) -> str:
    if report.status == "published":
        return "already_sent"
    if report.status != "confirmed":
        return "not_confirmed"
    if project.open_at and project.open_at > timestamp():
        return "not_open"
    person = db.get(Participant, (project.id, report.subject_id))
    if mode == "auto" and (project.send_mode != "auto" or person is None or person.manual_only):
        return "manual_only"
    report.status = "published"
    report.published_at = timestamp()
    enqueue(db, f"report:{report.id}", "report_release", report.subject_id, {
        "batch_id": batch_id or report.id, "project_id": project.id, "report_id": report.id, "version": report.version,
        "mode": mode, "message": project.notice_templates.get("report", ""), "url": link_to("my-report", report.id)})
    audit(db, actor, "报告开放并排队通知", report.id, mode)
    return "queued"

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
                "project_id": project, "subject_id": subject, "original_key": job.id,
            })


def pending_reminder(db, recipient, payload):
    project = db.get(Project, payload["project_id"])
    now = timestamp()
    if (not project or project.status != "active" or (project.end_at and project.end_at <= now)
            or (project.start_at and project.start_at > now)):
        return None
    attempts = payload.get("attempts", {})
    tasks = db.scalars(select(Task).where(Task.id.in_(payload["task_ids"]), Task.project_id == project.id,
                                           Task.rater_id == recipient, Task.status == "pending").order_by(Task.id))
    ids = [t.id for t in tasks if t.attempt == attempts.get(t.id, payload.get("attempt", 1))]
    if not ids:
        return None
    return {**payload, "task_ids": ids, "task_id": ids[0], "url": link_to("survey", ids[0])}


def cycle_once():
    with SessionLocal() as db:
        projects = list(db.scalars(select(Project.id).where(Project.send_mode == "auto")))
    for project in projects:
        with SessionLocal.begin() as db:
            auto_release(db, locked_project(db, project))

    now = timestamp()
    ready = or_(
        (Delivery.status == "queued") & (Delivery.lease_until.is_(None) | (Delivery.lease_until <= now)),
        (Delivery.status == "sending") & (Delivery.lease_until < now),
    )
    with SessionLocal() as db:
        keys = list(db.scalars(select(Delivery.id).where(ready).order_by(Delivery.created_at).limit(20)))
    for key in keys:
        lease = (datetime.now(timezone.utc) + timedelta(seconds=45)).isoformat(timespec="seconds")
        with SessionLocal.begin() as db:
            claimed = db.execute(update(Delivery).where(Delivery.id == key, ready)
                .values(status="sending", lease_until=lease, attempts=Delivery.attempts + 1)).rowcount
            if not claimed:
                continue
            job = db.get(Delivery, key)
            kind, recipient, payload, attempts = job.kind, job.recipient_id, job.payload, job.attempts
            if kind == "task_reminder":
                payload = pending_reminder(db, recipient, payload)
                if not payload:
                    job.status, job.lease_until, job.error = "skipped", None, None
                    continue
        retry_at = None
        try:
            state, error = deliver(kind, recipient, payload, key), None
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
