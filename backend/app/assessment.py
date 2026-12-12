from collections import Counter
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import current_user, staff, public_user
from .common import audit, get_or_404, is_staff, locked_project, manages, participants
from .db import database, timestamp, identifier
from .delivery import enqueue
from .integrations import link_to
from .models import Participant, Project, QuestionBank, Task, User
from .schemas import AnswerInput, BankInput, PolicyInput, ProjectInput, RelationInput, to_timestamp

router = APIRouter(tags=["assessments"])

def bank_view(bank):
    return {key: getattr(bank, key) for key in ("id", "name", "version", "items", "created_at")}

@router.get("/banks")
def banks(db: Session = Depends(database), _: User = Depends(staff)):
    return [bank_view(bank) for bank in db.scalars(select(QuestionBank).order_by(QuestionBank.name, QuestionBank.version.desc()))]

@router.post("/banks", status_code=201)
def create_bank(payload: BankInput, db: Session = Depends(database), actor: User = Depends(staff)):
    current = db.scalar(select(func.max(QuestionBank.version)).where(QuestionBank.name == payload.name))
    row = QuestionBank(name=payload.name, version=(current or 0) + 1, items=[q.model_dump(mode="json") for q in payload.items])
    db.add(row)
    db.flush()
    audit(db, actor.id, "新增题本版本", row.id)
    db.commit()
    return bank_view(row)

def project_view(db, row, actor):
    people = [p for p in participants(db, row.id) if p.subject_id == actor.id or manages(db, actor, p.subject_id)]
    return {**{key: getattr(row, key) for key in ("id", "name", "bank_id", "status", "start_at", "end_at", "open_at", "send_mode", "rules", "notice_templates")},
        "participants": [{"id": p.subject_id, "name": db.get(User, p.subject_id).name, "department": db.get(User, p.subject_id).department,
            "review": p.review, "manual_only": p.manual_only if is_staff(actor) else False} for p in people]}

def visible_project(db, row, actor):
    return is_staff(actor) or any(p.subject_id == actor.id or manages(db, actor, p.subject_id) for p in participants(db, row.id))

@router.get("/projects")
def projects(db: Session = Depends(database), actor: User = Depends(current_user)):
    return [project_view(db, row, actor) for row in db.scalars(select(Project).order_by(Project.name)) if visible_project(db, row, actor)]

@router.post("/projects", status_code=201)
def create_project(payload: ProjectInput, db: Session = Depends(database), actor: User = Depends(staff)):
    get_or_404(db, QuestionBank, payload.bank_id)
    ids = list(dict.fromkeys(payload.participants))
    if any(not get_or_404(db, User, id).active for id in ids):
        raise HTTPException(400, "评估对象必须为在职人员")
    project = Project(name=payload.name, bank_id=payload.bank_id, rules=payload.rules.model_dump(),
        start_at=to_timestamp(payload.start_at), end_at=to_timestamp(payload.end_at))
    db.add(project)
    db.flush()
    db.add_all(Participant(project_id=project.id, subject_id=id) for id in ids)
    audit(db, actor.id, "创建项目", project.id)
    db.commit()
    return project_view(db, project, actor)

