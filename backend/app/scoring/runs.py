"""Immutable per-person runs. Score remains the current projection consumed by D."""
from collections import Counter, defaultdict
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import ForeignKey, JSON, UniqueConstraint, and_, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.common import get_or_404
from app.core.db import Base, identifier, timestamp
from app.core.models import Participant, Project, QuestionBank, Score, Task
from app.scoring.review import SubmissionReview
from app.scoring.adjustments import adjusted_result, adjustments, incomplete_import
from app.scoring.calculator import ALGORITHM, score_items, scoring_settings
from app.assessment.policy import no_down_subjects, scoring_rules
from app.scoring.rules import fingerprint


class ScoreRun(Base):
    __tablename__ = "score_runs"
    __table_args__ = (UniqueConstraint("project_id", "subject_id", "input_version"),)
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    bank_id: Mapped[str] = mapped_column(ForeignKey("question_banks.id"))
    bank_version: Mapped[int]
    algorithm: Mapped[str]
    rule_version: Mapped[str]
    rules: Mapped[dict] = mapped_column(JSON)
    input_version: Mapped[str]
    samples: Mapped[list] = mapped_column(JSON)
    suppressed: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=timestamp)


class ReportSource(Base):
    __tablename__ = "score_report_sources"
    report_id: Mapped[str] = mapped_column(ForeignKey("reports.id"), primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("score_runs.id"), index=True)


@dataclass
class ScoreInputs:
    version: str
    tasks: list[Task]
    samples: list[dict]
    rules: dict


def sample_status(task, review):
    if task.status != "submitted":
        return "not_submitted"
    if review and (task.rater_id != review.rater_id or task.disposition != review.disposition):
        return "conflict"
    # Rows collected before review tracking use the disposition persisted by the old submission handler.
    if task.disposition in {"valid", "pending", "excluded"}:
        return task.disposition
    return "conflict"


def load_inputs(db, project, subject=None):
    bank = db.get(QuestionBank, project.bank_id, populate_existing=True)
    rules = scoring_settings(project.rules)
    scope = select(Participant.subject_id).where(Participant.project_id == project.id,
                                                Participant.review == "approved")
    if subject is not None:
        scope = scope.where(Participant.subject_id == subject)
    rows = db.execute(select(Task, SubmissionReview)
        .outerjoin(SubmissionReview, and_(SubmissionReview.task_id == Task.id, SubmissionReview.attempt == Task.attempt))
        .where(Task.project_id == project.id, Task.subject_id.in_(scope))
        .order_by(Task.subject_id, Task.id).execution_options(populate_existing=True))
    grouped = defaultdict(list)
    for task, review in rows:
        grouped[task.subject_id].append((task, review))
    common = [project.id, project.status, bank.id, bank.version, fingerprint(bank.items), rules, ALGORITHM]
    inputs = {}
    without_reports = no_down_subjects(db, project)
    for person, group in grouped.items():
        tasks, samples, signatures = [], [], []
        for task, review in group:
            status = sample_status(task, review)
            samples.append({"task_id": task.id, "attempt": task.attempt, "revision": task.revision,
                            "relation": task.relation, "status": status,
                            "review_rule": review.rule_version if review else None})
            signatures.append([task.rater_id, task.answers])
            if status == "valid":
                tasks.append(task)
        effective = scoring_settings(scoring_rules(db, project, person, without_reports))
        # Preserve pre-integration fingerprints for subjects without an override.
        person_inputs = common if effective == rules else [*common, effective]
        version = fingerprint([person_inputs, person, samples, signatures])
        inputs[person] = ScoreInputs(version, tasks, samples, effective)
    return bank, rules, inputs


def check_readiness(db, project):
    if project.status != "closed":
        raise HTTPException(409, "须先关闭问卷回收")
    pending = db.scalar(select(Task.id).where(Task.project_id == project.id, Task.status == "submitted",
                                              Task.disposition == "pending").limit(1))
    if pending:
        raise HTTPException(409, "请先处理待复核答卷")


def save_calculation(db, project, actor, bank, subject, data, score, run, manual):
    """Write the raw run and its effective projection inside the caller's transaction."""
    if any(s["status"] == "conflict" for s in data.samples):
        raise HTTPException(409, "答卷与复核结论不一致，请核对后再计算")
    if run is None:
        result, suppressed = score_items(bank.items, data.tasks, data.rules)
        run = ScoreRun(project_id=project.id, subject_id=subject, actor_id=actor.id,
            bank_id=bank.id, bank_version=bank.version, algorithm=ALGORITHM,
            rule_version=fingerprint(data.rules), rules=data.rules, input_version=data.version,
            samples=data.samples, suppressed=suppressed, result=result)
        db.add(run)
    result = adjusted_result(run.result, manual.values if manual else {}, bank.items)
    if manual:
        manual.original = None
    if score is None:
        score = Score(project_id=project.id, subject_id=subject, result=result)
        db.add(score)
    elif score.result != result or run.id is None:
        score.result, score.calculated_at = result, timestamp()
    return score, run


