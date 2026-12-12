from collections import defaultdict
import csv
from io import StringIO
from statistics import mean

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import current_user, staff
from .common import audit, get_or_404, is_staff, locked_project, manages, participants
from .db import database, timestamp
from .delivery import enqueue, release
from .integrations import link_to, write_report
from .models import Delivery, Participant, Project, QuestionBank, Report, Score, Task, User
from .schemas import BatchInput, ReportText

router = APIRouter(tags=["results"])

@router.get("/projects/{project}/anomalies")
def anomalies(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    return [{"id": t.id, "subject": db.get(User, t.subject_id).name, "relation": t.relation,
        "flags": t.flags, "disposition": t.disposition, "answers": t.answers, "attempt": t.attempt}
        for t in db.scalars(select(Task).where(Task.project_id == project, Task.status == "submitted")) if t.flags]

@router.post("/projects/{project}/anomalies/{task}/{decision}")
def review_anomaly(project: str, task: str, decision: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    answer = get_or_404(db, Task, task)
    if answer.project_id != project or answer.status != "submitted" or not answer.flags or decision not in {"valid", "excluded", "resend"}:
        raise HTTPException(409, "不能处置当前答卷")
    if db.get(Score, (project, answer.subject_id)):
        raise HTTPException(409, "该答卷已用于计分，请先确认重算流程")
    if decision == "resend":
        if row.status != "active" or (row.end_at and row.end_at <= timestamp()):
            raise HTTPException(409, "仅可在回收期内重发")
        from .models import AnswerArchive
        db.add(AnswerArchive(task_id=task, attempt=answer.attempt, answers=answer.answers, flags=answer.flags))
        answer.status, answer.disposition = "pending", "pending"
        answer.started_at, answer.submitted_at = None, None
        answer.flags, answer.answers = [], {}
        answer.attempt += 1
        enqueue(db, f"task:{task}:{answer.attempt}", "task_create", answer.rater_id,
            {"task_id": task, "attempt": answer.attempt, "url": link_to("survey", task)})
    else:
        answer.disposition = decision
    audit(db, actor.id, "处置异常答卷", task, decision)
    db.commit()
    return {"status": answer.disposition, "attempt": answer.attempt}

def calculated(items, tasks, config):
    scale = {item["id"]: item["dimension"] for item in items if item["kind"] == "scale"}
    dimensions = {name: defaultdict(list) for name in scale.values()}
    for task in tasks:
        answers = defaultdict(list)
        for question, dimension in scale.items():
            value = task.answers.get(question)
            if isinstance(value, int):
                answers[dimension].append(value)
        for dimension, values in answers.items():
            dimensions[dimension][task.relation].append(mean(values))
    result = {}
    for dimension, groups in dimensions.items():
        other = {key: values for key, values in groups.items() if key != "self"}
        total = sum(map(len, other.values()))
        numerator, denominator = 0, 0
        for key, values in other.items():
            weight = config["weights"].get(key, 0) if config["weights"] else len(values)
            numerator += mean(values) * weight
            denominator += weight
        result[dimension] = {
            "self": round(mean(groups["self"]), 2) if groups["self"] else None,
            "other": round(numerator / denominator, 2) if total >= config["min_other_raters"] and denominator else None,
            "groups": {key: round(mean(vals), 2) if len(vals) >= config["group_min"].get(key, 3) else None
                for key, vals in other.items()},
        }
    weights = config["dimension_weights"]
    values = [(value["other"], weights.get(name, 0) if weights else 1) for name, value in result.items() if value["other"] is not None]
    divisor = sum(weight for _, weight in values)
    return {"overall": round(sum(score * weight for score, weight in values) / divisor, 2) if divisor else None,
        "dimensions": result, "valid_count": len(tasks)}

@router.post("/projects/{project}/score")
def calculate(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    if config.status != "closed":
        raise HTTPException(409, "须先关闭问卷回收")
    pending = db.scalar(select(func.count()).select_from(Task).where(
        Task.project_id == project, Task.status == "submitted", Task.disposition == "pending"))
    if pending:
        raise HTTPException(409, "请先处理异常答卷")
    items = db.get(QuestionBank, config.bank_id).items
    count = 0
    for participant in participants(db, project):
        if participant.review != "approved":
            continue
        subject = participant.subject_id
        tasks = list(db.scalars(select(Task).where(Task.project_id == project, Task.subject_id == subject,
            Task.status == "submitted", Task.disposition == "valid")))
        if not tasks:
            continue
        existing = db.get(Score, (project, subject))
        output = calculated(items, tasks, config.rules)
        if existing:
            existing.result, existing.calculated_at = output, timestamp()
        else:
            db.add(Score(project_id=project, subject_id=subject, result=output))
        count += 1
    audit(db, actor.id, "执行计分", project, str(count))
    db.commit()
    return {"calculated": count}

@router.get("/projects/{project}/scores")
def scores(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    return [{"subject_id": score.subject_id, "subject": db.get(User, score.subject_id).name, **score.result}
        for score in db.scalars(select(Score).where(Score.project_id == project))]

def report_view(db, row):
    person = db.get(User, row.subject_id)
    project = db.get(Project, row.project_id)
    job = db.get(Delivery, f"report:{row.id}")
    participant = db.get(Participant, (row.project_id, row.subject_id))
    return {"id": row.id, "project_id": row.project_id, "project": project.name, "subject_id": row.subject_id,
        "subject": person.name, "department": person.department, "version": row.version,
        "status": row.status, "source": row.source, "content": row.content, "score": row.score,
        "confirmed_at": row.confirmed_at, "published_at": row.published_at, "notification_status": job.status if job else None,
        "manual_only": participant.manual_only if participant else False}

def can_read(db, row, actor):
    return is_staff(actor) or (row.status == "published" and (actor.id == row.subject_id or manages(db, actor, row.subject_id)))

@router.get("/reports")
def reports(project: str | None = None, db: Session = Depends(database), actor: User = Depends(current_user)):
    query = select(Report).order_by(Report.version.desc(), Report.id)
    if project:
        query = query.where(Report.project_id == project)
    if not is_staff(actor):
        query = query.where(Report.status == "published")
    return [report_view(db, row) for row in db.scalars(query) if can_read(db, row, actor)]

@router.get("/reports/{report}")
def report_detail(report: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Report, report)
    if not can_read(db, row, actor):
        raise HTTPException(404, "报告未开放或不存在")
    audit(db, actor.id, "查看报告", report)
    db.commit()
    return report_view(db, row)

@router.post("/projects/{project}/reports/{subject}", status_code=201)
def generate_report(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(staff)):
    score = get_or_404(db, Score, (project, subject))
    snapshot = score.result
    db.rollback()
    content, source = write_report(snapshot)
    locked_project(db, project)
    rows = list(db.scalars(select(Report).where(Report.project_id == project, Report.subject_id == subject)
        .order_by(Report.version.desc())))
    if rows and rows[0].status not in {"published", "superseded"}:
        raise HTTPException(409, "已有未发送版本，请继续编辑当前报告")
    row = Report(project_id=project, subject_id=subject, version=(rows[0].version if rows else 0) + 1,
        score=snapshot, content=content.model_dump(), source=source)
    db.add(row)
    db.flush()
    audit(db, actor.id, "生成个人报告", row.id, source)
    db.commit()
    return report_view(db, row)

@router.put("/reports/{report}")
def edit_report(report: str, content: ReportText, db: Session = Depends(database), actor: User = Depends(staff)):
    row = get_or_404(db, Report, report)
    locked_project(db, row.project_id)
    if row.status in {"published", "superseded"}:
        raise HTTPException(409, "已发布版本保留，修改需生成新版本")
    row.content, row.status = content.model_dump(), "draft"
    row.confirmed_at, row.confirmed_by = None, None
    audit(db, actor.id, "修订报告", report)
    db.commit()
    return report_view(db, row)

@router.post("/reports/{report}/{action}")
def report_action(report: str, action: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = get_or_404(db, Report, report)
    locked_project(db, row.project_id)
    allowed = {"review": {"draft": "review"}, "approve": {"review": "customer"},
        "confirm": {"customer": "confirmed"}, "return": {"review": "draft", "customer": "draft", "confirmed": "draft"}}
    new = allowed.get(action, {}).get(row.status)
    if not new:
        raise HTTPException(409, "报告当前状态不允许此操作")
    row.status = new
    row.confirmed_by = actor.id if new == "confirmed" else None
    row.confirmed_at = timestamp() if new == "confirmed" else None
    audit(db, actor.id, "报告状态变更", report, action)
    db.commit()
    return report_view(db, row)

@router.post("/projects/{project}/send")
def send_reports(project: str, payload: BatchInput, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    outcomes = []
    for id in dict.fromkeys(payload.report_ids):
        row = db.get(Report, id)
        status = release(db, config, row, actor.id, "manual") if row and row.project_id == project else "unknown"
        outcomes.append({"id": id, "status": status})
    db.commit()
    return outcomes

@router.post("/reports/{report}/record-download")
def download_report(report: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    item = get_or_404(db, Report, report)
    if not can_read(db, item, actor):
        raise HTTPException(404, "报告未开放或不存在")
    audit(db, actor.id, "下载报告", report)
    db.commit()
    return {"ok": True}

def safe_csv(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text

@router.get("/projects/{project}/answers.csv")
def export_answers(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    get_or_404(db, Project, project)
    output = StringIO()
    writer = csv.writer(output)
    writer.writerow(["答卷编号", "被评人", "关系", "题目", "答案", "有效状态"])
    for row in db.scalars(select(Task).where(Task.project_id == project, Task.status == "submitted")):
        for key, value in row.answers.items():
            writer.writerow([safe_csv(v) for v in (row.id, row.subject_id, row.relation, key, "" if value is None else value, row.disposition)])
    audit(db, actor.id, "导出匿名答卷", project)
    db.commit()
    return Response("\ufeff" + output.getvalue(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=answers.csv"})
