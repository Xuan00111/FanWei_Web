import asyncio
import logging
from collections import Counter
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import current_user, staff
from .common import audit, get_or_404, is_staff, locked_project, manages, participants
from .db import SessionLocal, database, timestamp, identifier
from .delivery import cancel_pending_tasks, enqueue, finish_relations
from .integrations import link_to
from .models import Delivery, Participant, Project, QuestionBank, Task, User
from .assessment_workflow import (GROUPS, ProjectSetup, QuestionBankSettings, RelationshipException, ReminderSchedule, direct_manager, issue_tasks,
    notify_assignment, rule_summary)
from .receipts import Operation, RetryKey
from .directory import Publication, roster, candidates, eligible_ids, page
from .schemas import Relation, AnswerInput, Assignment, BankInput, PolicyInput, ProjectInput, RelationInput, to_timestamp

logger = logging.getLogger(__name__)

@asynccontextmanager
async def reminder_lifespan(_):
    stop = asyncio.Event()

    async def run_schedules():
        while not stop.is_set():
            try:
                await asyncio.to_thread(apply_scheduled_reminders)
            except Exception:
                logger.exception("Assessment reminder scheduler failed")
            try:
                await asyncio.wait_for(stop.wait(), timeout=30)
            except TimeoutError:
                pass

    worker = asyncio.create_task(run_schedules())
    try:
        yield
    finally:
        stop.set()
        await worker

router = APIRouter(tags=["assessments"], lifespan=reminder_lifespan)

class NoticeInput(BaseModel):
    task: str = Field(default="", max_length=500)
    reminder: str = Field(default="", max_length=500)
    report: str = Field(default="", max_length=500)

class ReminderScheduleInput(BaseModel):
    days_before: list[int] = Field(default_factory=list, max_length=10)

class WorkspaceBankInput(BankInput):
    unified: bool = False

class WorkspaceProjectInput(ProjectInput):
    purpose: str = Field(default="", max_length=1500)
    automatic_relationships: bool = False
    templates: NoticeInput = Field(default_factory=NoticeInput)

class WorkspaceRelationInput(RelationInput):
    exemption_reason: str = Field(default="", max_length=1000)

class WorkspaceAnswerInput(AnswerInput):
    attempt: int | None = Field(default=None, ge=1)
    revision: int | None = Field(default=None, ge=1)

def bank_view(db, bank):
    return {**{key: getattr(bank, key) for key in ("id", "name", "version", "items", "created_at")},
        "unified": bool(db.get(QuestionBankSettings, bank.id))}

@router.get("/banks")
def banks(db: Session = Depends(database), _: User = Depends(staff)):
    return [bank_view(db, bank) for bank in db.scalars(select(QuestionBank).order_by(QuestionBank.name, QuestionBank.version.desc()))]

@router.post("/banks", status_code=201)
def create_bank(payload: WorkspaceBankInput, db: Session = Depends(database), actor: User = Depends(staff)):
    if payload.unified and any(q.role_prompts or not q.required or (q.kind == "scale" and set(q.options) != set(range(1, 6)))
            for q in payload.items):
        raise HTTPException(400, "统一题本须使用通用题干、全部必答，等级题须提供 1–5 分锚点")
    current = db.scalar(select(func.max(QuestionBank.version)).where(QuestionBank.name == payload.name))
    row = QuestionBank(name=payload.name, version=(current or 0) + 1, items=[q.model_dump(mode="json") for q in payload.items])
    db.add(row)
    db.flush()
    if payload.unified:
        db.add(QuestionBankSettings(bank_id=row.id, unified=True))
    audit(db, actor.id, "新增题本版本", row.id)
    db.commit()
    return bank_view(db, row)

def project_view(db, row, actor):
    people = [p for p in participants(db, row.id) if p.subject_id == actor.id or manages(db, actor, p.subject_id)]
    setup = db.get(ProjectSetup, row.id)
    publication = db.get(Publication, row.id)
    return {"bank_version_id": row.bank_id, "org_snapshot_id": publication.snapshot_id if publication else None, **{key: getattr(row, key) for key in ("id", "name", "bank_id", "status", "start_at", "end_at", "open_at", "send_mode", "rules", "notice_templates")},
        "purpose": setup.purpose if setup else "",
        "automatic_relationships": setup.automatic_relationships if setup else False,
        "participants": [{"id": p.subject_id, "name": db.get(User, p.subject_id).name, "department": db.get(User, p.subject_id).department,
            "review": p.review, "manual_only": p.manual_only if is_staff(actor) else False} for p in people]}

