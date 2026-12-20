"""B workflow regressions. Each test owns its project in the temporary demo DB."""
import unittest
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from test_workflow import workflow_client
from app.assessment.api import apply_scheduled_reminders
from app.assessment.workflow import ReplacedAttempt
from app.core.db import SessionLocal
from app.core.models import Delivery, Project, Task

def date(days):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat(timespec="seconds")

class AssessmentRevision(unittest.TestCase):
    def call(self, method, path, body=None, expected=200):
        response = self.client.request(method, '/api' + path, json=body)
        self.assertEqual(response.status_code, expected, response.text[:500])
        return response.json()

    def login(self, actor):
        self.call("POST", "/auth/demo/" + actor)

    def setUp(self):
        self.client = self.enterContext(workflow_client())
        self.login("hr-demo")
        self.items = [{"id": f"B-0{i}", "category": "协同", "dimension": "沟通",
                       "subdimension": "倾听", "definition": "测试定义", "benchmark": "测试参照",
                       "prompt": f"模拟行为 {i}"} for i in range(5)]
        self.items.append({"id": "text", "kind": "text", "dimension": "沟通", "max_chars": 5, "prompt": "举例"})
        self.bank = self.call("POST", "/banks", {"name": "统一样本", "items": self.items, "unified": True}, 201)
        self.body = {"name": "修订测试", "bank_id": self.bank["id"], "participants": ["subject-one","subject-two"],
                     "automatic_relationships": True, "end_at": date(3),
                     "rules": {"max_raters": 3, "relation_min": {"up": 1, "peer": 1},
                               "seconds_per_question": 3, "flag_empty_feedback": True}}
        self.pid = self.call("POST", "/projects", self.body, 201)["id"]
        self.base = "/projects/" + self.pid
        self.rel = self.base + "/relations/subject-one"
        self.assignments = [{"rater_id": uid, "relation": key} for uid,key in (
            ("subject-one","self"), ("manager-demo","up"), ("peer-demo","peer"))]
        self.answers = {**{f"B-0{i}": 4 for i in range(5)}, "text": "无"}

    def publish(self):
        self.call("POST", self.base + "/publish")
        self.login("manager-demo")
        self.call("PUT", self.rel, {"assignments": self.assignments})

    def peer_task(self):
        self.login("peer-demo")
        return "/tasks/" + next(t["id"] for t in self.call("GET", "/tasks")
                                if t["project_id"] == self.pid and t["subject_id"] == "subject-one")

    def test_model_version_binding(self):
        fields = {"category": "协同", "code": "C01", "name": "沟通", "low": "示例"}
        model = self.call("POST", "/competency-models", {"name": "通用", "items": [fields]}, 201)
        second = self.call("POST", "/competency-models", {"name": "通用", "items": [{**fields, "active": False}]}, 201)
        self.assertEqual(second["version"], model["version"] + 1)
        q = {**self.items[0], "model_id": second["id"], "competency_code": "C01"}
        body = {"name": "模型绑定", "items": [q], "unified": True}
        self.call("POST", "/banks", body, 400)
        q["model_id"] = model["id"]
        self.assertEqual(self.call("POST", "/banks", body, 201)["items"][0]["competency_code"], "C01")
        self.login("peer-demo")
        self.call("GET", "/competency-models", expected=403)

    def test_rules_draft_and_manager_boundaries(self):
        self.assertEqual(self.bank["items"][0]["benchmark"], "测试参照")
        duplicate = [self.items[0], {**self.items[1], "prompt": self.items[0]["prompt"]}]
        self.call("POST", "/banks", {"name": "重复", "items": duplicate, "unified": True}, 400)
        self.call("POST", "/projects", {**self.body, "rules": {"weights": {"self": 22}}}, 422)
        changed = self.call("PATCH", self.base, {**self.body, "participants": ["subject-one"], "automatic_relationships": False})
        self.assertEqual(len(changed["participants"]), 1)
        self.login("manager-demo")
        self.call("PUT", self.rel, {"assignments": self.assignments}, 409)
        self.login("hr-demo")
        self.assertEqual(self.call("POST", self.base + "/precheck")["expected"], 1)
        self.call("POST", self.base + "/publish")
        self.call("PATCH", self.base, self.body, 409)
        self.call("PUT", self.rel, {"assignments": self.assignments}, 403)
        self.login("manager-demo")
        self.call("PUT", self.rel, {"assignments": [self.assignments[0], {"rater_id": "peer-demo", "relation": "up"}]}, 400)
        self.call("PUT", self.rel, {"assignments": self.assignments + [{"rater_id": "rater-demo", "relation": "down"}]}, 400)
        self.assertEqual(self.call("PUT", self.rel, {"assignments": self.assignments})["review"], "review")
        self.login("hr-demo")
        self.assertEqual(self.call("POST", self.rel + "/reject")["review"], "returned")

    def test_roster_counts_exclude_current_subject_and_self_ratings(self):
        self.publish()
        first = {p["id"]: p for p in self.call("GET", self.rel)["candidates"]}
        self.assertIn("position", first["peer-demo"])
        self.assertEqual(first["peer-demo"]["other_subject_count"], 0)
        next_rel = self.base + "/relations/subject-two"
        second = {p["id"]: p for p in self.call("GET", next_rel)["candidates"]}
        self.assertEqual(second["peer-demo"]["other_subject_count"], 1)
        self.assertEqual(second["subject-one"]["other_subject_count"], 0)

    def test_item_reminders_expiry_and_extension(self):
        self.publish()
        self.call("PUT", self.base + "/relations/subject-two",
                  {"assignments": [{"rater_id": "subject-two", "relation": "self"}, *self.assignments[1:]]})
        path = self.peer_task()
        self.call("PUT", path + "/answers", {"answers": {"B-00": 2}})
        self.login("hr-demo")
        self.assertEqual(self.call("POST", self.base + "/remind"), {"queued": 6, "skipped": 0})
        self.assertEqual(self.call("POST", self.base + "/remind")["skipped"], 6)
        self.login("peer-demo")
        reminded = [t for t in self.call("GET","/tasks") if t["project_id"] == self.pid]
        self.assertEqual(len(reminded), 2)
        self.assertTrue(all(t["reminder"]["created_at"] for t in reminded))
        self.login("hr-demo")
        with SessionLocal.begin() as db:
            jobs = list(db.scalars(select(Delivery).where(Delivery.id.startswith("answer-remind:" + self.pid))))
            self.assertTrue(all(j.payload["task_ids"] == [j.payload["task_id"]] for j in jobs))
            db.get(Project, self.pid).end_at = date(-1)
        apply_scheduled_reminders()
        self.call("POST", self.base + "/remind", expected=409)
        self.login("peer-demo")
        self.call("GET", path, expected=409)
        self.login("hr-demo")
        self.assertEqual(self.call("PATCH", self.base + "/deadline", {"end_at": date(5)})["queued"], 6)
        self.login("peer-demo")
        detail = self.call("GET", path)
        self.assertEqual((detail["attempt"], detail["answers"]), (2, {"B-00": 2}))
        self.assertTrue(all(not t.get("reminder") for t in self.call("GET","/tasks") if t["project_id"] == self.pid))
        self.login("hr-demo")
        self.call("POST", self.base + "/close")
        self.call("PATCH", self.base + "/deadline", {"end_at": date(7)}, 409)

    def test_unchanged_draft_can_be_saved_again_after_precheck(self):
        draft = self.call("GET", self.base)
        body = {**self.body, "rules": draft["rules"], "expected_rules_version": draft["rules_version"]}
        saved = self.call("PATCH", self.base, body)
        self.call("POST", self.base + "/precheck")
        self.assertEqual(saved["rules_version"], self.call("GET", self.base)["rules_version"])
        self.call("PATCH", self.base, {**body, "expected_rules_version": saved["rules_version"]})

    def test_project_edit_does_not_overwrite_new_review_settings(self):
        draft = self.call("GET", self.base)
        config = self.call("GET", self.base + "/review-rules")
        self.assertEqual(config["rules"]["min_seconds_per_item"], 3)
        self.assertTrue(config["rules"]["flag_empty_feedback"])
        updated = self.call("PUT", self.base + "/review-rules", {
            "expected_version": config["version"], "min_seconds": 42, "min_seconds_per_item": None,
            "blank_subjective_ids": ["text"]})
        self.assertIsNone(updated["rules"]["min_seconds_per_item"])
        self.assertTrue(updated["rules"]["flag_empty_feedback"])
        self.assertEqual(updated["rules"]["min_seconds"], 42)
        self.call("PATCH", self.base, {**self.body, "expected_rules_version": draft["rules_version"]}, 409)
        current = self.call("GET", self.base)
        self.assertIsNone(current["rules"]["seconds_per_question"])
        self.assertEqual(current["rules"]["blank_subjective_ids"], ["text"])
        self.call("PATCH", self.base, {**self.body, "rules": current["rules"],
                  "expected_rules_version": current["rules_version"]})
        self.assertEqual(self.call("GET", self.base + "/review-rules"), updated)

    def test_full_retake_and_replacement_hide_prior_answers(self):
        self.publish()
        path = self.peer_task()
        self.call("PUT", path + "/answers", {"answers": {**self.answers, "text": "超过五个字限制"}}, 400)
        body = {"answers": self.answers, "submit": True}
        self.call("PUT", path + "/answers", body)
        self.call("PUT", path + "/answers", body)
        self.login("hr-demo")
        self.assertEqual(self.call("GET", self.base)["pending_anomalies"], 1)
        self.assertTrue(any(r["project_id"] == self.pid for r in self.call("GET", "/tasks/workspace")["anomaly_reviews"]))
        anomaly = self.call("GET", self.base + "/anomalies")[0]
        self.assertEqual(set(anomaly["flags"]), {"作答过快", "重复分值", "开放题疑似无效"})
        self.call("POST", self.base + "/anomalies/" + anomaly["id"] + "/resend", {"reason": "请重新评价"})
        self.login("peer-demo")
        self.assertNotIn("anomaly_reviews", self.call("GET", "/tasks/workspace"))
        retake = self.call("GET", path)
        self.assertEqual(retake["rework_mode"], "FULL_RETAKE")
        self.assertEqual(retake["answers"], {})
        self.assertEqual(retake["answered_count"], 0)
        self.assertEqual(len(retake["items"]), len(self.items))
        self.replace(path)
        self.login("rater-demo")
        self.assertEqual(self.call("GET", path)["answers"], {})

    def replace(self, path):
        self.login("manager-demo")
        rev = self.call("GET", self.rel)["revisions"]["peer-demo"]
        req = {"previous": "peer-demo", "replacement": "rater-demo", "revision": rev}
        self.call("POST", self.rel + "/replacements", {**req, "revision": rev+1}, 409)
        self.call("POST", self.rel + "/replacements", req)
        self.login("peer-demo")
        self.call("GET", path, expected=404)
        self.call("PUT", path + "/answers", {"answers": {}}, 404)

    def test_replace_submitted(self):
        self.publish()
        path = self.peer_task()
        self.call("PUT", path + "/answers", {"answers": self.answers, "submit": True})
        self.replace(path)
        with SessionLocal() as db:
            key = path.split("/")[-1]
            self.assertEqual(db.get(ReplacedAttempt, (key, 1)).snapshot["answers"], self.answers)
            task = db.get(Task, key)
            self.assertEqual((task.attempt, task.status, task.answers, task.flags), (2, "pending", {}, []))
        self.login("hr-demo")
        self.assertEqual(self.call("GET", self.base + "/anomalies"), [])
        self.assertEqual(len(self.call("GET", self.base + "/progress/subject-one")), 3)

    def test_replace_unstarted(self):
        self.publish()
        self.replace(self.peer_task())

    def test_replace_saved(self):
        self.publish()
        path = self.peer_task()
        self.call("PUT", path + "/answers", {"answers": self.answers})
        self.replace(path)
        self.login("rater-demo")
        self.assertEqual(self.call("GET", path)["answers"], {})
