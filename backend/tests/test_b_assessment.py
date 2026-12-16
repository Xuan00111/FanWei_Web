import unittest
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

# Reuse the original isolated database and sample roster.
from test_workflow import app
from app.assessment import apply_scheduled_reminders

class AssessmentBWorkflow(unittest.TestCase):
    def test_project_publication_assignment_exemption_and_private_progress(self):
        with TestClient(app) as client:
            def request(method, path, payload=None, status=200):
                response = client.request(method, "/api" + path, json=payload)
                self.assertEqual(response.status_code, status, response.text)
                return response.json()

            def login(user_id):
                request("POST", f"/auth/demo/{user_id}")

            login("hr-demo")
            bank = request("POST", "/banks", {"name": "B组通用题本", "unified": True, "items":
                [{"id": "collaboration", "dimension": "沟通", "prompt": "及时沟通工作进展。"}]}, status=201)
            self.assertTrue(bank["unified"])
            project = request("POST", "/projects", {
                "name": "B组项目验证", "purpose": "验证评价关系和匿名进度", "bank_id": bank["id"],
                "participants": ["subject-one", "subject-two"], "automatic_relationships": True,
                "end_at": (datetime.now(timezone.utc) + timedelta(days=2, hours=-2)).isoformat(),
                "rules": {"min_seconds": 0, "relation_min": {"up": 1, "peer": 3, "down": 3}},
            }, status=201)
            self.assertEqual(project["purpose"], "验证评价关系和匿名进度")
            path = f"/projects/{project['id']}"
            self.assertEqual(request("POST", path + "/publish")["queued"], 2)
            self.assertEqual(request("POST", path + "/relations/subject-one/reminders/queue")["queued"], 1)
            self.assertEqual(request("POST", path + "/relations/subject-one/reminders/queue")["skipped"], 1)

            login("manager-demo")
            workspace = request("GET", "/tasks/workspace")
            self.assertEqual({row["subject_id"] for row in workspace["assignments"] if row["project_id"] == project["id"]},
                {"subject-one", "subject-two"})
            self.assertTrue(next(a["reminded_at"] for a in workspace["assignments"]
                                 if a["subject_id"] == "subject-one" and a["project_id"] == project["id"]))
            first = path + "/relations/subject-one"
            relation = request("GET", first)
            self.assertIn({"rater_id": "manager-demo", "relation": "up"}, relation["assignments"])
            request("PUT", first + "?submit=false", {"assignments": relation["assignments"]})
            request("PUT", first, {"assignments": relation["assignments"]}, status=400)
            relation = request("PUT", first, {"assignments": relation["assignments"], "exemption_reason": "当前团队没有足够平级和下属"})
            self.assertEqual(relation["exemption"]["state"], "pending")

            second = path + "/relations/subject-two"
            assignments = [{"rater_id": id, "relation": relation} for id, relation in (
                ("subject-two", "self"), ("manager-demo", "up"), ("subject-one", "peer"), ("peer-demo", "peer"),
                ("subject-three", "peer"), ("rater-demo", "down"), ("hr-demo", "down"), ("admin-demo", "down"))]
            self.assertEqual(request("PUT", second, {"assignments": assignments})["review"], "approved")
            self.assertNotIn("subject-two", {row["subject_id"] for row in request("GET", "/tasks/workspace")["assignments"]})

            login("hr-demo")
            self.assertTrue(any(job["kind"] == "relation_exemption_review" and job["recipient_id"] == "hr-demo"
                for job in request("GET", "/deliveries")))
            self.assertEqual(request("POST", first + "/approve")["review"], "approved")
            self.assertEqual(request("GET", first)["exemption"]["state"], "approved")
            self.assertGreaterEqual(request("POST", path + "/remind")["queued"], 1)
            self.assertGreaterEqual(request("POST", path + "/remind")["skipped"], 1)

            login("subject-one")
            request("GET", path + "/progress/subject-one", status=403)
            own = next(row for row in request("GET", "/tasks/workspace")["progress"] if row["project_id"] == project["id"])
            self.assertEqual(own["other_pending"], 1)
            self.assertNotIn("groups", own)
            self.assertFalse({"rater_id", "task_id", "score"} & set(own))
            task = next(row for row in request("GET", "/tasks") if row["project_id"] == project["id"] and row["relation"] == "self")
            detail = request("GET", f"/tasks/{task['id']}")
            self.assertFalse(detail["allow_na"])
            answers = f"/tasks/{task['id']}/answers"
            started = request("POST", f"/tasks/{task['id']}/start")
            request("PUT", answers, {"answers": {"collaboration": None}, "revision": started["revision"]}, status=400)
            saved = request("PUT", answers, {"answers": {"collaboration": 4}, "revision": started["revision"]})
            request("PUT", answers, {"answers": {"collaboration": 3}, "revision": started["revision"]}, status=409)
            self.assertEqual(request("PUT", answers, {"answers": {"collaboration": 4}, "revision": saved["revision"],
                "submit": True})["status"], "submitted")

    def test_automatic_answer_reminders_use_the_existing_queue_once(self):
        from app.common import get_or_404
        from app.db import SessionLocal
        from app.models import Project
        with TestClient(app) as client:
            client.post("/api/auth/demo/hr-demo").raise_for_status()
            with SessionLocal.begin() as db:
                project = get_or_404(db, Project, "demo-project")
                project.end_at = (datetime.now(timezone.utc) + timedelta(days=2, hours=-2)).isoformat(timespec="seconds")
            response = client.put("/api/projects/demo-project/reminder-schedule", json={"days_before": [2, 7, 2]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), {"days_before": [7, 2]})
            apply_scheduled_reminders()
            apply_scheduled_reminders()
            deliveries = client.get("/api/deliveries").json()
            jobs = [row for row in deliveries if row["id"].startswith("answer-remind:demo-project:") and row["id"].endswith(":auto-2")]
            self.assertEqual(len(jobs), 1)
            self.assertEqual(jobs[0]["recipient_id"], "rater-demo")
            client.put("/api/projects/demo-project/reminder-schedule", json={"days_before": []}).raise_for_status()