def visible_project(db, row, actor):
    return is_staff(actor) or any(p.subject_id == actor.id or manages(db, actor, p.subject_id) for p in participants(db, row.id))

@router.get("/projects")
def projects(db: Session = Depends(database), actor: User = Depends(current_user)):
    return [project_view(db, row, actor) for row in db.scalars(select(Project).order_by(Project.name)) if visible_project(db, row, actor)]

@router.post("/projects", status_code=201)
def create_project(payload: WorkspaceProjectInput, db: Session = Depends(database), actor: User = Depends(staff)):
    get_or_404(db, QuestionBank, payload.bank_id)
    ids = list(dict.fromkeys(payload.participants))
    if any(not get_or_404(db, User, id).active for id in ids):
        raise HTTPException(400, "评估对象必须为在职人员")
    year = datetime.now(timezone(timedelta(hours=8))).year
    project = Project(name=payload.name, bank_id=payload.bank_id, rules={**payload.rules.model_dump(), "year": year},
        start_at=to_timestamp(payload.start_at), end_at=to_timestamp(payload.end_at), notice_templates=payload.templates.model_dump())
    db.add(project)
    db.flush()
    db.add_all(Participant(project_id=project.id, subject_id=id) for id in ids)
    db.add(ProjectSetup(project_id=project.id, purpose=payload.purpose.strip(), automatic_relationships=payload.automatic_relationships))
    audit(db, actor.id, "创建项目", project.id)
    db.commit()
    return project_view(db, project, actor)

