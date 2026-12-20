"""SRS v0.9 8.2 and C.4. Synthetic roster and prompts only, no external services."""
import unittest

from sqlalchemy import select

from test_workflow import workflow_client
from app.core.db import SessionLocal
from app.core.models import Task, User, Delivery

SUBJECTS = ["subject-one", "subject-two", "subject-three"]
ITEMS = [{"id": f"C-{group:02d}-{i:02d}", "dimension": f"模拟维度{group}",
          "prompt": f"模拟行为 {group}-{i}"} for group, n in enumerate([7,8,11,9,10,7,8,10,9,6], 1)
         for i in range(1, n+1)]


class PilotTest(unittest.TestCase):
    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, "/api" + path, json=body)
        self.assertEqual(response.status_code, status, response.text[:300])
        return response.json()

    def login(self, uid):
        self.call("POST", "/auth/demo/" + uid)

    def setUp(self):
        self.client = self.enterContext(workflow_client())
        with SessionLocal.begin() as db:
            for i in range(9):
                uid = f"pilot-{i}"
                if not db.get(User, uid):
                    db.add(User(id=uid, name=f"模拟评价人{i}", department="生产管理部",
                                active=True, manager_id="manager-demo", role="employee"))
        self.login("hr-demo")
        self.bank = self.call("POST", "/banks", {"name":"演练题本", "items":ITEMS, "unified":True}, 201)

    def prepare(self, subjects, peers=3, down=3, **rules):
        self.login("hr-demo")
        body = {"name":"独立演练", "participants":subjects, "bank_id":self.bank["id"],
                "automatic_relationships":True, "rules":{"relation_min":{"peer":peers,"up":1,"down":down},
                "uniform_ratio":0.95, "seconds_per_question":0, **rules}}
        pid = self.call("POST","/projects",body,201)["id"]
        self.base = "/projects/" + pid
        self.assertEqual(self.call("POST", self.base + "/precheck")["expected"], len(subjects))
        self.call("POST", self.base + "/publish")
        self.call("POST", self.base + "/publish", status=409)
        self.call("PATCH", self.base, body, 409)
        self.login("manager-demo")
        for uid in subjects:
            assignments = [{"rater_id":uid, "relation":"self"}, {"rater_id":"manager-demo", "relation":"up"}]
            assignments.extend({"rater_id":f"pilot-{i}", "relation":"peer" if i < peers else "down"}
                               for i in range(peers+down))
            self.call("PUT", self.base + "/relations/" + uid, {"assignments":assignments})
        with SessionLocal() as db:
            tasks = db.scalars(select(Task).where(Task.project_id == pid)).all()
            self.assertEqual(len(tasks), len(subjects) * (2 + peers + down))
            return {(t.subject_id,t.rater_id): t.id for t in tasks}

    def submit(self, uid, task, abnormal=False):
        self.login(uid)
        url = "/tasks/" + task
        detail = self.call("GET",url)
        self.assertEqual(detail["bank_version_id"], self.bank["id"])
        payload = {"submit":True, "revision":detail["revision"], "attempt":detail["attempt"],
                   "answers":{q["id"]: 4 if abnormal else i%5+1 for i,q in enumerate(ITEMS)}}
        result = self.call("PUT",url+"/answers",payload)
        self.assertEqual(result, self.call("PUT",url+"/answers",payload))
        after = self.call("GET",url)
        self.assertEqual((after["items"],after["answers"],after["writable"]), ([],{},False))
        self.assertEqual(result["receipt_id"],after["receipt_id"])
        self.assertEqual(result["answered_count"],85)

    def totals(self, expected):
        self.login("hr-demo")
        rows = self.call("GET",self.base+"/progress")
        metrics = ("assigned","ever_submitted","valid","under_review","refill","outstanding")
        self.assertEqual(tuple(sum(r[k] for r in rows) for k in metrics),expected)
        for r in rows:
            for k in metrics:
                self.assertEqual(r[k],sum(g[k] for g in r["groups"].values()))
            self.assertLessEqual(r["valid"],r["ever_submitted"])
            self.assertLessEqual(r["ever_submitted"],r["assigned"])

    def test_pilot_recovery_and_isolation(self):
        other = self.prepare(SUBJECTS[:1])
        tasks = self.prepare(SUBJECTS)
        self.assertEqual(len(tasks),24)
        special = (SUBJECTS[1],"pilot-1")
        missing = (SUBJECTS[2],"pilot-2")
        for key, task in tasks.items():
            if key != missing:
                self.submit(key[1],task,key == special)
        self.totals((24,23,22,1,0,1))
        path = self.base+"/anomalies/"+tasks[special]
        self.call("POST",path+"/resend", {"reason": "请重新评价"})
        self.totals((24,23,22,0,1,2))
        self.login(special[1])
        url = "/tasks/"+tasks[special]
        self.assertIn("重复分值",self.call("GET",url)["return_flags"])
        self.call("PUT",url+"/answers",{"attempt":1,"revision":self.call("GET",url)["revision"],"answers":{}},409)
        self.submit(missing[1],tasks[missing])
        self.totals((24,24,23,0,1,1))
        self.submit(special[1],tasks[special],True)
        self.totals((24,24,23,1,0,0))
        self.call("POST",path+"/valid",{"attempt":2})
        self.totals((24,24,24,0,0,0))
        with SessionLocal() as db:
            self.assertTrue(all(db.get(Task,key).status == "pending" for key in other.values()))
            receipts = [d for d in db.scalars(select(Delivery).where(Delivery.kind=="task_complete"))
                        if d.payload["task_id"] in tasks.values()]
            self.assertEqual(len(receipts),25)  # first 24 and one resubmission
        self.call("POST",self.base+"/close")
        self.call("POST",self.base+"/score")
        scores = self.call("GET",self.base+"/scores")
        self.assertEqual(len(scores),3)
        self.assertTrue(all(s["valid_count"] == 8 and len(s["dimensions"]) == 10 for s in scores))

    def test_central_release_personal_weights_and_scoped_deadline(self):
        from datetime import datetime, timedelta, timezone
        from app.platform.delivery import pending_reminder
        from app.core.models import Project
        from app.scoring.runs import ReportSource, ScoreRun
        now = datetime.now(timezone.utc)
        subject = SUBJECTS[0]
        bank = self.call("POST", "/banks", {"name": "暂存题本", "items": ITEMS,
                         "unified": True, "staged": True}, 201)
        body = {"name": "统一发卷", "bank_id": bank["id"], "participants": [subject],
                "end_at": (now + timedelta(days=1)).isoformat(), "automatic_relationships": True,
                "rules": {"central_release": True, "seconds_per_question": 0,
                          "relation_min": {"up": 1, "peer": 1, "down": 1}}}
        self.call("POST", "/projects", body, 409)
        self.call("POST", "/banks/" + bank["id"] + "/publish")
        pid = self.call("POST", "/projects", body, 201)["id"]
        base = "/projects/" + pid
        rel = base + "/relations/" + subject
        self.call("POST", base + "/publish")
        self.login("manager-demo")
        options = {p["id"]: p for p in self.call("GET", rel)["candidates"]}
        self.assertFalse(options["pilot-0"]["can_down"])
        picks = [{"rater_id": subject, "relation": "self"}, {"rater_id": "manager-demo", "relation": "up"}]
        self.call("PUT", rel, {"assignments": picks, "reasons": {"peer": "无人", "down": "无人"}})
        self.login("hr-demo")
        self.call("POST", base + "/issue", status=409)
        weights = {"up": 75, "self": 25, "peer": 0, "down": 0}
        self.assertEqual(self.call("POST", rel + "/approve", {"weights": weights})["review"], "ready")
        self.call("PUT", base + "/weights", {"weights": weights}, 409)
        for _ in range(2):
            result = self.client.post("/api" + base + "/issue", headers={"Idempotency-Key": "issue-" + pid})
            self.assertEqual(result.json(), {"queued": 2})
        with SessionLocal.begin() as db:
            tasks = {t.rater_id: t.id for t in db.scalars(select(Task).where(Task.project_id == pid))}
            db.get(Project, pid).end_at = (now - timedelta(hours=1)).isoformat()
        key = tasks[subject]
        extension = {"task_id": key, "end_at": (now + timedelta(days=2)).isoformat(), "reason": "补测"}
        self.call("PATCH", base + "/deadline", extension)
        with SessionLocal() as db:
            def reminder(uid):
                task = db.get(Task, tasks[uid])
                return pending_reminder(db, uid, {"project_id": pid, "task_ids": [task.id], "attempt": task.attempt})
            self.assertIsNone(reminder("manager-demo"))
            self.assertEqual(reminder(subject)["task_ids"], [key])
        self.login(subject)
        path = "/tasks/" + key
        detail = self.call("GET", path)
        self.assertTrue(detail["active_clock"])
        self.assertEqual(detail["attempt"], 2)
        self.call("POST", path + "/start")
        self.call("POST", path + "/clock?attempt=2&running=false")
        detail = self.call("GET", path)
        self.call("PUT", path + "/answers", {"answers": {q["id"]: i % 5 + 1 for i,q in enumerate(ITEMS)},
                  "revision": detail["revision"], "attempt": 2, "submit": True})
        self.login("hr-demo")
        self.call("POST", base + "/close")
        self.call("POST", base + "/score")
        report = self.call("POST", base + "/reports/" + subject, status=201)
        self.assertEqual(report["score"]["weights"], weights)
        with SessionLocal() as db:
            source = db.get(ReportSource, report["id"])
            self.assertEqual(db.get(ScoreRun, source.run_id).rules["weights"], weights)

    def test_from_assignment_to_grant_revocation(self):
        from app.scoring.runs import ReportSource, ScoreRun
        subject = SUBJECTS[0]
        tasks = self.prepare([subject])
        for (_, uid), task in tasks.items():
            self.submit(uid, task, abnormal=uid == "pilot-0")
        self.login("hr-demo")
        flagged = tasks[subject, "pilot-0"]
        path = self.base + "/anomalies/" + flagged
        self.call("POST", path + "/resend", {"attempt": 1, "reason": "请重新评价"})
        self.submit("pilot-0", flagged)
        self.login("hr-demo")
        self.call("POST", self.base + "/close")
        self.call("POST", self.base + "/score", status=409)
        self.call("POST", path + "/valid", {"attempt": 2})
        self.call("POST", self.base + "/score")
        report = self.call("POST", self.base + "/reports/" + subject, status=201)
        rid = report["id"]
        url = "/reports/" + rid
        with SessionLocal() as db:
            source = db.get(ReportSource, rid)
            self.assertIsNotNone(source)
            self.assertEqual(db.get(ScoreRun, source.run_id).result, report["score"])
        for action in ("review", "approve", "confirm"):
            report = self.call("POST", url + "/" + action + "?revision=" + str(report["revision"]))
        grant = self.call("PATCH", url + "/grants", {"revision": report["revision"], "grant_revision": 0,
            "changes": [{"recipient_id": subject, "can_view": True}]})
        self.login(subject)
        self.call("GET", url, status=404)
        self.login("hr-demo")
        batch = self.call("POST", self.base + "/send", {"report_ids": [rid],
            "revisions": {rid: report["revision"]}, "grant_revisions": {rid: grant["grant_revision"]}})
        self.assertEqual(batch[0]["status"], "queued")
        self.login("manager-demo")
        self.call("GET", url, status=404)
        self.login(subject)
        self.assertEqual(self.call("GET", url)["score"], report["score"])
        self.call("GET", url + "/file", status=403)
        self.login("hr-demo")
        published = self.call("GET", url)
        self.call("PATCH", url + "/grants", {"revision": published["revision"],
            "grant_revision": published["grant_revision"], "changes": [{"recipient_id": subject, "can_view": False}]})
        self.login(subject)
        self.call("GET", url, status=404)

    def test_ten_slots_resend_and_replacement(self):
        subject = SUBJECTS[0]
        tasks = self.prepare([subject],4,4)
        for (_,uid), task in tasks.items():
            if uid not in ("pilot-6","pilot-7"):
                self.submit(uid,task,uid in ("pilot-0","pilot-1"))
        self.totals((10,8,6,2,0,2))
        task = tasks[subject,"pilot-0"]
        path = self.base+"/anomalies/"+task
        self.call("POST",path+"/resend", {"reason": "请重新评价"})
        self.totals((10,8,6,1,1,3))
        self.submit("pilot-0",task,True)
        self.totals((10,8,6,2,0,2))
        self.call("POST",path+"/valid",{"attempt":2})
        self.totals((10,8,7,1,0,2))
        self.login("manager-demo")
        rel = self.base+"/relations/"+subject
        self.call("POST",rel+"/replacements",{"previous":"pilot-0","replacement":"pilot-8",
            "revision":self.call("GET",rel)["revisions"]["pilot-0"]})
        self.totals((10,7,6,1,0,3))
        self.login("pilot-8")
        new = self.call("GET","/tasks/"+task)
        self.assertEqual((new["answers"],new["return_flags"]),({},[]))
        self.submit("pilot-8",task)
        self.totals((10,8,7,1,0,2))

    def test_scoped_return_from_review_handoff(self):
        text = {"id": "why", "dimension": "说明", "kind": "text", "prompt": "补充事例"}
        self.bank = self.call("POST", "/banks", {"name": "补填测试", "items": ITEMS + [text], "unified": True}, 201)
        uid = "pilot-0"
        task_id = self.prepare(SUBJECTS[:1], blank_subjective_ids=["why"],
                               flag_empty_feedback=True)[SUBJECTS[0], uid]
        url = "/tasks/" + task_id
        self.login(uid)
        original = {q["id"]: i % 5 + 1 for i, q in enumerate(ITEMS)}
        self.call("PUT", url + "/answers", {"answers": original, "submit": True})
        self.login("hr-demo")
        path = self.base + "/anomalies/" + task_id
        self.call("POST", path + "/resend", {"attempt": 1, "reason": "请重新评价"})
        self.login(uid)
        detail = self.call("GET", url)
        self.assertTrue(detail["return_comment"])
        self.assertEqual(detail["rework_mode"], "SUBJECTIVE_ONLY")
        self.assertEqual((detail["answered_count"], detail["total_count"]), (0, 1))
        self.assertEqual([q["id"] for q in detail["items"]], ["why"])
        self.assertEqual(detail["answers"], {})
        payload = {"revision": detail["revision"], "attempt": 2}
        self.call("PUT", url + "/answers", {**payload, "answers": {"C-01-01": 1}}, 400)
        saved = self.call("PUT", url + "/answers", {**payload, "answers": {"why": "草稿"}})
        self.assertEqual(self.call("GET", url)["answers"], {"why": "草稿"})
        final = {**payload, "submit": True, "revision": saved["revision"], "answers": {"why": "已补充"}}
        result = self.call("PUT", url + "/answers", final)
        self.assertEqual(result, self.call("PUT", url + "/answers", final))
        self.assertEqual(result["answered_count"], 86)
        with SessionLocal() as db:
            self.assertEqual(db.get(Task, task_id).answers, {**original, "why": "已补充"})
        self.login("hr-demo")
        self.call("POST", path + "/valid", {"attempt": 1}, 409)
        self.call("POST", path + "/valid", {"attempt": 2})

    def test_anomaly_boundaries(self):
        from datetime import datetime, timedelta, timezone
        from unittest.mock import patch
        from app.core.models import Project
        tasks = self.prepare(SUBJECTS[:1])
        now = datetime.now(timezone.utc).replace(microsecond=0)
        for uid, seconds, same, expected in (("pilot-0",254,80,["作答过快"]),
                                             ("pilot-1",255,81,["重复分值"]),
                                             ("pilot-2",255,80,[])):
            task_id = tasks[SUBJECTS[0],uid]
            with SessionLocal.begin() as db:
                task = db.get(Task,task_id)
                project = db.get(Project,task.project_id)
                project.rules = {**project.rules,"seconds_per_question":3}
                task.started_at = (now-timedelta(seconds=seconds)).isoformat()
            self.login(uid)
            answers = {q["id"]: 5 if i < same else 3 for i,q in enumerate(ITEMS)}
            with patch("app.assessment.api.timestamp",return_value=now.isoformat()):
                self.call("PUT","/tasks/"+task_id+"/answers",{"answers":answers, "submit":True})
            with SessionLocal() as db:
                self.assertEqual(db.get(Task,task_id).flags,expected)
