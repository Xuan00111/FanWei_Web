
import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .auth import admin, public_user, staff
from .config import settings
from .common import audit, get_or_404
from .db import database
from .directory import departments, search_people, page, record_import
from .integrations import fetch_roster
from .models import Audit, Delivery, EmployeeProfile, User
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
    account.role = role
    audit(db, actor.id, "更新权限", person, role)
    db.commit()
    return public_user(account)

def import_people(db: Session, rows: list[RosterItem], actor: User):
    ids = {row.id for row in rows}
    if len(ids) != len(rows) or not rows or len(rows) > 5000:
        raise HTTPException(400, "花名册为空、人数超过限制或员工编号重复")
    existing = {user.id: user for user in db.scalars(select(User))}
    if any(row.manager_id and row.manager_id not in ids and row.manager_id not in existing for row in rows):
        raise HTTPException(400, "花名册引用了不存在的直属上级")
    hierarchy = {key: user.manager_id for key, user in existing.items()}
    hierarchy.update({row.id: row.manager_id for row in rows})
    for row in rows:
        seen, person = set(), row.id
        while person:
            if person in seen:
                raise HTTPException(400, "组织关系存在循环")
            seen.add(person)
            person = hierarchy.get(person)
        account = existing.get(row.id)
        if account is None:
            account = User(id=row.id, name=row.name, department=row.department, active=row.active)
            existing[row.id] = account
            db.add(account)
        account.name, account.department = row.name, row.department
        if account.id != actor.id:
            account.active = row.active
    db.flush()
    profiles = {p.user_id: p for p in db.scalars(select(EmployeeProfile))}
    for row in rows:
        existing[row.id].manager_id = row.manager_id
        if not row.model_fields_set.intersection({"employee_no", "level"}):
            continue
        profile = profiles.get(row.id)
        if profile is None:
            profile = EmployeeProfile(user_id=row.id)
            db.add(profile)
        for field in ("employee_no", "level"):
            if field in row.model_fields_set:
                setattr(profile, field, (getattr(row, field) or "").strip() or None)
    record_import(db, rows)
    audit(db, actor.id, "同步组织", "roster", str(len(rows)))
    db.commit()
    return {"imported": len(rows)}

@router.post("/organization/import")
def manual_roster(rows: list[RosterItem], db: Session = Depends(database), actor: User = Depends(admin)):
    return import_people(db, rows, actor)

@router.post("/organization/sync")
def sync_roster(db: Session = Depends(database), actor: User = Depends(admin)):
    try:
        rows = fetch_roster()
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        raise HTTPException(502, "组织接口未配置或返回数据无效")
    return import_people(db, rows, actor)

@router.get("/audit")
def list_audit(db: Session = Depends(database), _: User = Depends(staff)):
    return [{name: getattr(row, name) for name in ("id", "actor", "action", "reference", "detail", "created_at")}
        for row in db.scalars(select(Audit).order_by(Audit.id.desc()).limit(150))]

@router.get("/integrations/status")
def integration_status(_: User = Depends(staff)):
    """Configuration readiness only. Never disclose endpoints, tokens or prompt text."""
    return {"demo": settings.demo, "sso_configured": bool(settings.sso_issuer and settings.sso_client_id),
            "roster_configured": bool(settings.oa_roster_url), "delivery_configured": bool(settings.oa_delivery_url),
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