def refresh_scores(db, project, actor):
    check_readiness(db, project)
    bank, rules, inputs = load_inputs(db, project)
    existing = {s.subject_id: s for s in db.scalars(select(Score).where(Score.project_id == project.id))}
    manual = adjustments(db, project.id)
    tracked = set(db.scalars(select(ScoreRun.subject_id).where(ScoreRun.project_id == project.id).distinct()))
    # Old projects may contain complete aggregate results but only a subset
    # of their original surveys. A normal recalculation cannot replace them.
    preserved = {uid for uid, row in existing.items() if uid not in tracked and (
        uid not in inputs or (uid in manual and manual[uid].preserve_import)
        or incomplete_import(row.result, len(inputs[uid].tasks)))}
    runs = {r.subject_id: r for r in db.scalars(select(ScoreRun).where(ScoreRun.project_id == project.id,
            ScoreRun.input_version.in_([data.version for data in inputs.values()])))}
    count = 0
    for subject, data in inputs.items():
        if any(s["status"] == "conflict" for s in data.samples):
            raise HTTPException(409, "答卷与复核结论不一致，请核对后再计算")
        if not data.tasks or subject in preserved:
            continue
        save_calculation(db, project, actor, bank, subject, data, existing.pop(subject, None),
                         runs.get(subject), manual.get(subject))
        count += 1
    for obsolete in existing.values():
        if obsolete.subject_id not in manual and obsolete.subject_id not in preserved:
            db.delete(obsolete)
        else:
            count += 1
    for uid, edit in manual.items():
        if uid not in existing and (uid not in inputs or not inputs[uid].tasks):
            effective_rules = scoring_settings(scoring_rules(db, project, uid))
            base = edit.original or score_items(bank.items, [], effective_rules)[0]
            db.add(Score(project_id=project.id, subject_id=uid, result=adjusted_result(base, edit.values, bank.items)))
            count += 1
    db.flush()
    db.refresh(project)
    check_readiness(db, project)
    _, _, current = load_inputs(db, project)
    if {k: v.version for k, v in current.items()} != {k: v.version for k, v in inputs.items()}:
        raise HTTPException(409, "计分依据已更新，请重新核对有效答卷")
    return count


def current_scores(db, project, subject=None):
    query = select(Score).where(Score.project_id == project.id)
    if subject is not None:
        query = query.where(Score.subject_id == subject)
    scores = list(db.scalars(query.execution_options(populate_existing=True)))
    manual = adjustments(db, project.id, subject)
    if not scores and not manual:
        return {}
    bank, _, inputs = load_inputs(db, project, subject)
    versions = [v.version for v in inputs.values()]
    runs = {r.subject_id: r for r in db.scalars(select(ScoreRun).where(
        ScoreRun.project_id == project.id, ScoreRun.input_version.in_(versions)))}
    tracked = set(db.scalars(select(ScoreRun.subject_id).where(ScoreRun.project_id == project.id).distinct()))
    current = {}
    for score in scores:
        run = runs.get(score.subject_id)
        edit = manual.get(score.subject_id)
        if run and score.result == adjusted_result(run.result, edit.values if edit else {}, bank.items):
            current[score.subject_id] = (score.result, run.id)
        elif score.subject_id not in tracked:
            # Preserve legacy snapshots without synthesizing lineage for them.
            current[score.subject_id] = (score.result, None)
    # A manual entry made during collection must not lock answer submission,
    # review, deadline changes or reassignment by creating a premature Score.
    for uid in manual.keys() - {s.subject_id for s in scores}:
        item = inputs.get(uid)
        rules = item.rules if item else scoring_settings(scoring_rules(db, project, uid))
        base = score_items(bank.items, item.tasks if item else [], rules)[0]
        current[uid] = (adjusted_result(base, manual[uid].values, bank.items), None)
    return current


def get_report_snapshot(db, project_id, subject):
    project = get_or_404(db, Project, project_id)
    get_or_404(db, Score, (project_id, subject))
    check_readiness(db, project)
    current = current_scores(db, project, subject)
    if subject not in current:
        raise HTTPException(409, "计分依据已变化，请重新计分后生成报告")
    return current[subject]


def run_history(db, project, subject):
    get_or_404(db, Participant, (project.id, subject))
    current = current_scores(db, project, subject).get(subject)
    runs = db.scalars(select(ScoreRun).where(ScoreRun.project_id == project.id, ScoreRun.subject_id == subject)
        .order_by(ScoreRun.created_at.desc(), ScoreRun.id.desc()))
    return [{"run_id": run.id, "current": bool(current and run.id == current[1]), "created_at": run.created_at,
             "algorithm": run.algorithm, "bank_version": run.bank_version, "input_version": run.input_version,
             "rule_version": run.rule_version, "weights": run.rules["weights"],
             "counts": dict(Counter(s["status"] for s in run.samples)), "suppressed_items": len(run.suppressed)}
            for run in runs]
