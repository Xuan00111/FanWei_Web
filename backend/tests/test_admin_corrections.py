"""Only synthetic identities and in-memory SQLite. Exercise the real admin and reader APIs."""
from unittest import TestCase
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import create_engine, delete, func, select

import test_connected as fixture
from app.core.models import AnswerArchive, Audit, Delivery, Project, ProjectOfficer, QuestionBank, Report, Score, Task, User
from app.corrections.records import CorrectionLog
from app.platform.integrations import write_report
from app.scoring.adjustments import upgrade_manual_scores
from app.scoring.review import SubmissionReview
from app.scoring.runs import ReportSource, ScoreRun
from app.talent.ninebox import Axis, axis_data

PROJECT = "/projects/demo-project"
ADMIN = "/admin" + PROJECT
SUBJECT = "subject-one"
PERSON = ADMIN + "/people/" + SUBJECT
REASON = "核对登记表后更正"


class AdminCorrections(TestCase):
    call = fixture.Connected.call
    login = fixture.Connected.login
    staff = fixture.Connected.staff
    scored = fixture.Connected.scored
    report = fixture.Connected.report
    publish = fixture.Connected.publish
    allow_self = fixture.Connected.allow_self

    def setUp(self):
        fixture.Connected.setUp(self)
        with self.sessions.begin() as db:
            db.delete(db.get(ProjectOfficer, ("demo-project", "admin-demo")))
            self.tasks = {r.relation: r.id for r in db.scalars(select(Task).where(Task.subject_id == SUBJECT))}

    def admin(self):
        self.login("admin-demo")

    def form(self, relation="up"):
        url = ADMIN + "/tasks/" + self.tasks[relation]
        form = self.call("GET", url)
        return url, {k: form[k] for k in ("version", "revision", "attempt")} | {"reason": REASON}

    def edit(self, values, **kwargs):
        body = {"values": values, "version": self.call("GET", PERSON)["version"], "reason": REASON}
        return self.call("PUT", PERSON + "/scores", body, **kwargs)

    def config(self, url=ADMIN):
        item = self.call("GET", url)
        return {**item["config"], "version": item["version"], "reason": REASON}

    def test_only_admin_including_unassigned_and_draft(self):
        self.admin()
        row = self.call("GET", ADMIN)
        self.assertEqual(len(row["people"]), 3)
        self.assertNotIn("answers", str(row))
        url, payload = self.form()
        config = self.config()
        score = {"values": {"overall": 3}, "version": self.call("GET", PERSON)["version"], "reason": REASON}
        self.call("GET", PROJECT + "/scores", status=404)
        self.call("GET", ADMIN + "/people/peer-demo", status=404)
        for uid in ("hr-demo", "peer-demo", "manager-demo"):
            self.login(uid)
            for target in (ADMIN, PERSON, url, ADMIN + "/history"):
                self.call("GET", target, status=403)
            for target, data in ((ADMIN, config), (url, payload), (PERSON + "/scores", score)):
                self.call("PUT", target, data, 403)
        self.staff()
        draft = self.call("POST", "/projects", {"name": "新项目", "bank_id": "demo-bank",
                                                 "participants": [SUBJECT]}, 201)
        self.admin()
        path = "/admin/projects/" + draft["id"]
        self.call("GET", url.replace(ADMIN, path), status=404)
        self.call("PUT", path, {**self.config(path), "name": "调整后的项目"})
        self.assertEqual(self.config(path)["name"], "调整后的项目")
        with self.sessions.begin() as db:
            db.add(QuestionBank(id="demo-v2", name="第二版", version=2, items=db.get(QuestionBank, "demo-bank").items))
        self.assertTrue(self.call("GET", path)["can_switch_bank"])
        self.call("PUT", path, {**self.config(path), "bank_id": "demo-v2"})
        self.assertEqual(self.config(path)["bank_id"], "demo-v2")
        self.assertFalse(self.call("GET", ADMIN)["can_switch_bank"])
        self.assertEqual(self.config(), config)

    def test_project_and_rater_wording_preserve_draft_and_protect_stale_forms(self):
        self.login("rater-demo")
        path = "/tasks/" + self.tasks["down"]
        previous = self.call("GET", path)
        self.admin()
        config = self.config()
        update = {**config, "name": "核对后的年度项目", "prompts": {"q2": "项目专用问题"}}
        self.call("PUT", ADMIN, update)
        self.call("PUT", ADMIN, config, 409)
        url, payload = self.form("down")
        data = {**payload, "answers": {"q1": 2, "q2": None, "q4": "草稿"}, "prompts": {"q2": "个人专用问题"}}
        receipt = self.call("PUT", url, data, key="edit")
        self.assertEqual(receipt, self.call("PUT", url, data, key="edit"))
        self.call("PUT", url, {**data, "reason": "不同内容"}, 409, key="edit")
        self.call("PUT", url, data, 409)
        self.assertEqual(self.call("GET", self.form()[0])["items"][1]["prompt"], "项目专用问题")
        with self.sessions() as db:
            self.assertNotEqual(db.get(QuestionBank, "demo-bank").items[1]["prompt"], "项目专用问题")
        self.login("rater-demo")
        current = self.call("GET", path)
        self.assertEqual(current["items"][1]["prompt"], "个人专用问题")
        self.assertEqual(current["answers"], data["answers"])
        self.assertEqual(current["status"], "pending")
        for revision in (previous["revision"], payload["revision"], None):
            self.call("PUT", path + "/answers", {"answers": {}, "submit": False, "revision": revision}, 409)
        self.call("PUT", path + "/answers", {"answers": {"q1": 1}, "submit": False, "revision": current["revision"]})
        self.admin()
        self.assertEqual(self.call("GET", url)["answers"], {"q1": 1})
        self.call("PUT", url, {**self.form("down")[1], "prompts": {"q2": None}, "clear": ["q1"]})
        self.login("rater-demo")
        self.assertEqual(self.call("GET", path)["items"][1]["prompt"], "项目专用问题")
        self.assertEqual(self.call("GET", path)["answers"], {})

    def test_correct_closed_answers_recomputes_actual_scores_and_published_and_working_reports(self):
        self.scored()
        first = self.publish(self.report())
        second = self.report()
        work = "/reports/" + second["id"]
        published = "/reports/" + first["id"]
        text = {**second["content"], "development": "人工修订的发展建议"}
        self.call("PUT", work + "?revision=" + str(second["revision"]), text)
        with self.sessions() as db:
            notifications = db.scalar(select(func.count()).select_from(Delivery))
            raw = db.get(ScoreRun, db.get(ReportSource, first["id"]).run_id).result
        self.admin()
        other = self.call("GET", ADMIN + "/people/subject-two")
        url, data = self.form()
        secret = "请勿公开的原始评价"
        result = self.call("PUT", url, {**data, "answers": {"q1": 1, "q4": secret},
                                        "feedback": "建议进一步沟通目标。"})
        self.assertEqual(result["synced"], 2)
        effective = self.call("GET", PERSON)["result"]
        self.assertLess(effective["overall"], first["score"]["overall"])
        self.assertEqual(self.call("GET", ADMIN + "/people/subject-two"), other)
        self.assertEqual(self.call("GET", url)["answers"]["q4"], secret)
        with self.sessions() as db:
            self.assertEqual(notifications, db.scalar(select(func.count()).select_from(Delivery)))
            self.assertNotIn(secret, "".join(db.scalars(select(Audit.detail))))
            self.assertEqual(raw, db.scalar(select(ScoreRun).where(
                ScoreRun.subject_id == SUBJECT, ScoreRun.id != db.get(ReportSource, first["id"]).run_id)).result)
        self.staff()
        self.assertEqual(self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)[0]["overall"], effective["overall"])
        draft = self.call("GET", work)
        self.assertEqual(draft["content"]["development"], text["development"])
        self.assertEqual(draft["score"], effective)
        self.call("PUT", work + "?revision=" + str(draft["revision"] - 1), text, 409)
        self.login(SUBJECT)
        visible = self.call("GET", published)
        self.assertEqual(visible["score"], effective)
        self.assertNotIn(secret, str(visible))
        self.assertEqual(visible["status"], "published")
        self.assertEqual(visible["content"]["feedback"], "建议进一步沟通目标。")
        self.call("GET", work, status=404)
        self.login("peer-demo")
        self.call("GET", published, status=404)

    def test_manual_values_survive_recalculation_and_reset(self):
        self.scored()
        report = self.report()
        self.admin()
        original = self.call("GET", PERSON)
        values = {"overall": 4.75, "other_overall": 4.17, "dimensions": {"战略理解": {"self": 2, "up": 3}}}
        self.assertEqual(self.edit(values)["synced"], 1)
        current = self.call("GET", PERSON)
        self.assertEqual(current["base"], original["base"])
        self.assertEqual(current["result"]["dimensions"]["战略理解"]["groups"]["up"], 3)
        self.assertEqual(current["result"]["dimensions"]["战略理解"]["other"], 3.5)
        self.assertEqual(current["result"]["dimensions"]["战略理解"]["weighted"], 2.93)
        self.assertEqual(current["result"]["overall"], 4.75)
        self.call("PUT", PERSON + "/scores", {"version": original["version"], "reason": REASON, "values": {}}, 409)
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.assertEqual(self.call("GET", "/reports/" + report["id"])["score"], current["result"])
        self.assertEqual(self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)[0]["overall"], 4.75)
        self.admin()
        self.edit({})
        self.assertEqual(self.call("GET", PERSON)["result"], original["base"])
        self.assertEqual(len(self.call("GET", ADMIN + "/history?subject=" + SUBJECT)), 2)

    def test_project_weights_synchronize_all_preserving_explicit_values(self):
        self.scored()
        rows = [self.report(s) for s in (SUBJECT, "subject-two", "subject-three")]
        self.admin()
        self.edit({"overall": 4.19})
        data = self.config()
        data.update(weights={"self": 100, "up": 0, "peer": 0, "down": 0},
                    prompts={"q1": "更正已结项问卷的题干"})
        self.assertEqual(self.call("PUT", ADMIN, data)["synced"], 3)
        self.staff()
        for row in rows:
            current = self.call("GET", "/reports/" + row["id"])
            detail = self.call("GET", PROJECT + "/scores?detail=" + row["subject_id"])[0]
            self.assertEqual(current["score"]["overall"], detail["overall"])
            self.assertEqual(detail["weights"], data["weights"])
            self.assertEqual(detail["item_groups"]["q1"]["prompt"], data["prompts"]["q1"])
        self.assertEqual(self.call("GET", "/reports/" + rows[0]["id"])["score"]["overall"], 4.19)

    def test_invalid_or_stale_commands_and_failed_report_writes_are_atomic(self):
        self.scored()
        report = self.report()
        self.admin()
        url, data = self.form()
        old = self.call("GET", url)
        for invalid, status in (({"answers": {"wrong": 1}}, 422), ({"answers": {"q1": 6}}, 400),
                                ({"answers": {"q1": True}}, 422), ({"clear": ["q1"]}, 400),
                                ({"answers": {"q4": "x" * 2001}}, 400), ({"attempt": 2}, 409),
                                ({"reason": " "}, 422), ({"revision": 2}, 409)):
            self.call("PUT", url, {**data, **invalid}, status)
        for values in ({"overall": "4"}, {"overall": 3.333}, {"overall": True}, {"overall": 6},
                       {"dimensions": {"不存在": {"weighted": 2}}}, {"dimensions": {"团队发展": {"self": 0}}}):
            self.edit(values, status=422)
        self.call("PUT", ADMIN, {**self.config(), "weights": {"self": 100}}, 422)
        self.call("PUT", ADMIN, {**self.config(), "bank_id": "unknown"}, 409)
        with patch("app.reports.synchronize.write_report", side_effect=HTTPException(503, "同步失败")):
            self.call("PUT", url, {**data, "answers": {"q1": 1}}, 503, key="retry")
        self.assertEqual(self.call("GET", url), old)
        self.assertEqual(self.call("GET", PERSON)["result"], report["score"])
        self.assertFalse(self.call("GET", ADMIN + "/history"))
        self.call("PUT", url, {**data, "answers": {"q1": 1}}, key="retry")

    def test_excluded_pending_and_explicit_submission(self):
        with self.sessions.begin() as db:
            db.get(Task, self.tasks["peer"]).disposition = "excluded"
        self.admin()
        url, data = self.form("peer")
        self.call("PUT", url, {**data, "answers": {"q3": 1}})
        self.assertEqual(self.call("GET", url)["disposition"], "excluded")
        self.assertEqual(self.call("GET", PERSON)["base"]["valid_count"], 2)
        self.call("PUT", url, {**self.form("peer")[1], "confirm_valid": True})
        self.assertEqual(self.call("GET", PERSON)["base"]["valid_count"], 3)
        url, data = self.form("down")
        self.call("PUT", url, {**data, "confirm_valid": True, "answers": {"q1": 1}}, 400)
        self.call("PUT", url, {**data, "confirm_valid": True, "answers": {"q1": 1, "q2": 2, "q3": 3}})
        self.assertEqual(self.call("GET", PERSON)["base"]["valid_count"], 4)
        with self.sessions() as db:
            review = db.get(SubmissionReview, (self.tasks["down"], 1))
            self.assertEqual((review.reviewer_id, review.disposition), ("admin-demo", "valid"))
            self.assertIsNotNone(db.get(Delivery, f"complete:{self.tasks['down']}:1"))
        self.login("rater-demo")
        self.call("PUT", "/tasks/" + self.tasks["down"] + "/answers",
                  {"answers": {"q1": 5}, "submit": False}, 409)

    def test_imported_score_with_no_raw_answers_is_editable_and_restorable(self):
        self.scored()
        row = self.publish(self.report())
        with self.sessions.begin() as db:
            db.execute(delete(ReportSource).where(ReportSource.report_id == row["id"]))
            db.execute(delete(ScoreRun).where(ScoreRun.subject_id == SUBJECT))
            db.execute(delete(Task).where(Task.subject_id == SUBJECT))
        self.admin()
        self.assertTrue(self.call("GET", PERSON)["imported"])
        self.edit({"dimensions": {"战略理解": {"weighted": 1.5}}})
        new = self.call("GET", PERSON)["result"]
        self.assertLess(new["overall"], row["score"]["overall"])
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.assertEqual(self.call("GET", "/reports/" + row["id"])["score"], new)
        self.admin()
        self.edit({})
        self.assertEqual(self.call("GET", PERSON)["result"], row["score"])
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.assertEqual(self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)[0]["overall"], row["score"]["overall"])

    def test_early_manual_result_does_not_lock_tasks_and_survives_close(self):
        self.admin()
        self.edit({"overall": 3.98})
        with self.sessions() as db:
            self.assertIsNone(db.get(Score, ("demo-project", SUBJECT)))
        self.login("rater-demo")
        path = "/tasks/" + self.tasks["down"]
        self.call("PUT", path + "/answers", {"answers": {"q1": 3, "q2": 4, "q3": 5}, "submit": True})
        self.scored()
        self.assertEqual(self.report()["score"]["overall"], 3.98)

    def test_text_only_rework_preserves_admin_edits_without_expanding_rater_scope(self):
        with self.sessions.begin() as db:
            p = db.get(Project, "demo-project")
            p.rules = {**p.rules, "blank_subjective_ids": ["q4"]}
        self.login("rater-demo")
        task = self.tasks["down"]
        path = "/tasks/" + task
        original = {"q1": 2, "q2": 3, "q3": 4}
        self.call("PUT", path + "/answers", {"submit": True, "answers": original})
        self.staff()
        self.call("POST", PROJECT + "/anomalies/" + task + "/resend", {"attempt": 1, "reason": "补充建议"})
        self.admin()
        url, data = self.form("down")
        self.assertEqual(data["attempt"], 2)
        self.assertEqual(self.call("GET", url)["answers"], original)
        self.call("PUT", url, {**data, "clear": ["q1"]}, 400)
        self.call("PUT", url, {**data, "answers": {"q1": 5}})
        self.login("rater-demo")
        form = self.call("GET", path)
        self.assertEqual([q["id"] for q in form["items"]], ["q4"])
        self.assertEqual(form["answers"], {})
        command = {"revision": form["revision"], "attempt": 2, "submit": True}
        self.call("PUT", path + "/answers", {**command, "answers": {"q1": 1, "q4": "填写"}}, 400)
        self.call("PUT", path + "/answers", {**command, "answers": {"q4": "已补填"}})
        with self.sessions() as db:
            self.assertEqual(db.get(AnswerArchive, (task, 1)).answers, original)
            self.assertEqual(db.get(Task, task).answers, {**original, "q1": 5, "q4": "已补填"})

    def test_incomplete_import_requires_explicit_choice_and_keeps_all_samples_by_default(self):
        self.scored()
        report = self.report()
        with self.sessions.begin() as db:
            db.execute(delete(ReportSource).where(ReportSource.report_id == report["id"]))
            db.execute(delete(ScoreRun).where(ScoreRun.subject_id == SUBJECT))
            db.delete(db.get(Task, self.tasks["peer"]))
        self.admin()
        url, body = self.form("up")
        body.update(answers={"q1": 1})
        self.call("PUT", url, body, 409)
        self.call("PUT", url, {**body, "incomplete_action": "preserve"})
        self.assertEqual(self.call("GET", url)["answers"]["q1"], 1)
        self.assertEqual(self.call("GET", PERSON)["result"], report["score"])
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.admin()
        self.assertEqual(self.call("GET", PERSON)["result"], report["score"])
        self.call("PUT", url, {**self.form("up")[1], "answers": {"q1": 2}, "incomplete_action": "recalculate"})
        person = self.call("GET", PERSON)
        self.assertFalse(person["imported"])
        self.assertEqual(person["result"]["valid_count"], 2)
        self.assertNotEqual(person["result"]["overall"], report["score"]["overall"])

    def test_previous_publications_and_private_journal_are_not_overwritten(self):
        self.scored()
        old = self.publish(self.report())
        new = self.publish(self.report())
        self.admin()
        receipt = self.edit({"overall": 4.42})
        self.assertEqual(receipt["synced"], 1)
        with self.sessions() as db:
            first = db.get(Report, old["id"])
            self.assertEqual((first.score, first.content, first.revision), (old["score"], old["content"], old["revision"]))
            self.assertEqual(db.get(Report, new["id"]).score["overall"], 4.42)
            saved = db.get(CorrectionLog, receipt["id"])
            self.assertEqual(saved.before["result"], new["score"])
            self.assertEqual(saved.reports[0]["content"], new["content"])
            self.assertEqual(saved.after["result"]["overall"], 4.42)
        self.login(SUBJECT)
        public = self.call("GET", "/reports/" + new["id"])
        self.assertTrue(public["score"]["adjusted"])
        self.assertNotIn(REASON, str(public))
        self.call("GET", ADMIN + "/history", status=403)

    def test_comparisons_ninebox_and_anonymous_export_read_the_corrected_records(self):
        self.scored()
        reports = [self.publish(self.report(uid)) for uid in (SUBJECT, "subject-two", "subject-three")]
        self.admin()
        self.call("PUT", ADMIN, {**self.config(), "prompts": {"q1": "项目第一题"}})
        url, data = self.form()
        self.call("PUT", url, {**data, "answers": {"q1": 1, "q4": "核实后的文字"},
                               "prompts": {"q1": "上级卷的第一题"}})
        self.edit({"overall": 4.88, "dimensions": {"团队发展": {"weighted": 3.32}}})
        with self.sessions() as db:
            project = db.get(Project, "demo-project")
            for scope, expected in (("all", 4.88), ("dim:团队发展", 3.32)):
                self.assertEqual(axis_data(db, Axis(src="360", scope=scope), project, {})[1][SUBJECT], expected)
        self.staff()
        params = {"projects": ["demo-project"], "group": "department"}
        group, = self.call("POST", "/analytics/comparisons", params)["items"]
        expected = round((4.88 + sum(row["score"]["overall"] for row in reports[1:])) / 3, 2)
        self.assertEqual((group["count"], group["overall"]), (3, expected))
        scope = {"projects": ["demo-project"], "people": [SUBJECT]}
        export, = self.call("POST", "/exports/evaluations?preview=false", scope)["items"]
        self.assertEqual(export["questions"][0]["prompt"], "项目第一题")
        up = next(r for r in export["responses"] if r["relation"] == "up")
        self.assertEqual(up["prompts"]["q1"], "上级卷的第一题")
        self.assertEqual((up["answers"]["q1"], up["answers"]["q4"]), (1, "核实后的文字"))
        for secret in (self.tasks["up"], "manager-demo", "李文", REASON):
            self.assertNotIn(secret, str(export))

    def test_anonymous_thresholds_still_suppress_dependent_scores(self):
        with self.sessions.begin() as db:
            project = db.get(Project, "demo-project")
            project.rules = {**project.rules, "min_other_raters": 5}
        self.scored()
        row = self.report()
        self.admin()
        url, data = self.form()
        self.call("PUT", url, {**data, "answers": {"q2": 1}})
        self.edit({"dimensions": {"团队发展": {"self": 3.53}}})
        self.staff()
        current = self.call("GET", "/reports/" + row["id"])["score"]
        self.assertIsNone(current["overall"])
        self.assertIsNone(current["other_overall"])
        self.assertIsNone(current["dimensions"]["团队发展"]["groups"]["up"])
        self.assertEqual(current["dimensions"]["团队发展"]["self"], 3.53)

    def test_legacy_other_only_score_can_be_adjusted_then_restored_exactly(self):
        legacy = {"overall": 3.21, "dimensions": {"团队发展": {"self": 3.3, "other": 3.21}}}
        with self.sessions.begin() as db:
            db.add(Score(project_id="demo-project", subject_id=SUBJECT, result=legacy))
            db.add(Report(project_id="demo-project", subject_id=SUBJECT, version=1, status="published",
                          score=legacy, source="legacy", content={"development": "人工记录"}))
        self.admin()
        self.edit({"overall": 4.3})
        with self.sessions() as db:
            report = db.scalar(select(Report))
            self.assertEqual(report.content["development"], "人工记录")
            self.assertIn("4.30", report.content["summary"])
        self.edit({})
        self.assertEqual(self.call("GET", PERSON)["result"], legacy)

    def test_legacy_missing_sample_count_and_weights_does_not_erase_totals(self):
        self.scored()
        report = self.publish(self.report())
        legacy = {"overall": 3.21, "dimensions": {"团队发展": {"self": 3.3, "other": 3.21}}}
        with self.sessions.begin() as db:
            db.execute(delete(ReportSource).where(ReportSource.report_id == report["id"]))
            db.execute(delete(ScoreRun).where(ScoreRun.subject_id == SUBJECT))
            db.get(Score, ("demo-project", SUBJECT)).result = legacy
            db.get(Report, report["id"]).score = legacy
        self.admin()
        self.edit({"dimensions": {"团队发展": {"self": 3.25, "up": 4.18}}})
        current = self.call("GET", PERSON)
        self.assertEqual(current["result"]["overall"], 3.21)
        self.assertEqual(current["result"]["dimensions"]["团队发展"],
                         {"self": 3.25, "other": 3.21, "groups": {"up": 4.18}})
        self.assertTrue(current["incomplete"])
        url, command = self.form()
        self.assertIsNone(self.call("GET", url)["valid_count"])
        self.call("PUT", url, {**command, "answers": {"q1": 1}}, 409)
        self.call("PUT", url, {**command, "answers": {"q1": 1}, "incomplete_action": "preserve"})
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.assertEqual(self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)[0]["overall"], 3.21)
        self.login(SUBJECT)
        self.assertEqual(self.call("GET", "/reports/" + report["id"])["score"], current["result"])
        self.admin()
        self.edit({})
        self.assertEqual(self.call("GET", PERSON)["result"], legacy)
        self.call("PUT", url, {**self.form()[1], "answers": {"q1": 2}, "incomplete_action": "recalculate"})
        recomputed = self.call("GET", PERSON)
        self.assertFalse(recomputed["imported"])
        self.assertEqual(recomputed["result"]["valid_count"], 3)
        self.assertTrue(recomputed["reports"][0]["matches_score"])

    def test_null_legacy_count_and_missing_weights_preserve_known_scores(self):
        legacy = {"valid_count": None, "overall": 4.17, "other_overall": 4.03, "dimensions": {
            "战略理解": {"self": 3.5, "groups": {"up": 4.03}, "other": 4.03, "weighted": 4.17}}}
        with self.sessions.begin() as db:
            db.add(Score(project_id="demo-project", subject_id=SUBJECT, result=legacy))
        self.admin()
        self.assertTrue(self.call("GET", PERSON)["incomplete"])
        self.edit({"dimensions": {"战略理解": {"self": 2.71}}})
        result = self.call("GET", PERSON)["result"]
        self.assertEqual((result["overall"], result["other_overall"]), (4.17, 4.03))
        self.assertEqual(result["dimensions"]["战略理解"]["weighted"], 4.17)
        self.edit({"overall": 4.36})
        self.assertEqual(self.call("GET", PERSON)["result"]["overall"], 4.36)
        self.edit({})
        self.assertEqual(self.call("GET", PERSON)["result"], legacy)

    def test_preserved_import_survives_replacement_sample_and_score_reset(self):
        self.scored()
        report = self.publish(self.report())
        with self.sessions.begin() as db:
            db.execute(delete(ReportSource).where(ReportSource.report_id == report["id"]))
            db.execute(delete(ScoreRun).where(ScoreRun.subject_id == SUBJECT))
            db.delete(db.get(Task, self.tasks["peer"]))
        self.admin()
        url, body = self.form("down")
        self.call("PUT", url, {**body, "confirm_valid": True, "answers": {"q1": 1, "q2": 1, "q3": 1},
                               "incomplete_action": "preserve"})
        # The replacement is NOT the missing peer response, even with the same count.
        self.assertEqual(self.call("GET", PERSON)["retained"], report["score"]["valid_count"])
        for manual in (None, {"overall": 4.94}, {}):
            if manual is not None:
                self.edit(manual)
            self.staff()
            self.call("POST", PROJECT + "/score")
            expected = 4.94 if manual else report["score"]["overall"]
            self.assertEqual(self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)[0]["overall"], expected)
            self.assertFalse(self.call("GET", "/reports/" + report["id"] + "/changes")["changed"])
            self.admin()
            self.assertTrue(self.call("GET", PERSON)["imported"])
        url, body = self.form("down")
        self.call("PUT", url, {**body, "answers": {"q2": 3}}, 409)
        self.call("PUT", url, {**body, "answers": {"q2": 3}, "incomplete_action": "recalculate"})
        person = self.call("GET", PERSON)
        self.assertFalse(person["imported"])
        self.assertNotEqual(person["result"]["overall"], report["score"]["overall"])
        self.assertTrue(person["reports"][0]["matches_score"])
        self.staff()
        self.call("POST", PROJECT + "/score")
        self.assertFalse(self.call("GET", "/reports/" + report["id"] + "/changes")["changed"])

    def test_draft_roster_cannot_silently_delete_an_admin_score(self):
        self.staff()
        draft = {"name": "验证草稿名单", "bank_id": "demo-bank", "participants": [SUBJECT, "subject-two"]}
        path = "/projects/" + self.call("POST", "/projects", draft, 201)["id"]
        who = "/admin" + path + "/people/" + SUBJECT
        self.admin()
        self.call("PUT", who + "/scores", {"version": self.call("GET", who)["version"], "reason": REASON,
                                           "values": {"overall": 4.92}})
        self.staff()
        self.call("PATCH", path, {**draft, "participants": ["subject-two"]}, 409)
        self.call("PATCH", path, {**draft, "participants": [SUBJECT]})
        self.admin()
        data = self.call("GET", who)
        self.assertEqual(data["values"]["overall"], 4.92)
        self.call("PUT", who + "/scores", {"version": data["version"], "reason": REASON, "values": {}})
        self.staff()
        self.call("PATCH", path, {**draft, "participants": ["subject-two"]})

    def test_revoked_readers_and_demoted_admin_cannot_reuse_prior_access(self):
        self.scored()
        report = self.publish(self.report())
        url = "/reports/" + report["id"]
        self.admin()
        body = {"values": {"overall": 4.02}, "reason": REASON, "version": self.call("GET", PERSON)["version"]}
        self.call("PUT", PERSON + "/scores", body, key="first-save")
        self.staff()
        grants = self.call("GET", url + "/grants")
        self.call("PATCH", url + "/grants", {"revision": grants["revision"],
                  "grant_revision": grants["grant_revision"],
                  "changes": [{"recipient_id": SUBJECT, "can_view": False}]})
        self.admin()
        self.edit({"overall": 4.93})
        self.login(SUBJECT)
        self.call("GET", url, status=404)
        self.assertNotIn(report["id"], [r["id"] for r in self.call("GET", "/reports")])
        self.admin()
        with self.sessions.begin() as db:
            db.get(User, "admin-demo").role = "hr"
        self.call("PUT", PERSON + "/scores", body, status=403, key="first-save")
        self.call("GET", ADMIN + "/history", status=403)
        with self.sessions() as db:
            self.assertEqual(db.get(Report, report["id"]).score["overall"], 4.93)
            self.assertEqual(db.scalar(select(func.count()).select_from(CorrectionLog)), 2)

    def test_project_reweight_late_failure_rolls_back_every_person_then_retries_once(self):
        self.scored()
        reports = [self.report(uid) for uid in (SUBJECT, "subject-two", "subject-three")]
        self.admin()
        original = self.config()
        body = {**original, "weights": {"self": 100, "peer": 0, "up": 0, "down": 0}, "prompts": {"q1": "新题干"}}
        seen = []

        def fail_last(score, **kwargs):
            seen.append(score)
            if len(seen) == 3:
                raise HTTPException(503, "最后一份生成失败")
            return write_report(score, **kwargs)

        with patch("app.reports.synchronize.write_report", side_effect=fail_last):
            self.call("PUT", ADMIN, body, 503, key="bulk")
        self.assertEqual(len(seen), 3)
        self.assertEqual(self.config(), original)
        self.assertFalse(self.call("GET", ADMIN + "/history"))
        with self.sessions() as db:
            for report in reports:
                saved = db.get(Report, report["id"])
                self.assertEqual((saved.revision, saved.score, saved.content),
                                 (report["revision"], report["score"], report["content"]))
                self.assertEqual(db.get(Score, ("demo-project", report["subject_id"])).result, report["score"])
        result = self.call("PUT", ADMIN, body, key="bulk")
        self.assertEqual(result["synced"], 3)
        self.assertEqual(self.call("PUT", ADMIN, body, key="bulk"), result)
        self.assertEqual(len(self.call("GET", ADMIN + "/history")), 1)

    def test_manual_paragraph_survives_successive_corrections_restore_uses_latest_score(self):
        self.scored()
        report = self.report()
        url = "/reports/" + report["id"]
        content = {**report["content"], "summary": "人工确认过的解读。"}
        self.call("PUT", url + "?revision=" + str(report["revision"]), content)
        self.admin()
        for score in (1, 4.44, 5):
            self.edit({"overall": score})
        self.staff()
        current = self.call("GET", url)
        self.assertEqual(current["content"]["summary"], content["summary"])
        restore = self.call("POST", url + "/sections/summary/generate",
                            {"restore": True, "revision": current["revision"]})
        self.assertIn("5.00", restore["value"])
        self.assertNotIn("4.44", restore["value"])


class CorrectionSchema(TestCase):
    def test_upgrade_existing_trial_scores_twice_preserves_values(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        with engine.begin() as conn:
            conn.exec_driver_sql('CREATE TABLE manual_scores ("values" JSON, original JSON)')
            conn.exec_driver_sql('INSERT INTO manual_scores VALUES (?, ?)', ('{"overall":4.13}', '{"overall":3.21}'))
        upgrade_manual_scores(engine)
        upgrade_manual_scores(engine)
        with engine.connect() as conn:
            row = conn.exec_driver_sql('SELECT "values", original, preserve_import FROM manual_scores').one()
            self.assertEqual(tuple(row), ('{"overall":4.13}', '{"overall":3.21}', 0))
