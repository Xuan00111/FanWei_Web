"""A/B/C/D integration checks. No network, no persistent database."""
import json
from pathlib import Path
from dataclasses import replace
from datetime import datetime, timezone

import httpx
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from test_workflow import app
from app.config import settings
from app.db import Base
from app.models import Delivery
from app.roster_sync import daily_sync
from app.schemas import RosterItem
from app.seed import seed


class PlatformTests(TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            seed(db)
        self.enterContext(patch("app.db.SessionLocal", self.sessions))
        for module in ("auth", "directory", "organization", "results", "integrations"):
            self.enterContext(patch(f"app.{module}.settings", replace(settings, demo=True, ai_enabled=False)))
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def call(self, method, path, body=None, status=200, key=None):
        r = self.client.request(method, "/api" + path, json=body, headers={"Idempotency-Key": key} if key else {})
        self.assertEqual(r.status_code, status, r.text)
        if status >= 400:
            self.assertEqual(r.headers["X-Request-ID"], r.json()["request_id"])
            self.assertIn("detail", r.json())
        return r.json()

    def login(self, uid):
        self.call("POST", "/auth/demo/" + uid)

    def project(self):
        self.login("hr-demo")
        row = self.call("POST", "/projects", {"name": "联调", "bank_id": "demo-bank",
                                               "participants": ["subject-one"]}, 201)
        return "/projects/" + row["id"]

    def test_tree_search_paging_and_import_rollback(self):
        self.login("admin-demo")
        rows = [{"id": "dept-a", "name": "甲", "department_id": "A", "department": "总部"},
                {"id": "dept-b", "name": "乙", "department_id": "B", "parent_department_id": "A",
                 "department": "分部", "manager_id": "dept-a", "position": "工程师", "employee_no": "0009"}]
        self.call("POST", "/organization/import", rows)
        self.assertEqual(self.call("GET", "/departments?parent_id=A")[0]["id"], "B")
        result = self.call("GET", "/assignable?department_id=A&include_children=true&limit=1")
        self.assertEqual((result["total"], result["next_cursor"]), (2, 1))
        self.assertEqual(self.call("GET", "/people?keyword=0009")[0]["position"], "工程师")
        rows[0]["parent_department_id"] = "B"
        self.call("POST", "/organization/import", rows, 400)
        self.assertIn("A", {d["id"] for d in self.call("GET", "/departments")})
        self.login("dept-b")
        me = self.call("GET", "/auth/me")
        self.assertEqual(me["user_id"], "dept-b")
        self.assertTrue(me["org_snapshot_id"])
        self.assertNotIn("reports.confirm", me["permissions"])
        self.call("GET", "/departments", status=403)
        self.call("GET", "/assignable", status=403)

    def test_candidates_submission_and_snapshot(self):
        path = self.project()
        rel = path + "/relations/subject-one"
        self.call("POST", rel + "/approve", status=409)
        outcome = self.call("POST", path + "/publish", key="pub")
        self.assertEqual(outcome, self.call("POST", path + "/publish", key="pub"))
        self.call("POST", path + "/remind", status=409, key="pub")
        self.login("peer-demo")
        self.call("GET", rel + "/candidates", status=403)
        self.login("manager-demo")
        def choices():
            return {r["user_id"] for r in self.call("GET", rel + "/candidates?relation=peer")["items"]}
        self.assertIn("rater-demo", choices())
        upper = self.call("GET", rel + "/candidates?relation=up")["items"]
        self.assertEqual([r["user_id"] for r in upper if r["selectable"]], ["manager-demo"])
        self.assertEqual(next(r for r in upper if r["user_id"] == "rater-demo")["reason_code"],
                         "DIRECT_MANAGER_REQUIRED")
        listed = self.call("GET", rel)
        risky = {"assignments": listed["assignments"] + [{"rater_id": "rater-demo", "relation": "down"}]}
        with patch("app.directory.settings", replace(settings, demo=False)):
            self.assertNotIn("rater-demo", choices())
            self.assertNotIn("rater-demo", {p["id"] for p in self.call("GET", rel)["candidates"]})
            self.call("PUT", rel, risky, 403)
        self.call("PUT", rel, risky)
        self.login("admin-demo")
        self.call("POST", "/organization/import", [{"id": "rater-demo", "name": "模拟调岗", "department": "新部门"}])
        self.assertNotIn("rater-demo", choices())
        changes = self.call("GET", path + "/organization-changes")
        self.assertEqual(changes["org_snapshot_id"], outcome["org_snapshot_id"])
        self.assertIn("rater-demo", {row["user_id"] for row in changes["items"]})
        self.call("POST", rel + "/approve", status=409)

    def test_submit_receipt_and_stale_attempt(self):
        self.login("rater-demo")
        task = next(t for t in self.call("GET", "/tasks") if t["status"] == "pending")
        path = "/tasks/" + task["id"]
        revision = self.call("POST", path + "/start")["revision"]
        body = {"answers": {"q1": 1, "q2": 3, "q3": 4}, "submit": True, "revision": revision, "attempt": 1}
        self.call("PUT", path + "/answers", {**body, "attempt": 2}, 409)
        result = self.call("PUT", path + "/answers", body, key="answer")
        self.assertTrue(result["receipt_id"])
        self.assertEqual(result, self.call("PUT", path + "/answers", body, key="answer"))
        self.call("PUT", path + "/answers", {**body, "answers": {}}, 409, key="answer")
        with self.sessions() as db:
            self.assertTrue(db.get(Delivery, result["receipt_id"]))

    def test_report_edits_approval_delivery_and_retry(self):
        self.login("hr-demo")
        base = "/projects/demo-project"
        self.call("POST", base + "/close")
        self.call("POST", base + "/score")
        report = self.call("POST", base + "/reports/subject-one", status=201)
        path = "/reports/" + report["id"]
        original = report["revision"]
        edit = {**report["content"], "summary": "复核后的模拟报告"}
        saved = self.call("PUT", f"{path}?revision={original}", edit)
        self.call("PUT", f"{path}?revision={original}", report["content"], 409)
        self.call("POST", f"{path}/review?revision={original}", status=409)
        for op in ("review", "approve"):
            saved = self.call("POST", f"{path}/{op}?revision={saved['revision']}")
        self.login("subject-one")
        self.call("POST", path + "/confirm", status=403)
        self.call("GET", path, status=404)
        self.login("admin-demo")
        result = self.call("POST", f"{path}/confirm?revision={saved['revision']}")
        self.assertEqual(result["status"], "confirmed")
        self.assertTrue(any(a["actor"] == "admin-demo" and a["reference"] == report["id"]
                            and "confirm" in a["detail"] for a in self.call("GET", "/audit")))
        body = {"report_ids": [report["id"]], "revisions": {report["id"]: original}}
        self.assertEqual(self.call("POST", base + "/send", body)[0]["status"], "revision_conflict")
        body["revisions"][report["id"]] = result["revision"]
        queued = self.call("POST", base + "/send", body, key="batch")
        self.assertEqual(queued, self.call("POST", base + "/send", body, key="batch"))
        jobs = self.call("GET", "/deliveries?project=demo-project&event=report_release&report_id=" + report["id"])
        self.assertEqual(len(jobs), 1)
        job = jobs[0]
        self.assertEqual(jobs, self.call("GET", "/deliveries?batch_id=" + job["batch_id"]))
        with self.sessions.begin() as db:
            db.get(Delivery, job["id"]).status = "failed"
        retry = "/deliveries/" + job["id"] + "/retry"
        self.call("POST", retry)
        self.call("POST", retry, status=409)
        self.login("subject-one")
        self.assertEqual(self.call("GET", path)["status"], "published")
        self.call("GET", "/integrations/status", status=403)
        self.call("GET", "/deliveries", status=403)

    def test_resend_rejects_legacy_autosave_and_suppresses_old_reminder(self):
        from app.delivery import pending_reminder
        from app.models import Task
        self.login("rater-demo")
        task = next(t for t in self.call("GET", "/tasks") if t["status"] == "pending")
        key = task["id"]
        with self.sessions.begin() as db:
            db.get(Task, key).attempt = 2
            reminder = {"task_ids": [key], "project_id": task["project_id"], "attempt": 1}
            self.assertIsNone(pending_reminder(db, "rater-demo", reminder))
            reminder["attempt"] = 2
            self.assertEqual(pending_reminder(db, "rater-demo", reminder)["task_id"], key)
        path = "/tasks/" + key
        self.call("PUT", path + "/answers", {"answers": {"q1": 3}}, 409)
        revision = self.call("GET", path)["revision"]
        self.call("PUT", path + "/answers", {"answers": {"q1": 3}, "revision": revision, "attempt": 2})

    def test_prod_requires_version_on_reports_and_ignores_missing_send_revision(self):
        self.login("hr-demo")
        project = "/projects/demo-project"
        self.call("POST", project + "/close")
        self.call("POST", project + "/score")
        r = self.call("POST", project + "/reports/subject-one", status=201)
        path = "/reports/" + r["id"]
        with patch("app.results.settings", replace(settings, demo=False)):
            self.call("POST", path + "/review", status=428)
            for action in ("review", "approve", "confirm"):
                r = self.call("POST", f"{path}/{action}?revision={r['revision']}")
            payload = {"report_ids": [r["id"]]}
            self.assertEqual(self.call("POST", project + "/send", payload)[0]["status"], "revision_conflict")
            self.assertEqual(self.call("GET", path)["status"], "confirmed")
            payload["revisions"] = {r["id"]: r["revision"]}
            self.assertEqual(self.call("POST", project + "/send", payload)[0]["status"], "queued")

    def test_daily_sync_shanghai_day_and_failed_fetch(self):
        self.login("admin-demo")
        local = replace(settings, oa_daily_sync=True, oa_roster_url="https://example.invalid")
        before = datetime(2026, 12, 14, 15, 59, tzinfo=timezone.utc)
        midnight = before.replace(hour=16, minute=0)
        with patch("app.roster_sync.SessionLocal", self.sessions), patch("app.roster_sync.settings", local), \
                patch("app.roster_sync.fetch_roster") as fetch:
            fetch.return_value = [RosterItem(id="test1", name="甲", department="研发")]
            daily_sync(before)
            daily_sync(before)
            fetch.side_effect = httpx.ReadTimeout("do-not-return")
            daily_sync(midnight)
            daily_sync(midnight)
            self.assertEqual(fetch.call_count, 2)
        rows = self.call("GET", "/organization/batches")
        self.assertEqual([r["status"] for r in rows], ["failed", "success"])
        self.assertNotIn("do-not-return", str(rows))
        self.assertEqual(rows[0]["id"], "daily-2026-12-15")
        self.assertTrue(self.call("GET", "/people?keyword=test1")[0]["active"])
        self.assertEqual(len(self.call("GET", "/audit?actor=system:roster&action=失败")), 1)

    def test_import_change_list_and_staff_access(self):
        self.login("admin-demo")
        path = "/organization/import"
        a = dict(id="x", name="甲", department="研发", employee_no="01234")
        b = dict(id="y", name="乙", department="研发")
        self.call("POST", path, [a,b])
        self.call("POST", path, [dict(a, position="顾问"), dict(b, active=False)])
        item = self.call("GET", "/organization/batches?limit=1")[0]
        self.assertEqual(item["counts"]["disabled"], 1)
        url = "/organization/batches/" + item["id"]
        self.login("hr-demo")
        detail = self.call("GET", url + "?limit=1")
        self.assertEqual(detail["items"], [{"user_id": "x", "fields": ["position"], "kind": "changed"}])
        self.assertEqual(detail["next_cursor"], 1)
        self.assertNotIn("01234", str(detail))
        self.call("POST", path, [a], 403)
        self.login("rater-demo")
        self.call("GET", url, status=403)
        self.call("GET", "/audit", status=403)

    def test_inactive_not_reactivated_by_omitted_field_and_failed_batch_rolls_back(self):
        self.login("admin-demo")
        row = dict(id="x", name="甲", department="研发")
        self.call("POST", "/organization/import", [dict(row, active=False)])
        self.call("POST", "/organization/import", [row])
        self.call("POST", "/organization/import", [dict(row, active=True, department_id="Q",
                                                           parent_department_id="Q")], 400)
        self.assertFalse(self.call("GET", "/people?keyword=甲")[0]["active"])
        self.assertEqual(self.call("GET", "/organization/batches")[0]["status"], "failed")
        self.call("POST", "/organization/import", [dict(row, id="admin-demo", active=False)], 400)
        self.assertEqual(self.call("GET", "/auth/me")["role"], "admin")

    def test_mixed_report_release_keeps_stale_row_unopened(self):
        self.login("hr-demo")
        project = "/projects/demo-project"
        self.call("POST", project + "/close")
        self.call("POST", project + "/score")
        rows = []
        for subject in ("subject-one", "subject-two"):
            row = self.call("POST", project + "/reports/" + subject, status=201)
            for action in ("review", "approve", "confirm"):
                row = self.call("POST", f"/reports/{row['id']}/{action}?revision={row['revision']}")
            rows.append(row)
        valid, stale = rows
        payload = {"report_ids": [valid["id"], stale["id"]],
                   "revisions": {valid["id"]: valid["revision"], stale["id"]: stale["revision"] - 1}}
        with patch("app.results.settings", replace(settings, demo=False)):
            self.assertEqual(self.call("POST", project + "/send", payload), [
                {"id": valid["id"], "status": "queued"},
                {"id": stale["id"], "status": "revision_conflict"},
            ])
        self.assertEqual(self.call("GET", "/reports/" + valid["id"])["status"], "published")
        self.assertEqual(self.call("GET", "/reports/" + stale["id"])["status"], "confirmed")

    def test_c_score_and_report_snapshot_examples(self):
        examples = Path(__file__).resolve().parents[2] / "docs" / "接口文档" / "C组计分"
        expected = json.loads((examples / "计分结果示例.json").read_text(encoding="utf8"))
        snapshot = json.loads((examples / "报告快照示例.json").read_text(encoding="utf8"))
        base = "/projects/demo-project"
        self.login("rater-demo")
        for path in ("/scores", "/anomalies", "/answers.csv"):
            self.call("GET", base + path, status=403)
        task = next(t for t in self.call("GET", "/tasks") if t["status"] == "pending")
        path = "/tasks/" + task["id"]
        rev = self.call("POST", path + "/start")["revision"]
        submit = {"answers": {"q1": 3, "q2": 4, "q3": 5}, "attempt": 1, "revision": rev, "submit": True}
        self.call("PUT", path + "/answers", submit, key="sample")
        self.login("hr-demo")
        self.call("POST", base + "/score", status=409)
        self.call("POST", base + "/close")
        self.assertEqual(self.call("POST", base + "/score"), {"calculated": 3})
        actual = self.call("GET", base + "/scores")
        self.assertCountEqual(actual, expected)
        report = self.call("POST", base + "/reports/subject-one", status=201)
        self.assertEqual(report["score"], snapshot)
        weights = {"weights": {"up": 25, "self": 25, "peer": 25, "down": 25}}
        self.assertEqual(self.call("PUT", base + "/weights", weights)["calculated"], 3)
        score = next(r for r in self.call("GET", base + "/scores") if r["subject_id"] == "subject-one")
        self.assertNotEqual(score["weights"], snapshot["weights"])
        self.assertEqual(self.call("GET", "/reports/" + report["id"])["score"], snapshot)
        csv = self.client.get("/api" + base + "/answers.csv").raise_for_status()
        self.assertTrue(csv.content.startswith(b"\xef\xbb\xbf"))
        self.assertIn("answers.csv", csv.headers["content-disposition"])

    def test_c_flagged_resend_idempotency_and_scoring_gate(self):
        project = "/projects/demo-project"
        self.login("rater-demo")
        task = next(t["id"] for t in self.call("GET", "/tasks") if t["status"] == "pending")
        path = "/tasks/" + task
        review = project + "/anomalies/" + task

        def submit(attempt):
            self.login("rater-demo")
            revision = self.call("POST", path + "/start")["revision"]
            payload = {"answers": {"q1": None, "q2": None, "q3": None},
                       "attempt": attempt, "revision": revision, "submit": True}
            self.call("PUT", path + "/answers", payload, key=f"answer-{attempt}")
            self.call("POST", review + "/valid", status=403)
            self.login("hr-demo")
            alert, = self.call("GET", project + "/anomalies")
            self.assertEqual((alert["id"], alert["disposition"], alert["attempt"]), (task, "pending", attempt))
            jobs = self.call("GET", f"/deliveries?task_id={task}&attempt={attempt}&event=anomaly_review")
            self.assertEqual([r["id"] for r in jobs], [f"anomaly:{task}:{attempt}:hr-demo"])

        submit(1)
        resend = review + "/resend"
        ack = self.call("POST", resend, key="review-1")
        self.assertEqual(ack, {"status": "pending", "attempt": 2})
        self.assertEqual(self.call("POST", resend, key="review-1"), ack)
        self.call("POST", review + "/valid", status=409, key="review-1")
        submit(2)
        self.assertEqual(self.call("POST", resend, key="review-1"), ack)
        self.assertEqual(self.call("GET", project + "/anomalies")[0]["attempt"], 2)
        self.call("POST", project + "/close")
        self.call("POST", project + "/score", status=409)
        self.call("POST", resend, status=409, key="review-2-resend")
        self.assertEqual(self.call("POST", review + "/excluded", key="review-2"),
                         {"status": "excluded", "attempt": 2})
        self.call("POST", project + "/score")
        scores = self.call("GET", project + "/scores")
        self.assertEqual(next(r for r in scores if r["subject_id"] == "subject-one")["valid_count"], 3)
