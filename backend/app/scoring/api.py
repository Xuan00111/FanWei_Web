"""Project scoring, following the vendor's ScoreRule.item and ScoreRule.total."""
import csv
from io import StringIO

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import Field
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.platform.auth import staff
from app.assessment.policy import central, expiry_map
from app.assessment.wording import custom_prompts, project_items, project_prompts
from app.core.common import audit, get_or_404, locked_project
from app.core.db import database
from app.core.receipts import Operation, RetryKey
from app.scoring.review import DecisionInput, SubmissionReview, decide_review, rework_mode
from app.scoring.rules import ReviewRuleUpdate, change_rules, check_review_items, review_config
from app.core.models import Project, QuestionBank, Score, Task, User
from app.core.schemas import ScoreWeights
from app.scoring.calculator import score_items
from app.scoring.runs import current_scores, refresh_scores, run_history, load_inputs, ScoreRun
from app.platform.workspace import Input, Note, Revision, latest

router = APIRouter(tags=["scoring"])


@router.get("/projects/{project}/review-rules")
def get_review_rules(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    return review_config(db, get_or_404(db, Project, project))


@router.put("/projects/{project}/review-rules")
def update_review_rules(project: str, payload: ReviewRuleUpdate, db: Session = Depends(database),
                        actor: User = Depends(staff)):
    row = locked_project(db, project)
    config = review_config(db, row)
    if not config["editable"] or config["version"] != payload.expected_version:
        raise HTTPException(409, "项目已发布或规则已更新，请刷新后查看")
    check_review_items(db.get(QuestionBank, row.bank_id).items, payload.blank_subjective_ids)
    rules = payload.model_dump(exclude={"expected_version"})
    for key in ("check_speed", "check_uniform", "check_missing"):
        if key not in payload.model_fields_set:
            rules[key] = config["rules"][key]
    if "flag_empty_feedback" not in payload.model_fields_set:
        rules["flag_empty_feedback"] = config["rules"]["flag_empty_feedback"]
    change_rules(db, row, actor, "review", config["rules"], rules)
    audit(db, actor.id, "保存复核规则", project)
    db.commit()
    return review_config(db, row)


@router.get("/projects/{project}/anomalies")
def anomalies(project: str, db: Session = Depends(database), _: User = Depends(staff), history: bool = False):
    from app.core.models import QuestionBank
    config = get_or_404(db, Project, project)
    bank = get_or_404(db, QuestionBank, config.bank_id)
    prompts = {item["id"]: item for item in project_items(bank.items, project_prompts(db, project))}
    personal = custom_prompts(db, [project])
    windows = expiry_map(db, config)
    rows = db.execute(select(Task, User.name, SubmissionReview).join(User, Task.subject_id == User.id)
        .outerjoin(SubmissionReview, and_(SubmissionReview.task_id == Task.id,
                                         SubmissionReview.attempt == Task.attempt))
        .where(Task.project_id == project, Task.status == "submitted").order_by(Task.submitted_at, Task.id))
    items = [{"id": t.id, "subject": name, "relation": t.relation, "bank_id": config.bank_id,
             **({"subject_id": t.subject_id, "submitted_at": t.submitted_at} if history else {}),
             "questions": {k: personal.get(t.id, {}).get(k) or prompts[k].get("role_prompts", {}).get(t.relation) or prompts[k]["prompt"]
                           for k in t.answers if k in prompts},
             "flags": t.flags, "disposition": t.disposition, "answers": t.answers, "attempt": t.attempt,
             "rework_mode": rework_mode(t.flags), "evidence": review.evidence if review else {},
             "end_at": max(config.end_at or "", windows.get(t.id, "")) or None,
             "decision_reason": review.reason if review else None,
             "resubmitted": bool(review and review.previous_attempt)}
            for t, name, review in rows if t.flags or t.disposition == "pending" or (review and review.previous_attempt)]
    if history:
        # Return review outcomes by round, never the evaluator's identity or earlier answers.
        by_id = {item["id"]: item for item in items}
        rounds = db.execute(select(SubmissionReview, Task, User.name)
            .join(Task, Task.id == SubmissionReview.task_id).join(User, User.id == Task.subject_id)
            .where(Task.project_id == project, SubmissionReview.rater_id == Task.rater_id,
                   SubmissionReview.disposition.in_(("returned", "excluded", "valid")),
                   SubmissionReview.decided_at.is_not(None))
            .order_by(SubmissionReview.attempt.desc()))
        for review, task, name in rounds:
            if task.id not in by_id and task.status == "pending" and review.disposition == "returned":
                item = {"id": task.id, "subject_id": task.subject_id, "subject": name, "relation": task.relation,
                        "attempt": review.attempt, "submitted_at": review.submitted_at, "flags": review.flags,
                        "evidence": review.evidence, "disposition": "returned", "answers": {}, "questions": {}}
                by_id[task.id] = item
                items.append(item)
            if task.id in by_id:
                by_id[task.id].setdefault("history", []).append({
                    "attempt": review.attempt, "decision": review.disposition,
                    "reason": review.reason, "time": review.decided_at})
    return items


class AppealNote(Input):
    attempt: int = Field(ge=1)
    text: Note


@router.get("/projects/{project}/appeal-notes")
def appeal_notes(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    rows = db.scalars(select(Revision).where(Revision.name == "appeal:" + project)
                      .order_by(Revision.version.desc()))
    return [{**row.data, "actor": row.actor, "created_at": row.created_at} for row in rows]


@router.post("/projects/{project}/appeal-notes/{task}")
def add_appeal_note(project: str, task: str, payload: AppealNote, key: RetryKey = None,
                    db: Session = Depends(database), actor: User = Depends(staff)):
    locked_project(db, project)
    op = Operation(db, actor, key, "appeal_note", project, task, payload.model_dump())
    if op.previous is not None:
        return op.previous
    answer = get_or_404(db, Task, task)
    if answer.project_id != project:
        raise HTTPException(404, "该项目中没有此答卷")
    review = db.get(SubmissionReview, (task, payload.attempt))
    if (answer.status != "submitted" or answer.attempt != payload.attempt
            or not (answer.flags or answer.disposition == "pending" or (review and review.previous_attempt))):
        raise HTTPException(409, "请刷新后核对异常答卷及作答轮次")
    # Append a staff-only record. Never put appeal text in return reasons or audit exports.
    name = "appeal:" + project
    previous = latest(db, name)
    version = previous.version + 1 if previous else 1
    db.add(Revision(name=name, version=version, actor=actor.id, data={
        **payload.model_dump(), "task": task, "relation": answer.relation,
        "subject": get_or_404(db, User, answer.subject_id).name}))
    audit(db, actor.id, "登记申诉备注", task, f"第 {answer.attempt} 轮")
    return op.commit({"version": version})


@router.post("/projects/{project}/anomalies/{task}/{decision}")
def review_anomaly(project: str, task: str, decision: str, payload: DecisionInput | None = None,
                   attempt: int | None = Query(default=None, ge=1),
                   key: RetryKey = None,
                   db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    answer = get_or_404(db, Task, task)
    command = payload or DecisionInput()
    if attempt is not None:
        if command.attempt is not None and command.attempt != attempt:
            raise HTTPException(422, "请提供一致的轮次")
        command.attempt = attempt
    op = Operation(db, actor, key, "review_anomaly", project, task, decision, command.model_dump())
    if op.previous is not None:
        return op.previous
    result = decide_review(db, row, answer, actor, decision, command)
    audit(db, actor.id, "处置异常答卷", task, decision)
    return op.commit(result)


@router.post("/projects/{project}/score")
def calculate(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    count = refresh_scores(db, config, actor)
    audit(db, actor.id, "执行计分", project, str(count))
    db.commit()
    return {"calculated": count}


@router.put("/projects/{project}/weights")
def update_weights(project: str, payload: ScoreWeights, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    if central(config) and config.status != "draft":
        raise HTTPException(409, "统一发卷项目发布后锁定权重，请另建项目")
    if "weights" not in payload.model_fields_set:
        raise HTTPException(422, "请提供四组权重")
    change_rules(db, config, actor, "weights", {"weights": config.rules.get("weights")}, {"weights": payload.weights})
    count = 0
    if db.scalar(select(Score).where(Score.project_id == project).limit(1)):
        count = refresh_scores(db, config, actor)
    audit(db, actor.id, "调整计分权重", project, str(payload.weights))
    db.commit()
    return {"weights": payload.weights, "calculated": count}


@router.get("/projects/{project}/scores")
def scores(project: str, db: Session = Depends(database), _: User = Depends(staff), detail: str | None = None):
    row = get_or_404(db, Project, project)
    current = current_scores(db, row, detail)
    extra = {}
    if detail is not None and detail in current and current[detail][1]:
        bank, _, inputs = load_inputs(db, row, detail)
        data = inputs.get(detail)
        if not data or db.get(ScoreRun, current[detail][1]).input_version != data.version:
            raise HTTPException(409, "有效样本已变化，请刷新结果")
        breakdown = {}
        score_items(project_items(bank.items, project_prompts(db, project)), data.tasks, data.rules, breakdown)
        extra["item_groups"] = breakdown
    people = db.execute(select(User.id, User.name).where(User.id.in_(current.keys())).order_by(User.id))
    return [{"subject_id": uid, "subject": name, **current[uid][0], **extra} for uid, name in people]


@router.get("/projects/{project}/score-runs")
def score_runs(project: str, subject_id: str, db: Session = Depends(database), _: User = Depends(staff)):
    return run_history(db, get_or_404(db, Project, project), subject_id)


def safe_csv(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text

@router.get("/projects/{project}/answers.csv")
def export_answers(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    from app.reports.analysis import permissions
    if permissions(db, actor)["data"]["export_disabled"]:
        raise HTTPException(403, "当前账号不能导出测评数据")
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
