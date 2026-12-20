"""Explicit two-step reader planning for confirmed reports.

Only create pending grants. Opening the report and notifying readers continue
to use the existing manual or timed release flow.
"""
from hashlib import sha256
import json
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import ForeignKey, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.reports import grants
from app.platform.auth import staff
from app.core.common import locked_project, project_staff
from app.core.db import Base, database, identifier, timestamp
from app.platform.directory import DirectoryVersion
from app.core.models import Participant, ProjectOfficer, Report, User
from app.reports.reader_rules import effective, resolve
from app.core.schemas import to_timestamp

router = APIRouter(prefix="/projects/{project}/reader-plans", tags=["report grants"])


class ReaderPlan(Base):
    __tablename__ = "report_reader_plans"
    report_id: Mapped[str] = mapped_column(ForeignKey("reports.id"), primary_key=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    token: Mapped[str] = mapped_column(default=identifier)
    officer: Mapped[str]
    due_at: Mapped[str] = mapped_column(index=True)
    snapshot: Mapped[str]
    status: Mapped[str]
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    report_ids: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(min_length=1, max_length=250)


class Checked(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=64)
    snapshot: str = Field(pattern=r"^[a-f0-9]{64}$")


class Approval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Checked] = Field(min_length=1, max_length=250)
    at: AwareDatetime | None = None


def inspect_report(db, config, rid, actor, executing=False):
    row = db.get(Report, rid)
    if not row or row.project_id != config.id:
        return {"id": rid, "issues": ["项目中无此报告"]}
    result = {"id": rid, "subject": db.get(User, row.subject_id).name, "subject_id": row.subject_id,
              "version": row.version, "readers": [], "issues": []}
    errors = result["issues"]
    rule = effective(db, row)
    if not rule:
        errors.append("未设读者预设，请逐份办理")
    if row.status != "confirmed" or not (row.confirmed_by and row.confirmed_at):
        errors.append("仅可办理尚未开放的已确认报告")
    person = db.get(Participant, (config.id, row.subject_id))
    if not person or person.manual_only:
        errors.append("请逐份处理手动例外")
    if grants.revision(db, row) or grants.entries(db, row):
        errors.append("已有授权或撤权记录，请逐份处理")
    plan = db.get(ReaderPlan, rid)
    if not executing and plan and plan.status == "scheduled":
        errors.append("已有待执行的定时授权")
    if not project_staff(db, actor, config.id):
        errors.append("经办人已变更")
    if errors:
        return result
    readers, issues = resolve(db, row)
    result["readers"] = list(readers.values())
    if issues or not readers:
        errors.extend(issues or ["没有符合条件的读者"])
        return result
    directory = db.get(DirectoryVersion, 1)
    officer = db.get(ProjectOfficer, (config.id, actor.id))
    fields = [config.id, rid, row.subject_id, row.version, row.revision, row.confirmed_at, row.confirmed_by,
              actor.id, officer.granted_at, directory.revision if directory else None, rule, readers,
              config.open_at, config.send_mode]
    result["snapshot"] = sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()
    result["mode"], result["open_at"] = config.send_mode, config.open_at
    return result


def apply_pending(db, row, checked, uid):
    grants.advance(db, row, 0)
    for person in checked["readers"]:
        db.add(grants.Grant(report_id=row.id, recipient_id=person["id"], recipient_type=person["type"],
                            granted_by=uid, granted_at=timestamp(), status="pending"))
        grants.log(db, uid, row, "按预设新增拟授权", person["id"])
    db.flush()


@router.post("/preview")
def preview(project: str, body: Selection, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    return [inspect_report(db, config, rid, actor) for rid in dict.fromkeys(body.report_ids)]


@router.post("")
def approve(project: str, body: Approval, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    due = to_timestamp(body.at)
    if due and due <= timestamp():
        raise HTTPException(422, "定时授权须选择未来时间")
    if len({item.id for item in body.items}) != len(body.items):
        raise HTTPException(422, "报告不能重复选择")
    results = []
    for item in body.items:
        checked = inspect_report(db, config, item.id, actor)
        if checked.get("snapshot") != item.snapshot:
            results.append({"id": item.id, "status": "stale", "issues": checked["issues"] or ["预览后信息已变化"]})
            continue
        row = db.get(Report, item.id)
        if due:
            db.merge(ReaderPlan(report_id=item.id, project_id=project, token=identifier(), officer=actor.id,
                                due_at=due, snapshot=item.snapshot, status="scheduled"))
            grants.log(db, actor.id, row, "登记定时拟授权", result=due)
        else:
            apply_pending(db, row, checked, actor.id)
        results.append({"id": item.id, "status": "scheduled" if due else "pending"})
    db.commit()
    return results


@router.get("")
def plans(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    items = db.execute(select(ReaderPlan, Report, User).join(Report, Report.id == ReaderPlan.report_id)
        .join(User, User.id == Report.subject_id).where(ReaderPlan.project_id == project)
        .order_by(ReaderPlan.due_at)).all()
    return [{"id": task.report_id, "subject": person.name, "version": row.version, "subject_id": person.id,
             "token": task.token, "at": task.due_at, "status": task.status} for task, row, person in items]


@router.post("/{token}/cancel")
def cancel(project: str, token: str, db: Session = Depends(database), actor: User = Depends(staff)):
    locked_project(db, project)
    task = db.scalar(select(ReaderPlan).where(ReaderPlan.project_id == project, ReaderPlan.token == token))
    if not task or task.status != "scheduled":
        raise HTTPException(409, "计划已变更，请刷新后核对")
    task.status = "cancelled"
    grants.log(db, actor.id, db.get(Report, task.report_id), "取消定时拟授权")
    db.commit()
    return {"status": task.status}


def invalidate_officers(db, user_ids, project=None):
    if not user_ids:
        return
    query = select(ReaderPlan).where(ReaderPlan.officer.in_(user_ids), ReaderPlan.status == "scheduled")
    if project is not None:
        query = query.where(ReaderPlan.project_id == project)
    for task in db.scalars(query.with_for_update()):
        task.status = "stale"
        grants.log(db, "system", db.get(Report, task.report_id), "经办权限变更，定时拟授权失效", result=task.officer)


def due_projects(db):
    return set(db.scalars(select(ReaderPlan.project_id).where(
        ReaderPlan.status == "scheduled", ReaderPlan.due_at <= timestamp())))


def process_due(db, config):
    """Runs inside the delivery worker's project lock. Stale plans need a new human decision."""
    jobs = list(db.scalars(select(ReaderPlan).where(
        ReaderPlan.project_id == config.id, ReaderPlan.status == "scheduled", ReaderPlan.due_at <= timestamp()
    ).with_for_update()))
    for task in jobs:
        row = db.get(Report, task.report_id)
        actor = db.get(User, task.officer)
        check = inspect_report(db, config, row.id, actor, executing=True) if actor else {}
        if check.get("snapshot") != task.snapshot:
            task.status = "stale"
            grants.log(db, "system", row, "定时拟授权已失效", result="stale")
        else:
            apply_pending(db, row, check, actor.id)
            task.status = "applied"
            grants.log(db, "system", row, "定时拟授权已执行", result=actor.id)
    db.flush()