@router.get("/projects/{project}")
def project_detail(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    return project_view(db, row, actor)

@router.post("/projects/{project}/publish")
def publish_project(project: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "publish_project", project)
    if op.previous is not None:
        return op.previous
    if row.status != "draft" or (row.end_at and row.end_at <= timestamp()):
        raise HTTPException(409, "仅可发布未到截止时间的草稿项目")
    snapshot = Publication(project_id=project, roster=roster(db))
    db.add(snapshot)
    waiting, needs_hr = 0, []
    for person in participants(db, project):
        if person.review not in {"draft", "returned"}:
            continue
        manager = direct_manager(db, person.subject_id)
        if manager is None or manager.role not in {"manager", "hr", "admin"}:
            needs_hr.append(db.get(User, person.subject_id).name)
            continue
        notify_assignment(db, row, person.subject_id, manager, f"assignment:{project}:{person.subject_id}",
            f"请为{db.get(User, person.subject_id).name}指定评价人。")
        waiting += 1
    row.status = "active"
    audit(db, actor.id, "发布测评项目", project, f"已排队 {waiting} 条指定待办")
    db.flush()
    return op.commit({"queued": waiting, "needs_hr": needs_hr, "org_snapshot_id": snapshot.snapshot_id})


@router.get("/projects/{project}/organization-changes")
def organization_changes(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    snap = get_or_404(db, Publication, project)
    current = roster(db)
    relevant = {p.subject_id for p in participants(db, project)}
    relevant.update(db.scalars(select(Task.rater_id).where(Task.project_id == project)))
    changes = []
    for key in sorted(relevant):
        original, latest = snap.roster.get(key, {}), current.get(key, {})
        changed = [k for k in ("active", "manager_id", "department_id", "position") if original.get(k) != latest.get(k)]
        if changed:
            changes.append({"user_id": key, "fields": changed})
    return {"org_snapshot_id": snap.snapshot_id, "captured_at": snap.captured_at, "items": changes}

@router.put("/projects/{project}/templates")
def templates(project: str, payload: NoticeInput, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    row.notice_templates = payload.model_dump()
    audit(db, actor.id, "修改通知模板", project)
    db.commit()
    return row.notice_templates

@router.get("/projects/{project}/reminder-schedule")
def reminder_schedule(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    row = db.get(ReminderSchedule, project)
    return {"days_before": row.days_before if row else []}

@router.put("/projects/{project}/reminder-schedule")
def save_reminder_schedule(project: str, payload: ReminderScheduleInput, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    days = sorted(set(payload.days_before), reverse=True)
    if any(day < 1 or day > 30 for day in days):
        raise HTTPException(400, "提醒天数须在 1–30 天之间")
    if days and (not config.end_at or config.status == "closed"):
        raise HTTPException(409, "自动提醒需要未关闭且已设置截止时间的项目")
    row = db.get(ReminderSchedule, project)
    if row:
        row.days_before = days
    elif days:
        db.add(ReminderSchedule(project_id=project, days_before=days))
    audit(db, actor.id, "设置答卷自动提醒", project, ",".join(map(str, days)))
    db.commit()
    return {"days_before": days}

@router.put("/projects/{project}/send-policy")
def send_policy(project: str, payload: PolicyInput, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    people = participants(db, project)
    if set(payload.manual_people) - {p.subject_id for p in people}:
        raise HTTPException(400, "手动例外须属于当前项目")
    row.send_mode, row.open_at = payload.mode, to_timestamp(payload.open_at)
    for p in people:
        p.manual_only = p.subject_id in payload.manual_people
    audit(db, actor.id, "修改报告发送策略", project, f"{payload.mode}；手动例外 {len(payload.manual_people)} 人")
    db.commit()
    return project_view(db, row, actor)

def group_tasks(db, project, subject):
    return list(db.scalars(select(Task).where(Task.project_id == project, Task.subject_id == subject)))

def can_assign(db, actor, subject):
    manager = direct_manager(db, subject)
    return is_staff(actor) or (actor.role == "manager" and manager is not None and manager.id == actor.id)

def check_scope(db, actor, subject):
    if not can_assign(db, actor, subject):
        raise HTTPException(403, "仅直属上级或测评管理员可管理评价关系")

def editable_assignments(db, project_id, subject):
    tasks = group_tasks(db, project_id, subject)
    if tasks:
        return [Assignment(rater_id=task.rater_id, relation=task.relation) for task in tasks]
    manager = direct_manager(db, subject)
    defaults = [Assignment(rater_id=subject, relation="self")]
    if manager:
        defaults.append(Assignment(rater_id=manager.id, relation="up"))
    return defaults

def relation_overview(db, row, project, assignments=None):
    choices = assignments if assignments is not None else editable_assignments(db, project.id, row.subject_id)
    exception = db.get(RelationshipException, (project.id, row.subject_id))
    manager = direct_manager(db, row.subject_id)
    return {"review": row.review, "subject_id": row.subject_id, "manager": manager.name if manager else None,
        "rule": rule_summary(project, choices), "exemption": {"reason": exception.reason, "state": exception.state} if exception else None}

@router.get("/projects/{project}/relationship-status")
def relationship_status(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    config = get_or_404(db, Project, project)
    if not is_staff(actor) and actor.role != "manager":
        raise HTTPException(403, "需要评价关系管理权限")
    return [relation_overview(db, row, config) for row in participants(db, project) if can_assign(db, actor, row.subject_id)]

@router.get("/projects/{project}/relations/{subject}")
def relations(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    check_scope(db, actor, subject)
    row = get_or_404(db, Participant, (project, subject))
    config = get_or_404(db, Project, project)
    assignments = editable_assignments(db, project, subject)
    available = candidates(db, project, subject, actor)
    ids = {item["id"] for item in available}
    return {**relation_overview(db, row, config, assignments),
            "assignments": [item for item in assignments if item.rater_id in ids],
            "unavailable_count": sum(item.rater_id not in ids for item in assignments),
            "candidates": available}


@router.get("/projects/{project}/relations/{subject}/candidates")
def relation_candidates(project: str, subject: str, relation: Relation | None = None,
                        keyword: str = Query("", max_length=100), cursor: int = Query(0, ge=0),
                        limit: int = Query(50, ge=1, le=200), db: Session = Depends(database),
                        actor: User = Depends(current_user)):
    check_scope(db, actor, subject)
    get_or_404(db, Participant, (project, subject))
    return page(candidates(db, project, subject, actor, keyword, relation), cursor, limit)


@router.put("/projects/{project}/relations/{subject}")
def assign(project: str, subject: str, payload: WorkspaceRelationInput, submit: bool = True,
        db: Session = Depends(database), actor: User = Depends(current_user)):
    check_scope(db, actor, subject)
    config = locked_project(db, project)
    row = get_or_404(db, Participant, (project, subject))
    if row.review in {"approved", "review"} or config.status == "closed":
        raise HTTPException(409, "该关系已发放或项目已关闭")
    assignments = payload.assignments
    ids = {a.rater_id for a in assignments}
    if len(ids) != len(assignments) or subject not in ids or any((a.rater_id == subject) != (a.relation == "self") for a in assignments):
        raise HTTPException(400, "评价人不可重复，且须包含被评人本人的自评")
    if not ids.issubset(eligible_ids(db, project, subject, actor)):
        raise HTTPException(403, "名单含停用、跨部门或不在发布范围内的人员，请重新选择")
    rule = rule_summary(config, assignments)
    reason = payload.exemption_reason.strip()
    incomplete = bool(rule["shortages"] or rule["other_needed"])
    if submit and incomplete and not reason:
        raise HTTPException(400, "评价人数不满足项目规则，请补齐或填写豁免原因")
    if submit and rule["shortages"].get("up"):
        raise HTTPException(400, "请先补齐上级评价人")
    setup = db.get(ProjectSetup, project)
    automatic = setup is not None and setup.automatic_relationships
    if submit and (config.status == "draft" or (config.end_at and config.end_at <= timestamp())):
        raise HTTPException(409, "请先发布项目并确认尚未截止")
    if any(not get_or_404(db, User, id).active for id in ids):
        raise HTTPException(400, "仅可选择在职人员")
    for task in group_tasks(db, project, subject):
        db.delete(task)
    db.flush()
    tasks = [Task(project_id=project, subject_id=subject, rater_id=a.rater_id, relation=a.relation) for a in assignments]
    db.add_all(tasks)
    exception = db.get(RelationshipException, (project, subject))
    if submit and incomplete:
        if exception:
            exception.reason, exception.state = reason, "pending"
        else:
            db.add(RelationshipException(project_id=project, subject_id=subject, reason=reason))
    elif exception:
        db.delete(exception)
    row.review = ("approved" if automatic and not incomplete else "review") if submit else "draft"
    if row.review == "approved":
        db.flush()
        issue_tasks(db, config, tasks)
    if submit:
        finish_relations(db, project, subject, "relation_assignment")
    if submit and incomplete:
        request_id = identifier()
        for reviewer_id in db.scalars(select(User.id).where(User.role == "hr", User.active.is_(True))):
            enqueue(db, f"relation-review:{request_id}:{reviewer_id}", "relation_exemption_review", reviewer_id, {
                "project_id": project, "subject_id": subject, "message": "有评价关系豁免申请待审核。",
                "url": link_to("rel-hr", subject, project=project),
            })
    action = "提交规则豁免" if submit and incomplete else "提交评价关系" if submit else "保存评价关系草稿"
    audit(db, actor.id, action, f"{project}/{subject}", reason if submit and incomplete else "")
    db.commit()
    return relation_overview(db, row, config)

@router.post("/projects/{project}/relations/{subject}/{decision}")
def review_relationships(project: str, subject: str, decision: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    row = get_or_404(db, Participant, (project, subject))
    op = Operation(db, actor, key, "review_relationships", project, subject, decision)
    if op.previous is not None:
        return op.previous
    if (row.review != "review" or config.status != "active" or (config.end_at and config.end_at <= timestamp())
            or decision not in ("approve", "reject")):
        raise HTTPException(409, "当前关系不允许此审核操作")
    row.review = "approved" if decision == "approve" else "returned"
    if decision == "approve":
        tasks = group_tasks(db, project, subject)
        if not tasks or not {t.rater_id for t in tasks}.issubset(eligible_ids(db, project, subject, actor)):
            raise HTTPException(409, "名单已变动，请退回后重新指定")
        issue_tasks(db, config, tasks)
    exception = db.get(RelationshipException, (project, subject))
    if exception and exception.state == "pending":
        exception.state = "approved" if decision == "approve" else "rejected"
        finish_relations(db, project, subject, "relation_exemption_review")
    if decision == "reject":
        manager = direct_manager(db, subject)
        if manager and manager.role in {"manager", "hr", "admin"}:
            notify_assignment(db, config, subject, manager, "return:" + identifier(), "评价关系已退回，请重新指定。")
    audit(db, actor.id, "审核评价关系", f"{project}/{subject}", decision)
    return op.commit({"review": row.review})

@router.get("/projects/{project}/progress")
def progress(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    result = []
    for person in project_view(db, row, actor)["participants"]:
        participant = db.get(Participant, (project, person["id"]))
        result.append({**person, **progress_summary(db, participant)})
    return result

def progress_summary(db, participant):
    tasks = group_tasks(db, participant.project_id, participant.subject_id) if participant.review == "approved" else []
    groups = {key: {"assigned": 0, "submitted": 0, "in_progress": 0} for key in GROUPS}
    for task in tasks:
        group = groups[task.relation]
        group["assigned"] += 1
        if task.status == "submitted":
            group["submitted"] += 1
        elif task.started_at:
            group["in_progress"] += 1
    return {"assigned": len(tasks), "submitted": sum(g["submitted"] for g in groups.values()),
        "in_progress": sum(g["in_progress"] for g in groups.values()), "groups": groups}

@router.get("/tasks/workspace")
def my_workspace(db: Session = Depends(database), actor: User = Depends(current_user)):
    own = db.execute(select(Participant, Project).join(Project, Project.id == Participant.project_id)
        .where(Participant.subject_id == actor.id, Project.status != "draft").order_by(Project.name)).all()
    progress = [{"project_id": p.id, "project": p.name, "end_at": p.end_at, "review": row.review,
        **progress_summary(db, row)} for row, p in own]
    assignments = []
    if actor.role == "manager":
        rows = db.execute(select(Participant, Project, User).select_from(Participant).join(Project, Project.id == Participant.project_id)
            .join(User, User.id == Participant.subject_id)
            .where(User.manager_id == actor.id, User.active.is_(True), Project.status == "active",
                Participant.review.in_(("draft", "returned"))).order_by(Project.name, User.name))
        assignments = [{"project_id": project.id, "project": project.name, "subject_id": user.id, "name": user.name,
            "department": user.department, "end_at": project.end_at, "review": row.review} for row, project, user in rows]
    return {"progress": progress, "assignments": assignments}

@router.get("/projects/{project}/progress/{subject}")
def progress_detail(project: str, subject: str, db: Session = Depends(database), _: User = Depends(staff)):
    person = get_or_404(db, Participant, (project, subject))
    if person.review != "approved":
        return []
    return [{"id": task.id, "name": db.get(User, task.rater_id).name, "relation": task.relation, "status": task.status,
        "started": bool(task.started_at)} for task in group_tasks(db, project, subject)]

def recent_reminder(db, prefix):
    since = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat(timespec="seconds")
    return db.scalar(select(Delivery.id).where(Delivery.id.startswith(prefix, autoescape=True),
        Delivery.created_at > since).limit(1)) is not None

@router.post("/projects/{project}/remind")
def remind(project: str, subject: str | None = None, task_id: str | None = None,
        key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "remind", project, subject, task_id)
    if op.previous is not None:
        return op.previous
    check_window(row)
    approved = {person.subject_id for person in participants(db, project) if person.review == "approved"}
    if subject is not None:
        get_or_404(db, Participant, (project, subject))
        approved &= {subject}
    if task_id is not None:
        task = get_or_404(db, Task, task_id)
        if task.project_id != project or task.subject_id not in approved:
            raise HTTPException(404, "该问卷任务不在本次催办范围")
    queued, skipped = queue_answer_reminders(db, row, approved, task_id=task_id)
    audit(db, actor.id, "催办答卷", project, f"{queued} 人；{skipped} 人已在过去 24 小时催办")
    return op.commit({"queued": queued, "skipped": skipped})

def queue_answer_reminders(db, row, approved, task_id=None, scheduled_day=None):
    query = select(Task).where(Task.project_id == row.id, Task.status == "pending", Task.subject_id.in_(approved))
    if task_id is not None:
        query = query.where(Task.id == task_id)
    by_recipient = {}
    attempts = {}
    batch = identifier()
    for task in db.scalars(query.order_by(Task.id)):
        attempts[task.id] = task.attempt
        by_recipient.setdefault(task.rater_id, []).append(task.id)
    queued, skipped = 0, 0
    for recipient, ids in by_recipient.items():
        prefix = f"answer-remind:{row.id}:{recipient}:"
        key = prefix + (f"auto-{scheduled_day}" if scheduled_day is not None else identifier())
        if recent_reminder(db, prefix) or db.get(Delivery, key):
            skipped += 1
            continue
        enqueue(db, key, "task_reminder", recipient, {"batch_id": batch, "attempts": {k: attempts[k] for k in ids},
            "task_id": ids[0], "task_ids": ids, "project_id": row.id,
            "message": row.notice_templates.get("reminder", ""), "url": link_to("survey", ids[0])})
        queued += 1
    return queued, skipped

def apply_scheduled_reminders():
    with SessionLocal.begin() as db:
        expired = select(Project.id).where(Project.status == "active", Project.end_at <= timestamp())
        for project_id in db.scalars(expired):
            cancel_pending_tasks(db, project_id)
    with SessionLocal() as db:
        project_ids = list(db.scalars(select(ReminderSchedule.project_id).join(Project)
            .where(Project.status == "active", Project.end_at.is_not(None))))
    for project_id in project_ids:
        with SessionLocal.begin() as db:
            project = locked_project(db, project_id)
            if project.status != "active" or not project.end_at:
                continue
            now = datetime.now(timezone.utc)
            end = datetime.fromisoformat(project.end_at)
            if end <= now or (project.start_at and datetime.fromisoformat(project.start_at) > now):
                continue
            schedule = db.get(ReminderSchedule, project_id)
            if not schedule:
                continue
            day = next((day for day in schedule.days_before if timedelta() <=
                now - (end - timedelta(days=day)) < timedelta(days=1)), None)
            if day is not None:
                approved = {person.subject_id for person in participants(db, project_id) if person.review == "approved"}
                queued, _ = queue_answer_reminders(db, project, approved, scheduled_day=day)
                if queued:
                    audit(db, "system", "自动催办答卷", project_id, f"截止前 {day} 天，共 {queued} 人")

@router.post("/projects/{project}/relations/{subject}/reminders/queue")
def remind_assignment(project: str, subject: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "remind_assignment", project, subject)
    if op.previous is not None:
        return op.previous
    person = get_or_404(db, Participant, (project, subject))
    if row.status != "active" or person.review not in {"draft", "returned"}:
        raise HTTPException(409, "当前无需催办指定评价人")
    manager = direct_manager(db, subject)
    if manager is None or manager.role not in {"manager", "hr", "admin"}:
        raise HTTPException(409, "暂无可接收指定待办的直属上级，请联系 HR")
    prefix = f"relation-remind:{project}:{subject}:"
    if recent_reminder(db, prefix):
        return op.commit({"queued": 0, "skipped": 1})
    gaps = rule_summary(row, editable_assignments(db, project, subject))["shortages"]
    group_name = {"up": "上级", "peer": "平级", "down": "下属", "self": "自评"}
    missing = "、".join(f"{group_name[key]}还差 {count} 人" for key, count in gaps.items())
    notify_assignment(db, row, subject, manager, prefix + identifier(),
        f"请完成对{db.get(User, subject).name}的评价人指定。" + missing)
    audit(db, actor.id, "催办指定评价人", f"{project}/{subject}")
    return op.commit({"queued": 1, "skipped": 0})

@router.post("/projects/{project}/close")
def close_collection(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    if row.status != "active":
        raise HTTPException(409, "只能关闭已启动的测评")
    row.status = "closed"
    cancel_pending_tasks(db, project)
    audit(db, actor.id, "关闭问卷回收", project)
    db.commit()
    return {"status": row.status}

def task_view(db, row):
    return {**{key: getattr(row, key) for key in ("id", "project_id", "subject_id", "relation", "status", "attempt", "started_at")},
        "subject": db.get(User, row.subject_id).name, "project": db.get(Project, row.project_id).name,
        "end_at": db.get(Project, row.project_id).end_at}

@router.get("/tasks")
def tasks(db: Session = Depends(database), actor: User = Depends(current_user)):
    return [task_view(db, row) for row in db.scalars(select(Task).where(Task.rater_id == actor.id))
        if db.get(Participant, (row.project_id, row.subject_id)).review == "approved"]

def own_task(db, id, actor):
    row = get_or_404(db, Task, id)
    if row.rater_id != actor.id or db.get(Participant, (row.project_id, row.subject_id)).review != "approved":
        raise HTTPException(404, "任务不存在")
    return row

def check_window(row):
    now = timestamp()
    if row.status != "active" or (row.start_at and row.start_at > now) or (row.end_at and row.end_at <= now):
        raise HTTPException(409, "当前不在作答时间窗")

@router.get("/tasks/{task}")
def task_detail(task: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    project = db.get(Project, row.project_id)
    bank = db.get(QuestionBank, project.bank_id)
    items = [{**item, "prompt": item["role_prompts"].get(row.relation, item["prompt"])} for item in bank.items]
    try:
        check_window(project)
        writable = row.status == "pending"
    except HTTPException:
        writable = False
    return {**task_view(db, row), "items": items, "answers": row.answers, "bank_version": bank.version,
        "writable": writable, "bank_version_id": bank.id, "revision": row.revision, "allow_na": db.get(QuestionBankSettings, bank.id) is None}

@router.post("/tasks/{task}/start")
def start_task(task: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    if row.status == "pending" and row.started_at is None:
        check_window(db.get(Project, row.project_id))
        row.started_at = timestamp()
        db.commit()
    return {"started_at": row.started_at, "revision": row.revision}

def validate_answers(items, answers, submit, allow_na):
    if set(answers) - {item["id"] for item in items}:
        raise HTTPException(400, "答卷包含当前题本没有的题目")
    for item in items:
        key, value = item["id"], answers.get(item["id"])
        if item["kind"] == "scale":
            if key in answers and value is None and not allow_na:
                raise HTTPException(400, "该题本要求完成所有评分题")
            if key in answers and value is not None and (type(value) is not int or str(value) not in item["options"]):
                raise HTTPException(400, "量表选项无效")
            if key not in answers and submit and item["required"]:
                raise HTTPException(400, "请完成所有必答量表题")
        elif key in answers and (not isinstance(value, str) or len(value) > 2000):
            raise HTTPException(400, "开放题最多 2000 字")
        elif submit and item["required"] and not (value or "").strip():
            raise HTTPException(400, "请完成所有必答开放题")

@router.put("/tasks/{task}/answers")
def record_answers(task: str, payload: WorkspaceAnswerInput, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    op = Operation(db, actor, key, "record_answers", task, payload.model_dump())
    if op.previous is not None:
        return op.previous
    if row.attempt > 1 and payload.revision is None:
        raise HTTPException(409, "重发后需携带本轮答卷版本，请重新打开问卷")
    if payload.attempt is not None and payload.attempt != row.attempt:
        raise HTTPException(409, "任务轮次已变，请重新打开问卷")
    if row.status == "submitted":
        if payload.submit and payload.answers == row.answers:
            return op.commit(answer_result(row))
        raise HTTPException(409, "答卷已提交")
    project = locked_project(db, row.project_id)
    if payload.revision is not None and payload.revision != row.revision:
        raise HTTPException(409, "答卷在其他页面更新过。请重新打开任务后继续。")
    check_window(project)
    items = db.get(QuestionBank, project.bank_id).items
    validate_answers(items, payload.answers, payload.submit, db.get(QuestionBankSettings, project.bank_id) is None)
    row.answers = payload.answers
    row.started_at = row.started_at or timestamp()
    if payload.submit:
        row.status, row.submitted_at = "submitted", timestamp()
        values = [row.answers.get(q["id"]) for q in items if q["kind"] == "scale"]
        present = [v for v in values if v is not None]
        elapsed = (datetime.fromisoformat(row.submitted_at) - datetime.fromisoformat(row.started_at)).total_seconds()
        row.flags = [flag for flag, when in (
            ("作答过快", elapsed < project.rules["min_seconds"]),
            ("重复分值", len(present) >= 5 and Counter(present).most_common(1)[0][1] / len(present) >= project.rules["uniform_ratio"]),
            ("无法评价较多", (len(values) - len(present)) / len(values) >= project.rules["missing_ratio"]),
        ) if when]
        row.disposition = "pending" if row.flags else "valid"
        if row.flags:
            for hr_id in db.scalars(select(User.id).where(User.role == "hr", User.active.is_(True))):
                enqueue(db, f"anomaly:{task}:{row.attempt}:{hr_id}", "anomaly_review", hr_id,
                        {"project_id": project.id, "task_id": task, "attempt": row.attempt,
                         "url": link_to("scores", task, project=project.id)})
        enqueue(db, f"complete:{row.id}:{row.attempt}", "task_complete", row.rater_id, {"task_id": row.id, "attempt": row.attempt})
        audit(db, actor.id, "提交答卷", row.id)
    db.flush()
    return op.commit(answer_result(row))


def answer_result(row):
    return {"task_id": row.id, "attempt": row.attempt, "revision": row.revision, "status": row.status,
            "submitted_at": row.submitted_at, "answered_count": len(row.answers),
            "receipt_id": f"complete:{row.id}:{row.attempt}" if row.status == "submitted" else None}
