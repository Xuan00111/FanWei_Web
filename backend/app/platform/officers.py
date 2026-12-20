"""An operator role alone never confers access to project data."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.auth import admin
from app.core.common import audit, locked_project
from app.core.db import database
from app.reports.reader_plans import invalidate_officers
from app.core.models import Project, ProjectOfficer, User

router = APIRouter(tags=["project scope"])


class Handover(BaseModel):
    previous: list[str] = Field(max_length=500)
    people: list[str] = Field(min_length=1, max_length=500)


@router.get("/project-officers")
def scope_list(db: Session = Depends(database), _: User = Depends(admin)):
    # Only names and assignments are needed for handover, never answers or reports.
    by_project = {}
    for row in db.scalars(select(ProjectOfficer).order_by(ProjectOfficer.user_id)):
        by_project.setdefault(row.project_id, []).append(row.user_id)
    projects = [{"id": p.id, "name": p.name, "people": by_project.get(p.id, [])}
                for p in db.scalars(select(Project).order_by(Project.name, Project.id))]
    people = [{"id": u.id, "name": u.name, "department": u.department}
              for u in db.scalars(select(User).where(User.active.is_(True), User.role == "hr").order_by(User.name))]
    return {"projects": projects, "people": people}


@router.put("/project-officers/{project}")
def handover(project: str, payload: Handover, db: Session = Depends(database), actor: User = Depends(admin)):
    locked_project(db, project)
    rows = {r.user_id: r for r in db.scalars(select(ProjectOfficer).where(ProjectOfficer.project_id == project))}
    if sorted(payload.previous) != sorted(rows):
        raise HTTPException(409, "经办人已变化，请刷新后核对")
    wanted = set(payload.people)
    permitted = set(db.scalars(select(User.id).where(User.id.in_(wanted), User.role == "hr",
                                                    User.active.is_(True)).with_for_update()))
    if wanted != permitted or len(wanted) != len(payload.people):
        raise HTTPException(422, "项目须分配给在职测评管理员，不能重复选择")
    invalidate_officers(db, rows.keys() - wanted, project)
    for uid in rows.keys() - wanted:
        db.delete(rows[uid])
    for uid in wanted - rows.keys():
        db.add(ProjectOfficer(project_id=project, user_id=uid, granted_by=actor.id))
    audit(db, actor.id, "交接项目经办人", project, f"原名单 {sorted(rows)}，新名单 {sorted(wanted)}")
    db.commit()
    return {"project": project, "people": sorted(wanted)}
