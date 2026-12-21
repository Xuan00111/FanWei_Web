"""Per-person run reproducibility, privacy and the report boundary."""
import json
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from sqlalchemy import func, select, update

from test_c_contracts import CProjectCase, PROJECT
from app.platform.integrations import write_report
from app.core.models import Participant, Project, Report, Score, Task
from app.core.schemas import Rules
from app.scoring.calculator import score_items, scoring_settings
from app.scoring.rules import RuleChange
from app.scoring.runs import ReportSource, ScoreRun

HISTORY = PROJECT + "/score-runs?subject_id=subject-one"
REPORT = PROJECT + "/reports/subject-one"
SELF_ONLY = {"weights": {"self": 100, "up": 0, "peer": 0, "down": 0}}


class Calculator(TestCase):
    def test_eight_raters_reference_dimension(self):
        items = [{"kind": "scale", "id": str(i), "dimension": "系统化思考"} for i in range(7)]
        tasks = [SimpleNamespace(relation=g, answers={str(i): v for i in range(7)})
                 for g, values in {"up": [3], "self": [4], "peer": [4, 5, 3], "down": [2, 3, 4]}.items()
                 for v in values]
        score = score_items(items, tasks, scoring_settings(Rules().model_dump()))[0]
        dimension = score["dimensions"]["系统化思考"]
        self.assertEqual((dimension["weighted"], dimension["other"]), (3.45, 3.33))
        self.assertAlmostEqual(dimension["self"] - dimension["other"], .67)

    def test_privacy_applies_per_item_and_to_dependent_aggregates(self):
        items = [{"kind": "scale", "id": key, "dimension": dimension}
                 for key, dimension in (("a", "A"), ("b", "A"), ("c", "B"))]
        tasks = [SimpleNamespace(relation=g, answers=dict(zip("abc", v))) for g, v in (
            ("self", [3, 4, 4]), ("up", [2, 4, 4]), ("peer", [5, 1, 2]), ("peer", [None, 3, 4]))]
        rules = Rules(group_min={"peer": 2}).model_dump()
        result = score_items(items, tasks, scoring_settings(rules))[0]
        self.assertEqual((result["overall"], result["other_overall"], result["items"]["a"]), (None, None, None))
        a, b = result["dimensions"]["A"], result["dimensions"]["B"]
        self.assertEqual((a["groups"]["peer"], a["weighted"], a["other"], a["self"]), (None, None, None, 3.5))
        self.assertEqual(b["groups"]["peer"], 3)
        self.assertIsNotNone(result["items"]["b"])
        tasks[2].answers["a"] = 1
        self.assertEqual(result, score_items(items, tasks, scoring_settings(rules))[0])


