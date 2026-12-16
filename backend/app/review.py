"""Review one submitted task attempt at a time, inside the caller's transaction."""
from collections import Counter
from dataclasses import dataclass
from datetime import datetime

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import ForeignKey, JSON, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column

from .assessment_workflow import ReplacedAttempt, ReturnScope, issue_tasks, previous_return, record_return_scope
from .db import Base, timestamp
from .delivery import enqueue
from .integrations import link_to
from .models import AnswerArchive, Participant, Score, User
from .score_rules import check_review_items, fingerprint, review_settings

BLANK = "主观题空白"
FULL = "FULL_RETAKE"
TEXT_ONLY = "SUBJECTIVE_ONLY"


class SubmissionReview(Base):
    __tablename__ = "submission_reviews"
    __table_args__ = (UniqueConstraint("reviewer_id", "request_key"),)
    task_id: Mapped[str] = mapped_column(ForeignKey("tasks.id"), primary_key=True)
    attempt: Mapped[int] = mapped_column(primary_key=True)
    rater_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    previous_attempt: Mapped[int | None]
    submitted_at: Mapped[str | None]
    flags: Mapped[list] = mapped_column(JSON)
    evidence: Mapped[dict] = mapped_column(JSON)
    rules: Mapped[dict] = mapped_column(JSON)
    rule_version: Mapped[str | None]
    disposition: Mapped[str]
    reviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    decided_at: Mapped[str | None]
    reason: Mapped[str | None]
    rework_mode: Mapped[str | None]
    request_key: Mapped[str | None]
    request_hash: Mapped[str | None]


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    attempt: int | None = Field(default=None, ge=1)
    reason: str = Field(default="", max_length=1000)


@dataclass(frozen=True)
class Correction:
    archive: AnswerArchive | None = None
    scope: ReturnScope | None = None

    @property
    def mode(self):
        if self.archive is None:
            return None
        return TEXT_ONLY if self.scope else FULL

    def form(self, items, draft):
        if not self.scope:
            return items, draft
        allowed = set(self.scope.question_ids)
        return ([item for item in items if item["id"] in allowed],
                {key: value for key, value in draft.items() if key in allowed})

    def merge(self, answers):
        if not self.scope:
            return answers
        allowed = set(self.scope.question_ids)
        if answers.keys() - allowed:
            raise HTTPException(400, "只允许补填本次退回的主观题")
        original = {k: v for k, v in self.archive.answers.items() if k not in allowed}
        return {**original, **answers}


def correction_for(db, task, items):
    if task.attempt == 1:
        return Correction()
    archive = previous_return(db, task, submitted=True)
    # A missing return archive must not silently turn a correction into a first submission.
    returned = db.scalar(select(SubmissionReview).where(
        SubmissionReview.task_id == task.id, SubmissionReview.attempt < task.attempt,
        SubmissionReview.disposition == "returned").order_by(SubmissionReview.attempt.desc()).limit(1))
    if returned and (not archive or archive.attempt < returned.attempt):
        replaced = db.scalar(select(ReplacedAttempt.attempt).where(
            ReplacedAttempt.task_id == task.id, ReplacedAttempt.attempt >= returned.attempt))
        if replaced is None:
            raise HTTPException(409, "原答卷归档缺失，请联系管理员")
    if not archive:
        return Correction()
    key = (task.id, archive.attempt)
    review = db.get(SubmissionReview, key)
    scope = db.get(ReturnScope, key)
    correction = Correction(archive, scope)
    if review and (review.rater_id != task.rater_id or review.rework_mode != correction.mode):
        raise HTTPException(409, "退回记录与当前任务不一致")
    if scope:
        check_review_items(items, scope.question_ids)
        if not scope.question_ids or (review and scope.question_ids != review.evidence["blank_ids"]):
            raise HTTPException(409, "补填范围与退回记录不一致")
    return correction


def detect_flags(items, answers, seconds, rules, mode=None):
    blanks = [key for key in rules["blank_subjective_ids"] if not answers.get(key, "").strip()]
    evidence = {"blank_ids": blanks, "seconds": seconds}
    flags = []
    if mode != TEXT_ONLY:
        scale = [item["id"] for item in items if item["kind"] == "scale"]
        ratings = [answers[key] for key in scale if type(answers.get(key)) is int]
        most = max(Counter(ratings).values(), default=0)
        per_item = rules["min_seconds_per_item"]
        minimum = rules["min_seconds"] if per_item is None else per_item * len(scale)
        evidence.update(scale_count=len(scale), rated=len(ratings), most_frequent=most, minimum_seconds=minimum)
        if seconds < minimum:
            flags.append("作答过快")
        if len(ratings) >= 5 and most / len(ratings) >= rules["uniform_ratio"]:
            flags.append("重复分值")
        if scale and (len(scale) - len(ratings)) / len(scale) >= rules["missing_ratio"]:
            flags.append("无法评价较多")
    if blanks:
        flags.append(BLANK)
    return flags, evidence


