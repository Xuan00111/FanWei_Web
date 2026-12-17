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
