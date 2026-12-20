"""End-to-end attempt transitions with a real SQLite transaction and a local outbox."""
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import select

from test_c_contracts import CProjectCase, PROJECT
from app.assessment.workflow import ReplacedAttempt, ReturnScope
from app.core.models import AnswerArchive, Delivery, Project, QuestionBank, Task
from app.scoring.review import BLANK, FULL, TEXT_ONLY, SubmissionReview, detect_flags, rework_mode
from app.core.schemas import ReviewRules
from app.scoring.rules import RuleChange


RATINGS = {"q1": 3, "q2": 4, "q3": 5}


class Detection(unittest.TestCase):
    def test_thresholds_and_combined_flags(self):
        items = [{"id": str(i), "kind": "scale"} for i in range(85)] + [{"id": "text", "kind": "text"}]
        rules = ReviewRules(min_seconds_per_item=3, uniform_ratio=.95, blank_subjective_ids=["text"]).model_dump()
        for seconds in (254, 255):
            for count in (80, 81):
                for blank in (True, False):
                    with self.subTest(seconds=seconds, count=count, blank=blank):
                        answers = {str(i): 4 if i < count else 3 for i in range(85)}
                        answers["text"] = " \t" if blank else "行为事例"
                        flags, evidence = detect_flags(items, answers, seconds, rules)
                        expected = (["作答过快"] if seconds == 254 else []) + (["重复分值"] if count == 81 else [])
                        self.assertEqual(flags, expected + ([BLANK] if blank else []))
                        self.assertEqual(evidence["most_frequent"], count)
                        self.assertEqual(rework_mode(flags), FULL if expected else TEXT_ONLY if blank else None)
        self.assertEqual(detect_flags(items, {}, 3, rules, TEXT_ONLY)[0], [BLANK])
        self.assertEqual(detect_flags(items, {"text": "已补齐"}, 3, rules, TEXT_ONLY)[0], [])

    def test_na_is_not_a_rating(self):
        items = [{"id": str(i), "kind": "scale"} for i in range(10)]
        answers = {str(i): None for i in range(7)}
        answers.update({"7": 2, "8": 2, "9": 3})
        self.assertEqual(detect_flags(items, answers, 30, ReviewRules().model_dump())[0], ["无法评价较多"])


