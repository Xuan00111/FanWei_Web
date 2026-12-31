
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.platform import e9, oa_login
from app.platform.auth import admin, public_user, staff
from app.core.config import settings
from app.core.common import audit, get_or_404, managed_projects, require_project_staff
from app.core.db import database
from app.platform.delivery import current_payload
from app.platform import mail
from app.reports.reader_plans import invalidate_officers
from app.platform.directory import departments, search_people, page
from app.platform.roster_sync import SyncBatch, preview_import, synchronize
from app.core.models import Audit, Delivery, Participant, ProjectOfficer, Report, Task, User
from app.core.schemas import Role, RosterItem

router = APIRouter(tags=["organization"])

@router.get("/departments")
def department_list(parent_id: str | None = None, db: Session = Depends(database), _: User = Depends(staff),
                    flat: bool = False):
    nodes = departments(db).values()
    return list(nodes) if flat else [node for node in nodes if node["parent_id"] == parent_id]


@router.get("/people")
@router.get("/assignable")
def list_people(request: Request, department_id: str | None = None, keyword: str = Query("", max_length=100),
                include_children: bool = False, cursor: int | None = Query(None, ge=0),
                limit: int | None = Query(None, ge=1, le=200),
                db: Session = Depends(database), actor: User = Depends(staff)):
    active_only = request.url.path.endswith("/assignable")
    rows = search_people(db, department_id, keyword, include_children, active_only,
                         show_email=not active_only and actor.role == "admin")
    # Legacy clients expect arrays. Opt into the paginated envelope with cursor or limit.
    return rows if cursor is None and limit is None else page(rows, cursor or 0, limit or 50)


@router.put("/people/{person}/role")
def set_role(person: str, role: Role, db: Session = Depends(database), actor: User = Depends(admin),
             expected_role: Role | None = None):
    if settings.internal:
        from app.platform import accounts
        accounts.lock_directory(db, actor)
    account = db.scalar(select(User).where(User.id == person).with_for_update())
    if not account:
        raise HTTPException(404, "账号不存在")
    if expected_role is not None and account.role != expected_role:
        raise HTTPException(409, "角色已变化，请刷新后重试")
    if account.id == actor.id and role != "admin":
        raise HTTPException(400, "当前管理员不能移除自己的管理权限")
    if settings.dual and role == "admin" and db.get(accounts.OAMember, person):
        raise HTTPException(409, "OA 参评人员不能设为超级管理员，可设为测评管理员")
    previous = account.role
    if previous != role:
        if settings.internal:
            login = accounts.locked_account(db, person)
            if not account.active or not login or login.disabled:
                raise HTTPException(409, "请先核准在职状态并启用账号")
            accounts.invalidate(db, person)
        invalidate_officers(db, [person])
        db.execute(delete(ProjectOfficer).where(ProjectOfficer.user_id == person))
    account.role = role
    if settings.internal:
        accounts.require_admin(db)
    audit(db, actor.id, "更新权限", person, f"{previous} → {role}")
    db.commit()
    return public_user(account)

@router.post("/organization/import-preview")
def check_roster(rows: list[RosterItem], db: Session = Depends(database), actor: User = Depends(admin)):
    return preview_import(db, actor.id, rows)


@router.post("/organization/import")
def manual_roster(rows: list[RosterItem], expected_revision: str | None = Query(None, max_length=64),
                  db: Session = Depends(database), actor: User = Depends(admin)):
    return synchronize(db, actor.id, rows, expected_revision=expected_revision)

@router.post("/organization/sync")
def sync_roster(db: Session = Depends(database), actor: User = Depends(admin)):
    if settings.internal:
        raise HTTPException(404, "内部版使用本企业花名册")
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
               limit: int = Query(150, ge=1, le=200), db: Session = Depends(database), viewer: User = Depends(staff)):
    query = select(Audit)
    if viewer.role != "admin":
        scope = managed_projects(viewer)
        from app.reports.manual import ManualReport
        assignments = select(Participant.project_id + "/" + Participant.subject_id).where(Participant.project_id.in_(scope))
        query = query.where(or_(
            Audit.reference.in_(scope), Audit.reference.in_(assignments),
            Audit.reference.in_(select(Task.id).where(Task.project_id.in_(scope))),
            Audit.reference.in_(select(Report.id).where(Report.project_id.in_(scope))),
            Audit.reference.in_(select(ManualReport.id).where(ManualReport.project_id.in_(scope))),
            Audit.action.in_(["初始化九宫格", "新增能力模型版本", "新增题本版本", "确认发布题本"]),
        ))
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
    return {"demo": settings.demo, "sso_configured": oa_login.ready(settings),
            "roster_configured": bool(settings.oa_roster_url), "roster_daily": settings.oa_daily_sync, "delivery_configured": e9.ready(settings),
            "email_configured": mail.readiness("company") == "ready",
            "ai_enabled": settings.ai_enabled,
            "ai_configured": bool(settings.ai_base_url and settings.ai_model and settings.ai_key),
            "report_confirmation_roles": ["hr", "admin"]}


