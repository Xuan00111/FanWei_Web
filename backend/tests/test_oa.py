"""Exercise the OA boundary with an isolated database and no external accounts."""

import time
import unittest
from dataclasses import replace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import dev_oa
from test_workflow import app  # Set up the suite's temporary SQLite database before importing app.core.db.
from app.assessment.api import apply_scheduled_reminders
from app.assessment.workflow import issue_tasks
from app.core.config import settings
from app.core.db import Base
from app.platform.delivery import cycle_once, enqueue
from app.core.models import Delivery, Project, Task, User
from workflow_fixture import seed


class OASetup:
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool,
                               connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            self.populate(db)
        for module in ("core.db", "platform.delivery", "assessment.api"):
            self.enterContext(patch(f"app.{module}.SessionLocal", self.sessions))
        local = replace(settings, demo=True, secure_cookie=False, oa_token="",
                        oa_delivery_url="http://oa/events", oa_roster_url="http://oa/people",
                        sso_identity_claim="sub", sso_client_id="test", sso_client_secret="")
        for module in ("platform.auth", "platform.integrations"):
            self.enterContext(patch(f"app.{module}.settings", local))
        self.client = TestClient(app, follow_redirects=False)
        self.addCleanup(self.client.close)
        self.oa = TestClient(dev_oa.app)
        self.addCleanup(self.oa.close)
        for store in (dev_oa.events, dev_oa.pending, dev_oa.closed):
            store.clear()
        self.enterContext(patch("app.platform.integrations.httpx.post", self.post_to_oa))
        self.enterContext(patch("app.platform.integrations.httpx.get", self.get_from_oa))

    def post_to_oa(self, url, *, headers, json, timeout):
        return self.oa.post(url, json=json, headers=headers)

    def get_from_oa(self, url, *, headers, timeout):
        return self.oa.get(url, headers=headers)

    def login(self, user):
        self.client.post("/api/auth/demo/" + user).raise_for_status()


class PrototypeRoster(OASetup, unittest.TestCase):
    def populate(self, db):
        from app.demo.seed import seed as seed_prototype
        seed_prototype(db)

    def test_roster_preserves_roles_and_rejects_cycles(self):
        self.login("u8")
        self.assertEqual(self.client.post("/api/organization/sync").status_code, 403)
        self.login("u14")
        for _ in range(2):
            sync = self.client.post("/api/organization/sync")
            self.assertEqual(sync.json(), {"imported": 29})
        people = {p["id"]: p for p in self.client.get("/api/people").json()}
        self.assertEqual(people["u1"]["role"], "manager")
        self.assertEqual(people["u13"]["role"], "hr")
        self.assertEqual(people["u2"]["employee_no"], "10045")
        self.assertEqual(people["u2"]["manager_id"], "u1")
        self.assertFalse(people["u15"]["active"])
        rows = self.oa.get("/people").json()["people"]
        next(r for r in rows if r["id"] == "u1")["manager_id"] = "u8"
        self.assertEqual(self.client.post("/api/organization/import", json=rows).status_code, 400)
        self.assertEqual(self.client.post("/api/auth/demo/u15").status_code, 404)


