import csv
from io import StringIO

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .auth import current_user, staff
from .config import settings
from .common import audit, get_or_404, is_staff, locked_project, participants
from .db import database, timestamp, identifier
from .assessment_workflow import issue_tasks
from .delivery import release
from . import grants
from .integrations import write_report
from .models import Delivery, Participant, Project, QuestionBank, Report, Score, Task, User
from .receipts import Operation, RetryKey
from .schemas import BatchInput, ReportText, ScoreWeights
from .scoring import calculated

router = APIRouter(tags=["results"])

@router.get("/projects/{project}/anomalies")
def anomalies(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    return [{"id": t.id, "subject": db.get(User, t.subject_id).name, "relation": t.relation,
        "flags": t.flags, "disposition": t.disposition, "answers": t.answers, "attempt": t.attempt}
        for t in db.scalars(select(Task).where(Task.project_id == project, Task.status == "submitted")) if t.flags]

@router.post("/projects/{project}/anomalies/{task}/{decision}")
def review_anomaly(project: str, task: str, decision: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "review_anomaly", project, task, decision)
    if op.previous is not None:
        return op.previous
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
    return op.commit({"status": answer.disposition, "attempt": answer.attempt})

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

def report_view(db, row, actor):
    person = db.get(User, row.subject_id)
    project = db.get(Project, row.project_id)
    staff_view = is_staff(actor)
    audience = grants.entries(db, row) if staff_view else {}
    jobs = [db.get(Delivery, g.notification_id) for g in audience.values()
            if g.status == "active" and g.notification_id]
    states = {j.status for j in jobs if j}
    delivery_state = next((s for s in ("failed", "sending", "queued", "skipped", "simulated", "sent") if s in states), None)
    editable = staff_view and row.status not in {"published", "superseded"}
    participant = db.get(Participant, (row.project_id, row.subject_id))
    return {"id": row.id, "project_id": row.project_id, "project": project.name, "subject_id": row.subject_id,
        "subject": person.name, "department": person.department, "version": row.version, "revision": row.revision,
        "status": row.status, "source": row.source, "content": row.content, "score": row.score,
        "confirmed_at": row.confirmed_at, "published_at": row.published_at, "notification_status": delivery_state,
        "access": {"can_view": True, "can_download": False, "can_edit": editable,
                   "can_manage_grants": staff_view and row.status in {"confirmed", "published"}},
        **({"grant_revision": grants.revision(db, row),
            "recipient_count": sum(g.status != "revoked" for g in audience.values())} if staff_view else {}),
        "manual_only": participant.manual_only if participant else False}

@router.get("/reports")
def reports(project: str | None = None, db: Session = Depends(database), actor: User = Depends(current_user)):
    query = select(Report).order_by(Report.version.desc(), Report.id)
    if project:
        query = query.where(Report.project_id == project)
    if not is_staff(actor):
        query = query.where(Report.status == "published")
    return [report_view(db, row, actor) for row in db.scalars(query) if grants.can_read(db, row, actor)]

@router.get("/reports/{report}")
def report_detail(report: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = db.get(Report, report)
    if not row or not grants.can_read(db, row, actor):
        if row:
            grants.log(db, actor.id, row, "查看报告失败", result="denied")
            db.commit()
        raise HTTPException(404, "报告未开放或不存在")
    grants.log(db, actor.id, row, "查看报告")
    db.commit()
    return report_view(db, row, actor)

@router.post("/projects/{project}/reports/{subject}", status_code=201)
def generate_report(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(staff)):
    score = get_or_404(db, Score, (project, subject))
    snapshot = score.result
    if db.scalar(select(Report.id).where(Report.project_id == project, Report.subject_id == subject,
                                        Report.status.notin_(("published", "superseded")))):
        raise HTTPException(409, "已有未发送版本，请继续编辑当前报告")
    db.rollback()
    content, source = write_report(snapshot)
    locked_project(db, project)
    if get_or_404(db, Score, (project, subject)).result != snapshot:
        raise HTTPException(409, "生成期间计分结果已变化，请重新生成")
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
    return report_view(db, row, actor)

def editable_report(db, report, revision):
    row = get_or_404(db, Report, report)
    locked_project(db, row.project_id)
    db.refresh(row)
    if revision is None and not settings.demo:
        raise HTTPException(428, "请先读取最新报告并携带 revision")
    if revision is not None and revision != row.revision:
        raise HTTPException(409, "此报告已被更新，请重新读取后再操作")
    return row


@router.put("/reports/{report}")
def edit_report(report: str, content: ReportText, revision: int = Query(..., ge=1),
                db: Session = Depends(database), actor: User = Depends(staff)):
    row = editable_report(db, report, revision)
    if not all(getattr(content, key).strip() for key in ("summary", "strengths", "development", "actions")):
        raise HTTPException(422, "报告必填内容不能为空白")
    if row.status in {"published", "superseded"}:
        raise HTTPException(409, "已发布版本保留，修改需生成新版本")
    grants.clear_pending(db, row, actor.id)
    row.content, row.status = content.model_dump(), "draft"
    row.confirmed_at, row.confirmed_by = None, None
    audit(db, actor.id, "修订报告", report)
    db.commit()
    return report_view(db, row, actor)

@router.get("/reports/{report}/file")
@router.post("/reports/{report}/record-download")
def download_report(report: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    item = db.get(Report, report)
    allowed = item is not None and grants.can_read(db, item, actor)
    if item:
        grants.log(db, actor.id, item, "下载报告失败", result="denied")
        db.commit()
    if not allowed:
        raise HTTPException(404, "报告未开放或不存在")
    raise HTTPException(403, "report_download_denied")


@router.post("/reports/{report}/{action}")
def report_action(report: str, action: str, revision: int | None = Query(None, ge=1),
                  db: Session = Depends(database), actor: User = Depends(staff)):
    row = editable_report(db, report, revision)
    allowed = {"review": {"draft": "review"}, "approve": {"review": "customer"},
        "confirm": {"customer": "confirmed"}, "return": {"review": "draft", "customer": "draft", "confirmed": "draft"}}
    new = allowed.get(action, {}).get(row.status)
    if not new:
        raise HTTPException(409, "报告当前状态不允许此操作")
    if new == "draft":
        grants.clear_pending(db, row, actor.id)
    row.status = new
    row.confirmed_by = actor.id if new == "confirmed" else None
    row.confirmed_at = timestamp() if new == "confirmed" else None
    audit(db, actor.id, "报告状态变更", report, f"{action} · V{row.version} · revision={row.revision}")
    db.commit()
    return report_view(db, row, actor)

@router.post("/projects/{project}/send")
def send_reports(project: str, payload: BatchInput, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    op = Operation(db, actor, key, "send_reports", project, payload.model_dump())
    if op.previous is not None:
        return op.previous
    batch_id = identifier()
    outcomes = []
    for id in dict.fromkeys(payload.report_ids):
        row = db.get(Report, id)
        if not row or row.project_id != project:
            outcome = {"status": "unknown"}
        elif row.status == "confirmed" and payload.revisions.get(id) != row.revision:
            outcome = {"status": "revision_conflict"}
        else:
            outcome = release(db, config, row, actor.id, "manual", batch_id, payload.grant_revisions.get(id))
        if row and row.project_id == project and outcome["status"] not in {"queued", "already_sent"}:
            grants.log(db, actor.id, row, "报告开放失败", result=outcome["status"])
        outcomes.append({"id": id, **outcome})
    return op.commit(outcomes)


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
