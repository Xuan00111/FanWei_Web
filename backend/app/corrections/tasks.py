"""Edit the current attempt, including a submitted or returned form, without impersonating a rater."""
from fastapi import HTTPException

from app.assessment.api import frequency_item, validate_answers
from app.assessment.wording import TaskWording, project_prompts, task_prompts
from app.assessment.workflow import QuestionBankSettings
from app.core.common import get_or_404
from app.core.db import timestamp
from app.core.models import Participant, Task
from app.corrections.records import check_version, record
from app.corrections.results import PersonResult
from app.platform.delivery import enqueue
from app.scoring.adjustments import sample_count
from app.scoring.review import SubmissionReview, assess_submission, correction_for, detect_flags
from app.scoring.rules import fingerprint


def review_snapshot(review):
    if not review:
        return None
    return {field: getattr(review, field) for field in (
        "disposition", "flags", "evidence", "reviewer_id", "reason", "decided_at", "rule_version")}


class TaskForm:
    def __init__(self, db, project, task_id):
        row = get_or_404(db, Task, task_id)
        if row.project_id != project.id:
            raise HTTPException(404, "该项目中没有此答卷")
        self.db, self.project, self.row = db, project, row
        self.participant = get_or_404(db, Participant, (project.id, row.subject_id))
        self.person = PersonResult(db, project, row.subject_id)
        self.review = db.get(SubmissionReview, (row.id, row.attempt))
        self.prompts = task_prompts(db, row)
        self.defaults = project_prompts(db, project.id)
        self.items = self.person.bank.items
        self.allow_na = db.get(QuestionBankSettings, project.bank_id) is None
        self.reviewable = project.rules.get("blank_subjective_ids", ())
        self.correction = correction_for(db, row, self.items)
        self.answers = row.answers
        if self.correction.scope and row.status == "pending":
            _, draft = self.correction.form(self.items, row.answers)
            self.answers = self.correction.merge(draft, row.answers)

    def version(self):
        row = self.row
        return fingerprint([row.id, row.rater_id, row.attempt, row.revision, row.status, row.disposition,
                            self.participant.review, self.answers, self.defaults, self.prompts, self.items,
                            self.project.rules, self.allow_na, self.person.version()])

    def snapshot(self):
        row = self.row
        return {"rater_id": row.rater_id, "attempt": row.attempt, "revision": row.revision,
                "status": row.status, "disposition": row.disposition, "answers": self.answers,
                "prompts": self.prompts, "review": review_snapshot(self.review), **self.person.snapshot()}

    def view(self):
        row = self.row
        items = []
        for q in self.items:
            prompt = self.defaults.get(q["id"], q.get("role_prompts", {}).get(row.relation, q["prompt"]))
            items.append({**frequency_item(q), "prompt": prompt,
                          "required": q["required"] and q["id"] not in self.reviewable})
        return {"id": row.id, "subject_id": row.subject_id, "rater_id": row.rater_id, "relation": row.relation,
                "attempt": row.attempt, "revision": row.revision, "status": row.status, "flags": row.flags,
                "disposition": row.disposition, "review": self.participant.review, "allow_na": self.allow_na,
                "submitted_at": row.submitted_at, "version": self.version(), "items": items,
                "prompts": self.prompts, "answers": self.answers, "reports": self.person.view()["reports"],
                "incomplete": self.person.incomplete, "preserved": self.person.preserved, "retained": self.person.retained,
                "valid_count": sample_count(self.person.base), "manual": self.person.values}

    def edited_answers(self, payload):
        known = {q["id"] for q in self.items}
        changed = set(payload.answers) | set(payload.clear)
        if (changed | set(payload.prompts)) - known or set(payload.clear) & set(payload.answers):
            raise HTTPException(422, "请检查题号，同一道题不能同时修改和清空")
        answers = {**self.answers, **payload.answers}
        for key in payload.clear:
            answers.pop(key, None)
        # Older imported submissions may lack answers to unrelated required items.
        # Revalidate the entire form whenever a new valid submission is requested.
        if payload.confirm_valid:
            if self.participant.review != "approved":
                raise HTTPException(409, "请先完成评价关系审批，再将答卷计为有效")
            validate_answers(self.items, answers, True, self.allow_na, self.reviewable)
        else:
            scoped = [q for q in self.items if q["id"] in changed]
            validate_answers(scoped, {k: answers[k] for k in changed if k in answers},
                             self.row.status == "submitted", self.allow_na, self.reviewable)
            if self.correction.scope:
                # The rater can only refill the returned text. Do not leave any
                # required retained item blank where the rater cannot reach it.
                kept = [q for q in scoped if q["id"] not in self.correction.scope.question_ids]
                validate_answers(kept, {q["id"]: answers[q["id"]] for q in kept if q["id"] in answers},
                                 True, self.allow_na, self.reviewable)
        return answers

    def revise_submission(self, actor, payload, answers_changed):
        db, row = self.db, self.row
        if row.status == "pending":
            if not payload.confirm_valid:
                return
            row.status, row.submitted_at = "submitted", timestamp()
            row.started_at = row.started_at or row.submitted_at
            self.review = assess_submission(db, self.project, row, self.items, self.correction)
            enqueue(db, f"complete:{row.id}:{row.attempt}", "task_complete", row.rater_id,
                    {"task_id": row.id, "attempt": row.attempt})
        elif self.review:
            if self.review.rater_id != row.rater_id or self.review.disposition != row.disposition:
                raise HTTPException(409, "当前答卷与复核单不一致")
            if answers_changed and self.review.rules:
                flags, evidence = detect_flags(self.items, row.answers, self.review.evidence.get("seconds", 0),
                                               self.review.rules, self.correction.mode)
                row.flags = self.review.flags = flags
                self.review.evidence = evidence
        if payload.confirm_valid:
            if not self.review:
                self.review = SubmissionReview(task_id=row.id, attempt=row.attempt, rater_id=row.rater_id,
                    submitted_at=row.submitted_at, flags=row.flags, evidence={}, rules={})
                db.add(self.review)
            row.disposition = self.review.disposition = "valid"
            self.review.reviewer_id, self.review.decided_at = actor.id, timestamp()
            self.review.reason = payload.reason

    def update(self, actor, payload):
        db, row = self.db, self.row
        if (payload.attempt, payload.revision) != (row.attempt, row.revision):
            raise HTTPException(409, "答卷版本或轮次已变，请重新读取")
        check_version(payload.version, self.version())
        before = self.snapshot()
        answers = self.edited_answers(payload)
        prompts = {k: v for k, v in {**self.prompts, **payload.prompts}.items() if v is not None}
        changed = answers != self.answers
        scale_changed = any(q["kind"] == "scale" and answers.get(q["id"]) != self.answers.get(q["id"])
                            for q in self.items)
        valid_change = ((row.disposition == "valid" and scale_changed)
                        or (row.disposition != "valid" and payload.confirm_valid))
        preserve = False
        if self.person.incomplete and valid_change:
            if not payload.incomplete_action:
                raise HTTPException(409, "原始答卷不全或样本数未知，请明确是否按现有答卷重算")
            preserve = payload.incomplete_action == "preserve"
            valid_change = not preserve
        if prompts != self.prompts:
            db.merge(TaskWording(task_id=row.id, rater_id=row.rater_id, prompts=prompts))
            self.prompts = prompts
            row.revision += 1
        if changed or payload.confirm_valid:
            row.answers = self.answers = answers
            self.revise_submission(actor, payload, changed)
        db.flush()
        self.person = PersonResult(db, self.project, row.subject_id)
        reports = []
        if valid_change or self.person.score or self.person.reports or payload.feedback is not None:
            reports = self.person.apply(actor, recompute=valid_change, feedback=payload.feedback, preserve=preserve)
        return record(db, actor, self.project, "更正个人问卷", payload.reason, before, self.snapshot(),
                      reports, subject=row.subject_id, task=row.id)
