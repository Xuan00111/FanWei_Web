"""Regression cases for the December 18 connected build. Synthetic SQLite only."""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import select

from test_c_contracts import CProjectCase, PROJECT
from app.assessment.api import apply_scheduled_reminders
from app.platform.delivery import cycle_once
from app.core.models import Audit, Delivery, Project, Report, Score, Task


class Followup(CProjectCase):
    def test_reopen_expiry_draft_and_retry(self):
        with self.sessions.begin() as db:
            db.get(Project, "demo-project").end_at = "2020-01-01T00:00:00+00:00"
            task = db.get(Task, self.task)
            task.answers = {"q1": 4}
            attempt = task.attempt
        self.api("POST", PROJECT + "/close")
        route = PROJECT + "/reopen"
        self.api("POST", route, {"confirmed": False}, 422)
        self.api("POST", route, {"confirmed": True}, 422)
        body = {"confirmed": True, "end_at": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()}
        self.login("admin-demo")
        self.api("POST", route, body, 403)
        self.login("hr-demo")
        headers = {"Idempotency-Key": "reopen-1"}
        result = self.api("POST", route, body, headers=headers)
        self.assertEqual(result["queued"], 1)
        self.assertEqual(self.api("POST", route, body, headers=headers), result)
        self.api("POST", route, body, 409)
        with self.sessions() as db:
            task = db.get(Task, self.task)
            self.assertEqual((task.answers, task.attempt), ({"q1": 4}, attempt + 1))
            self.assertIsNotNone(db.get(Delivery, f"task:{self.task}:{attempt+1}"))
            self.assertEqual(len(db.scalars(select(Audit).where(Audit.action == "重新启用测评项目")).all()), 1)
        summary = self.api("GET", PROJECT)["summary"]
        self.assertEqual((summary["assigned"], summary["submitted"]), (12, 11))

    def test_score_and_report_each_block_reopen(self):
        self.api("POST", PROJECT + "/close")
        for record in (Score(project_id="demo-project", subject_id="subject-one", result={}),
                       Report(project_id="demo-project", subject_id="subject-one", version=1,
                              content={}, score={}, source="test")):
            with self.sessions.begin() as db:
                db.add(record)
            self.assertFalse(self.api("GET", PROJECT)["can_reopen"])
            self.api("POST", PROJECT + "/reopen", {"confirmed": True}, 409)
            with self.sessions.begin() as db:
                db.delete(record)

    def test_scheduled_and_manual_share_limits_and_channels(self):
        with self.sessions.begin() as db:
            db.get(Project, "demo-project").end_at = (datetime.now(timezone.utc) + timedelta(hours=23)).isoformat()
        route = PROJECT + "/reminder-schedule"
        self.api("PUT", route, {"cooldown_hours": 23}, 422)
        self.api("PUT", route, {"answer_relations": []}, 422)
        self.api("PUT", route, {"answer_relations": ["peer"], "answer_channel": "inbox",
                                "answers_daily": True, "cooldown_hours": 48})
        self.api("PUT", route, {"days_before": [1]})
        with patch("app.assessment.api.SessionLocal", self.sessions):
            apply_scheduled_reminders()
            self.api("PUT", route, {"answer_relations": ["down"], "answer_channel": "off"})
            apply_scheduled_reminders()
            with self.sessions() as db:
                self.assertIsNone(db.scalar(select(Delivery).where(Delivery.kind == "task_reminder")))
            self.api("PUT", route, {"answer_channel": "inbox"})
            apply_scheduled_reminders()
            apply_scheduled_reminders()
        with patch("app.platform.delivery.SessionLocal", self.sessions), patch("app.platform.delivery.deliver", return_value="simulated") as send:
            cycle_once()
            self.assertFalse(any(call.args[0] == "task_reminder" for call in send.call_args_list))
        with self.sessions.begin() as db:
            job = db.scalars(select(Delivery).where(Delivery.kind == "task_reminder")).one()
            self.assertEqual((job.status, job.recipient_id), ("sent", "rater-demo"))
            job.created_at = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat()
        self.assertEqual(self.api("POST", PROJECT + "/remind"), {"queued": 0, "skipped": 1})

    def test_disabled_invitation_keeps_task_and_never_sends_completion_to_oa(self):
        self.api("PUT", PROJECT + "/reminder-schedule", {"release_channel": "off"})
        self.api("POST", PROJECT + "/close")
        self.api("POST", PROJECT + "/reopen", {"confirmed": True})
        self.api("PUT", PROJECT + "/reminder-schedule", {"release_channel": "oa"})
        self.login("rater-demo")
        route = "/tasks/" + self.task
        detail = self.api("GET", route)
        attempt = detail["attempt"]
        self.api("PUT", route + "/answers", {"answers": {"q1": 3, "q2": 4, "q3": 5},
                                             "submit": True, "revision": detail["revision"]})
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, f"task:{self.task}:{attempt}").status, "skipped")
            self.assertEqual(db.get(Delivery, f"complete:{self.task}:{attempt}").payload["channel"], "inbox")

    def test_catalog_references_and_version_history(self):
        self.api("DELETE", "/banks/demo-bank", status=409)
        model = {"name": "管理", "items": [{"category": "管理", "name": "沟通", "code": "A",
                                            "level": "初级", "weight": 25}]}
        key = self.api("POST", "/competency-models", model, 201)["id"]
        path = "/competency-models/" + key
        bank = self.api("POST", "/banks", {"name": "沟通试测", "items": [{"kind": "scale", "id": "q1",
            "model_id": key, "competency_code": "A", "category": "管理", "dimension": "沟通",
            "prompt": "主动倾听", "options": {str(i): str(i) for i in range(1, 6)}}]}, 201)
        self.api("DELETE", path, status=409)
        self.api("DELETE", "/banks/" + bank["id"])
        self.api("DELETE", path)
        self.api("PUT", path + "/availability", {"active": True}, 404)
        self.api("GET", path, status=404)
        self.assertNotIn(key, [m["id"] for m in self.api("GET", "/competency-models")])
        self.assertEqual(self.api("POST", "/competency-models", model, 201)["version"], 2)
