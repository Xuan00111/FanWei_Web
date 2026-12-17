"""Report-version grants. Never infer a grant from an organization relationship."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy import ForeignKey, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .auth import staff
from .common import audit, get_or_404, project_staff, locked_project
from .db import Base, database, identifier, timestamp
from .directory import DirectoryVersion
from .models import Delivery, Report, User
from .receipts import Operation, RetryKey

router = APIRouter(tags=["report grants"])


class Audience(Base):
    __tablename__ = "report_audiences"
    report_id: Mapped[str] = mapped_column(ForeignKey("reports.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision, "version_id_generator": False}


class Grant(Base):
    __tablename__ = "report_grants"
    report_id: Mapped[str] = mapped_column(ForeignKey("reports.id"), primary_key=True)
    recipient_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    recipient_type: Mapped[str]
    status: Mapped[str]
    granted_by: Mapped[str]
    granted_at: Mapped[str]
    revoked_by: Mapped[str | None]
    revoked_at: Mapped[str | None]
    notification_id: Mapped[str | None]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipient_id: str = Field(min_length=1, max_length=64)
    can_view: StrictBool
    can_download: StrictBool = False


class GrantPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1, strict=True)
    grant_revision: int = Field(ge=0, strict=True)
    changes: list[Change] = Field(min_length=1, max_length=250)


def candidates(db, row):
    person = db.get(User, row.subject_id)
    people = {}
    while person and person.active and person.id not in people:
        people[person.id] = {"id": person.id, "name": person.name, "active": True,
                             "type": "self" if person.id == row.subject_id else "manager"}
        person = db.get(User, person.manager_id) if person.manager_id else None
    return people


def entries(db, row):
    return {g.recipient_id: g for g in db.scalars(select(Grant).where(Grant.report_id == row.id))}


def revision(db, row):
    audience = db.get(Audience, row.id)
    return audience.revision if audience else 0


def advance(db, row, expected=None):
    audience = db.get(Audience, row.id)
    if expected is not None and expected != (audience.revision if audience else 0):
        raise HTTPException(409, "grant_revision_conflict")
    if audience:
        audience.revision += 1
    else:
        audience = Audience(report_id=row.id, revision=1)
        db.add(audience)
    db.flush()
    return audience.revision


def has_grant(db, row, uid):
    if not row or row.status != "published":
        return False
    grant = db.get(Grant, (row.id, uid))
    return bool(grant and grant.status == "active" and uid in candidates(db, row))


def can_read(db, row, actor):
    return project_staff(db, actor, row.project_id) or has_grant(db, row, actor.id)


def log(db, actor, row, action, uid="", result="success", request_id=""):
    audit(db, actor, action, row.id,
          f"project={row.project_id} subject={row.subject_id} V{row.version} recipient={uid} result={result} request={request_id}")


def revoke(db, row, grant, actor, action="撤销报告授权", request_id=""):
    grant.status, grant.revoked_by, grant.revoked_at = "revoked", actor, timestamp()
    job = db.get(Delivery, grant.notification_id) if grant.notification_id else None
    if job and job.status in {"queued", "failed"}:
        job.status, job.lease_until = "skipped", None
    log(db, actor, row, action, grant.recipient_id, request_id=request_id)


def clear_pending(db, row, actor):
    pending = [g for g in entries(db, row).values() if g.status == "pending"]
    if pending:
        advance(db, row)
        for grant in pending:
            revoke(db, row, grant, actor, "报告更改后清除拟授权")


def reconcile(db, operator):
    # Called in the roster transaction. A later transfer back must not restore access.
    grants = db.scalars(select(Grant).where(Grant.status.in_(("active", "pending")))).all()
    by_report = {}
    for grant in grants:
        by_report.setdefault(grant.report_id, []).append(grant)
    for report_id, group in by_report.items():
        row = db.get(Report, report_id)
        eligible = candidates(db, row)
        removed = [g for g in group if g.recipient_id not in eligible]
        if removed:
            advance(db, row)
            for grant in removed:
                revoke(db, row, grant, operator, "组织变化撤销报告授权")


@router.get("/reports/{report}/grants")
def grant_list(report: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = get_or_404(db, Report, report)
    subject = db.get(User, row.subject_id)
    org = db.get(DirectoryVersion, 1)
    items = []
    for g in entries(db, row).values():
        user = db.get(User, g.recipient_id)
        job = db.get(Delivery, g.notification_id) if g.notification_id else None
        items.append({"recipient_id": g.recipient_id, "recipient_type": g.recipient_type,
                      "name": user.name, "status": g.status, "can_view": g.status != "revoked",
                      "can_download": False, "granted_by": g.granted_by, "granted_at": g.granted_at,
                      "revoked_by": g.revoked_by, "revoked_at": g.revoked_at,
                      "notification_status": job.status if job else None})
    return {"report_id": row.id, "project_id": row.project_id, "subject_id": row.subject_id,
            "subject": {"id": subject.id, "name": subject.name}, "version": row.version,
            "revision": row.revision, "grant_revision": revision(db, row), "status": row.status,
            "org_snapshot_id": org.revision if org else None,
            "candidates": list(candidates(db, row).values()), "grants": items}


@router.patch("/reports/{report}/grants")
def patch_grants(report: str, payload: GrantPatch, request: Request, key: RetryKey = None,
                 db: Session = Depends(database), actor: User = Depends(staff)):
    from .delivery import notify_report
    row = get_or_404(db, Report, report)
    project = locked_project(db, row.project_id)
    db.refresh(row)
    op = Operation(db, actor, key, "report_grants", report, payload.model_dump())
    if op.previous is not None:
        return op.previous
    rid = request.state.request_id

    def reject(status, code):
        log(db, actor.id, row, "报告授权失败", result=code, request_id=rid)
        db.commit()
        raise HTTPException(status, code)

    if payload.revision != row.revision:
        reject(409, "revision_conflict")
    if row.status not in {"confirmed", "published"}:
        reject(409, "not_confirmed")
    if revision(db, row) != payload.grant_revision:
        reject(409, "grant_revision_conflict")
    if len({c.recipient_id for c in payload.changes}) != len(payload.changes):
        reject(422, "duplicate_report_recipient")
    eligible, existing = candidates(db, row), entries(db, row)
    for c in payload.changes:
        if c.can_download:
            reject(403, "report_download_denied")
        if c.recipient_id not in (eligible if c.can_view else existing):
            reject(422, "invalid_report_recipient")

    results = []
    status = "active" if row.status == "published" else "pending"
    batch = identifier()
    new_revision = advance(db, row, payload.grant_revision)
    for c in payload.changes:
        uid = c.recipient_id
        grant = existing.get(uid)
        if c.can_view and (not grant or grant.status == "revoked"):
            restoring = grant is not None
            if not grant:
                grant = Grant(report_id=report, recipient_id=uid, recipient_type=eligible[uid]["type"])
                db.add(grant)
            grant.status, grant.granted_by, grant.granted_at = status, actor.id, timestamp()
            grant.revoked_by = grant.revoked_at = grant.notification_id = None
            log(db, actor.id, row, "恢复报告授权" if restoring else "新增报告授权", uid, request_id=rid)
            if status == "active":
                notify_report(db, project, row, grant, batch, "grant")
        elif not c.can_view and grant.status != "revoked":
            revoke(db, row, grant, actor.id, request_id=rid)
        results.append({"recipient_id": uid, "status": grant.status})
    return op.commit({"report_id": report, "version": row.version, "revision": row.revision,
                      "grant_revision": new_revision, "results": results})
