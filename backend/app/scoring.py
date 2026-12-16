"""Project scoring, following the vendor's ScoreRule.item and ScoreRule.total."""
import csv
from io import StringIO
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from statistics import mean

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import staff
from .common import audit, get_or_404, locked_project, participants
from .db import database, timestamp
from .assessment_workflow import issue_tasks
from .models import Project, QuestionBank, Score, Task, User
from .schemas import DEFAULT_WEIGHTS, ScoreWeights

router = APIRouter(tags=["scoring"])


def rounded(value, digits=2):
    return float(Decimal(str(value)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def average(values):
    present = [v for v in values if v is not None]
    return rounded(mean(present)) if present else None


def calculated(items, tasks, config):
    weights = config.get("weights") or DEFAULT_WEIGHTS
    # Historical rows remain frozen until a user explicitly requests recomputation.
    if "self" not in weights:
        weights = DEFAULT_WEIGHTS
    by_item = defaultdict(lambda: defaultdict(list))
    for task in tasks:
        for key, value in task.answers.items():
            if type(value) is int:
                by_item[key][task.relation].append(value)

    dimensions = defaultdict(list)
    totals = {}
    others = ("up", "peer", "down")
    for item in items:
        if item["kind"] != "scale":
            continue
        key = item["id"]
        groups = by_item[key]
        enough = sum(len(groups[g]) for g in others) >= config["min_other_raters"]
        visible = {g: mean(groups[g]) if enough and len(groups[g]) >= config["group_min"].get(g, 1)
                   else None for g in others}
        values = {**visible, "self": average(groups["self"])}
        available = [g for g, v in values.items() if v is not None and weights[g]]
        divisor = sum(weights[g] for g in available)
        totals[key] = (rounded(sum(values[g] * weights[g] for g in available) / divisor)
                       if divisor else None)
        dimensions[item["dimension"]].append({**values, "other": average(visible.values()), "weighted": totals[key]})

    result = {}
    for dim, rows in dimensions.items():
        scores = {k: average(row[k] for row in rows) for k in (*others, "other", "self", "weighted")}
        result[dim] = {k: scores[k] for k in ("other", "self", "weighted")}
        result[dim]["groups"] = {g: scores[g] for g in others}
    return {"overall": average(totals.values()), "items": totals, "dimensions": result,
            "other_overall": average(r["other"] for rows in dimensions.values() for r in rows),
            "valid_count": len(tasks), "weights": weights}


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
        issue_tasks(db, row, [answer])
    else:
        answer.disposition = decision
    audit(db, actor.id, "处置异常答卷", task, decision)
    db.commit()
    return {"status": answer.disposition, "attempt": answer.attempt}

@router.post("/projects/{project}/score")
def calculate(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    if config.status != "closed":
        raise HTTPException(409, "须先关闭问卷回收")
    pending = db.scalar(select(func.count()).select_from(Task).where(
        Task.project_id == project, Task.status == "submitted", Task.disposition == "pending"))
    if pending:
        raise HTTPException(409, "请先处理异常答卷")
    count = refresh_scores(db, config)
    audit(db, actor.id, "执行计分", project, str(count))
    db.commit()
    return {"calculated": count}


@router.put("/projects/{project}/weights")
def update_weights(project: str, payload: ScoreWeights, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    config.rules = {**config.rules, "weights": payload.weights}
    count = 0
    if db.scalar(select(Score).where(Score.project_id == project).limit(1)):
        count = refresh_scores(db, config)
    audit(db, actor.id, "调整计分权重", project, str(payload.weights))
    db.commit()
    return {"weights": payload.weights, "calculated": count}


def refresh_scores(db: Session, config: Project):
    project = config.id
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
    return count

@router.get("/projects/{project}/scores")
def scores(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    return [{"subject_id": score.subject_id, "subject": db.get(User, score.subject_id).name, **score.result}
        for score in db.scalars(select(Score).where(Score.project_id == project))]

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