class RunFlow(CProjectCase):
    def setUp(self):
        super().setUp()
        self.api("POST", PROJECT + "/close")

    def calculate(self):
        return self.api("POST", PROJECT + "/score")["calculated"]

    def test_snapshot_weights_flow_to_score_history(self):
        from app.platform.directory import Publication
        alt = {"up": 45, "self": 30, "peer": 25}
        with self.sessions.begin() as db:
            p = db.get(Project, "demo-project")
            p.rules = {**p.rules, "no_down_weights": alt}
            db.merge(Publication(project_id=p.id, roster={
                "subject-one":{"manager_id":"manager-demo", "active":True},
                "rater-demo":{"manager_id":"subject-one", "active":False}}))
        self.calculate()
        first, = self.api("GET", HISTORY)
        self.assertEqual(first["weights"], {**alt, "down":0})
        self.assertTrue(first["current"])

    def test_reuse_and_report_source_survive_reweighting(self):
        self.assertEqual(self.calculate(), 3)
        self.calculate()
        first, = self.api("GET", HISTORY)
        self.assertEqual(first["counts"], {"valid": 3, "not_submitted": 1})
        self.assertTrue(first["current"])
        report = self.api("POST", REPORT, status=201)
        self.assertEqual(self.api("PUT", PROJECT + "/weights", SELF_ONLY)["calculated"], 3)
        self.assertEqual(self.api("PUT", PROJECT + "/weights", SELF_ONLY)["calculated"], 3)
        history = self.api("GET", HISTORY)
        self.assertEqual(len(history), 2)
        second, = [entry for entry in history if entry["current"]]
        self.assertNotEqual(first["input_version"], second["input_version"])
        self.assertNotEqual(first["rule_version"], second["rule_version"])
        self.assertEqual(report["score"], self.api("GET", "/reports/" + report["id"])["score"])
        with self.sessions() as db:
            self.assertEqual(db.get(ReportSource, report["id"]).run_id, first["run_id"])
            self.assertEqual(db.get(ScoreRun, first["run_id"]).result, report["score"])
            self.assertEqual(db.scalar(select(func.count()).select_from(ScoreRun)), 6)
            self.assertEqual(db.scalar(select(func.count()).select_from(RuleChange)), 1)
        self.login("subject-one")
        self.api("GET", HISTORY, status=403)

    def test_excluded_unapproved_and_stale_results(self):
        self.calculate()
        with self.sessions.begin() as db:
            person = db.get(Participant, ("demo-project", "subject-two"))
            person.review = "returned"
            task = db.scalar(select(Task).where(Task.subject_id == "subject-one", Task.relation == "peer"))
            task.disposition = "excluded"
        self.assertEqual([r["subject_id"] for r in self.api("GET", PROJECT + "/scores")], ["subject-three"])
        self.api("POST", REPORT, status=409)
        self.assertFalse(self.api("GET", HISTORY)[0]["current"])
        self.assertEqual(self.calculate(), 2)
        history = self.api("GET", HISTORY)
        self.assertEqual(next(r for r in history if r["current"])["counts"],
                         {"excluded": 1, "not_submitted": 1, "valid": 2})
        with self.sessions() as db:
            self.assertIsNone(db.get(Score, ("demo-project", "subject-two")))

    def test_anonymous_values_reach_list_report_and_template_only(self):
        with self.sessions.begin() as db:
            project = db.get(Project, "demo-project")
            project.rules = {**project.rules, "group_min": {"peer": 2}}
        self.calculate()
        with patch("app.reports.api.write_report", wraps=write_report) as writer:
            report = self.api("POST", REPORT, status=201)
        score = report["score"]
        self.assertEqual(writer.call_args.args[0], score)
        self.assertEqual({*score}, {"overall", "other_overall", "items", "dimensions", "valid_count", "weights"})
        self.assertTrue(all(v is None for v in score["items"].values()))
        self.assertTrue(all(d["groups"]["peer"] is None and d["other"] is None and d["weighted"] is None
                            for d in score["dimensions"].values()))
        self.assertEqual(self.api("GET", HISTORY)[0]["suppressed_items"], 3)
        for forbidden in ("answers", "task_id", "rater_id", "reason", "attempt", "peer-demo"):
            self.assertNotIn(forbidden, json.dumps(score))
        self.assertEqual(self.api("GET", PROJECT + "/scores")[0]["overall"], None)

    def test_changed_input_during_scoring_rolls_back(self):
        # Mutate the transaction between the two reads, without relying on scheduler timing.
        from app.scoring.runs import load_inputs

        def change_after_read(db, project):
            data = load_inputs(db, project)
            db.execute(update(Task).where(Task.id == self.task).values(attempt=5))
            return data

        with patch("app.scoring.runs.load_inputs", side_effect=change_after_read):
            self.api("POST", PROJECT + "/score", status=409)
        with self.sessions() as db:
            self.assertIsNone(db.scalar(select(ScoreRun)))
            self.assertIsNone(db.scalar(select(Score)))
            self.assertEqual(db.get(Task, self.task).attempt, 1)

    def test_report_rechecks_source_after_text_generation(self):
        self.calculate()

        def reweight(snapshot):
            self.api("PUT", PROJECT + "/weights", SELF_ONLY)
            return write_report(snapshot)

        with patch("app.reports.api.write_report", side_effect=reweight):
            self.api("POST", REPORT, status=409)
        with self.sessions() as db:
            self.assertIsNone(db.scalar(select(Report)))
            self.assertIsNone(db.scalar(select(ReportSource)))

    def test_reweighting_cannot_skip_review_or_persist_on_failure(self):
        self.calculate()
        with self.sessions.begin() as db:
            task = db.get(Task, self.task)
            task.status = "submitted"
        self.api("PUT", PROJECT + "/weights", SELF_ONLY, 409)
        self.api("PUT", PROJECT + "/weights", {}, 422)
        with self.sessions() as db:
            self.assertEqual(db.get(Project, "demo-project").rules["weights"]["self"], 25)
            self.assertIsNone(db.scalar(select(RuleChange)))
