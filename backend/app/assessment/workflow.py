"""Assessment-owned metadata, staffing rules and task issuance."""

from collections import Counter

from fastapi import HTTPException
from sqlalchemy import ForeignKey, ForeignKeyConstraint, JSON, UniqueConstraint, func, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, identifier, timestamp
from app.core.config import settings
from app.platform.delivery import enqueue
from app.platform.integrations import link_to
from app.platform.notice_text import notice_text, subject_fields
from app.core.models import AnswerArchive, Project, QuestionBank, Task, User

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

class ReturnScope(Base):
    """Optional review instructions for a specific archived submission, never a whole task."""
    __tablename__ = "assessment_return_scopes"
    __table_args__ = (ForeignKeyConstraint(["task_id", "attempt"],
        ["answer_archive.task_id", "answer_archive.attempt"]),)
    task_id: Mapped[str] = mapped_column(primary_key=True)
    attempt: Mapped[int] = mapped_column(primary_key=True)
    question_ids: Mapped[list[str]] = mapped_column(JSON)
    comment: Mapped[str]

def record_return_scope(db, task: Task, question_ids: list[str], comment: str):
    """C may call this in its authorized resend transaction, after archiving and incrementing attempt."""
    if task.status != "pending" or task.attempt < 2 or task.started_at or task.answers:
        raise HTTPException(409, "仅可在退回时指定重填范围")
    project = db.get(Project, task.project_id)
    items = db.get(QuestionBank, project.bank_id).items
    if (not question_ids or len(question_ids) != len(set(question_ids))
            or set(question_ids) - {item["id"] for item in items}):
        raise HTTPException(400, "请指定当前题本中不重复的重填题号")
    if not comment.strip() or len(comment.strip()) > 1000:
        raise HTTPException(400, "请填写 1–1000 字的退回意见")
    db.flush()
    db.add(ReturnScope(task_id=task.id, attempt=task.attempt-1,
                       question_ids=question_ids, comment=comment.strip()))

class ReminderSchedule(Base):
    __tablename__ = "assessment_reminder_schedule"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    days_before: Mapped[list[int]] = mapped_column(JSON)


class ReminderWindow(Base):
    __tablename__ = "assessment_reminder_windows"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    config: Mapped[dict] = mapped_column(JSON)

def notification_policy(db, project_id):
    row = db.get(ReminderWindow, project_id)
    return row.config if row else {}


class AssignmentSchedule(Base):
    __tablename__ = "assignment_reminder_schedule"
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
    if settings.internal and manager:
        from app.platform.accounts import usable
        from app.platform.directory import can_participate
        eligible = can_participate(db, manager.id) if settings.dual else usable(db, manager.id)
        if manager.role not in {"manager", "hr", "admin"} or not eligible:
            return None
    return manager if manager and manager.active else None

# Relation is the rater's role. The message describes the subject from that rater's perspective.
TASK_MESSAGES = {
    "task_down": "《{项目名}》请完成对您上级【{被评价人}】的 360 行为评分。截止时间：{截止时间}。",
    "task_up": "《{项目名}》请完成对您下属【{被评价人}】的 360 行为评分。截止时间：{截止时间}。",
    "task_peer": "《{项目名}》请完成对您同级同事【{被评价人}】的 360 行为评分。截止时间：{截止时间}。",
    "task_self": "《{项目名}》【{被评价人}】，请完成您的 360 行为自评。截止时间：{截止时间}。",
}

def task_notice(project, task, subject_name, end, *, reminder=False, db=None, return_reason=""):
    templates = project.notice_templates or {}
    key = "task_" + task.relation
    body = templates.get(key, "").strip() or TASK_MESSAGES[key]
    code = "return" if return_reason else "reminder" if reminder else "task"
    extra = templates.get("return_message" if return_reason else code, "").strip()
    if reminder and task.relation == "self":
        extra = templates.get("reminder_self", "").strip() or extra
    if return_reason and "{{异常类型及触发依据}}" not in extra:
        extra = "请重新作答。退回原因：{{异常类型及触发依据}}。\n" + extra
    text = f"第 {task.attempt} 轮 · {body}" + (f"\n{extra}" if extra else "")
    # A shortened custom template must still identify the task in a stand-alone notification.
    if "{项目名}" not in text and "{{项目名称}}" not in text:
        text += " 项目：《{项目名}》。"
    relation = {"up": "下属", "down": "上级", "peer": "同级", "self": "自评"}[task.relation]
    if ("{被评价人}" not in text and "{{被评价者}}" not in text) or relation not in text:
        text += f" 评价对象：{relation}【{{被评价人}}】。"
    if "{截止时间}" not in text and "{{截止日期}}" not in text:
        text += " 截止时间：{截止时间}。"
    url = link_to("survey", task.id)
    fields = {"作答链接": url, "异常答卷处理链接": url, "异常类型及触发依据": return_reason}
    source = text + templates.get(code + "_title", "")
    if db and "{{评价人}}" in source:
        fields["评价人"] = db.get(User, task.rater_id).name
    if db and ("{{部门}}" in source or "{{岗位}}" in source):
        fields.update(subject_fields(db, task.subject_id))
    title, message = notice_text(project, code, text, subject=subject_name, end=end, **fields)
    if return_reason and not title:
        title = f"【{project.name}】答卷退回重填"
    return {"message": message, "url": url, **({"title": title} if title or reminder else {})}

def issue_tasks(db, project: Project, tasks: list[Task], *, return_reason=""):
    from app.platform import mail
    from app.assessment.policy import expiry_map

    if not tasks:
        return
    policy = notification_policy(db, project.id)
    channel = policy.get("release_channel", "oa")
    if return_reason:
        channel = policy.get("return_channel", channel)
    extensions = expiry_map(db, project)
    names = dict(db.execute(select(User.id, User.name).where(
        User.id.in_({task.subject_id for task in tasks}))).all())
    for task in tasks:
        end = max(project.end_at or "", extensions.get(task.id, ""))
        mail.queue(db, project, "return" if return_reason else "release", task.rater_id,
                   f"{task.id}:{task.attempt}", task=task, reason=return_reason, policy=policy)
        notice = task_notice(project, task, names[task.subject_id], end, db=db, return_reason=return_reason)
        enqueue(db, f"task:{task.id}:{task.attempt}", "task_create", task.rater_id, {
            "task_id": task.id, "project_id": project.id, "attempt": task.attempt,
            **({"channel": channel} if channel != "oa" else {}),
            **notice,
        })

def notify_assignment(db, project: Project, subject_id: str, manager: User, key: str, message: str, title: str = "", *, channel="oa"):
    enqueue(db, key, "relation_assignment", manager.id, {
        **({"channel": channel} if channel != "oa" else {}),
        "project_id": project.id, "subject_id": subject_id, "message": message, **({"title": title} if title else {}),
        "url": link_to("todo", subject_id, project=project.id),
    })

def previous_return(db, task, *, submitted=False):
    if task.attempt <= 1 or (task.status != "pending" and not submitted):
        return None
    # Deadline extensions also advance attempt. Never cross a rater replacement.
    last_change = db.scalar(select(func.max(ReplacedAttempt.attempt)).where(ReplacedAttempt.task_id == task.id))
    return db.scalar(select(AnswerArchive).where(AnswerArchive.task_id == task.id,
        AnswerArchive.attempt > (last_change or 0), AnswerArchive.attempt < task.attempt)
        .order_by(AnswerArchive.attempt.desc()).limit(1))
