from time import monotonic

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.common import project_staff
from app.platform.auth import current_user, staff
from app.core.config import settings
from app.core.common import audit, get_or_404, is_staff, locked_project
from app.core.db import database, timestamp, identifier
from app.platform.delivery import release
from app.reports import grants
from app.reports import templates
from app.platform.directory import DirectoryEntry, Publication, departments, directory_id
from app.platform.integrations import write_report
from app.core.models import Delivery, EmployeeProfile, Participant, Project, Report, User
from app.core.receipts import Operation, RetryKey
from app.core.schemas import BatchInput, ReportText
from app.scoring.runs import ReportSource, get_report_snapshot

router = APIRouter(tags=["results"])

def report_view(db, row, actor):
    person = db.get(User, row.subject_id)
    project = db.get(Project, row.project_id)
    staff_view = project_staff(db, actor, row.project_id)
    audience = grants.entries(db, row) if staff_view else {}
    jobs = [db.get(Delivery, g.notification_id) for g in audience.values()
            if g.status == "active" and g.notification_id]
    states = {j.status for j in jobs if j}
    delivery_state = next((s for s in ("failed", "sending", "queued", "skipped", "simulated", "accepted", "sent") if s in states), None)
    editable = staff_view and row.status not in {"published", "superseded"}
    participant = db.get(Participant, (row.project_id, row.subject_id))
    return {"id": row.id, "project_id": row.project_id, "project": project.name, "subject_id": row.subject_id,
        "subject": person.name, "department": person.department, "version": row.version, "revision": row.revision,
        "status": row.status, "source": row.source, "content": row.content, "score": row.score,
        "confirmed_at": row.confirmed_at, "published_at": row.published_at, "notification_status": delivery_state,
        "template": templates.public_style(db, row),
        "access": {"can_view": True, "can_download": False, "can_edit": editable,
                   "can_manage_delivery": staff_view, "can_manage_grants": staff_view and row.status in {"confirmed", "published"}},
        **({"grant_revision": grants.revision(db, row),
            "recipient_count": sum(g.status != "revoked" for g in audience.values())} if staff_view else {}),
        "manual_only": participant.manual_only if participant and staff_view else False}

def add_report_context(db, rows):
    """Attach only the org paths of reports already authorized for this reader."""
    if not rows:
        return
    tree = departments(db)
    pids = {r["project_id"] for r in rows}
    subjects = {r["subject_id"] for r in rows}
    snapshots = {p.project_id: p.roster for p in db.scalars(
        select(Publication).where(Publication.project_id.in_(pids)))}
    projects_by_id = {p.id: p for p in db.scalars(select(Project).where(Project.id.in_(pids)))}
    people = {u.id: (u, entry, profile) for u, entry, profile in db.execute(
        select(User, DirectoryEntry, EmployeeProfile).outerjoin(DirectoryEntry).outerjoin(EmployeeProfile)
        .where(User.id.in_(subjects)))}
    for r in rows:
        p = projects_by_id[r["project_id"]]
        u, entry, profile = people[r["subject_id"]]
        frozen = snapshots.get(p.id, {}).get(u.id, {})
        key = frozen.get("department_id") or directory_id(u, entry)
        path, seen = [], set()
        while key in tree and key not in seen:
            seen.add(key)
            path.append({"id": key, "name": tree[key]["name"]})
            key = tree[key].get("parent_id")
        if path:
            r["department"] = path[0]["name"]
        r.update(org_path=path[::-1], position=frozen.get("position", entry.position if entry else None),
                 level=profile.level if profile else None, bank_id=p.bank_id,
                 start_at=p.start_at, end_at=p.end_at, year=p.rules.get("year"))


@router.get("/reports")
def reports(project: str | None = None, db: Session = Depends(database), actor: User = Depends(current_user),
            context: bool = False):
    query = select(Report).order_by(Report.version.desc(), Report.id)
    if project:
        query = query.where(Report.project_id == project)
    if not is_staff(actor):
        query = query.where(Report.status == "published")
    rows = [report_view(db, row, actor) for row in db.scalars(query) if grants.can_read(db, row, actor)]
    if context:
        add_report_context(db, rows)
    return rows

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
def generate_report(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(staff),
                    template_only: bool = False):
    snapshot, run_id = get_report_snapshot(db, project, subject)
    if db.scalar(select(Report.id).where(Report.project_id == project, Report.subject_id == subject,
                                        Report.status.notin_(("published", "superseded")))):
        raise HTTPException(409, "已有未发送版本，请继续编辑当前报告")
    db.rollback()
    started = monotonic()
    try:
        content, source = write_report(snapshot, template_only=True) if template_only else write_report(snapshot)
    except Exception as error:
        db.add(templates.Generation(project=project, subject=subject, actor=actor.id, report=None,
            source="failed", section="all", elapsed_ms=int((monotonic()-started)*1000)))
        audit(db, actor.id, "报告生成失败", project, "正文生成失败，请核对成绩后重试")
        db.commit()
        if not template_only:
            # Existing callers handle provider errors using their original exception type.
            raise
        raise HTTPException(503, "正文生成失败，已有报告保持不变") from error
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
    templates.record(db, actor, row, source, started)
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
