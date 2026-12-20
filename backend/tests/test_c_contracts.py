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
from app.core.models import Task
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
