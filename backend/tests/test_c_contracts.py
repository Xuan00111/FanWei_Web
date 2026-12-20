"""HTTP contracts shared with the project, task and report modules."""
import csv
import unittest
from io import StringIO
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from test_workflow import app
from app.core.db import Base
from app.core.models import ProjectOfficer, Task
from workflow_fixture import seed

PROJECT = "/projects/demo-project"


class CProjectCase(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            seed(db)
            self.task = db.scalar(select(Task.id).where(Task.status == "pending"))
        self.enterContext(patch("app.core.db.SessionLocal", self.sessions))
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.login("hr-demo")

    def api(self, method, path, payload=None, status=200, **kwargs):
        response = self.client.request(method, "/api" + path, json=payload, **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def login(self, user):
        self.api("POST", "/auth/demo/" + user)


class ScoringContracts(CProjectCase):
    def test_raw_export_uses_current_answers_before_report_release_and_rechecks_access(self):
        path = "/exports/evaluations"
        scope = {"projects": ["demo-project", "demo-project"], "people": ["subject-one"]}
        preview = self.api("POST", path, scope)
        self.assertEqual(preview["items"], [{"project_id": "demo-project", "submitted": 3,
                                            "valid": 3, "pending": 0, "excluded": 0}])
        self.login("rater-demo")
        self.api("POST", path + "?preview=false", scope, 403)
        self.api("PUT", f"/tasks/{self.task}/answers",
                 {"answers": {"q1": 3, "q2": 4, "q3": 5, "q4": " =1+1"}, "submit": True})
        self.login("hr-demo")
        response = self.client.post("/api" + path + "?preview=false", json=scope)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("陈敏", response.json()["watermark"])
        self.assertNotIn("rater-demo", response.text)
        self.assertNotIn("王佳", response.text)
        self.assertNotIn(self.task, response.text)
        project, = response.json()["items"]
        self.assertEqual(project["questions"][0]["role_prompts"]["self"], "我能将业务方向转化为清晰的团队目标。")
        self.assertEqual(len(project["responses"]), 4)
        self.assertEqual({v["relation"] for v in project["responses"]}, {"up", "down", "self", "peer"})
        for row in project["responses"]:
            self.assertEqual((row["subject_id"], row["employee_no"]), ("subject-one", "001"))
            self.assertNotIn("rater_id", row)
            if row["relation"] == "down":
                self.assertEqual(row["answers"], {"q1": 3, "q2": 4, "q3": 5, "q4": " =1+1"})
        self.api("POST", path + "?preview=false", {**scope, "department": "其他部门"}, 409)
        self.api("POST", path + "?preview=false", {"projects": ["demo-project", "unassigned"]}, 404)
        self.api("POST", path, {"projects": []}, 422)
        with self.sessions.begin() as db:
            db.delete(db.get(ProjectOfficer, ("demo-project", "hr-demo")))
        self.api("POST", path + "?preview=false", scope, 404)

    def test_raw_preview_excludes_drafts_and_retains_review_status_and_export_ban(self):
        path = "/exports/evaluations"
        scope = {"projects": ["demo-project"], "department": "生产管理部"}
        with self.sessions.begin() as db:
            first, second = db.scalars(select(Task).where(Task.status == "submitted").limit(2))
            first.disposition, second.disposition = "pending", "excluded"
            db.get(Task, self.task).answers = {"q1": 1, "q4": "尚未提交的草稿"}
        result = self.api("POST", path, scope)
        self.assertEqual(result["items"][0], {"project_id": "demo-project", "submitted": 11, "valid": 9,
                                             "pending": 1, "excluded": 1})
        data = self.api("POST", path + "?preview=false", scope)
        self.assertNotIn("尚未提交的草稿", str(data))
        self.assertEqual({r["disposition"] for r in data["items"][0]["responses"]}, {"valid", "pending", "excluded"})
        self.login("admin-demo")
        self.api("PUT", "/people/hr-demo/permissions", {"revision": 0, "export_disabled": True})
        self.login("hr-demo")
        self.api("POST", path, scope, 403)
        self.api("POST", path + "?preview=false", scope, 403)

    def test_six_staff_routes_and_report_handoff(self):
        weights = {"weights": {"self": 25, "up": 30, "peer": 20, "down": 25}}
        review = f"/anomalies/{self.task}/valid"
        self.login("rater-demo")
        for method, path in [("GET", "/anomalies"), ("POST", review), ("GET", "/scores"),
                             ("POST", "/score"), ("PUT", "/weights"), ("GET", "/answers.csv")]:
            self.api(method, PROJECT + path, weights if method == "PUT" else None, 403)
        self.api("PUT", f"/tasks/{self.task}/answers",
                 {"answers": {"q1": 3, "q2": 4, "q3": 5, "q4": " =1+1"}, "submit": True})
        self.login("hr-demo")
        self.assertEqual(self.api("GET", PROJECT + "/anomalies"), [])
        self.api("POST", PROJECT + review, status=409)
        self.api("POST", PROJECT + "/score", status=409)
        self.assertEqual(self.api("PUT", PROJECT + "/weights", weights), {**weights, "calculated": 0})
        self.api("POST", PROJECT + "/close")
        self.assertEqual(self.api("POST", PROJECT + "/score"), {"calculated": 3})
        scores = self.api("GET", PROJECT + "/scores")
        score = next(s for s in scores if s["subject_id"] == "subject-one")
        self.assertEqual((score["overall"], score["other_overall"], score["valid_count"]), (4.02, 3.89, 4))
        report = self.api("POST", PROJECT + "/reports/subject-one", status=201)
        self.assertEqual(report["score"], {k: v for k, v in score.items() if k not in {"subject", "subject_id"}})
        download = self.client.get("/api" + PROJECT + "/answers.csv")
        self.assertTrue(download.content.startswith(b"\xef\xbb\xbf"))
        self.assertIn("filename=answers.csv", download.headers["content-disposition"])
        rows = list(csv.reader(StringIO(download.content.decode("utf-8-sig"))))
        self.assertEqual(rows[0], ["答卷编号", "被评人", "关系", "题目", "答案", "有效状态"])
        self.assertIn([self.task, "subject-one", "down", "q4", "' =1+1", "valid"], rows)
