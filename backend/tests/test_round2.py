"""Acceptance boundaries on a fresh SQLite fixture; no external services."""
from unittest import TestCase
import test_platform as fixture


class RoundTwo(TestCase):
    setUp = fixture.PlatformTests.setUp
    call = fixture.PlatformTests.call
    login = fixture.PlatformTests.login
    project = fixture.PlatformTests.project

    def second_hr(self):
        self.login("admin-demo")
        self.call("POST", "/organization/import", [{"id": "other-hr", "name": "另一经办人", "department": "HR"}])
        self.call("PUT", "/people/other-hr/role?role=hr")

    def test_officer_handover_revokes_old_paths_and_cached_actions(self):
        self.second_hr()
        path = self.project()
        pid = path.split("/")[-1]
        self.call("POST", path + "/publish", key="publish-same")
        self.login("other-hr")
        self.assertEqual(self.call("GET", "/projects"), [])
        self.assertEqual(self.call("GET", "/deliveries?project=" + pid), [])
        for endpoint in ("", "/answers.csv", "/anomalies", "/scores", "/progress", "/relationship-status"):
            self.call("GET", path + endpoint, status=403 if endpoint == "/relationship-status" else 404)
        self.call("POST", path + "/close", status=404)
        self.login("admin-demo")
        self.call("GET", path + "/answers.csv", status=404)
        self.call("POST", "/projects", dict(name="拒绝", bank_id="demo-bank", participants=["subject-one"]), 403)
        self.call("POST", "/projects/demo-project/publish", status=403)
        scope = "/project-officers/" + pid
        handover = dict(previous=["hr-demo"], people=["other-hr"])
        self.call("PUT", scope, {**handover, "people": ["peer-demo"]}, 422)
        self.call("PUT", scope, handover)
        self.call("PUT", scope, handover, 409)
        self.login("hr-demo")
        self.call("GET", path, status=404)
        self.call("POST", path + "/publish", status=404, key="publish-same")
        self.login("other-hr")
        self.assertEqual(self.call("GET", path)["status"], "active")
        self.assertEqual([x["id"] for x in self.call("GET", "/projects")], [pid])
        self.call("GET", "/project-officers", status=403)
        self.login("admin-demo")
        self.call("PUT", "/people/other-hr/role?role=employee")
        self.call("PUT", "/people/other-hr/role?role=hr")
        self.login("other-hr")
        self.call("GET", path, status=404)

    def test_unassigned_hr_report_detail_edit_grant_audit_and_export(self):
        self.second_hr()
        self.login("hr-demo")
        path = "/projects/demo-project"
        self.call("POST", path + "/close")
        self.call("POST", path + "/score")
        report = self.call("POST", path + "/reports/subject-one", status=201)
        url = "/reports/" + report["id"]
        self.login("other-hr")
        self.assertEqual(self.call("GET", "/reports"), [])
        for extra in ("", "/file", "/grants"):
            self.call("GET", url + extra, status=404)
        self.call("POST", url + "/review?revision=1", status=404)
        self.call("GET", path + "/answers.csv", status=404)
        self.assertEqual(self.call("GET", "/audit?reference=" + report["id"]), [])
        self.call("GET", "/talent/boxes/NB1/grid?project=demo-project", status=404)
        self.call("GET", "/talent/sources?project=demo-project", status=404)

    def test_anomaly_notification_is_confined_to_assigned_hr(self):
        self.second_hr()
        self.login("rater-demo")
        t = next(t for t in self.call("GET", "/tasks") if t["status"] == "pending")
        self.call("PUT", "/tasks/" + t["id"] + "/answers",
                  {"submit": True, "answers": {"q1": None, "q2": None, "q3": None}})
        self.login("other-hr")
        self.assertEqual(self.call("GET", "/tasks/workspace")["anomaly_reviews"], [])
        self.login("hr-demo")
        self.assertEqual(len(self.call("GET", "/tasks/workspace")["anomaly_reviews"]), 1)
        jobs = self.call("GET", "/deliveries?event=anomaly_review")
        self.assertEqual([x["recipient_id"] for x in jobs], ["hr-demo"])

    def test_precheck_manager_scope_and_minimum_not_fixed_quota(self):
        self.login("admin-demo")
        people = [dict(id="a", name="主管", department="研发"), dict(id="b", name="被评人", department="销售", manager_id="a")]
        people += [dict(id=f"{prefix}{n}", name=f"{prefix}{n}", department="销售", manager_id=mgr)
                   for prefix, mgr in [("p", "a"), ("d", "b")] for n in range(6)]
        self.call("POST", "/organization/import", people)
        self.login("hr-demo")
        body = dict(name="下限与上限", bank_id="demo-bank", participants=["b"], end_at="2099-12-31T00:00:00Z",
                    automatic_relationships=True, rules=dict(central_release=True, max_raters=12,
                    relation_min=dict(peer=3, down=3, up=1)))
        path = "/projects/" + self.call("POST", "/projects", body, 201)["id"]
        self.assertIn("角色", self.call("POST", path + "/precheck")["issues"][0]["reason"])
        self.login("admin-demo")
        self.call("PUT", "/people/a/role?role=manager")
        self.login("hr-demo")
        self.assertIn("范围", self.call("POST", path + "/precheck")["issues"][0]["reason"])
        self.call("POST", path + "/publish", status=409)
        self.login("admin-demo")
        self.call("POST", "/organization/import", [{**people[0], "department": "销售"}])
        self.login("hr-demo")
        self.assertEqual(self.call("POST", path + "/publish")["queued"], 1)
        self.login("a")
        url = path + "/relations/b"
        def choices(p, d):
            return {"assignments": [dict(rater_id="a", relation="up"), dict(rater_id="b", relation="self")]
                    + [dict(rater_id="p" + str(i), relation="peer") for i in range(p)]
                    + [dict(rater_id="d" + str(i), relation="down") for i in range(d)]}
        self.assertIn("平级缺 1 人", self.call("PUT", url, choices(2, 4), 400)["detail"])
        self.assertIn("上限", self.call("PUT", url, choices(6, 5), 400)["detail"])
        self.assertEqual(self.call("PUT", url, choices(5, 5))["review"], "ready")
        self.login("hr-demo")
        self.assertEqual(self.call("POST", path + "/issue")["queued"], 12)

    def test_preview_is_read_only_and_detects_an_intervening_import(self):
        data = [dict(id="a1", name="演练员工", manager_id="manager-demo", department="研发",
                    position="产品管理", level="业务主管", department_id="d1", email="a1@example.invalid")]
        self.login("admin-demo")
        check = "/organization/import-preview"
        save = "/organization/import"
        self.call("POST", check, [{**data[0], "id": "  "}], 422)
        self.call("POST", check, [{**data[0], "email": "bad"}], 422)
        self.call("POST", save, [data[0], {**data[0], "id": " a1 "}], 400)
        preview = self.call("POST", check, data)
        self.assertEqual(preview["counts"]["added"], 1)
        self.assertNotIn("a1", [u["id"] for u in self.call("GET", "/people")])
        self.call("POST", save, [dict(id="a2", name="另一人", department="技术")])
        self.call("POST", save + "?expected_revision=" + preview["revision"], data, 409)
        self.assertNotIn("a1", [u["id"] for u in self.call("GET", "/people")])
        version = self.call("POST", check, data)["revision"]
        self.call("POST", save + "?expected_revision=" + version, data)
        self.call("POST", save, [dict(id="a1", name="演练员工", department="研发")])
        row, = self.call("GET", "/people?department_id=d1&keyword=业务主管")
        self.assertEqual((row["manager_id"], row["email"], row["position"], row["role"]),
                         ("manager-demo","a1@example.invalid","产品管理","employee"))
        review = self.call("POST", check, [{**data[0], "email": "updated@example.invalid"}])
        self.assertEqual(review["changes"][0]["fields"], ["email"])
        self.assertNotIn("example.invalid", str(review))
        self.login("hr-demo")
        self.call("POST", check, data, 403)
        for url in ("/people", "/assignable"):
            u, = self.call("GET", url + "?keyword=产品管理")
            self.assertEqual(u["level"], "业务主管")
            self.assertNotIn("email", u)

    def test_model_and_bank_switches_restrict_new_use_only(self):
        self.login("hr-demo")
        payload = dict(name="测试模型", audience="一线主管", items=[dict(category="协同", code="CA", name="交接")])
        a, b = [self.call("POST", "/competency-models", payload, 201) for _ in range(2)]
        self.assertEqual((a["audience"], b["version"]), ("一线主管", 2))
        question = dict(id="q1", category="协同", dimension="交接", prompt="测试", model_id=a["id"], competency_code="CA")
        data = dict(name="协同题本", items=[question], staged=True)
        bank = self.call("POST", "/banks", data, 201)
        base = "/banks/" + bank["id"]
        model = "/competency-models/" + a["id"]
        self.assertEqual(bank["model"]["version"], 1)
        self.call("PUT", model + "/availability", dict(active=False))
        self.call("POST", base + "/publish", status=409)
        self.call("POST", "/banks", data, 409)
        self.assertTrue(self.call("GET", "/competency-models/" + b["id"])["active"])
        self.call("PUT", model + "/availability", dict(active=True, previous=True), 409)
        self.call("PUT", model + "/availability", dict(active=True, previous=False))
        self.call("POST", base + "/publish")
        body = dict(name="沿用原题本", participants=["subject-one"], bank_id=bank["id"])
        path = "/projects/" + self.call("POST","/projects",body,201)["id"]
        self.call("PUT", base + "/availability", dict(active=False))
        self.call("POST", path + "/precheck", status=409)
        self.call("POST", "/projects", body, 409)
        self.call("PUT", base + "/availability", dict(active=True))
        self.call("POST", path + "/publish")
        self.call("PUT", model + "/availability", dict(active=False))
        self.call("POST", "/projects", body, 409)
        self.assertEqual(self.call("GET", path)["bank_id"], bank["id"])
        self.login("peer-demo")
        self.call("PUT", model + "/availability", dict(active=True),403)
        self.call("PUT", base + "/availability", dict(active=False),403)

    def test_message_read_is_private_and_does_not_finish_task(self):
        path = self.project()
        self.call("POST", path + "/publish")
        self.login("manager-demo")
        msg, = self.call("GET", "/messages")["items"]
        self.assertEqual((msg["page"], msg["target"]), ("todo", "subject-one"))
        self.assertEqual(self.call("GET","/messages?summary=true"), {"unread": 1})
        link = "/messages/read"
        payload = dict(id=msg["id"])
        stamp = self.call("PUT", link, payload)
        self.assertEqual(stamp, self.call("PUT", link, payload))
        self.assertEqual(self.call("GET","/messages?summary=true"), {"unread": 0})
        self.assertIn("subject-one", [p["subject_id"] for p in self.call("GET","/tasks/workspace")["assignments"]])
        self.login("peer-demo")
        self.call("PUT", link, payload,404)
        self.assertEqual(self.call("GET","/messages")["items"], [])
        self.login("manager-demo")
        rel = path + "/relations/subject-one"
        data = self.call("GET",rel)
        self.call("PUT",rel,dict(assignments=data["assignments"]))
        self.assertNotIn(msg["id"], [m["id"] for m in self.call("GET","/messages")["items"]])
        self.call("PUT", link, payload,404)

    def test_personal_receipts_never_contain_answers(self):
        self.login("rater-demo")
        t = next(t for t in self.call("GET", "/tasks") if t["status"] == "pending")
        self.call("PUT", "/tasks/" + t["id"] + "/answers",
                  {"submit": True, "answers": {"q1": 5, "q2": 2, "q3": 3, "q4": "不应进入消息"}})
        view = self.call("GET","/messages")
        self.assertNotIn("不应进入消息", str(view))
        msg, = view["items"]
        self.assertEqual((msg["target"],msg["actionable"]),(t["id"],False))

    plan_url = "/projects/demo-project/reader-plans"

    def reader_fixture(self, **rule):
        from app.reports.reader_rules import ReaderRule, save_preset
        with self.sessions.begin() as db:
            save_preset(db, "demo-project", ReaderRule(**rule))
        url, report = fixture.PlatformTests.confirmed_report(self)
        preview = self.call("POST", self.plan_url + "/preview", {"report_ids": [report["id"]]})[0]
        body = {"items": [{"id": report["id"], "snapshot": preview.get("snapshot")}]}
        return url, report, preview, body

    def test_project_preset_private_explicit_and_copy_safe(self):
        self.login("hr-demo")
        data = dict(name="分级", bank_id="demo-bank", participants=["subject-one"])
        for value in ({"specified_ids": ["unknown"]}, {"manager_levels": [0]},
                      {"manager_levels": [1], "all_managers": True}, {}, {"include_self": "true"}):
            self.call("POST", "/projects", dict(data, reader_rule=value), status=422)
        good = dict(include_self=True, manager_levels=[2], specified_ids=["peer-demo"])
        created = self.call("POST", "/projects", dict(data, reader_rule=good), 201)
        path = "/projects/" + created["id"]
        self.assertEqual(self.call("PATCH", path, data)["reader_rule"]["manager_levels"], [2])
        self.login("subject-one")
        self.assertNotIn("reader_rule", self.call("GET", path))
        self.login("hr-demo")
        self.assertIsNone(self.call("PATCH", path, dict(data, reader_rule=None))["reader_rule"])

    def test_named_reader_only_no_inherited_grants_no_regrant(self):
        url, report, check, body = self.reader_fixture(specified_ids=["peer-demo"])
        self.assertEqual([(p["id"], p["type"]) for p in check["readers"]], [("peer-demo", "specified")])
        self.assertEqual(self.call("GET", url + "/grants")["grants"], [])
        fixture.PlatformTests.change_grants(self, url, {"subject-one": True}, 422)
        self.assertEqual(self.call("POST", self.plan_url, body)[0]["status"], "pending")
        self.assertEqual(self.call("POST", self.plan_url, body)[0]["status"], "stale")
        self.login("peer-demo")
        self.call("GET", url, status=404)
        self.login("hr-demo")
        self.assertEqual(fixture.PlatformTests.publish(self, report, 1)["authorized_count"], 1)
        for uid in ("manager-demo", "subject-one"):
            self.login(uid)
            self.call("GET", url, status=404)
        self.login("peer-demo")
        self.call("GET", url + "/file", status=403)
        self.assertFalse(self.call("GET", url)["access"]["can_manage_grants"])
        self.login("hr-demo")
        fixture.PlatformTests.change_grants(self, url, {"peer-demo": False})
        self.assertEqual(self.call("POST", self.plan_url, body)[0]["status"], "stale")
        self.login("peer-demo")
        self.call("GET", url, status=404)

    def test_partial_batch_missing_level_and_multi_level(self):
        from app.core.models import User
        url, report, check, body = self.reader_fixture(include_self=True, manager_levels=[2],
                                                       specified_ids=["peer-demo"])
        self.assertTrue(check["issues"])
        self.assertNotIn("snapshot", check)
        with self.sessions.begin() as db:
            db.get(User, "manager-demo").manager_id = "peer-demo"
        rows = self.call("POST", self.plan_url + "/preview", {"report_ids": [report["id"], "missing"]})
        self.assertEqual([p["id"] for p in rows[0]["readers"]], ["subject-one", "peer-demo"])
        self.assertNotIn("snapshot", rows[1])
        body["items"][0]["snapshot"] = rows[0]["snapshot"]
        body["items"].append({"id": "missing", "snapshot": "0" * 64})
        self.assertEqual([r["status"] for r in self.call("POST", self.plan_url, body)], ["pending", "stale"])
        self.assertEqual(len(self.call("GET", url + "/grants")["grants"]), 2)

    def reader_tick(self):
        from app.platform import delivery
        from unittest.mock import patch
        with patch("app.platform.delivery.SessionLocal", self.sessions), patch("app.platform.delivery.deliver", return_value="simulated"), \
                patch("app.reports.reader_plans.timestamp", return_value="2099-12-31T23:59:59+00:00"):
            delivery.cycle_once()

    def test_timed_plan_manual_release_cancel_replay_and_run_once(self):
        url, report, check, body = self.reader_fixture(include_self=True, all_managers=True)
        self.assertEqual(len(check["readers"]), 2)
        for bad in ("2020-01-01T00:00:00Z", "2099-01-01T00:00:00"):
            self.call("POST", self.plan_url, dict(body, at=bad), 422)
        body["at"] = "2099-01-01T00:00:00+08:00"
        self.call("POST", self.plan_url, body)
        self.assertEqual(self.call("GET", url + "/grants")["grants"], [])
        token = self.call("GET", self.plan_url)[0]["token"]
        cancel = self.plan_url + "/" + token + "/cancel"
        self.call("POST", cancel)
        self.reader_tick()
        self.assertEqual(self.call("GET", url + "/grants")["grants"], [])
        self.call("POST", self.plan_url, body)
        self.call("POST", cancel, status=409)
        self.reader_tick()
        self.reader_tick()
        self.assertEqual(self.call("GET", self.plan_url)[0]["status"], "applied")
        after = self.call("GET", url + "/grants")
        self.assertEqual([p["status"] for p in after["grants"]], ["pending"] * 2)
        self.assertEqual(after["grant_revision"], 1)
        self.assertEqual(self.call("GET", url)["status"], "confirmed")

    def test_timed_plan_rechecks_chain_policy_and_scope(self):
        from app.core.models import Project, User
        url, report, check, body = self.reader_fixture(all_managers=True)
        body["at"] = "2099-01-01T00:00:00Z"
        with self.sessions.begin() as db:
            db.get(Project, "demo-project").send_mode = "auto"
        self.assertEqual(self.call("POST", self.plan_url, body)[0]["status"], "stale")
        check = self.call("POST", self.plan_url + "/preview", {"report_ids": [report["id"]]})[0]
        body["items"][0]["snapshot"] = check["snapshot"]
        self.call("POST", self.plan_url, body)
        with self.sessions.begin() as db:
            db.get(User, "subject-one").manager_id = "peer-demo"
        self.reader_tick()
        self.assertEqual(self.call("GET", self.plan_url)[0]["status"], "stale")
        self.assertEqual(self.call("GET", url + "/grants")["grants"], [])
        self.assertEqual(self.call("GET", url)["status"], "confirmed")
        self.second_hr()
        self.login("other-hr")
        self.call("GET", self.plan_url, status=404)
        self.call("POST", self.plan_url, body, 404)

    def test_scoped_reminders_check_current_manager_and_prevent_duplicates(self):
        self.login("hr-demo")
        path = self.project()
        self.call("POST", path + "/publish")
        route = path + "/reminders/scoped"
        self.call("POST", route, {"kind": "assignment", "subjects": {"subject-two": "manager-demo"}}, 422)
        payload = {"kind": "assignment", "subjects": {"subject-one": "peer-demo"}}
        self.assertEqual(self.call("POST", route, payload)["queued"], 0)
        payload["subjects"]["subject-one"] = "manager-demo"
        first = self.call("POST", route, payload, key="remind-chosen")
        self.assertEqual(first["queued"], 1)
        self.assertEqual(first, self.call("POST", route, payload, key="remind-chosen"))
        self.assertEqual(self.call("POST", route, payload)["skipped"], 1)
        self.login("manager-demo")
        self.call("POST", route, payload, 403)

    def test_assignment_schedule_compatible_with_old_clients_and_expired_messages(self):
        from datetime import datetime, timedelta, timezone
        from unittest.mock import patch
        from app.assessment import api as assessment
        from app.core.models import User
        self.login("hr-demo")
        end = (datetime.now(timezone.utc) + timedelta(hours=22)).isoformat()
        data = dict(name="催指定", bank_id="demo-bank", participants=["subject-one"], end_at=end,
                    templates={"assignment_title": "请核对下属名单", "assignment_reminder": "请及时处理"})
        row = self.call("POST", "/projects", data, 201)
        path = "/projects/" + row["id"]
        self.call("POST", path + "/publish")
        url = path + "/reminder-schedule"
        self.call("PUT", url, {"assignment_days_before": [0]}, 400)
        self.call("PUT", url, {"assignment_days_before": [2, 1, 2]})
        self.call("PUT", url, {"days_before": [2]})
        self.assertEqual(self.call("GET", url), {"assignment_days_before": [2, 1], "days_before": [2]})
        with patch("app.assessment.api.SessionLocal", self.sessions):
            assessment.apply_scheduled_reminders()
            assessment.apply_scheduled_reminders()
        self.login("manager-demo")
        items = self.call("GET", "/messages")["items"]
        match = [item for item in items if item["title"] == "请核对下属名单"]
        self.assertEqual(len(match), 1)
        self.assertIn("请及时处理", match[0]["message"])
        with self.sessions.begin() as db:
            db.get(User, "subject-one").manager_id = None
        self.assertFalse([m for m in self.call("GET", "/messages")["items"] if m["project_id"] == row["id"]])

    def test_reader_plan_handover_even_when_reassigned_same_second(self):
        self.second_hr()
        url, report, check, body = self.reader_fixture(include_self=True)
        self.call("POST", self.plan_url, dict(body, at="2099-01-01T00:00:00Z"))
        self.login("admin-demo")
        path = "/project-officers/demo-project"
        current = next(r["people"] for r in self.call("GET", "/project-officers")["projects"] if r["id"] == "demo-project")
        self.call("PUT", path, {"previous": current, "people": ["other-hr"]})
        self.call("PUT", path, {"previous": ["other-hr"], "people": ["hr-demo"]})
        self.login("hr-demo")
        self.reader_tick()
        self.assertEqual(self.call("GET", self.plan_url)[0]["status"], "stale")
        self.assertEqual(self.call("GET", url + "/grants")["grants"], [])
