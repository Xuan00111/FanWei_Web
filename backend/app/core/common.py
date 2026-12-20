from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.models import Audit, Participant, Project, ProjectOfficer, User

def get_or_404(db: Session, cls, key):
    instance = db.get(cls, key)
    if instance is None:
        raise HTTPException(404, "记录不存在")
    return instance

def audit(db: Session, actor: str, action: str, reference: str, detail: str = ""):
    db.add(Audit(actor=actor, action=action, reference=reference, detail=detail))

def is_staff(user: User) -> bool:
    return user.role in {"hr", "admin"}

def managed_projects(user):
    return select(ProjectOfficer.project_id).where(ProjectOfficer.user_id == user.id)


def project_staff(db, user, project):
    return bool(is_staff(user) and user.active and db.get(ProjectOfficer, (project, user.id)))


def require_project_staff(db, user, project):
    if not project_staff(db, user, project):
        audit(db, user.id, "拒绝未分配项目操作", project)
        db.commit()
        raise HTTPException(404, "项目不存在或未分配给当前账号")


def reviewers(db, project):
    return db.scalars(select(User.id).join(ProjectOfficer, ProjectOfficer.user_id == User.id)
                      .where(ProjectOfficer.project_id == project, User.role == "hr", User.active.is_(True)))


def manages(db: Session, user: User, subject: str) -> bool:
    if is_staff(user):
        return True
    if user.role != "manager":
        return False
    person, seen = db.get(User, subject), set()
    while person and person.manager_id and person.id not in seen:
        if person.manager_id == user.id:
            return True
        seen.add(person.id)
        person = db.get(User, person.manager_id)
    return False

def participants(db: Session, project: str):
    return db.scalars(select(Participant).where(Participant.project_id == project)).all()

def locked_project(db: Session, project: str) -> Project:
    project_row = db.scalar(select(Project).where(Project.id == project).with_for_update())
    if project_row is None:
        raise HTTPException(404, "项目不存在")
    return project_row
