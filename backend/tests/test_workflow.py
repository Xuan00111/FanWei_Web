import atexit
import os
import tempfile
import time
import unittest
from contextlib import contextmanager
from unittest.mock import patch
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

TEMP = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = "sqlite:///" + Path(TEMP.name, "workflow.sqlite3").as_posix()
os.environ["DEMO_MODE"] = "true"
os.environ["COOKIE_SECURE"] = "false"
for variable in ("DATABASE_HOST", "OA_DELIVERY_URL", "AI_ENABLED"):
    os.environ.pop(variable, None)

from app.core.db import engine
from app.main import app
from workflow_fixture import seed

# The workflow suite uses a tiny four-question case independent of the demo roster.
@contextmanager
def workflow_client():
    with patch("app.main.seed", seed), TestClient(app) as client:
        yield client

# Individual B/C modules also import this shared fixture without running this
# module's tearDownClass. Close SQLite handles before tempdir cleanup on Windows.
atexit.register(engine.dispose)

class ReportReleaseWorkflow(unittest.TestCase):
    def test_customer_confirmation_manual_default_and_auto_exception(self):
        with workflow_client() as client:
            def call(method, path, payload=None, status=200):
                response = client.request(method, "/api" + path, json=payload)
                self.assertEqual(response.status_code, status, response.text)
                return response.json()

            def identity(person):
                call("POST", f"/auth/demo/{person}")

            identity("rater-demo")
            tasks = call("GET", "/tasks")
            task = next(row for row in tasks if row["status"] == "pending")
            call("POST", f"/tasks/{task['id']}/start")
            call("PUT", f"/tasks/{task['id']}/answers", {"answers": {"q1": 4}})
            self.assertEqual(call("GET", f"/tasks/{task['id']}")["answers"], {"q1": 4})
            call("PUT", f"/tasks/{task['id']}/answers", {"answers": {"q1": 4}, "submit": True}, 400)
            answers = {"answers": {"q1": 4, "q2": 3, "q3": 4}, "submit": True}
            call("PUT", f"/tasks/{task['id']}/answers", answers)
            call("PUT", f"/tasks/{task['id']}/answers", answers)
            call("POST", "/projects/demo-project/close", status=403)

            identity("hr-demo")
            self.assertEqual(call("GET", "/projects")[0]["send_mode"], "manual")
            call("POST", "/projects/demo-project/close")
            self.assertEqual(call("POST", "/projects/demo-project/score")["calculated"], 3)
            ids = {person: call("POST", f"/projects/demo-project/reports/{person}", status=201)["id"]
                for person in ("subject-one", "subject-two", "subject-three")}

            def action(person, path):
                return call("POST", f"/reports/{ids[person]}/{path}")

            def batch(*subjects):
                rows = [call("GET", "/reports/" + ids[s]) for s in subjects]
                return call("POST", "/projects/demo-project/send", {"report_ids": [ids[s] for s in subjects],
                    "revisions": {r["id"]: r["revision"] for r in rows},
                    "grant_revisions": {r["id"]: r["grant_revision"] for r in rows}})

            self.assertEqual(batch("subject-one")[0]["status"], "not_confirmed")
            for person in ("subject-one", "subject-two"):
                action(person, "review")
                action(person, "approve")
                confirmed = action(person, "confirm")
                call("PATCH", "/reports/" + ids[person] + "/grants", {
                    "revision": confirmed["revision"], "grant_revision": 0,
                    "changes": [{"recipient_id": person, "can_view": True}]})
            reports = call("GET", "/reports?project=demo-project")
            self.assertEqual({row["id"] for row in reports}, set(ids.values()))
            for row in reports:
                if row["subject_id"] in {"subject-one", "subject-two"}:
                    self.assertEqual(row["status"], "confirmed")
            identity("subject-one")
            call("GET", f"/reports/{ids['subject-one']}", status=404)

            identity("hr-demo")
            future = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
            call("PUT", "/projects/demo-project/send-policy", {"mode": "auto", "manual_people": ["subject-two"], "open_at": future})
            self.assertEqual(batch("subject-one")[0]["status"], "not_open")
            call("PUT", "/projects/demo-project/send-policy", {"mode": "auto", "manual_people": ["subject-two"]})
            for _ in range(24):
                rows = {r["subject_id"]: r for r in call("GET", "/reports?project=demo-project")}
                if rows["subject-one"]["notification_status"] == "simulated":
                    break
                time.sleep(.25)
            self.assertEqual(rows["subject-one"]["status"], "published")
            self.assertEqual(rows["subject-one"]["notification_status"], "simulated")
            self.assertEqual(rows["subject-two"]["status"], "confirmed")
            self.assertEqual(rows["subject-three"]["status"], "draft")
            self.assertEqual(batch("subject-one", "subject-two", "subject-three"),
                [{"id": ids["subject-one"], "status": "already_sent"},
                 {"id": ids["subject-two"], "status": "queued", "authorized_count": 1, "notification_count": 1},
                 {"id": ids["subject-three"], "status": "not_confirmed"}])
            self.assertEqual(batch("subject-two")[0]["status"], "already_sent")
            identity("subject-two")
            self.assertEqual(call("GET", f"/reports/{ids['subject-two']}")["status"], "published")
            call("GET", f"/reports/{ids['subject-one']}", status=404)

    def test_project_retains_question_bank_version_and_reviews_before_issuing(self):
        with workflow_client() as client:
            def call(method, path, payload=None, status=200):
                response = client.request(method, "/api" + path, json=payload)
                self.assertEqual(response.status_code, status, response.text)
                return response.json()

            call("POST", "/auth/demo/hr-demo")
            bank_input = {"name": "题本迭代测试", "items": [{"id": "q1", "dimension": "能力", "prompt": "旧题目"}]}
            one = call("POST", "/banks", bank_input, 201)
            project = call("POST", "/projects", {"name": "题本版本项目", "bank_id": one["id"], "participants": ["subject-one"]}, 201)
            bank_input["items"][0]["prompt"] = "新题目"
            two = call("POST", "/banks", bank_input, 201)
            self.assertEqual((one["version"], two["version"]), (1, 2))
            project_id = project["id"]
            rel_url = f"/projects/{project_id}/relations/subject-one"
            assignments = [{"rater_id": person, "relation": relation} for person, relation in (
                ("subject-one", "self"), ("manager-demo", "up"), ("peer-demo", "peer"), ("rater-demo", "down"))]
            call("POST", "/auth/demo/manager-demo")
            call("PUT", rel_url, {"assignments": assignments}, status=409)
            call("POST", "/auth/demo/hr-demo")
            call("POST", f"/projects/{project_id}/publish")
            call("POST", "/auth/demo/manager-demo")
            call("PUT", rel_url, {"assignments": assignments})
            call("POST", "/auth/demo/rater-demo")
            self.assertFalse(any(t["project_id"] == project_id for t in call("GET", "/tasks")))
            call("POST", "/auth/demo/hr-demo")
            call("POST", f"{rel_url}/approve")
            call("POST", "/auth/demo/rater-demo")
            task = next(t for t in call("GET", "/tasks") if t["project_id"] == project_id)
            detail = call("GET", f"/tasks/{task['id']}")
            self.assertEqual(detail["items"][0]["prompt"], "旧题目")
            self.assertEqual(detail["bank_version"], 1)

    @classmethod
    def tearDownClass(cls):
        engine.dispose()
        TEMP.cleanup()
