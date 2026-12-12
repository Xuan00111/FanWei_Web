from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from .common import audit, locked_project
from .db import SessionLocal, timestamp
from .integrations import deliver, link_to
from .models import Delivery, Participant, Project, Report

def enqueue(db: Session, key: str, kind: str, recipient: str, payload: dict):
    if db.get(Delivery, key) is None:
        try:
            with db.begin_nested():
                db.add(Delivery(id=key, kind=kind, recipient_id=recipient, payload=payload))
                db.flush()
        except IntegrityError:
            if db.get(Delivery, key) is None:
                raise

def release(db: Session, project: Project, report: Report, actor: str, mode: str) -> str:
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
        "project_id": project.id, "report_id": report.id, "version": report.version,
        "mode": mode, "message": project.notice_templates.get("report", ""), "url": link_to("my-report", report.id)})
    audit(db, actor, "报告开放并排队通知", report.id, mode)
    return "queued"

def auto_release(db: Session, project: Project):
    if project.send_mode == "auto" and (not project.open_at or project.open_at <= timestamp()):
        for report in db.scalars(select(Report).where(Report.project_id == project.id, Report.status == "confirmed").with_for_update()):
            release(db, project, report, "system", "auto")

def cycle_once():
    with SessionLocal() as db:
        projects = list(db.scalars(select(Project.id).where(Project.send_mode == "auto")))
    for project in projects:
        with SessionLocal.begin() as db:
            auto_release(db, locked_project(db, project))

    with SessionLocal() as db:
        keys = list(db.scalars(select(Delivery.id).where(or_(
            Delivery.status == "queued",
            (Delivery.status == "sending") & (Delivery.lease_until < timestamp()),
        )).order_by(Delivery.created_at).limit(20)))
    for key in keys:
        lease = (datetime.now(timezone.utc) + timedelta(seconds=45)).isoformat(timespec="seconds")
        with SessionLocal.begin() as db:
            claimed = db.execute(update(Delivery).where(Delivery.id == key, or_(
                Delivery.status == "queued",
                (Delivery.status == "sending") & (Delivery.lease_until < timestamp()),
            )).values(status="sending", lease_until=lease, attempts=Delivery.attempts + 1)).rowcount
            if not claimed:
                continue
            job = db.get(Delivery, key)
            kind, recipient, payload = job.kind, job.recipient_id, job.payload
        try:
            state, error = deliver(kind, recipient, payload, key), None
        except (ValueError, httpx.HTTPError):
            state, error = "failed", "通知接口调用失败或尚未配置"
        with SessionLocal.begin() as db:
            db.execute(update(Delivery).where(Delivery.id == key, Delivery.lease_until == lease)
                .values(status=state, error=error, lease_until=None, sent_at=timestamp() if error is None else None))
