"""Assessment-owned metadata, staffing rules and task issuance."""

from collections import Counter

from sqlalchemy import ForeignKey, ForeignKeyConstraint, JSON, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base, identifier, timestamp
from .delivery import enqueue
from .integrations import link_to
from .models import Project, Task, User

GROUPS = ("up", "peer", "down", "self")

class CompetencyModel(Base):
    __tablename__ = "assessment_competency_models"
    __table_args__ = (UniqueConstraint("name", "version"),)
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    name: Mapped[str]
    version: Mapped[int]
    items: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=timestamp)

class ProjectSetup(Base):
    __tablename__ = "assessment_project_setup"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    purpose: Mapped[str]
    automatic_relationships: Mapped[bool]

class ReplacedAttempt(Base):
    """Keep the void attempt separate from C's same-rater resend archive."""
    __tablename__ = "assessment_replaced_attempts"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), primary_key=True)
    attempt: Mapped[int] = mapped_column(primary_key=True)
    previous_rater: Mapped[str] = mapped_column(ForeignKey("users.id"))
    replacement: Mapped[str] = mapped_column(ForeignKey("users.id"))
    snapshot: Mapped[dict] = mapped_column(JSON)
    archived_at: Mapped[str] = mapped_column(default=timestamp)

class ReminderSchedule(Base):
    __tablename__ = "assessment_reminder_schedule"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    days_before: Mapped[list[int]] = mapped_column(JSON)

class QuestionBankSettings(Base):
    __tablename__ = "assessment_bank_settings"
    bank_id: Mapped[str] = mapped_column(ForeignKey("question_banks.id"), primary_key=True)
    unified: Mapped[bool]

class RelationshipException(Base):
    __tablename__ = "assessment_relationship_exceptions"
    __table_args__ = (ForeignKeyConstraint(
        ["project_id", "subject_id"], ["participants.project_id", "participants.subject_id"]),)
    project_id: Mapped[str] = mapped_column(primary_key=True)
    subject_id: Mapped[str] = mapped_column(primary_key=True)
    reason: Mapped[str]
    state: Mapped[str] = mapped_column(default="pending")

def rule_summary(project: Project, assignments):
    counts = Counter(a.relation for a in assignments)
    configured = project.rules["relation_min"]
    groups = {group: {"selected": counts[group], "required": 1 if group == "self" else configured.get(group, 0)}
        for group in GROUPS}
    lacking = {group: value["required"] - value["selected"] for group, value in groups.items()
        if value["required"] > value["selected"]}
    other_needed = max(0, project.rules["min_other_raters"] - sum(counts[group] for group in GROUPS if group != "self"))
    return {"groups": groups, "shortages": lacking, "other_needed": other_needed,
        "min_other": project.rules["min_other_raters"]}

def direct_manager(db, subject_id):
    subject = db.get(User, subject_id)
    manager = db.get(User, subject.manager_id) if subject and subject.manager_id else None
    return manager if manager and manager.active else None

def issue_tasks(db, project: Project, tasks: list[Task]):
    for task in tasks:
        enqueue(db, f"task:{task.id}:{task.attempt}", "task_create", task.rater_id, {
            "task_id": task.id, "project_id": project.id, "attempt": task.attempt,
            "message": project.notice_templates.get("task", ""), "url": link_to("survey", task.id),
        })

def notify_assignment(db, project: Project, subject_id: str, manager: User, key: str, message: str):
    enqueue(db, key, "relation_assignment", manager.id, {
        "project_id": project.id, "subject_id": subject_id, "message": message,
        "url": link_to("todo", subject_id, project=project.id),
    })
