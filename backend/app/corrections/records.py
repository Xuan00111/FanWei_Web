"""Restricted correction journal. Do not put answer text into general-purpose audit logs."""
from fastapi import HTTPException
from sqlalchemy import ForeignKey, JSON, select, update
from sqlalchemy.orm import Mapped, mapped_column

from app.core.common import audit, locked_project
from app.core.db import Base, timestamp
from app.core.models import Project, User
from app.core.receipts import Operation


class CorrectionLog(Base):
    __tablename__ = "admin_corrections"
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    subject_id: Mapped[str | None]
    task_id: Mapped[str | None] = mapped_column(index=True)
    actor: Mapped[str] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str]
    reason: Mapped[str]
    before: Mapped[dict] = mapped_column(JSON)
    after: Mapped[dict] = mapped_column(JSON)
    reports: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=timestamp)


def begin(db, project, actor, key, action, target, payload):
    if db.get_bind().dialect.name == "sqlite":
        # SQLite ignores FOR UPDATE. Acquire the writer slot before comparing versions.
        db.execute(update(Project).where(Project.id == project).values(name=Project.name))
    row = locked_project(db, project)
    operation = Operation(db, actor, key, "admin", action, project, target,
                          payload.model_dump(mode="json", exclude_unset=True))
    return row, operation


def check_version(expected, current):
    if expected != current:
        raise HTTPException(409, "项目、答卷或成绩已变更，请重新读取后核对")


def record(db, actor, project, action, reason, before, after, reports, *, subject=None, task=None):
    if before == after and not reports:
        raise HTTPException(422, "没有需要保存的修改")
    entry = CorrectionLog(project_id=project.id, actor=actor.id, action=action, reason=reason,
                          subject_id=subject, task_id=task, before=before, after=after, reports=reports)
    db.add(entry)
    db.flush()
    audit(db, actor.id, action, project.id, f"更正记录 {entry.id}，同步报告 {len(reports)} 份")
    return {"id": entry.id, "synced": len(reports), "updated_at": entry.created_at}


def history(db, project, subject=None):
    query = select(CorrectionLog.id, CorrectionLog.action, CorrectionLog.actor, CorrectionLog.created_at,
                   CorrectionLog.subject_id, CorrectionLog.task_id, CorrectionLog.reason,
                   User.name.label("actor_name")).join(User, User.id == CorrectionLog.actor).where(
                       CorrectionLog.project_id == project)
    if subject:
        query = query.where(CorrectionLog.subject_id == subject)
    return [dict(row) for row in db.execute(query.order_by(CorrectionLog.id.desc()).limit(100)).mappings()]
