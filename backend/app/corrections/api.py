"""Admin-only cross-project editing. Regular project roles remain officer-scoped."""
from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.core.common import audit, get_or_404
from app.core.db import database
from app.core.models import Participant, Project, User
from app.core.receipts import RetryKey
from app.corrections.projects import project_view, settings, update_project, version
from app.corrections.records import begin, check_version, history, record
from app.corrections.results import PersonResult
from app.corrections.schemas import ProjectEdit, ScoreEdit, TaskEdit
from app.corrections.tasks import TaskForm
from app.platform.auth import admin


def private(response: Response):
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/admin/projects", tags=["超级管理员更正"], dependencies=[Depends(admin), Depends(private)])


@router.get("/{project}")
def detail(project: str, db: Session = Depends(database)):
    return project_view(db, get_or_404(db, Project, project))


@router.put("/{project}")
def edit_project(project: str, payload: ProjectEdit, key: RetryKey = None,
                 db: Session = Depends(database), actor: User = Depends(admin)):
    row, op = begin(db, project, actor, key, "project", project, payload)
    if op.previous is not None:
        return op.previous
    before = settings(db, row)
    check_version(payload.version, version(row, before))
    return op.commit(update_project(db, row, actor, payload, before))


@router.get("/{project}/history")
def journal(project: str, subject: str | None = None, db: Session = Depends(database)):
    get_or_404(db, Project, project)
    if subject:
        get_or_404(db, Participant, (project, subject))
    return history(db, project, subject)


@router.get("/{project}/tasks/{task}")
def task_detail(project: str, task: str, db: Session = Depends(database), actor: User = Depends(admin)):
    result = TaskForm(db, get_or_404(db, Project, project), task).view()
    audit(db, actor.id, "查看个人问卷", task, f"第 {result['attempt']} 轮")
    db.commit()
    return result


@router.put("/{project}/tasks/{task}")
def edit_task(project: str, task: str, payload: TaskEdit, key: RetryKey = None,
              db: Session = Depends(database), actor: User = Depends(admin)):
    row, op = begin(db, project, actor, key, "task", task, payload)
    if op.previous is not None:
        return op.previous
    return op.commit(TaskForm(db, row, task).update(actor, payload))


@router.get("/{project}/people/{subject}")
def detail_scores(project: str, subject: str, db: Session = Depends(database)):
    row = get_or_404(db, Project, project)
    get_or_404(db, Participant, (project, subject))
    return PersonResult(db, row, subject).view()


@router.put("/{project}/people/{subject}/scores")
def edit_scores(project: str, subject: str, payload: ScoreEdit, key: RetryKey = None,
                db: Session = Depends(database), actor: User = Depends(admin)):
    row, op = begin(db, project, actor, key, "scores", subject, payload)
    if op.previous is not None:
        return op.previous
    get_or_404(db, Participant, (project, subject))
    person = PersonResult(db, row, subject)
    check_version(payload.version, person.version())
    before = person.snapshot()
    reports = person.apply(actor, values=payload.values.entries(), feedback=payload.feedback)
    result = record(db, actor, row, "更正个人评分", payload.reason, before, person.snapshot(), reports, subject=subject)
    return op.commit({**result, "overall": person.effective.get("overall"),
                      "other_overall": person.effective.get("other_overall")})
