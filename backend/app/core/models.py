from sqlalchemy import ForeignKey, JSON, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.core.db import Base, identifier, timestamp

class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str]
    department: Mapped[str]
    role: Mapped[str] = mapped_column(default="employee")
    manager_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    active: Mapped[bool] = mapped_column(default=True)

class EmployeeProfile(Base):
    __tablename__ = "employee_profiles"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    employee_no: Mapped[str | None] = mapped_column(String(64), unique=True)
    level: Mapped[str | None] = mapped_column(String(64))


class Login(Base):
    __tablename__ = "logins"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[str]

class QuestionBank(Base):
    __tablename__ = "question_banks"
    __table_args__ = (UniqueConstraint("name", "version"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=identifier)
    name: Mapped[str]
    version: Mapped[int]
    items: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=timestamp)

class Project(Base):
    __tablename__ = "projects"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=identifier)
    name: Mapped[str]
    bank_id: Mapped[str] = mapped_column(ForeignKey("question_banks.id"))
    status: Mapped[str] = mapped_column(default="draft")
    start_at: Mapped[str | None]
    end_at: Mapped[str | None]
    open_at: Mapped[str | None]
    send_mode: Mapped[str] = mapped_column(default="manual")
    rules: Mapped[dict] = mapped_column(JSON)
    notice_templates: Mapped[dict] = mapped_column(JSON, default=dict)

class ProjectOfficer(Base):
    __tablename__ = "project_officers"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    granted_by: Mapped[str]
    granted_at: Mapped[str] = mapped_column(default=timestamp)


class Participant(Base):
    __tablename__ = "participants"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    review: Mapped[str] = mapped_column(default="draft")
    manual_only: Mapped[bool] = mapped_column(default=False)

class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (UniqueConstraint("project_id", "subject_id", "rater_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=identifier)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    rater_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    relation: Mapped[str]
    status: Mapped[str] = mapped_column(default="pending")
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    started_at: Mapped[str | None]
    submitted_at: Mapped[str | None]
    attempt: Mapped[int] = mapped_column(default=1)
    flags: Mapped[list] = mapped_column(JSON, default=list)
    disposition: Mapped[str] = mapped_column(default="pending")
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}

class Score(Base):
    __tablename__ = "scores"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    result: Mapped[dict] = mapped_column(JSON)
    calculated_at: Mapped[str] = mapped_column(default=timestamp)

class Report(Base):
    __tablename__ = "reports"
    __table_args__ = (UniqueConstraint("project_id", "subject_id", "version"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=identifier)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    version: Mapped[int]
    status: Mapped[str] = mapped_column(default="draft")
    source: Mapped[str]
    content: Mapped[dict] = mapped_column(JSON)
    score: Mapped[dict] = mapped_column(JSON)
    confirmed_by: Mapped[str | None]
    confirmed_at: Mapped[str | None]
    published_at: Mapped[str | None]
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}

class Delivery(Base):
    __tablename__ = "deliveries"
    id: Mapped[str] = mapped_column(String(180), primary_key=True)
    kind: Mapped[str]
    recipient_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    payload: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(default="queued", index=True)
    attempts: Mapped[int] = mapped_column(default=0)
    error: Mapped[str | None]
    lease_until: Mapped[str | None]
    created_at: Mapped[str] = mapped_column(default=timestamp)
    sent_at: Mapped[str | None]

class Audit(Base):
    __tablename__ = "audit"
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    actor: Mapped[str]
    action: Mapped[str]
    reference: Mapped[str]
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[str] = mapped_column(default=timestamp)

class AnswerArchive(Base):
    __tablename__ = "answer_archive"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), primary_key=True)
    attempt: Mapped[int] = mapped_column(primary_key=True)
    answers: Mapped[dict] = mapped_column(JSON)
    flags: Mapped[list] = mapped_column(JSON)
    archived_at: Mapped[str] = mapped_column(default=timestamp)