class OAIntegration(OASetup, unittest.TestCase):
    populate = staticmethod(seed)

    def sign_in(self, target=None, changes=None, profile=None, omit_token=False, cancel=False, wrong_key=False):
        issuer = "https://login.example"
        metadata = {"issuer": issuer, "authorization_endpoint": issuer + "/authorize",
                    "token_endpoint": issuer + "/token", "userinfo_endpoint": issuer + "/userinfo",
                    "jwks_uri": issuer + "/keys"}
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        published = rsa.generate_private_key(public_exponent=65537, key_size=2048) if wrong_key else key
        jwk = jwt.algorithms.RSAAlgorithm.to_jwk(published.public_key(), as_dict=True)
        with patch("app.platform.auth.settings", replace(settings, demo=True, secure_cookie=False,
                   sso_issuer=issuer, sso_client_id="test", sso_identity_claim="userId")), \
                patch("app.platform.auth.httpx.Client") as factory:
            provider = factory.return_value.__enter__.return_value
            payloads = {issuer + "/.well-known/openid-configuration": metadata,
                        issuer + "/keys": {"keys": [dict(jwk, kid="test")]},
                        issuer + "/userinfo": profile or {"sub": "sample", "userId": "manager-demo"}}
            provider.get.side_effect = lambda url, **kwargs: httpx.Response(
                200, json=payloads[url], request=httpx.Request("GET", url))
            start = self.client.get("/api/auth/sso/start", params=target or {})
            args = parse_qs(urlsplit(start.headers["location"]).query)
            params = {"state": args["state"][0]}
            if cancel:
                params["error"] = "access_denied"
            else:
                params["code"] = "test"
                claims = {"iss": issuer, "aud": "test", "sub": "sample", "iat": int(time.time()),
                          "exp": int(time.time()) + 300, "nonce": args["nonce"][0], **(changes or {})}
                tokens = {"access_token": "local-test"}
                if not omit_token:
                    tokens["id_token"] = jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test"})
                provider.post.return_value.json.return_value = tokens
            return self.client.get("/api/auth/sso/callback", params=params)

    def test_single_sign_on_restores_only_local_targets(self):
        for target in (
            {"page": "todo", "id": "E.01+甲", "project": "p-1"},
            {"page": "rel-hr", "id": "subject-one", "project": "demo-project"},
            {"page": "survey", "id": "a" * 32},
            {"page": "my-report", "id": "b" * 32},
            {"page": "https://other.example", "id": "c" * 32},
        ):
            result = self.sign_in(target)
            self.assertEqual(result.status_code, 307)
            self.assertEqual(self.client.get("/api/auth/me").json()["id"], "manager-demo")
            location = urlsplit(result.headers["location"])
            self.assertEqual((location.netloc, location.path), ("", "/"))
            expected = {} if target["page"].startswith("https") else target
            self.assertEqual({k: v[0] for k, v in parse_qs(location.query).items()}, expected)

    def test_identity_must_match_signed_token_and_flow(self):
        for changes in ({"iss": "https://other.example"}, {"aud": "other"}, {"exp": 1},
                        {"nonce": "expired"}, {"sub": "different"}, {"azp": "other"},
                        {"at_hash": "different"}, {"aud": ["test", "second"]}):
            with self.subTest(fields=list(changes)):
                self.assertEqual(self.sign_in(changes=changes).status_code, 502)
                self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.sign_in(wrong_key=True).status_code, 502)
        self.assertEqual(self.sign_in(omit_token=True).status_code, 502)
        self.assertEqual(self.sign_in(profile={"sub": "sample", "userId": None}).status_code, 502)

    def test_cancel_and_unmatched_switch_end_previous_session(self):
        from app.core.models import Login
        from app.platform.auth import sha
        for options, status in (({"cancel": True}, 400),
                                ({"profile": {"sub": "sample", "userId": "unmapped"}}, 403)):
            self.login("hr-demo")
            previous = sha(self.client.cookies.get("assessment_session"))
            result = self.sign_in(**options)
            self.assertEqual(result.status_code, status)
            self.assertIn("重新登录", result.text)
            self.assertNotIn("assessment_sso", self.client.cookies)
            self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
            with self.sessions() as db:
                self.assertIsNone(db.get(Login, previous))
        self.assertEqual(self.client.get("/api/auth/sso/callback").status_code, 400)

    def test_sync_preserves_missing_fields_and_grants_but_respects_explicit_removal(self):
        from app.core.db import timestamp
        from app.core.models import Report
        from app.platform.directory import DirectoryEntry
        from app.platform.roster_sync import synchronize
        from app.reports.grants import Grant, has_grant
        self.login("admin-demo")
        person = {"id": "subject-one", "name": "周明", "department": "生产管理部"}
        def sync(row, daily=False):
            with patch("app.platform.integrations.httpx.get", return_value=httpx.Response(
                    200, json={"people": [row]}, request=httpx.Request("GET", "https://example.invalid/people"))):
                if daily:
                    with self.sessions() as db:
                        self.assertEqual(synchronize(db, "daily", day="2026-12-21"), {"imported": 1})
                else:
                    self.client.post("/api/organization/sync").raise_for_status()

        sync(dict(person, department_id="D01", position="工程师", manager_id="manager-demo"))
        with self.sessions.begin() as db:
            report = Report(project_id="demo-project", subject_id="subject-one", version=1,
                            status="published", content={}, score={}, source="test")
            db.add(report)
            db.flush()
            db.add(Grant(report_id=report.id, recipient_id="manager-demo", recipient_type="manager",
                         status="active", granted_by="hr-demo", granted_at=timestamp()))
        for daily in (False, True):
            sync(person, daily)
            with self.sessions() as db:
                entry = db.get(DirectoryEntry, "subject-one")
                self.assertEqual((entry.position, entry.department_id), ("工程师", "D01"))
                self.assertEqual(db.get(User, "subject-one").manager_id, "manager-demo")
                self.assertTrue(has_grant(db, report, "manager-demo"))
        sync(dict(person, manager_id=None))
        sync(dict(person, manager_id="manager-demo"))
        with self.sessions() as db:
            self.assertEqual(db.get(Grant, (report.id, "manager-demo")).status, "revoked")
        sync(dict(person, department_id="D02"))
        with self.sessions() as db:
            self.assertIsNone(db.get(User, "subject-one").manager_id)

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
        self.client.post(f"{path}/anomalies/{task}/resend", json={"reason": "请重新评价"}).raise_for_status()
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

    def test_review_notice_uses_pending_state_not_flags(self):
        # Simulate the state the C handler will write before enqueueing the
        # completion. The current C handler does not yet force clean rechecks.
        with self.sessions.begin() as db:
            db.add_all([User(id="second-hr", role="hr", name="模拟复核", department="模拟"),
                        User(id="inactive-hr", role="hr", name="停用", department="模拟", active=False)])
            from app.core.models import ProjectOfficer
            db.flush()
            db.add(ProjectOfficer(project_id="demo-project", user_id="second-hr", granted_by="admin-demo"))
            row = db.scalar(select(Task).where(Task.status == "pending"))
            row.status, row.disposition, row.attempt, row.flags = "submitted", "pending", 2, []
            row.answers = {"q4": "不能进入消息"}
            task = row.id
            for _ in range(2):
                enqueue(db, f"complete:{task}:2", "task_complete", row.rater_id, {"task_id": task, "attempt": 2})
        cycle_once()
        reviews = [e for e in self.oa.get("/events").json() if e["event"] == "anomaly_review"]
        self.assertCountEqual([e["recipient_id"] for e in reviews], ["hr-demo", "second-hr"])
        for event in reviews:
            self.assertEqual(event["idempotency_key"], f"anomaly:{task}:2:" + event["recipient_id"])
            data = event["payload"]
            self.assertEqual(set(data), {"task_id", "attempt", "project_id", "url"})
            self.assertEqual((data["project_id"], data["task_id"], data["attempt"]), ("demo-project", task, 2))
            self.assertEqual(parse_qs(urlsplit(data["url"]).query),
                             {"page": ["scores"], "id": [task], "project": ["demo-project"]})
        self.login("hr-demo")
        url = f"/api/deliveries?project=demo-project&task_id={task}"
        jobs = self.client.get(url + "&attempt=2").raise_for_status().json()
        self.assertCountEqual([e["kind"] for e in jobs], ["anomaly_review", "anomaly_review", "task_complete"])
        self.assertTrue(all(e["task_id"] == task and e["attempt"] == 2 for e in jobs))
        self.assertNotIn("不能进入消息", str(jobs))
        self.assertEqual(self.client.get(url + "&attempt=1").json(), [])
        self.assertEqual(self.client.get(url + "&attempt=0").status_code, 422)
        self.login("rater-demo")
        self.assertEqual(self.client.get(url).status_code, 403)

    def test_review_and_completion_roll_back_with_answer(self):
        with self.sessions() as db:
            row = db.scalar(select(Task).where(Task.status == "pending"))
            row.status, row.disposition = "submitted", "pending"
            enqueue(db, f"complete:{row.id}:1", "task_complete", row.rater_id,
                    {"task_id": row.id, "attempt": 1})
            self.assertEqual(len(list(db.scalars(select(Delivery)))), 2)
            db.rollback()
        with self.sessions() as db:
            self.assertIsNone(db.scalar(select(Delivery)))

    def test_valid_later_attempt_alone_does_not_trigger_review(self):
        with self.sessions.begin() as db:
            row = db.scalar(select(Task).where(Task.status == "pending"))
            row.status, row.disposition, row.attempt = "submitted", "valid", 2
            enqueue(db, f"complete:{row.id}:2", "task_complete", row.rater_id,
                    {"task_id": row.id, "attempt": 2})
        cycle_once()
        self.assertEqual([e["event"] for e in self.oa.get("/events").json()], ["task_complete"])

    def test_old_review_skipped_and_late_completion_still_sent(self):
        with self.sessions.begin() as db:
            row = db.scalar(select(Task).where(Task.status == "pending"))
            task = row.id
            for attempt in (1, 2):
                row.status, row.disposition, row.attempt = "submitted", "pending", attempt
                enqueue(db, f"complete:{task}:{attempt}", "task_complete", row.rater_id,
                        {"task_id": task, "attempt": attempt})
        cycle_once()
        events = self.oa.get("/events").json()
        self.assertCountEqual([(e["event"], e["payload"]["attempt"]) for e in events],
                              [("anomaly_review", 2), ("task_complete", 2), ("task_complete", 1)])
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, f"anomaly:{task}:1:hr-demo").status, "skipped")

    def test_review_retry_checks_state_and_rechecks_recipient_at_dispatch(self):
        with self.sessions.begin() as db:
            row = db.scalar(select(Task).where(Task.status == "pending"))
            row.status, row.disposition = "submitted", "pending"
            key = f"anomaly:{row.id}:1:hr-demo"
            enqueue(db, f"complete:{row.id}:1", "task_complete", row.rater_id,
                    {"task_id": row.id, "attempt": 1})
            db.get(Delivery, key).status = "failed"
            row.disposition = "valid"
        self.login("admin-demo")
        retry = "/api/deliveries/" + key + "/retry"
        self.assertEqual(self.client.post(retry).status_code, 409)
        with self.sessions.begin() as db:
            db.get(Task, row.id).disposition = "pending"
        self.client.post(retry).raise_for_status()
        with self.sessions.begin() as db:
            db.get(User, "hr-demo").role = "employee"
        cycle_once()
        self.assertEqual([e["event"] for e in self.oa.get("/events").json()], ["task_complete"])
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, key).status, "skipped")

    def test_replacement_cannot_receive_previous_invitation_or_reminder(self):
        with self.sessions.begin() as db:
            task = db.scalar(select(Task).where(Task.status == "pending"))
            old = task.rater_id
            project = db.get(Project, task.project_id)
            issue_tasks(db, project, [task])
            enqueue(db, "old-reminder", "task_reminder", old, {
                "task_id": task.id, "task_ids": [task.id], "project_id": task.project_id, "attempts": {task.id: 1}})
            task.rater_id, task.attempt = "admin-demo", 2
            issue_tasks(db, project, [task])
        cycle_once()
        event, = self.oa.get("/events").json()
        self.assertEqual((event["event"], event["recipient_id"], event["payload"]["attempt"]),
                         ("task_create", "admin-demo", 2))

    def test_aggregated_reminder_filters_by_individual_attempt(self):
        with self.sessions.begin() as db:
            task = db.scalar(select(Task).where(Task.status == "pending"))
            task.attempt = 3
            enqueue(db, "reminder", "task_reminder", task.rater_id, {
                "task_id": "stale", "task_ids": ["stale", task.id], "project_id": task.project_id,
                "attempts": {"stale": 1, task.id: 3}})
        self.login("hr-demo")
        url = f"/api/deliveries?task_id={task.id}&attempt="
        self.assertEqual(self.client.get(url + "1").json(), [])
        job, = self.client.get(url + "3").raise_for_status().json()
        self.assertEqual((job["task_id"], job["attempt"]), (task.id, 3))
        cycle_once()
        reminder, = self.oa.get("/events").json()
        self.assertEqual(reminder["payload"]["attempts"], {task.id: 3})
        self.assertEqual(reminder["payload"]["task_ids"], [task.id])

    def test_network_backoff_and_business_rejection(self):
        with self.sessions.begin() as db:
            enqueue(db, "test", "task_cancel", "subject-one", {"project_id": "demo-project", "task_id": "t1", "attempt": 1})
        with patch("app.platform.integrations.httpx.post", side_effect=httpx.ReadTimeout("timeout")) as send:
            cycle_once()
            cycle_once()
            self.assertEqual(send.call_count, 1)
        with self.sessions.begin() as db:
            job = db.get(Delivery, "test")
            self.assertEqual(job.status, "queued")
            self.assertIsNotNone(job.lease_until)
            job.lease_until = None
        refusal = httpx.Response(200, json={"code": "NO_PERMISSION"}, request=httpx.Request("POST", "http://oa"))
        with patch("app.platform.integrations.httpx.post", return_value=refusal):
            cycle_once()
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery, "test").status, "failed")
        self.login("hr-demo")
        self.client.post("/api/deliveries/test/retry").raise_for_status()
        cycle_once()
        self.assertEqual(self.oa.get("/events").json()[0]["idempotency_key"], "test")