@router.get("/deliveries")
def delivery_list(project: str | None = None, event: str | None = None, batch_id: str | None = None,
                  report_id: str | None = None, status: str | None = None,
                  task_id: str | None = Query(None, min_length=1, max_length=64),
                  attempt: int | None = Query(None, ge=1),
                  db: Session = Depends(database), viewer: User = Depends(staff)):
    # Old task_complete payloads only carry task_id and attempt. Keep the wire
    # format intact and recover the project for local delivery diagnostics.
    primary = Delivery.payload["task_id"].as_string()
    project_id = func.coalesce(Delivery.payload["project_id"].as_string(), Task.project_id)
    round_no = Delivery.payload["attempt"].as_integer()
    query = select(Delivery, project_id).outerjoin(
        Task, Task.id == primary)
    if viewer.role != "admin":
        query = query.where(project_id.in_(managed_projects(viewer)))
    if project:
        query = query.where(project_id == project)
    if task_id:
        # One reminder can refer to several tasks, each with its own attempt.
        grouped = Delivery.payload["attempts"][task_id].as_integer()
        round_no = func.coalesce(grouped, round_no)
        query = query.where(or_(primary == task_id, grouped.is_not(None)))
    query = query.add_columns(round_no)
    if attempt is not None:
        query = query.where(round_no == attempt)
    for key, value in (("batch_id", batch_id), ("report_id", report_id)):
        if value is not None:
            query = query.where(Delivery.payload[key].as_string() == value)
    if event:
        query = query.where(Delivery.kind == event)
    if status:
        query = query.where(Delivery.status == status)
    rows = db.execute(query.order_by(Delivery.created_at.desc(), Delivery.id).limit(200))
    return [{**{key: getattr(row, key) for key in
                 ("id", "kind", "recipient_id", "status", "attempts", "error", "created_at", "sent_at")},
             "project_id": pid, "task_id": task_id or row.payload.get("task_id"), "attempt": attempt_no,
             "report_id": row.payload.get("report_id"), "batch_id": row.payload.get("batch_id"),
             **({"email_event": mail.TITLES.get(row.payload["event"]),
                 "email_sender": "公司邮箱" if row.payload["sender"] == "company" else "HR 邮箱"}
                if row.kind == "email" else {}),
             "channels": ["oa"] if row.payload.get("channel") == "oa_only" else
                         [row.payload["channel"]] if row.payload.get("channel") else row.payload.get("channels") or ["oa"]}
            for row, pid, attempt_no in rows]


@router.post("/deliveries/{key}/retry")
def retry_delivery(key: str, db: Session = Depends(database), actor: User = Depends(staff)):
    job = get_or_404(db, Delivery, key)
    if actor.role != "admin":
        project = job.payload.get("project_id")
        if not project and job.payload.get("task_id"):
            project = db.scalar(select(Task.project_id).where(Task.id == job.payload["task_id"]))
        if not project:
            raise HTTPException(403, "无法确定项目，请由平台管理员处理")
        require_project_staff(db, actor, project)
    if job.status == "failed" and current_payload(db, job) is None:
        raise HTTPException(409, "任务轮次、处理状态或接收人权限已变化，不能重试该通知")
    changed = db.execute(update(Delivery).where(Delivery.id == key, Delivery.status == "failed")
                         .values(status="queued", error=None, lease_until=None))
    if not changed.rowcount:
        raise HTTPException(409, "仅可重试失败的通知")
    audit(db, actor.id, "重试通知", key)
    db.commit()
    return {"status": "queued"}
