"""One-person calculation and report synchronization; the caller owns the transaction."""
from fastapi import HTTPException
from sqlalchemy import select

from app.assessment.policy import scoring_rules
from app.core.db import timestamp
from app.core.models import Score
from app.reports.synchronize import related_reports, synchronize
from app.scoring.adjustments import ManualScore, adjusted_result, incomplete_import
from app.scoring.calculator import score_items, scoring_settings
from app.scoring.rules import fingerprint
from app.scoring.runs import ScoreRun, load_inputs, save_calculation


class PersonResult:
    def __init__(self, db, project, subject, inputs=None):
        self.db, self.project, self.subject = db, project, subject
        self.bank, _, people = inputs or load_inputs(db, project, subject)
        self.data = people.get(subject)
        self.rules = self.data.rules if self.data else scoring_settings(scoring_rules(db, project, subject))
        self.reports = related_reports(db, project.id, subject)
        self.score = db.get(Score, (project.id, subject))
        self.manual = db.get(ManualScore, (project.id, subject))
        self.values = self.manual.values if self.manual else {}
        runs = select(ScoreRun).where(ScoreRun.project_id == project.id, ScoreRun.subject_id == subject)
        self.run = db.scalar(runs.where(ScoreRun.input_version == self.data.version)) if self.data else None
        self.tracked = bool(self.run or db.scalar(runs.with_only_columns(ScoreRun.id).limit(1)))
        self.imported = None
        if not self.tracked:
            if self.manual:
                self.imported = self.manual.original
            elif self.score:
                self.imported = self.score.result
            elif self.reports:
                self.imported = self.reports[0].score
        self.base = self.imported or (self.run.result if self.run else self.calculate())
        self.effective = adjusted_result(self.base, self.values, self.bank.items)
        self.retained = len(self.data.tasks) if self.data else 0
        self.preserved = bool(self.imported is not None and self.manual and self.manual.preserve_import)
        self.incomplete = self.preserved or (self.imported is not None and incomplete_import(self.base, self.retained))

    def calculate(self):
        return score_items(self.bank.items, self.data.tasks if self.data else [], self.rules)[0]

    def version(self):
        return fingerprint([self.project.id, self.subject, self.project.status, self.bank.id, self.rules,
                            self.data.version if self.data else None, self.values, self.base, self.preserved,
                            self.score.result if self.score else None,
                            [[r.id, r.revision] for r in self.reports]])

    def snapshot(self):
        return {"values": self.values, "result": self.effective, "preserved": self.preserved}

    def view(self):
        return {**self.snapshot(), "version": self.version(), "base": self.base,
                "imported": self.imported is not None, "calculated": self.score is not None,
                "retained": self.retained, "incomplete": self.incomplete,
                "reports": [{"id": r.id, "version": r.version, "status": r.status, "revision": r.revision,
                             "overall": r.score.get("overall"), "other_overall": r.score.get("other_overall"),
                             "matches_score": r.score == self.effective,
                             "feedback": r.content.get("feedback", "")} for r in self.reports]}

    def apply(self, actor, *, values=None, recompute=False, reweight=False, feedback=None, preserve=False):
        db, project, subject = self.db, self.project, self.subject
        if feedback is not None and not self.reports:
            raise HTTPException(409, "该人员尚无可同步的报告")
        if values is not None:
            if set(values.get("dimensions", {})) - self.base.get("dimensions", {}).keys():
                raise HTTPException(422, "能力项不属于该人员的当前测评结果")
            self.values = values

        if preserve and self.imported is not None:
            self.preserved = True
        elif recompute:
            self.preserved = False
        if self.values or self.preserved:
            if not self.manual:
                self.manual = ManualScore(project_id=project.id, subject_id=subject, original=self.imported)
                db.add(self.manual)
            self.manual.values = self.values
            self.manual.preserve_import = self.preserved
        elif self.manual:
            db.delete(self.manual)
            self.manual = None

        has_answers = self.data and self.data.tasks
        use_answers = has_answers and (recompute or (reweight and not self.incomplete) or self.imported is None)
        closed = project.status == "closed"
        unresolved = self.data and any(s["status"] == "pending" for s in self.data.samples)
        materialize = closed and (not unresolved or self.score or self.reports)
        if self.data and any(s["status"] == "conflict" for s in self.data.samples):
            raise HTTPException(409, "答卷与复核结论不一致，请核对后再更正")
        run_id = None
        if materialize and use_answers:
            self.score, self.run = save_calculation(db, project, actor, self.bank, subject, self.data,
                                                    self.score, self.run, self.manual)
            db.flush()
            self.effective, run_id = self.score.result, self.run.id
        else:
            if use_answers:
                self.base = self.calculate()
            elif reweight and self.imported:
                self.base = adjusted_result(self.imported, {}, self.bank.items, weights=self.rules["weights"])
            if self.manual and self.imported is not None:
                self.manual.original = self.base
            self.effective = adjusted_result(self.base, self.values, self.bank.items)
            # During collection, a standalone manual entry is a live projection
            # until close. Historical/imported results are always updated in place.
            if self.score and not self.values and not self.imported and not has_answers and not self.reports:
                db.delete(self.score)
                self.score = None
            elif self.score is not None and self.score.result != self.effective:
                self.score.result, self.score.calculated_at = self.effective, timestamp()
            elif self.score is None and (self.reports or (materialize and self.values)):
                self.score = Score(project_id=project.id, subject_id=subject, result=self.effective)
                db.add(self.score)
        return synchronize(db, actor, self.reports, self.effective, run_id, feedback)
