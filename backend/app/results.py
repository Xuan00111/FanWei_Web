from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import current_user, staff
from .common import audit, get_or_404, is_staff, locked_project, manages
from .db import database, timestamp
from .delivery import release
from .integrations import write_report
from .models import Delivery, Participant, Project, Report, User
from .score_runs import ReportSource, get_report_snapshot
from .schemas import BatchInput, ReportText

router = APIRouter(tags=["results"])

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
    snapshot, run_id = get_report_snapshot(db, project, subject)
    if db.scalar(select(Report.id).where(Report.project_id == project, Report.subject_id == subject,
                                        Report.status.notin_(("published", "superseded")))):
        raise HTTPException(409, "已有未发送版本，请继续编辑当前报告")
    db.rollback()
    content, source = write_report(snapshot)
    locked_project(db, project)
    if get_report_snapshot(db, project, subject) != (snapshot, run_id):
        raise HTTPException(409, "生成期间成绩已更新，请重新生成报告")
    rows = list(db.scalars(select(Report).where(Report.project_id == project, Report.subject_id == subject)
        .order_by(Report.version.desc())))
    if rows and rows[0].status not in {"published", "superseded"}:
        raise HTTPException(409, "已有未发送版本，请继续编辑当前报告")
    row = Report(project_id=project, subject_id=subject, version=(rows[0].version if rows else 0) + 1,
        score=snapshot, content=content.model_dump(), source=source)
    db.add(row)
    db.flush()
    if run_id:
        db.add(ReportSource(report_id=row.id, run_id=run_id))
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
