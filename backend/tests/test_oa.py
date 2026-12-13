"""Exercise the OA boundary with an isolated database and no external accounts."""

import unittest
from dataclasses import replace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import dev_oa
from test_workflow import app  # Set up the suite's temporary SQLite database before importing app.db.
from app.assessment import apply_scheduled_reminders
from app.assessment_workflow import issue_tasks
from app.config import settings
from app.db import Base
from app.delivery import cycle_once, enqueue
from app.models import Delivery, Project, Task
from app.seed import seed


class OAIntegration(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool,
                               connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            seed(db)
        for module in ("db", "delivery", "assessment"):
            self.enterContext(patch(f"app.{module}.SessionLocal", self.sessions))
        local = replace(settings, demo=True, secure_cookie=False, oa_token="",
                        oa_delivery_url="http://oa/events", oa_roster_url="http://oa/people",
                        sso_identity_claim="sub", sso_client_id="test", sso_client_secret="")
        for module in ("auth", "integrations"):
            self.enterContext(patch(f"app.{module}.settings", local))
        self.client = TestClient(app, follow_redirects=False)
        self.addCleanup(self.client.close)
        self.oa = TestClient(dev_oa.app)
        self.addCleanup(self.oa.close)
        for store in (dev_oa.events, dev_oa.pending, dev_oa.closed):
            store.clear()
        self.enterContext(patch("app.integrations.httpx.post", self.post_to_oa))
        self.enterContext(patch("app.integrations.httpx.get", self.get_from_oa))

    def post_to_oa(self, url, *, headers, json, timeout):
        return self.oa.post(url, json=json, headers=headers)

    def get_from_oa(self, url, *, headers, timeout):
        return self.oa.get(url, headers=headers)

    def login(self, user):
        self.client.post("/api/auth/demo/" + user).raise_for_status()

    def test_roster_preserves_roles_and_rejects_cycles(self):
        self.login("rater-demo")
        self.assertEqual(self.client.post("/api/organization/sync").status_code, 403)
        self.login("admin-demo")
        for _ in range(2):
            sync = self.client.post("/api/organization/sync")
            self.assertEqual(sync.json(), {"imported": 4})
        people = {p["id"]: p for p in self.client.get("/api/people").json()}
        self.assertEqual(people["manager-demo"]["role"], "manager")
        self.assertEqual(people["subject-one"]["manager_id"], "manager-demo")
        self.assertFalse(people["oa-inactive"]["active"])
        rows = self.oa.get("/people").json()["people"]
        rows[0]["manager_id"] = "rater-demo"
        self.assertEqual(self.client.post("/api/organization/import", json=rows).status_code, 400)
        self.assertEqual(self.client.post("/api/auth/demo/oa-inactive").status_code, 404)

    def test_single_sign_on_restores_only_local_targets(self):
        metadata = {"authorization_endpoint": "https://oa.example/authorize",
                    "token_endpoint": "https://oa.example/token",
                    "userinfo_endpoint": "https://oa.example/userinfo"}
        with patch("app.auth.discovery", return_value=metadata), patch("app.auth.httpx.Client") as factory:
            provider = factory.return_value.__enter__.return_value
            provider.post.return_value.json.return_value = {"access_token": "local-test"}
            provider.get.return_value.json.return_value = {"sub": "manager-demo"}
            for target in (
                {"page": "todo", "id": "E.01+甲", "project": "p-1"},
                {"page": "rel-hr", "id": "subject-one", "project": "demo-project"},
                {"page": "survey", "id": "a" * 32},
                {"page": "my-report", "id": "b" * 32},
                {"page": "https://other.example", "id": "c" * 32},
            ):
                start = self.client.get("/api/auth/sso/start", params=target)
                state = parse_qs(urlsplit(start.headers["location"]).query)["state"][0]
                result = self.client.get("/api/auth/sso/callback", params={"code": "test", "state": state})
                location = urlsplit(result.headers["location"])
                self.assertEqual((location.netloc, location.path), ("", "/"))
                expected = {} if target["page"].startswith("https") else target
                self.assertEqual({k: v[0] for k, v in parse_qs(location.query).items()}, expected)

    def test_submit_resend_and_withdraw_are_scoped_by_attempt(self):
        self.login("hr-demo")
        result = self.client.post("/api/projects", json={
            "name": "待办联调", "bank_id": "demo-bank", "participants": ["subject-one"],
            "rules": {"min_seconds": 600, "min_other_raters": 1},
        })
        project = result.raise_for_status().json()["id"]
        path = "/api/projects/" + project
        self.client.post(path + "/publish").raise_for_status()
        cycle_once()
        first = self.oa.get("/events").json()[0]
        self.assertEqual(parse_qs(urlsplit(first["payload"]["url"]).query)["project"], [project])
        relation = path + "/relations/subject-one"
        self.login("manager-demo")
        assignments = self.client.get(relation).json()["assignments"]
        self.client.put(relation, json={"assignments": assignments}).raise_for_status()
        self.login("hr-demo")
        if self.client.get(relation).json()["review"] == "review":
            self.client.post(relation + "/approve").raise_for_status()
        cycle_once()
        self.login("subject-one")
        inbox = "/inbox?recipient_id=subject-one"
        task = self.oa.get(inbox).json()[0]["payload"]["task_id"]
        payload = {"answers": {"q1": 3, "q2": 2, "q3": 4}, "submit": True}
        for _ in range(2):
            self.client.put(f"/api/tasks/{task}/answers", json=payload).raise_for_status()
        cycle_once()
        self.assertEqual(self.oa.get(inbox).json(), [])
        self.login("hr-demo")
        self.client.post(f"{path}/anomalies/{task}/resend").raise_for_status()
        cycle_once()
        events = self.oa.get("/events").json()
        complete, = [row for row in events if row["event"] == "task_complete"]
        replay = self.oa.post("/events", json=complete, headers={"Idempotency-Key": complete["idempotency_key"]})
        self.assertTrue(replay.json()["duplicate"])
        second, = self.oa.get(inbox).json()
        self.assertEqual(second["payload"]["attempt"], 2)
        self.assertEqual(second["payload"]["project_id"], project)
        # New delivery key, old completion: it must still only close round one.
        old = {**complete, "idempotency_key": "late-completion"}
        self.oa.post("/events", json=old, headers={"Idempotency-Key": "late-completion"}).raise_for_status()
        self.assertEqual(self.oa.get(inbox).json(), [second])
        self.client.post(path + "/close").raise_for_status()
        cycle_once()
        self.assertEqual(self.oa.get("/inbox").json(), [])

    def test_expiry_withdraws_only_pending_tasks_once(self):
        with self.sessions.begin() as db:
            project = db.get(Project, "demo-project")
            task = db.scalar(select(Task).where(Task.status == "pending"))
            issue_tasks(db, project, [task])
            project.end_at = "2020-01-01T00:00:00+00:00"
        cycle_once()
        self.assertEqual(len(self.oa.get("/inbox").json()), 1)
        for _ in range(2):
            apply_scheduled_reminders()
            cycle_once()
        self.assertEqual(self.oa.get("/inbox").json(), [])
        self.assertEqual([row["event"] for row in self.oa.get("/events").json()], ["task_create", "task_cancel"])

    def test_network_backoff_and_business_rejection(self):
        with self.sessions.begin() as db:
            enqueue(db, "test", "report_release", "subject-one", {"report_id": "r1"})
        with patch("app.integrations.httpx.post", side_effect=httpx.ReadTimeout("timeout")) as send:
            cycle_once()
            cycle_once()
            self.assertEqual(send.call_count, 1)
        with self.sessions.begin() as db:
            job = db.get(Delivery, "test")
            self.assertEqual(job.status, "queued")
            self.assertIsNotNone(job.lease_until)
            job.lease_until = None
        refusal = httpx.Response(200, json={"code": "NO_PERMISSION"}, request=httpx.Request("POST", "http://oa"))
        with patch("app.integrations.httpx.post", return_value=refusal):
            cycle_once()
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, "test").status, "failed")
        self.login("hr-demo")
        self.client.post("/api/deliveries/test/retry").raise_for_status()
        cycle_once()
        self.assertEqual(self.oa.get("/events").json()[0]["idempotency_key"], "test")