@router.get("/projects/{project}")
def project_detail(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    return project_view(db, row, actor)

class NoticeInput(BaseModel):
    task: str = Field(default="", max_length=500)
    reminder: str = Field(default="", max_length=500)
    report: str = Field(default="", max_length=500)

@router.put("/projects/{project}/templates")
def templates(project: str, payload: NoticeInput, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    row.notice_templates = payload.model_dump()
    audit(db, actor.id, "修改通知模板", project)
    db.commit()
    return row.notice_templates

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

def check_scope(db, actor, subject):
    if not manages(db, actor, subject):
        raise HTTPException(403, "超出评价关系管理范围")

@router.get("/projects/{project}/relations/{subject}")
def relations(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    check_scope(db, actor, subject)
    row = get_or_404(db, Participant, (project, subject))
    return {"review": row.review, "assignments": [{"rater_id": t.rater_id, "relation": t.relation} for t in group_tasks(db, project, subject)],
        "candidates": [public_user(u) for u in db.scalars(select(User).where(User.active.is_(True)).order_by(User.name))]}

@router.put("/projects/{project}/relations/{subject}")
def assign(project: str, subject: str, payload: RelationInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    check_scope(db, actor, subject)
    config = locked_project(db, project)
    row = get_or_404(db, Participant, (project, subject))
    if row.review == "approved" or config.status == "closed":
        raise HTTPException(409, "该关系已发放或项目已关闭")
    assignments = payload.assignments
    ids = {a.rater_id for a in assignments}
    counts = Counter(a.relation for a in assignments)
    if len(ids) != len(assignments) or counts["self"] != 1 or any((a.rater_id == subject) != (a.relation == "self") for a in assignments):
        raise HTTPException(400, "评价人不可重复，且须包含被评人本人的自评")
    if len(ids) - 1 < config.rules["min_other_raters"] or any(counts[key] < n for key, n in config.rules["relation_min"].items()):
        raise HTTPException(400, "评价人数不满足项目规则")
    if any(not get_or_404(db, User, id).active for id in ids):
        raise HTTPException(400, "仅可选择在职人员")
    for task in group_tasks(db, project, subject):
        db.delete(task)
    db.flush()
    db.add_all(Task(project_id=project, subject_id=subject, rater_id=a.rater_id, relation=a.relation) for a in assignments)
    row.review = "review"
    audit(db, actor.id, "提交评价关系", f"{project}/{subject}")
    db.commit()
    return {"review": row.review}

@router.post("/projects/{project}/relations/{subject}/{decision}")
def review_relationships(project: str, subject: str, decision: str, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    row = get_or_404(db, Participant, (project, subject))
    if row.review != "review" or config.status == "closed" or decision not in ("approve", "reject"):
        raise HTTPException(409, "当前关系不允许此审核操作")
    row.review = "approved" if decision == "approve" else "returned"
    if decision == "approve":
        config.status = "active"
        for task in group_tasks(db, project, subject):
            enqueue(db, f"task:{task.id}:{task.attempt}", "task_create", task.rater_id,
                {"task_id": task.id, "project_id": project, "attempt": task.attempt, "message": config.notice_templates.get("task", ""),
                 "url": link_to("survey", task.id)})
    audit(db, actor.id, "审核评价关系", f"{project}/{subject}", decision)
    db.commit()
    return {"review": row.review}

@router.get("/projects/{project}/progress")
def progress(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    result = []
    for person in project_view(db, row, actor)["participants"]:
        tasks = group_tasks(db, project, person["id"])
        result.append({**person, "assigned": len(tasks), "submitted": sum(task.status == "submitted" for task in tasks)})
    return result

@router.post("/projects/{project}/remind")
def remind(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = get_or_404(db, Project, project)
    if row.status != "active":
        raise HTTPException(409, "项目尚未开放或已关闭")
    approved = {person.subject_id for person in participants(db, project) if person.review == "approved"}
    tasks = [t for t in db.scalars(select(Task).where(Task.project_id == project, Task.status == "pending")) if t.subject_id in approved]
    for task in tasks:
        enqueue(db, f"remind:{task.id}:{identifier()}", "task_reminder", task.rater_id, {"task_id": task.id, "project_id": project,
            "message": row.notice_templates.get("reminder", ""), "url": link_to("survey", task.id)})
    audit(db, actor.id, "催办答卷", project, str(len(tasks)))
    db.commit()
    return {"queued": len(tasks)}

@router.post("/projects/{project}/close")
def close_collection(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    if row.status != "active":
        raise HTTPException(409, "只能关闭已启动的测评")
    row.status = "closed"
    audit(db, actor.id, "关闭问卷回收", project)
    db.commit()
    return {"status": row.status}

def task_view(db, row):
    return {**{key: getattr(row, key) for key in ("id", "project_id", "subject_id", "relation", "status", "attempt", "started_at")},
        "subject": db.get(User, row.subject_id).name, "project": db.get(Project, row.project_id).name}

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
    return {**task_view(db, row), "items": items, "answers": row.answers, "bank_version": bank.version}

@router.post("/tasks/{task}/start")
def start_task(task: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    if row.status == "pending" and row.started_at is None:
        check_window(db.get(Project, row.project_id))
        row.started_at = timestamp()
        db.commit()
    return {"started_at": row.started_at}

def validate_answers(items, answers, submit):
    if set(answers) - {item["id"] for item in items}:
        raise HTTPException(400, "答卷包含当前题本没有的题目")
    for item in items:
        key, value = item["id"], answers.get(item["id"])
        if item["kind"] == "scale":
            if key in answers and value is not None and (type(value) is not int or str(value) not in item["options"]):
                raise HTTPException(400, "量表选项无效")
            if key not in answers and submit and item["required"]:
                raise HTTPException(400, "请完成所有必答量表题")
        elif key in answers and (not isinstance(value, str) or len(value) > 2000):
            raise HTTPException(400, "开放题最多 2000 字")
        elif submit and item["required"] and not (value or "").strip():
            raise HTTPException(400, "请完成所有必答开放题")

@router.put("/tasks/{task}/answers")
def record_answers(task: str, payload: AnswerInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    if row.status == "submitted":
        if payload.submit and payload.answers == row.answers:
            return {"status": "submitted"}
        raise HTTPException(409, "答卷已提交")
    project = locked_project(db, row.project_id)
    check_window(project)
    items = db.get(QuestionBank, project.bank_id).items
    validate_answers(items, payload.answers, payload.submit)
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
        enqueue(db, f"complete:{row.id}:{row.attempt}", "task_complete", row.rater_id, {"task_id": row.id, "attempt": row.attempt})
        audit(db, actor.id, "提交答卷", row.id)
    db.commit()
    return {"status": row.status}
