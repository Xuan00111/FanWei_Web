
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .auth import admin, public_user, staff
from .config import settings
from .common import audit, get_or_404
from .db import database
from .directory import departments, search_people, page
from .roster_sync import SyncBatch, synchronize
from .models import Audit, Delivery, User
from .schemas import Role, RosterItem

router = APIRouter(tags=["organization"])

@router.get("/departments")
def department_list(parent_id: str | None = None, db: Session = Depends(database), _: User = Depends(staff)):
    return [node for node in departments(db).values() if node["parent_id"] == parent_id]


@router.get("/people")
@router.get("/assignable")
def list_people(request: Request, department_id: str | None = None, keyword: str = Query("", max_length=100),
                include_children: bool = False, cursor: int | None = Query(None, ge=0),
                limit: int | None = Query(None, ge=1, le=200),
                db: Session = Depends(database), _: User = Depends(staff)):
    rows = search_people(db, department_id, keyword, include_children, request.url.path.endswith("/assignable"))
    # Legacy clients expect arrays. Opt into the paginated envelope with cursor or limit.
    return rows if cursor is None and limit is None else page(rows, cursor or 0, limit or 50)


@router.put("/people/{person}/role")
def set_role(person: str, role: Role, db: Session = Depends(database), actor: User = Depends(admin)):
    account = get_or_404(db, User, person)
    if account.id == actor.id and role != "admin":
        raise HTTPException(400, "当前管理员不能移除自己的管理权限")
    previous = account.role
    account.role = role
    audit(db, actor.id, "更新权限", person, f"{previous} → {role}")
    db.commit()
    return public_user(account)

@router.post("/organization/import")
def manual_roster(rows: list[RosterItem], db: Session = Depends(database), actor: User = Depends(admin)):
    return synchronize(db, actor.id, rows)

@router.post("/organization/sync")
def sync_roster(db: Session = Depends(database), actor: User = Depends(admin)):
    return synchronize(db, actor.id)


@router.get("/organization/batches")
def batches(limit: int = Query(10, ge=1, le=50), db: Session = Depends(database), _: User = Depends(staff)):
    query = select(SyncBatch).order_by(SyncBatch.started_at.desc(), SyncBatch.id.desc()).limit(limit)
    return [row.summary() for row in db.scalars(query)]


@router.get("/organization/batches/{batch_id}")
def batch_detail(batch_id: str, cursor: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=200),
                 db: Session = Depends(database), _: User = Depends(staff)):
    row = get_or_404(db, SyncBatch, batch_id)
    return {**row.summary(), **page(row.changes, cursor, limit)}


@router.get("/audit")
def list_audit(actor: str = Query("", max_length=100), action: str = Query("", max_length=100),
               reference: str = Query("", max_length=200), before: int | None = Query(None, ge=1),
               limit: int = Query(150, ge=1, le=200), db: Session = Depends(database), _: User = Depends(staff)):
    query = select(Audit)
    if actor:
        query = query.where(Audit.actor == actor)
    if action:
        query = query.where(Audit.action.contains(action, autoescape=True))
    if reference:
        query = query.where(Audit.reference == reference)
    if before:
        query = query.where(Audit.id < before)
    return [{name: getattr(row, name) for name in ("id", "actor", "action", "reference", "detail", "created_at")}
            for row in db.scalars(query.order_by(Audit.id.desc()).limit(limit))]


@router.get("/integrations/status")
def integration_status(_: User = Depends(staff)):
    """Configuration readiness only. Never disclose endpoints, tokens or prompt text."""
    return {"demo": settings.demo, "sso_configured": bool(settings.sso_issuer and settings.sso_client_id),
            "roster_configured": bool(settings.oa_roster_url), "roster_daily": settings.oa_daily_sync, "delivery_configured": bool(settings.oa_delivery_url),
            "ai_enabled": settings.ai_enabled,
            "ai_configured": bool(settings.ai_base_url and settings.ai_model and settings.ai_key),
            "report_confirmation_roles": ["hr", "admin"]}


@router.get("/deliveries")
def delivery_list(project: str | None = None, event: str | None = None, batch_id: str | None = None,
                  report_id: str | None = None, status: str | None = None,
                  db: Session = Depends(database), _: User = Depends(staff)):
    query = select(Delivery)
    for key, value in (("project_id", project), ("batch_id", batch_id), ("report_id", report_id)):
        if value is not None:
            query = query.where(Delivery.payload[key].as_string() == value)
    if event:
        query = query.where(Delivery.kind == event)
    if status:
        query = query.where(Delivery.status == status)
    rows = db.scalars(query.order_by(Delivery.created_at.desc(), Delivery.id).limit(200))
    return [{**{key: getattr(row, key) for key in
                 ("id", "kind", "recipient_id", "status", "attempts", "error", "created_at", "sent_at")},
             **{key: row.payload.get(key) for key in ("project_id", "batch_id", "report_id", "attempt")}}
            for row in rows]


@router.post("/deliveries/{key}/retry")
def retry_delivery(key: str, db: Session = Depends(database), actor: User = Depends(staff)):
    get_or_404(db, Delivery, key)
    changed = db.execute(update(Delivery).where(Delivery.id == key, Delivery.status == "failed")
                         .values(status="queued", error=None, lease_until=None))
    if not changed.rowcount:
        raise HTTPException(409, "仅可重试失败的通知")
    audit(db, actor.id, "重试通知", key)
    db.commit()
    return {"status": "queued"}