def assess_submission(db, project, task, items, correction):
    existing = db.get(SubmissionReview, (task.id, task.attempt))
    if existing:
        return existing
    rules = review_settings(project.rules)
    seconds = (datetime.fromisoformat(task.submitted_at) - datetime.fromisoformat(task.started_at)).total_seconds()
    flags, evidence = detect_flags(items, task.answers, seconds, rules, correction.mode)
    task.flags = flags
    task.disposition = "pending" if flags or correction.archive else "valid"
    review = SubmissionReview(task_id=task.id, attempt=task.attempt, rater_id=task.rater_id,
        previous_attempt=correction.archive.attempt if correction.archive else None,
        submitted_at=task.submitted_at, flags=flags, evidence=evidence, rules=rules,
        rule_version=fingerprint(rules), disposition=task.disposition)
    db.add(review)
    if task.disposition == "pending":
        for hr_id in db.scalars(select(User.id).where(User.role == "hr", User.active.is_(True))):
            enqueue(db, f"anomaly:{task.id}:{task.attempt}:{hr_id}", "anomaly_review", hr_id,
                    {"project_id": project.id, "task_id": task.id, "attempt": task.attempt,
                     "url": link_to("scores", task.id, project=project.id)})
    return review


def rework_mode(flags):
    if not flags:
        return None
    return TEXT_ONLY if set(flags) == {BLANK} else FULL


def reopen_task(db, project, task, review):
    mode = rework_mode(review.flags)
    if not mode or project.status != "active" or (project.end_at and project.end_at <= timestamp()):
        raise HTTPException(409, "只有回收期内仍有异常的答卷可以退回")
    blank_ids = review.evidence.get("blank_ids")
    if mode == TEXT_ONLY and not blank_ids:
        raise HTTPException(409, "缺少可核对的补填范围")
    db.add(AnswerArchive(task_id=task.id, attempt=task.attempt, answers=task.answers, flags=task.flags))
    review.disposition, review.rework_mode = "returned", mode
    task.status, task.disposition = "pending", "pending"
    task.started_at, task.submitted_at = None, None
    task.flags, task.answers = [], {}
    task.attempt += 1
    if mode == TEXT_ONLY:
        record_return_scope(db, task, blank_ids, "请补填以下主观题，其他答案已保留。")
    issue_tasks(db, project, [task])


def decision_result(review):
    if review.disposition == "returned":
        return {"status": "pending", "attempt": review.attempt + 1}
    return {"status": review.disposition, "attempt": review.attempt}


def decide_review(db, project, task, actor, decision, command, key):
    if task.project_id != project.id:
        raise HTTPException(404, "该项目中没有此答卷")
    digest = fingerprint([project.id, task.id, decision, command.attempt, command.reason])
    if key:
        prior = db.scalar(select(SubmissionReview).where(
            SubmissionReview.reviewer_id == actor.id, SubmissionReview.request_key == key))
        if prior:
            if prior.request_hash != digest:
                raise HTTPException(409, "请求号已用于其他复核操作")
            return decision_result(prior), False
    participant = db.get(Participant, (project.id, task.subject_id))
    if (not participant or participant.review != "approved" or task.status != "submitted"
            or task.disposition != "pending" or decision not in {"valid", "excluded", "resend"}
            or (command.attempt is not None and task.attempt != command.attempt)):
        raise HTTPException(409, "答卷轮次或待审状态已变，请刷新后再处理")
    if db.get(Score, (project.id, task.subject_id)):
        raise HTTPException(409, "该答卷已用于计分，请先确认重算流程")
    review = db.get(SubmissionReview, (task.id, task.attempt))
    if not review:
        # A pending submission created before this module was installed has no rule snapshot.
        review = SubmissionReview(task_id=task.id, attempt=task.attempt, rater_id=task.rater_id,
            submitted_at=task.submitted_at, flags=task.flags, disposition="pending", evidence={}, rules={})
        db.add(review)
    if review.rater_id != task.rater_id or review.disposition != "pending" or review.flags != task.flags:
        raise HTTPException(409, "当前提交与复核单不一致")
    review.reviewer_id, review.decided_at, review.reason = actor.id, timestamp(), command.reason.strip()
    review.request_key, review.request_hash = key, digest
    if decision == "resend":
        reopen_task(db, project, task, review)
    else:
        review.disposition = task.disposition = decision
    return decision_result(review), True