class ReviewFlow(CProjectCase):
    def configure(self, **settings):
        with self.sessions.begin() as db:
            project = db.get(Project, "demo-project")
            project.rules = {**project.rules, **settings}

    def answer(self, answers, *, submit=True, status=200, **fields):
        self.login("rater-demo")
        path = f"/tasks/{self.task}"
        info = self.api("GET", path)
        return self.api("PUT", path + "/answers", {"answers": answers, "submit": submit,
                        "revision": info["revision"], "attempt": info["attempt"], **fields}, status)

    def decide(self, action, attempt, status=200, key=None, **extra):
        self.login("hr-demo")
        if action in {"resend", "excluded"}:
            extra.setdefault("reason", "按复核记录处理")
        headers = {"Idempotency-Key": key} if key else {}
        return self.api("POST", PROJECT + f"/anomalies/{self.task}/{action}",
                        {"attempt": attempt, **extra}, status, headers=headers)

    def test_appeal_note_stays_internal_and_bound_to_review_round(self):
        self.configure(min_seconds=600)
        self.answer(RATINGS)
        notes = PROJECT + "/appeal-notes"
        path = notes + "/" + self.task
        body = {"attempt": 1, "text": "内部核对记录"}
        self.api("GET", notes, status=403)
        self.api("POST", path, body, 403)
        self.login("hr-demo")
        self.api("POST", path, {**body, "text": "   "}, 422)
        self.api("POST", path, {**body, "attempt": 2}, 409)
        for _ in range(2):
            self.api("POST", path, body, headers={"Idempotency-Key": "same-note"})
        self.assertEqual(self.api("GET", PROJECT + "/anomalies")[0]["disposition"], "pending")
        self.decide("resend", 1, reason="请重新填写")
        self.api("POST", path, body, 409)
        note, = self.api("GET", notes)
        self.assertEqual((note["task"], note["attempt"], note["text"]), (self.task, 1, body["text"]))
        self.assertNotIn(body["text"], str(self.api("GET", "/audit")))
        self.login("rater-demo")
        form = self.api("GET", f"/tasks/{self.task}")
        self.assertEqual(form["return_reason"], "请重新填写")
        self.assertNotIn(body["text"], str(form))
        self.assertNotIn(body["text"], str(self.api("GET", "/messages")))

    def test_repeated_return_clean_resubmission_and_stale_hr(self):
        self.configure(min_seconds=600, blank_subjective_ids=["q4"])
        self.answer(RATINGS)
        self.login("hr-demo")
        first, = self.api("GET", PROJECT + "/anomalies")
        self.assertEqual(first["flags"], ["作答过快", BLANK])
        self.assertEqual(first["rework_mode"], FULL)
        self.decide("resend", 1, 422, question_ids=["q4"])
        self.decide("resend", 1, 422, rework_mode=TEXT_ONLY)
        first_return = self.decide("resend", 1, key="first")
        self.assertEqual(first_return, {"status": "pending", "attempt": 2})
        self.assertEqual(self.decide("resend", 1, key="first"), first_return)
        self.decide("valid", 1, 409, key="first")
        self.decide("resend", 1, 409)
        self.login("rater-demo")
        form = self.api("GET", f"/tasks/{self.task}")
        self.assertEqual((form["answers"], form["started_at"], form["rework_mode"]), ({}, None, FULL))
        with self.sessions() as db:
            self.assertEqual(form["return_reason"], db.get(SubmissionReview, (self.task, 1)).reason)
        self.login("peer-demo")
        self.api("GET", f"/tasks/{self.task}", status=404)
        self.login("rater-demo")
        self.answer(RATINGS, attempt=1, status=409)
        self.answer(RATINGS, revision=None, status=409)
        self.answer({"q1": 4}, submit=False)
        self.assertEqual(self.api("GET", f"/tasks/{self.task}")["answers"], {"q1": 4})
        self.answer({**RATINGS, "q4": "第二轮"})
        self.decide("valid", 1, 409)
        self.assertEqual(self.decide("resend", 2, key="second")["attempt"], 3)
        self.configure(min_seconds=0)
        self.answer({**RATINGS, "q4": "第三轮"})
        self.login("hr-demo")
        third, = self.api("GET", PROJECT + "/anomalies")
        self.assertEqual((third["attempt"], third["flags"], third["disposition"]), (3, [], "pending"))
        self.assertEqual(self.api("GET", PROJECT + "/progress")[0]["under_review"], 1)
        self.decide("resend", 3, 409)
        self.decide("excluded", 2, 409)
        self.api("POST", PROJECT + "/close")
        self.api("POST", PROJECT + "/score", status=409)
        self.decide("valid", 3)
        self.decide("excluded", 3, 409)
        self.answer({**RATINGS, "q4": "第三轮"})
        self.login("hr-demo")
        self.api("POST", PROJECT + "/score")
        result = next(s for s in self.api("GET", PROJECT + "/scores") if s["subject_id"] == "subject-one")
        self.assertEqual((result["valid_count"], result["overall"]), (4, 4.02))
        with self.sessions() as db:
            reviews = db.scalars(select(SubmissionReview).order_by(SubmissionReview.attempt)).all()
            self.assertEqual([r.disposition for r in reviews], ["returned", "returned", "valid"])
            self.assertEqual([r.previous_attempt for r in reviews], [None, 1, 2])
            self.assertEqual(db.get(AnswerArchive, (self.task, 2)).answers["q4"], "第二轮")
            self.assertEqual(len(db.scalars(select(Delivery).where(Delivery.kind == "task_create")).all()), 2)
            for attempt in range(1, 4):
                self.assertIsNotNone(db.get(Delivery, f"complete:{self.task}:{attempt}"))
                notice = db.get(Delivery, f"anomaly:{self.task}:{attempt}:hr-demo")
                self.assertEqual(set(notice.payload), {"task_id", "attempt", "project_id", "url"})

    def test_text_only_preserves_ratings_and_other_text_even_on_draft_and_retry(self):
        self.configure(blank_subjective_ids=["q4"])
        with self.sessions.begin() as db:
            bank = db.get(QuestionBank, "demo-bank")
            bank.items = [*bank.items, {**bank.items[-1], "id": "q5"}]
        original = {**RATINGS, "q4": " \n", "q5": "原建议"}
        self.answer(original)
        self.decide("resend", 1, reason="补充建议")
        self.configure(min_seconds=600)
        self.login("rater-demo")
        path = f"/tasks/{self.task}"
        form = self.api("GET", path)
        self.assertEqual([q["id"] for q in form["items"]], ["q4"])
        self.assertEqual(form["rework_mode"], TEXT_ONLY)
        self.assertEqual(form["return_reason"], "补充建议")
        self.answer({"q1": 5, "q4": "补充"}, status=400)
        self.answer({"q5": "修改"}, submit=False, status=400)
        self.answer({"q4": "草稿"}, submit=False)
        self.assertEqual(self.api("GET", path)["answers"], {"q4": "草稿"})
        self.answer({"q4": "仍为初稿"})
        self.answer({"q4": "仍为初稿"})
        self.login("hr-demo")
        review, = self.api("GET", PROJECT + "/anomalies")
        self.assertEqual((review["disposition"], review["flags"]), ("pending", []))
        self.assertEqual(review["answers"], {**original, "q4": "仍为初稿"})
        self.decide("excluded", 2)
        with self.sessions() as db:
            self.assertEqual(db.get(AnswerArchive, (self.task, 1)).answers, original)
            self.assertEqual(db.get(ReturnScope, (self.task, 1)).question_ids, ["q4"])
            self.assertEqual(db.get(Task, self.task).disposition, "excluded")

    def test_missing_scope_cannot_unlock_scores(self):
        self.configure(blank_subjective_ids=["q4"])
        self.answer(RATINGS)
        self.decide("resend", 1)
        with self.sessions.begin() as db:
            db.delete(db.get(ReturnScope, (self.task, 1)))
        self.login("rater-demo")
        self.api("GET", f"/tasks/{self.task}", status=409)
        self.api("PUT", f"/tasks/{self.task}/answers", {"answers": RATINGS, "submit": True}, 409)

    def test_required_text_only_bypasses_validation_when_selected(self):
        with self.sessions.begin() as db:
            bank = db.get(QuestionBank, "demo-bank")
            bank.items = [*bank.items[:-1], {**bank.items[-1], "required": True}]
        self.answer(RATINGS, status=400)
        self.configure(blank_subjective_ids=["q4"])
        self.answer(RATINGS)
        self.decide("resend", 1)
        self.answer({})
        self.assertEqual(self.decide("resend", 2)["attempt"], 3)

    def test_replacement_and_extension_do_not_import_someone_elses_answers(self):
        self.configure(blank_subjective_ids=["q4"])
        self.answer(RATINGS)
        self.decide("resend", 1)
        with self.sessions.begin() as db:
            db.get(Task, self.task).attempt = 3  # a deadline extension after return
        self.login("rater-demo")
        self.assertEqual(self.api("GET", f"/tasks/{self.task}")["rework_mode"], TEXT_ONLY)
        with self.sessions.begin() as db:
            db.add(ReplacedAttempt(task_id=self.task, attempt=3, previous_rater="rater-demo",
                                   replacement="subject-three", snapshot={}))
            task = db.get(Task, self.task)
            task.attempt, task.rater_id = 4, "subject-three"
        self.login("subject-three")
        path = f"/tasks/{self.task}"
        form = self.api("GET", path)
        self.assertEqual((form["answers"], form["rework_mode"], len(form["items"])), ({}, None, 4))
        self.api("PUT", path + "/answers", {"answers": {**RATINGS, "q4": "新人"},
                 "submit": True, "revision": form["revision"], "attempt": 4})
        with self.sessions() as db:
            self.assertEqual(db.get(SubmissionReview, (self.task, 4)).disposition, "valid")

    def test_failed_reopen_rolls_back_and_closed_project_can_only_adjudicate(self):
        self.configure(min_seconds=600)
        self.answer(RATINGS)
        with patch("app.scoring.review.issue_tasks", side_effect=HTTPException(409, "重开失败")):
            self.decide("resend", 1, 409)
        with self.sessions() as db:
            self.assertIsNone(db.get(AnswerArchive, (self.task, 1)))
            self.assertIsNone(db.get(Delivery, f"task:{self.task}:2"))
            self.assertEqual(db.get(Task, self.task).attempt, 1)
            self.assertEqual(db.get(SubmissionReview, (self.task, 1)).disposition, "pending")
        self.api("POST", PROJECT + "/close")
        self.decide("resend", 1, 409)
        self.decide("valid", 1)

    def test_draft_rules_reject_invalid_scope_stale_writes_and_cross_project_actions(self):
        project = self.api("POST", "/projects", {"name": "规则测试", "bank_id": "demo-bank",
                           "participants": ["subject-one"]}, 201)
        base = "/projects/" + project["id"]
        self.api("POST", base + f"/anomalies/{self.task}/valid", status=404)
        path = base + "/review-rules"
        config = self.api("GET", path)
        body = {**config["rules"], "expected_version": config["version"], "blank_subjective_ids": ["q4"]}
        self.api("PUT", path, {**body, "blank_subjective_ids": ["q1"]}, 422)
        self.api("PUT", path, {**body, "uniform_ratio": 95}, 422)
        saved = self.api("PUT", path, body)
        self.assertNotEqual(saved["version"], config["version"])
        self.api("PUT", path, body, 409)
        self.api("POST", base + "/publish")
        self.api("PUT", path, {**body, "expected_version": saved["version"]}, 409)
        with self.sessions() as db:
            self.assertEqual(db.scalar(select(RuleChange)).version, saved["version"])
        self.login("rater-demo")
        self.api("GET", path, status=403)

    def test_old_query_and_missing_attempt_cannot_decide_second_round(self):
        self.configure(min_seconds=600)
        self.answer(RATINGS)
        self.login("hr-demo")
        path = PROJECT + f"/anomalies/{self.task}/"
        for decision in ("resend", "excluded"):
            self.api("POST", path + decision, status=422)
            self.api("POST", path + decision, {"reason": "  "}, status=422)
        self.api("POST", path + "resend", {"reason": "请核对"})
        progress = next(p for p in self.api("GET", PROJECT + "/progress") if p["id"] == "subject-one")
        self.assertEqual((progress["submitted"], progress["ever_submitted"], progress["refill"]), (3, 4, 1))
        self.answer(RATINGS)
        self.login("hr-demo")
        for decision in ("valid", "excluded", "resend"):
            self.api("POST", path + decision + "?attempt=1", status=409,
                     headers={"Idempotency-Key": "stale-" + decision})
            self.api("POST", path + decision, status=409)
        self.api("POST", path + "valid?attempt=2", {"attempt": 1}, status=422)
        second, = self.api("GET", PROJECT + "/anomalies")
        self.assertEqual((second["attempt"], second["disposition"]), (2, "pending"))
        self.api("POST", path + "excluded?attempt=2", {"reason": "复核后不计分"})

    def test_submission_receipt_and_queued_notice_are_attempt_scoped(self):
        from app.platform.delivery import cycle_once
        self.configure(min_seconds=600)
        self.login("rater-demo")
        url = f"/tasks/{self.task}/answers"
        body = {"answers": RATINGS, "submit": True, "attempt": 1}
        headers = {"Idempotency-Key": "submit-one"}
        receipt = self.api("PUT", url, body, headers=headers)
        self.assertEqual(receipt["receipt_id"], f"complete:{self.task}:1")
        self.assertEqual(self.api("PUT", url, body, headers=headers), receipt)
        self.api("PUT", url, {**body, "attempt": 2}, 409, headers=headers)
        self.decide("resend", 1)
        self.configure(min_seconds=0)
        self.answer(RATINGS)
        with patch("app.platform.delivery.SessionLocal", self.sessions), patch("app.platform.delivery.deliver", return_value="simulated") as send:
            cycle_once()
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, f"anomaly:{self.task}:1:hr-demo").status, "skipped")
            self.assertEqual(db.get(Delivery, f"anomaly:{self.task}:2:hr-demo").status, "simulated")
        alerts = [call.args[2] for call in send.call_args_list if call.args[0] == "anomaly_review"]
        self.assertEqual([entry["attempt"] for entry in alerts], [2])
        self.assertEqual(set(alerts[0]), {"task_id", "project_id", "attempt", "url"})

    def test_delivery_failure_preserves_review_and_task(self):
        from app.platform.delivery import cycle_once
        self.configure(min_seconds=600)
        self.answer(RATINGS)
        self.decide("resend", 1)
        with patch("app.platform.delivery.SessionLocal", self.sessions), patch("app.platform.delivery.deliver", side_effect=ValueError):
            cycle_once()
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, f"task:{self.task}:2").status, "failed")
            self.assertEqual(db.get(SubmissionReview, (self.task, 1)).disposition, "returned")
            self.assertEqual(db.get(Task, self.task).attempt, 2)
