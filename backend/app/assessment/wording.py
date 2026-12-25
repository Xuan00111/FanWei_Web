"""Question wording is scoped to a project or one rater's task, never to a shared bank."""
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class ProjectWording(Base):
    __tablename__ = "project_question_wording"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    prompts: Mapped[dict] = mapped_column(JSON)


class TaskWording(Base):
    __tablename__ = "task_question_wording"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    rater_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    prompts: Mapped[dict] = mapped_column(JSON)


def project_prompts(db, project_id):
    row = db.get(ProjectWording, project_id)
    return row.prompts if row else {}


def task_prompts(db, task):
    row = db.get(TaskWording, task.id)
    return row.prompts if row and row.rater_id == task.rater_id else {}


def project_items(items, prompts):
    return [{**item, "prompt": prompts[item["id"]], "role_prompts": {}} if item["id"] in prompts
            else item for item in items]


def wording_for(db, task, items):
    prompts = {**project_prompts(db, task.project_id), **task_prompts(db, task)}
    return [{**q, "prompt": prompts.get(q["id"], q.get("role_prompts", {}).get(task.relation, q["prompt"]))}
            for q in items]


def custom_prompts(db, projects):
    from app.core.models import Task
    return dict(db.execute(select(Task.id, TaskWording.prompts)
                           .join(TaskWording, TaskWording.task_id == Task.id)
                           .where(Task.project_id.in_(projects), Task.rater_id == TaskWording.rater_id)).all())
