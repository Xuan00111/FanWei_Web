"""B-owned policy and persistence for the centrally released pilot."""
from datetime import datetime
from fastapi import HTTPException
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, mapped_column
from app.core.db import Base, timestamp
from app.core.config import settings
from app.core.models import User, Task
from app.platform.delivery import enqueue
from app.platform.directory import peer_group
from app.assessment.workflow import GROUPS
from app.core.schemas import FREQUENCY_LABELS

class BankRelease(Base):
    __tablename__ = "assessment_bank_releases"
    bank_id: Mapped[str] = mapped_column(ForeignKey("question_banks.id"), primary_key=True)
    batch: Mapped[str]
    pilot: Mapped[bool]
    published_by: Mapped[str | None]
    published_at: Mapped[str | None]

class StaffingDecision(Base):
    __tablename__ = "assessment_staffing_decisions"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    reasons: Mapped[dict] = mapped_column(JSON)
    feedback: Mapped[str] = mapped_column(default="")
    weights: Mapped[dict] = mapped_column(JSON, default=dict)

class SlotWindow(Base):
    __tablename__ = "assessment_slot_windows"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), primary_key=True)
    until: Mapped[str]

class ActiveClock(Base):
    __tablename__ = "assessment_active_clocks"
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), primary_key=True)
    attempt: Mapped[int] = mapped_column(primary_key=True)
    seconds: Mapped[int] = mapped_column(default=0)
    last_seen: Mapped[str | None]

def central(project):
    return project.rules.get("central_release", False)

def tick(db, task, running=True):
    now = timestamp()
    clock = db.get(ActiveClock, (task.id, task.attempt))
    if clock is None:
        clock = ActiveClock(task_id=task.id, attempt=task.attempt, seconds=0)
        db.add(clock)
    if clock.last_seen:
        delta = (datetime.fromisoformat(now) - datetime.fromisoformat(clock.last_seen)).total_seconds()
        clock.seconds += max(0, min(40, int(delta)))
    clock.last_seen = now if running else None
    return clock.seconds

def deadline(db, project, task):
    window = db.get(SlotWindow, task.id)
    return max(project.end_at or "", window.until) if window else project.end_at

def cancel_slot(db, task):
    enqueue(db, f"cancel:{task.id}:{task.attempt}", "task_cancel", task.rater_id,
            {"project_id": task.project_id, "task_id": task.id, "attempt": task.attempt})

def expiry_map(db, project):
    return dict(db.execute(select(SlotWindow.task_id, SlotWindow.until).join(Task)
                           .where(Task.project_id == project.id)).all())

def no_down_subjects(db, project):
    if not project.rules.get("no_down_weights"):
        return set()
    from app.platform.directory import Publication
    snapshot = db.get(Publication, project.id)
    if not snapshot:
        return set()
    # A missing answer or a later transfer must never change the scoring group.
    managers = {u["manager_id"] for uid, u in snapshot.roster.items()
                if u["active"] and u["manager_id"] != uid}
    return snapshot.roster.keys() - managers


def scoring_rules(db, project, subject, without_reports=None):
    if central(project):
        record = db.get(StaffingDecision, (project.id, subject))
        if record and record.weights:
            return {**project.rules, "weights": record.weights}
    if without_reports is None:
        without_reports = no_down_subjects(db, project)
    if subject in without_reports:
        return {**project.rules, "weights": {**project.rules["no_down_weights"], "down": 0}}
    return project.rules

def validate_candidates(db, project, subject, choices):
    if not central(project):
        return
    person = db.get(User, subject)
    if not person.active:
        raise HTTPException(409, "被评人已停用，请核对名册")
    for choice in choices:
        user = db.get(User, choice.rater_id)
        if not user or not user.active:
            raise HTTPException(400, "候选人不在职")
        if choice.relation == "peer" and not peer_group(user, person):
            if settings.dual:
                raise HTTPException(400, "本人和直属上级不能指定为平级评价人")
            raise HTTPException(400, "平级评价人须与被评人同部门或有同一位直属上级")
        if choice.relation == "down" and user.manager_id != subject:
            raise HTTPException(400, "下属仅限被评人的直接下属")
        if choice.relation == "up" and (user.id != person.manager_id or user.role == "employee"):
            raise HTTPException(409, "直属上级已变更，请重新指定")

def absent_groups(project, tasks):
    return [k for k in ("peer", "down") if project.rules["relation_min"].get(k)
            and not any(t.relation == k for t in tasks)]

def validate_weights(weights, absent):
    if (set(weights) != set(GROUPS) or not all(0 <= w <= 100 for w in weights.values())
            or any(weights[k] != 0 for k in absent) or abs(sum(weights.values()) - 100) > 1e-8):
        raise HTTPException(400, "整组豁免的权重必须为零，四项个人权重合计须为 100%")

PILOT = [("系统化思考",7), ("决策判断",8), ("推动执行",11), ("持续改善",9), ("协同增效",10),
         ("培育人才",7), ("激励人才",8), ("承担管理责任",10), ("责任感",9), ("灵活适应",6)]
ANCHORS = list(FREQUENCY_LABELS)

def check_pilot(items):
    expected = {f"C-{n:02}-{i:02}": dim for n,(dim,count) in enumerate(PILOT,1) for i in range(1,count+1)}
    errors = []
    for q in items:
        key = q["id"]
        if expected.pop(key, None) != q["dimension"]:
            errors.append(f"{key} 题号或维度不符")
        if (q["kind"] != "scale" or not q["required"] or
                [q["options"].get(str(i)) for i in range(1,6)] != ANCHORS):
            errors.append(f"{key} 必答或锚点不符")
    if expected:
        errors.append("缺少 " + "、".join(expected))
    if errors:
        raise HTTPException(400, "；".join(errors))
