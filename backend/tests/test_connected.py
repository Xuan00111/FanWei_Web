"""Connected UI API checks with synthetic identities on a fresh in-memory database per test."""
import base64
from unittest import TestCase
from unittest.mock import patch

import test_platform as fixture
from app.core.models import User

PROJECT = "/projects/demo-project"
SUBJECT = "subject-one"
PDF = base64.b64encode(b"%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF\n").decode()


class Connected(TestCase):
    setUp = fixture.PlatformTests.setUp
    call = fixture.PlatformTests.call
    login = fixture.PlatformTests.login
    allow_self = fixture.PlatformTests.allow_self

    def staff(self):
        self.login("hr-demo")

    def other(self):
        with self.sessions.begin() as db:
            db.add(User(id="outsider", name="其他项目经办人", department="人力资源部", role="hr"))
        self.login("outsider")

    def scored(self):
        self.staff()
        self.call("POST", PROJECT + "/close")
        self.call("POST", PROJECT + "/score")

    def report(self, uid=SUBJECT):
        return self.call("POST", PROJECT + "/reports/" + uid + "?template_only=true", status=201)

    def publish(self, row):
        path = "/reports/" + row["id"]
        for stage in ("review", "approve", "confirm"):
            row = self.call("POST", path + "/" + stage + "?revision=" + str(row["revision"]))
        version = self.allow_self(row)
        result = self.call("POST", PROJECT + "/send", {"report_ids": [row["id"]],
            "revisions": {row["id"]: row["revision"]}, "grant_revisions": {row["id"]: version}})
        self.assertEqual(result[0]["status"], "queued")
        return self.call("GET", path)

    def test_notice_is_pinned_private_idempotent(self):
        self.staff()
        path = PROJECT + "/notifications"
        body = {"target": "selected", "people": [SUBJECT], "title": "核对", "message": "请确认"}
        snap = self.call("POST", path, body)
        self.assertEqual(snap["recipients"], ["周明"])
        body["snapshot"] = snap["snapshot"]
        self.call("POST", path, {**body, "message": "已修改"}, 409, "stale")
        sent = self.call("POST", path, body, key="message")
        self.assertEqual(sent, self.call("POST", path, body, key="message"))
        self.call("POST", path, {**body, "people": ["hr-demo"]}, 409, "message")
        self.login(SUBJECT)
        first = self.call("GET", "/messages")["items"]
        self.assertEqual(len(first), 1)
        batch = {"ids": [first[0]["id"]]}
        self.login("peer-demo")
        self.assertEqual(self.call("PUT", "/messages/read-all", batch)["updated"], 0)
        self.login(SUBJECT)
        self.assertEqual(self.call("PUT", "/messages/read-all", batch), {"updated": 1, "unread": 0})
        self.assertEqual(self.call("PUT", "/messages/read-all", batch)["updated"], 0)

    def test_project_publication_follows_the_snapshot_not_the_survey_dates(self):
        self.staff()
        draft = self.call("POST", "/projects", dict(name="按发布时间排序", bank_id="demo-bank",
            participants=[SUBJECT], start_at="2035-01-01T00:00:00Z", end_at="2035-02-01T00:00:00Z"), 201)
        self.assertIsNone(draft["published_at"])
        path = "/projects/" + draft["id"]
        self.call("POST", path + "/publish")
        captured = self.call("GET", path + "/organization-changes")["captured_at"]
        row = next(p for p in self.call("GET", "/projects") if p["id"] == draft["id"])
        self.assertEqual(row["published_at"], captured)
        self.assertNotEqual(row["published_at"], row["start_at"])
        self.login(SUBJECT)
        self.assertNotIn("published_at", self.call("GET", path))

    def test_published_roster_decides_weights_even_after_transfer(self):
        self.staff()
        alt = {"up": 40, "self": 30, "peer": 30}
        body = dict(name="组织快照", bank_id="demo-bank", participants=[SUBJECT,"subject-two"],
                    rules={"no_down_weights": alt}, end_at="2099-06-30T04:00:00Z")
        self.call("POST", "/projects", {**body,"rules":{"no_down_weights":{**alt,"up":39}}}, 422)
        with self.sessions.begin() as db:
            db.get(User, "rater-demo").manager_id = SUBJECT
            db.add(User(id="former", name="离职人员", department="测试部", active=False, manager_id="subject-two"))
        project = self.call("POST", "/projects", body, 201)
        path = "/projects/" + project["id"]
        self.call("POST", path + "/publish")
        with self.sessions.begin() as db:
            db.get(User, "rater-demo").manager_id = "subject-two"
        # No one has answered. Only the second subject had no active direct reports.
        self.assertEqual(self.call("GET", path+"/relations/"+SUBJECT)["weights"], project["rules"]["weights"])
        self.assertEqual(self.call("GET", path+"/relations/subject-two")["weights"], {**alt, "down":0})

    def test_fixed_hour_uses_beijing_calendar_day(self):
        from datetime import datetime
        from app.assessment.api import reminder_due
        nine = datetime.fromisoformat("2030-01-02T01:00:00+00:00")
        self.assertTrue(reminder_due("2030-01-03T11:00:00+00:00", nine, 1, {"local_hour":9}))
        self.assertFalse(reminder_due("2030-01-03T16:00:00+00:00", nine, 1, {"local_hour":9}))

    def test_project_notice_defaults_follow_the_current_task(self):
        self.staff()
        templates = {}
        for code in ("task", "assignment", "reminder"):
            preset = self.call("GET", "/notification-templates/" + code)["data"]
            templates[code + "_title"] = preset["title"]
            templates["assignment_reminder" if code == "assignment" else code] = preset["message"]
        name = "年度测评 {被评价人}"
        project = self.call("POST", "/projects", dict(name=name, bank_id="demo-bank", participants=[SUBJECT],
            automatic_relationships=True, end_at="2099-06-30T04:00:00Z", templates=templates), 201)
        path = "/projects/" + project["id"]
        self.call("POST", path + "/publish")
        rel = path + "/relations/" + SUBJECT
        self.call("POST", rel + "/reminders/queue")
        self.login("manager-demo")
        assignment = next(m for m in self.call("GET", "/messages")["items"] if m["id"].startswith("relation-remind:"))
        self.assertIn("周明", assignment["message"])
        self.assertRegex(assignment["message"], r"\d{4}-\d{2}-\d{2} 24:00（北京时间）")
        self.assertNotIn("2099-06-30 12:00", assignment["message"])
        self.assertIn("?page=todo&id=subject-one&project=" + project["id"], assignment["message"])
        self.call("PUT", rel, {"assignments": self.call("GET", rel)["assignments"]})
        self.staff()
        self.call("POST", path + "/remind")
        self.login("manager-demo")
        messages = [m for m in self.call("GET", "/messages")["items"] if m["project_id"] == project["id"]]
        self.assertEqual(len(messages), 2)
        for message in messages:
            self.assertIn(name, message["title"])
            self.assertIn("下属【周明】", message["message"])
            self.assertEqual(message["message"].count("2099-06-30 12:00"), 1)
            self.assertIn("?page=survey&id=" + message["target"], message["message"])
            self.assertNotIn("{{", message["message"])

    def test_report_notice_uses_the_authorized_report_link(self):
        self.staff()
        preset = self.call("GET", "/notification-templates/report")["data"]
        self.call("PUT", PROJECT + "/templates", {"report_title": preset["title"], "report": preset["message"]})
        self.scored()
        report = self.publish(self.report())
        self.login(SUBJECT)
        released = next(m for m in self.call("GET", "/messages")["items"] if m["page"] == "my-report")
        self.assertIn("周明", released["message"])
        self.assertIn("?page=my-report&id=" + report["id"], released["message"])
        self.assertNotIn("{{", released["message"])

    def test_wizard_owner_and_revision(self):
        self.staff()
        body = {"fields": {"name": "未完成"}, "step": 2}
        draft = self.call("POST", "/project-drafts", body, 201)
        path = "/project-drafts/" + draft["id"]
        body["revision"] = draft["revision"]
        self.call("PATCH", path, body)
        self.call("PATCH", path, body, 409)
        self.other()
        self.assertEqual(self.call("GET", "/project-drafts"), [])
        self.call("PATCH", path, body, 404)
        self.call("DELETE", path + "?revision=2", status=404)
        self.staff()
        self.call("DELETE", path + "?revision=2")
        self.assertFalse(self.call("GET", "/project-drafts"))

    def test_disabled_catalog_drafts_and_publish_gate(self):
        self.staff()
        draft = {"name": "试点", "version_label": "12 月", "items": [], "draft": True}
        model = self.call("POST", "/competency-models", {**draft, "categories": ["维度一"]}, 201)
        self.assertFalse(model["active"])
        bank = self.call("POST", "/banks", draft, 201)
        self.assertFalse(bank["active"])
        self.call("POST", "/banks/" + bank["id"] + "/publish", status=409)
        partial = self.call("POST", "/projects", {"bank_id": "demo-bank", "name": "暂存", "participants": [],
                                                     "partial": True}, 201)
        self.call("POST", "/projects/" + partial["id"] + "/publish", status=409)

    def test_admin_only_settings_validation_and_stale_versions(self):
        self.staff()
        update = {"revision": 0, "data": {"name": "本地演练"}}
        self.call("PUT", "/settings/branding", update, 403)
        self.call("GET", "/settings/secrets", status=422)
        self.login("admin-demo")
        self.call("PUT", "/settings/branding", {"revision": 0, "data": {"logo": "bad"}}, 422)
        self.call("PUT", "/settings/branding", update)
        self.call("PUT", "/settings/branding", update, 409)
        self.assertEqual(self.call("GET", "/branding")["name"], "本地演练")
        self.call("PUT", "/settings/parameters", {"revision": 0, "data": {"min_sample": 1}}, 422)
        self.assertFalse(self.call("POST", "/integrations/email/check")["sent"])
        self.call("PUT", "/people/peer-demo/role?role=manager&expected_role=admin", status=409)

    def test_template_versions_candidate_reader_exception_and_archive(self):
        self.scored()
        path = "/report-templates/personal"
        self.call("PUT", path, {"revision": 0, "data": {"title": "蓝版", "instructions": "不要公开"}})
        self.call("PUT", path, {"revision": 1, "data": {"title": "新稿", "published": False}})
        self.assertEqual(self.call("GET", path)["active"]["title"], "蓝版")
        row = self.report()
        url = "/reports/" + row["id"]
        self.assertNotIn("instructions", row["template"])
        self.assertEqual(row["template"]["revision"], 1)
        self.call("PUT", path, {"revision": 2, "data": {"title": "正式版"}})
        body = {**row["content"], "summary": "HR 修订"}
        updated = self.call("PUT", url + "?revision=1", body)
        self.assertEqual(updated["template"]["title"], "蓝版")
        restored = self.call("POST", url + "/sections/summary/generate", {"restore": True, "revision": 2})
        self.assertEqual(restored["value"], row["content"]["summary"])
        self.assertEqual(self.call("GET", url)["content"]["summary"], "HR 修订")
        self.assertEqual(len(self.call("GET", url + "/generation-logs")), 2)
        self.assertFalse(self.call("GET", url + "/changes")["changed"])
        rule = url + "/reader-rule"
        local = self.call("PUT", rule + "?revision=2", {"include_self": True})
        self.assertEqual([u["id"] for u in local["readers"]], [SUBJECT])
        self.call("PUT", rule + "?revision=2", {"all_managers": True}, 409)
        self.assertFalse(self.call("DELETE", rule + "?revision=3")["override"])
        self.other()
        self.call("GET", url + "/generation-logs", status=404)
        self.call("GET", PROJECT + "/report-jobs", status=404)
        self.call("GET", rule, status=404)

    def test_project_rule_does_not_revoke_granted_report(self):
        self.scored()
        row = self.publish(self.report())
        policy = self.call("GET", PROJECT)["policy_version"]
        update = {"mode": "manual", "reader_rule": {"all_managers": True}, "expected_policy_version": policy}
        self.call("PUT", PROJECT + "/send-policy", update)
        self.call("PUT", PROJECT + "/send-policy", update, 409)
        path = "/reports/" + row["id"]
        rule = self.call("GET", path + "/reader-rule")
        self.assertTrue(rule["override"])
        self.assertFalse(rule["editable"])
        self.login(SUBJECT)
        self.call("GET", path)
        self.call("GET", path + "/file", status=403)
        self.call("GET", path + "/generation-logs", status=403)

    def test_export_minimum_scope_and_revalidation(self):
        self.scored()
        params = {"projects": ["demo-project"], "group": "department"}
        self.publish(self.report())
        self.assertIsNone(self.call("POST", "/analytics/comparisons", params)["items"][0]["overall"])
        self.call("POST", "/exports", params, 409)
        self.call("POST", "/exports", {**params, "group": "person"}, 403)
        for uid in ("subject-two", "subject-three"):
            self.publish(self.report(uid))
        data = self.call("POST", "/analytics/comparisons", params)
        self.assertEqual(data["items"][0]["count"], 3)
        job = self.call("POST", "/analytics/exports", params, 201)
        url = "/exports/" + job["id"]
        response = self.client.get("/api" + url + "?download=true")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("周明", response.text)
        self.assertIn("内部资料", response.text)
        self.login(SUBJECT)
        self.assertEqual(self.call("POST", "/analytics/comparisons", params)["items"][0]["count"], 1)
        self.call("GET", url, status=403)
        self.login("admin-demo")
        self.call("GET", url, status=404)
        self.call("PUT", "/people/hr-demo/permissions", {"revision": 0, "export_disabled": True})
        self.staff()
        self.call("GET", url + "?download=true", status=403)

    def test_idp_access_attachment_binding_and_progress(self):
        self.login(SUBJECT)
        path = PROJECT + "/idp/" + SUBJECT + "/plans"
        row = self.call("POST", path, {"title": "季度计划"}, 201)
        url = "/idp/plans/" + row["id"]
        goal = {"title": "辅导", "due": "2030-03-04", "actions": ["复盘"], "revision": 1}
        row = self.call("POST", url + "/goals", goal)
        self.call("POST", url + "/goals", goal, 409)
        action = row["goals"][0]["actions"][0]
        row = self.call("PATCH", url + "/actions/" + action["id"], {"revision": 2, "done": True})
        self.assertEqual(row["progress"], 100)
        file = {"name": "记录.pdf", "project": "demo-project", "subject": SUBJECT, "label": "会议纪要", "content": PDF}
        self.call("POST", url + "/attachments", {**file, "name": "a.exe"}, 422)
        attachment = self.call("POST", url + "/attachments", file, 201)
        link = "/idp/attachments/" + attachment["id"]
        self.call("POST", url + "/feedback", {"revision": 3, "kind": "复盘", "note": "已完成",
                                               "attachments": [attachment["id"]]})
        self.call("DELETE", link, status=409)
        self.login("manager-demo")
        self.assertEqual(self.client.get("/api" + link + "/content").content, base64.b64decode(PDF))
        self.assertEqual(self.call("GET", path)[0]["progress"], 100)
        self.staff()
        self.call("GET", link + "/content", status=404)
        self.call("GET", path, status=404)
        self.call("GET", "/external-reports/" + attachment["id"] + "/content", status=404)

    def test_no_destructive_actions_on_pending_request(self):
        self.scored()
        payload = {"name": "报告.pdf", "project": "demo-project", "subject": SUBJECT, "label": "存档", "content": PDF}
        file = self.call("POST", PROJECT + "/external-reports", payload, 201)
        path = "/external-reports/" + file["id"]
        change = self.call("DELETE", path, {"kind": "archive", "reason": "上传错误"}, 202)
        self.assertEqual(self.call("GET", path)["label"], "存档")
        self.call("GET", "/idp/attachments/" + file["id"] + "/content", status=404)
        before = self.call("GET", PROJECT + "/scores?detail=" + SUBJECT)
        self.assertTrue(before[0]["item_groups"])
        self.call("POST", PROJECT + "/score-adjustments", {"kind": "score", "value": 4, "subject": SUBJECT,
                                                           "reason": "需要复核"}, 202)
        self.assertEqual(before, self.call("GET", PROJECT + "/scores?detail=" + SUBJECT))
        self.assertEqual(len(self.call("GET", PROJECT + "/requests")), 2)
        self.call("DELETE", PROJECT + "/requests/" + change["id"] + "?revision=1")
        self.other()
        self.call("GET", path, status=404)
        self.call("GET", PROJECT + "/requests", status=404)

    def test_failure_log_is_sanitized_and_retry_does_not_overwrite(self):
        self.scored()
        with patch("app.reports.api.write_report", side_effect=RuntimeError("SECRET_FROM_PROVIDER")):
            self.call("POST", PROJECT + "/reports/subject-one?template_only=true", status=503)
        jobs = self.call("GET", PROJECT + "/report-jobs")
        self.assertEqual(jobs["events"][0]["source"], "failed")
        self.assertNotIn("SECRET_FROM_PROVIDER", str(jobs))
        self.assertTrue(jobs["events"][0]["reason"])
        row = self.report()
        self.assertEqual(row["version"], 1)
        self.call("POST", PROJECT + "/reports/subject-one?template_only=true", status=409)

    def test_export_rechecks_data_and_actor(self):
        self.staff()
        jobs = {}
        for kind in ("relations", "progress", "reports"):
            job = self.call("POST", "/exports", {"kind": kind, "projects": ["demo-project"]}, 201)
            jobs[kind] = "/exports/" + job["id"] + "?download=true"
            data = self.client.get("/api" + jobs[kind])
            self.assertEqual(data.status_code, 200)
            self.assertNotIn("subject-one", data.text)
        self.assertEqual(self.client.get("/api/audit/export.csv").status_code, 200)
        self.scored()
        self.report()
        self.call("GET", jobs["reports"], status=409)
        self.login("admin-demo")
        self.call("PUT", "/people/hr-demo/permissions", {"revision": 0, "export_disabled": True})
        self.staff()
        for path in (jobs["relations"], PROJECT + "/answers.csv", "/audit/export.csv"):
            self.call("GET", path, status=403)

    def test_reminder_schedule_and_title_preservation(self):
        self.staff()
        body = {"name": "提醒设置", "bank_id": "demo-bank", "end_at": "2031-01-01T08:00:00Z",
                "participants": [SUBJECT], "templates": {"task_title": "邀请", "report_title": "报告"}}
        row = self.call("POST", "/projects", body, 201)
        url = "/projects/" + row["id"]
        saved = self.call("PUT", url + "/templates", {"reminder": "待办"})
        self.assertEqual(saved["task_title"], "邀请")
        schedule = {"assignment_daily": True, "answers_daily": True, "local_hour": 9, "days_before": [2]}
        self.call("PUT", url + "/reminder-schedule", schedule)
        self.call("PUT", url + "/reminder-schedule", {"assignment_daily": False})
        result = self.call("GET", url + "/reminder-schedule")
        self.assertEqual(result, {**schedule, "assignment_daily": False})
        self.call("PUT", url + "/reminder-schedule", {"local_hour": 25}, 422)
        self.call("POST", url + "/publish")
        self.call("PATCH", url + "/deadline", {"previous_end_at": "2030-12-21T08:00:00Z",
                                               "end_at": "2031-02-01T08:00:00Z", "preview": True}, 409)
