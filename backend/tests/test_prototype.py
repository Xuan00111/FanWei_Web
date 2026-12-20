"""Use the actual demo bootstrap with SQLite foreign keys and no external services."""
from unittest import TestCase
from unittest.mock import patch

from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi.testclient import TestClient

from test_workflow import app
from app.talent.box_defaults import initialize_boxes
from app.core.db import Base
from app.core.models import Report, Score, Task, User
from app.demo.seed import seed


class Prototype(TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)

        @event.listens_for(engine, "connect")
        def foreign_keys(conn, _):
            conn.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine)
        with self.sessions.begin() as db:
            initialize_boxes(db, True)
            seed(db)
        self.enterContext(patch("app.core.db.SessionLocal", self.sessions))
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def login(self, uid):
        self.client.post("/api/auth/demo/" + uid).raise_for_status()

    def get(self, path):
        return self.client.get("/api/" + path).raise_for_status().json()

    def test_snapshots_and_reader_chain(self):
        self.login("u13")
        scores = {s["subject_id"]: s for s in self.get("projects/P2026/scores")}
        self.assertEqual(len(scores), 24)
        self.assertEqual(scores["u2"]["overall"], 3.79)
        self.assertEqual(scores["u2"]["dimensions"]["培育他人"]["other"], 3.20)
        self.assertEqual(len(self.get("competency-models")), 3)
        self.assertEqual(len(self.get("banks")), 5)
        grid = self.get("talent/boxes/NB1/grid?project=P2026")
        self.assertEqual(sum(r["cell"] is not None for r in grid["rows"]), 24)
        reports = {r["subject_id"]: r for r in self.get("reports?project=P2026")}
        self.assertEqual({uid for uid, r in reports.items() if r["status"] == "published"}, {"u5", "u6"})
        self.assertEqual(reports["u2"]["status"], "draft")
        self.login("u2")
        self.assertEqual(self.client.get("/api/reports/" + reports["u2"]["id"]).status_code, 404)
        plan = self.get("projects/P2026/idp/u2/plans")[0]
        self.assertEqual(len(plan["goals"]), 2)
        self.assertEqual(plan["progress"], 25)
        self.login("u26")
        workspace = self.get("tasks/workspace")
        self.assertCountEqual([a["subject_id"] for a in workspace["assignments"] + workspace["managed"]],
                              ["u1", "u6", "u7"])
        self.assertEqual(self.get("reports/" + reports["u5"]["id"])["subject_id"], "u5")
        self.login("u29")
        self.assertEqual(self.client.get("/api/reports/" + reports["u5"]["id"]).status_code, 404)

    def test_review_and_restart_preserve_personal_drafts(self):
        self.login("u13")
        alerts = self.get("projects/P2026-T/anomalies")
        self.assertEqual(len(alerts), 4)
        self.assertEqual(sum(a["disposition"] == "pending" for a in alerts), 3)
        self.client.post("/api/projects/P2026-T/anomalies/AS-2026-1001/valid",
                         json={"attempt": 1, "reason": "已核实"}).raise_for_status()
        for uid in ("u6", "u8"):
            self.client.post(f"/api/projects/P2026/relations/{uid}/approve").raise_for_status()
        self.login("u8")
        detail = self.get("tasks/T1")
        self.assertEqual(detail["answered_count"], 12)
        answers = {**detail["answers"], "Q13": 5}
        self.client.put("/api/tasks/T1/answers", json={"answers": answers}).raise_for_status()
        with self.sessions.begin() as db:
            seed(db)
            self.assertEqual(db.scalar(select(func.count()).select_from(User)), 29)
            self.assertEqual(db.scalar(select(func.count()).select_from(Score)), 92)
            self.assertEqual(db.scalar(select(func.count()).select_from(Report)), 81)
            self.assertEqual(db.get(Task, "AS-2026-1001").disposition, "valid")
            self.assertFalse(db.connection().exec_driver_sql("PRAGMA foreign_key_check").all())
        self.assertEqual(self.get("tasks/T1")["answers"], answers)
