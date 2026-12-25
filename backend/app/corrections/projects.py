from fastapi import HTTPException
from sqlalchemy import select

from app.assessment.api import frequency_item, require_bank
from app.assessment.workflow import ProjectSetup
from app.assessment.wording import ProjectWording, project_prompts
from app.core.models import EmployeeProfile, Participant, QuestionBank, Report, Score, Task, User
from app.core.schemas import DEFAULT_WEIGHTS, to_timestamp
from app.corrections.records import record
from app.corrections.results import PersonResult
from app.scoring.adjustments import ManualScore
from app.scoring.rules import change_rules, check_review_items, fingerprint
from app.scoring.runs import ScoreRun, load_inputs


def settings(db, project):
    setup = db.get(ProjectSetup, project.id)
    return {"name": project.name, "purpose": setup.purpose if setup else "",
            "bank_id": project.bank_id, "start_at": project.start_at, "end_at": project.end_at,
            "weights": project.rules.get("weights") or DEFAULT_WEIGHTS,
            "no_down_weights": project.rules.get("no_down_weights"), "prompts": project_prompts(db, project.id)}


def version(project, config):
    return fingerprint([project.id, project.status, project.rules, config])


def people(db, project):
    entries = db.execute(select(Participant, User, EmployeeProfile.employee_no)
                         .join(User, User.id == Participant.subject_id)
                         .outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
                         .where(Participant.project_id == project.id).order_by(User.name, User.id))
    members = {u.id: {"id": u.id, "name": u.name, "department": u.department, "employee_no": number,
                      "review": p.review, "tasks": [], "reports": 0} for p, u, number in entries}
    # Fetch only task metadata here. Read answers for one selected task at a time.
    rows = db.execute(select(Task.subject_id, Task.id, Task.rater_id, User.name, User.department,
                             EmployeeProfile.employee_no, Task.relation, Task.attempt, Task.status, Task.disposition)
                      .join(User, User.id == Task.rater_id)
                      .outerjoin(EmployeeProfile, EmployeeProfile.user_id == Task.rater_id)
                      .where(Task.project_id == project.id).order_by(Task.relation, User.name, Task.id))
    for row in rows:
        if row.subject_id in members:
            members[row.subject_id]["tasks"].append(dict(row._mapping))
    for uid, state in db.execute(select(Report.subject_id, Report.status).where(
            Report.project_id == project.id, Report.status != "superseded")):
        if uid in members:
            members[uid]["reports"] += 1
    return list(members.values())


def can_switch_bank(db, project):
    return project.status == "draft" and not any(db.scalar(select(cls.project_id).where(
        cls.project_id == project.id).limit(1)) for cls in (Task, Score, ScoreRun, ManualScore, Report))


def project_view(db, project):
    config = settings(db, project)
    bank = db.get(QuestionBank, project.bank_id)
    return {"id": project.id, "status": project.status, "version": version(project, config),
            "can_switch_bank": can_switch_bank(db, project),
            "config": config, "bank": {"name": bank.name, "version": bank.version,
            "items": [frequency_item(q) for q in bank.items]}, "people": people(db, project)}


def update_project(db, project, actor, payload, before):
    setup = db.get(ProjectSetup, project.id)
    if payload.bank_id and payload.bank_id != project.bank_id:
        if not can_switch_bank(db, project):
            raise HTTPException(409, "项目已有任务或成绩，请在原题本上更正题干")
        require_bank(db, payload.bank_id)
        project.bank_id = payload.bank_id
    bank = db.get(QuestionBank, project.bank_id)
    if payload.prompts.keys() - {q["id"] for q in bank.items}:
        raise HTTPException(422, "项目题干包含题本以外的题号")
    check_review_items(bank.items, project.rules.get("blank_subjective_ids", []))
    if project.rules.get("central_release") and project.status != "draft" and not payload.end_at:
        raise HTTPException(422, "统一发卷项目须保留截止时间")
    start, end = to_timestamp(payload.start_at), to_timestamp(payload.end_at)
    if start and end and start >= end:
        raise HTTPException(422, "测评开始时间须早于截止时间")
    if setup:
        setup.purpose = payload.purpose.strip()
    else:
        db.add(ProjectSetup(project_id=project.id, purpose=payload.purpose.strip(), automatic_relationships=False))
    project.name, project.start_at, project.end_at = payload.name, start, end
    if before["prompts"] != payload.prompts:
        db.merge(ProjectWording(project_id=project.id, prompts=payload.prompts))
        # Invalidate open survey forms so people see the updated wording before saving.
        if project.status == "active":
            for task in db.scalars(select(Task).where(Task.project_id == project.id, Task.status == "pending")):
                task.revision += 1

    prior = {k: before[k] for k in ("weights", "no_down_weights")}
    updated = {"weights": payload.weights, "no_down_weights": payload.no_down_weights}
    changed_weights = prior != updated
    if changed_weights:
        change_rules(db, project, actor, "weights", prior, updated)
    db.flush()
    reports = []
    if changed_weights:
        ids = {uid for model in (Score, Report) for uid in db.scalars(select(model.subject_id).where(
            model.project_id == project.id))}
        inputs = load_inputs(db, project)
        for subject in sorted(ids):
            result = PersonResult(db, project, subject, inputs)
            reports.extend(result.apply(actor, reweight=True))
    return record(db, actor, project, "更正测评项目", payload.reason, before, settings(db, project), reports)
