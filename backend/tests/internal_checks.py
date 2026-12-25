"""Integration tests with a fresh synthetic organization for each case."""
import atexit
import json
import secrets
import tempfile
import unittest
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient
from sqlalchemy import select

from internal_site import configure, people

tmp = tempfile.TemporaryDirectory()
configure(Path(tmp.name), 18760)
from app.internal_setup import app, initialize, bootstrap, engine, SessionLocal, Base
from app.platform import accounts as ac, mail
from app.core.models import Audit, User, Login, Delivery
from app.platform.directory import permitted, roster

atexit.register(engine.dispose)


@contextmanager
def simulated_mail():
    sent = []

    def dispatch(envelope, key):
        url = envelope[3].split("\n\n")[1]
        parts = urlsplit(url)
        assert not parts.query and parts.hostname == "127.0.0.1"
        sent.append(parse_qs(parts.fragment)["code"][0])
        return "sent", None
    with patch.object(mail, "account", return_value={"address": "testing@example.invalid"}), \
            patch.object(mail, "dispatch", side_effect=dispatch):
        yield sent


class InternalChecks(unittest.TestCase):
    def setUp(self):
        self.password = secrets.token_urlsafe(24)
        self.rows = people()
        initialize(json.dumps(self.rows))
        self.admin = TestClient(app)
        self.other = TestClient(app)
        number, purpose, code = bootstrap()
        self.redeem(number, purpose, code)
        self.login(self.admin, "T001")

    def tearDown(self):
        self.admin.close()
        self.other.close()
        Base.metadata.drop_all(engine)

    def call(self, path, body=None, status=200, client=None, method="POST", **kw):
        response = (client or self.admin).request(method, "/api" + path, json=body, **kw)
        self.assertEqual(response.status_code, status, f"{method} {path}: {response.status_code} {response.json().get('message') if response.status_code >= 400 else ''}")
        return response.json()

    def login(self, client, identifier, status=200, password=None):
        return self.call("/auth/login", {"identifier": identifier, "password": password or self.password},
                         status, client)

    def manage(self, uid, action="activate", status=200, **extra):
        return self.call("/accounts/actions", {"users": [uid] if isinstance(uid, str) else uid,
                         "action": action, "confirmed": True, **extra}, status)

    def redeem(self, no, purpose, code, status=200, password=None):
        return self.call("/auth/redeem", {"purpose": purpose, "employee_no": no, "code": code,
                         "password": password or self.password}, status, self.other)

    def activate(self, n):
        result = self.manage(f"test-{n}")
        self.redeem(f"T00{n}", "activate", result["code"])

    def test_deployment_boundary(self):
        self.assertEqual(self.admin.get("/api/auth/capabilities").json(), {"demo":False,"sso":False,"internal":True})
        for path in ("sso/start", "sso/callback", "sso/token/login", "demo-users"):
            self.assertEqual(self.admin.get("/api/auth/"+path).status_code, 404)
        for path in ("sso/token", "sso/token/login", "sso/jwt"):
            self.assertEqual(self.admin.post("/api/auth/"+path).status_code, 404)
        self.call("/auth/demo/test-1", status=404)
        self.call("/organization/sync", status=404)
        self.assertEqual(self.admin.get("/api/auth/me").status_code, 200)
        self.assertEqual(self.other.get("/api/accounts").status_code, 401)
        self.call("/accounts/actions", {"users": ["test-2"], "action": "activate"}, 400)
        self.call("/auth/logout", status=403, headers={"origin": "https://other.example.invalid"})
        self.assertIsNone(bootstrap())
        with self.assertRaises(RuntimeError):
            initialize(json.dumps(self.rows))
        with patch.dict("os.environ", {"DEMO_MODE": "true"}):
            with self.assertRaises(RuntimeError):
                ac.check_config()
        with SessionLocal() as db:
            self.assertTrue(db.get(ac.Account, "test-1").password_hash.startswith("$argon2id$"))
        self.assertNotIn("password", self.admin.get("/api/accounts").text)
        self.assertNotIn("digest", self.admin.get("/api/accounts").text)
        self.assertEqual(self.login(self.other,"test-1",401)["message"],self.login(self.other,"unknown",401)["message"])
        self.call("/auth/logout")
        self.assertEqual(self.admin.get("/api/auth/me").status_code, 401)

    def test_activation_and_replay(self):
        self.redeem("T004","activate","never-issued",400)
        old = self.manage("test-4")["code"]
        self.manage("test-4","revoke")
        self.redeem("T004","activate",old,400)
        first = self.manage("test-4")["code"]
        valid = self.manage("test-4")["code"]
        self.redeem("T004","activate",first,400)
        self.redeem("T004","reset",valid,400)
        self.redeem("T005","activate",valid,400)
        self.redeem("T004","activate",valid,400,password="short")
        self.call("/auth/redeem", {"employee_no":"T004","code":valid,"purpose":"activate",
                  "password":self.password,"role":"admin"},422)
        with SessionLocal.begin() as db:
            db.get(ac.Ticket,"test-4").expires_at=ac.after(-2)
        self.redeem("T004","activate",valid,400)
        self.activate(4)
        self.assertEqual(self.login(self.other,"T004")["role"],"employee")
        for route in ("/accounts","/accounts/history?user_id=test-1"):
            self.assertEqual(self.other.get("/api"+route).status_code,403)
        self.call("/accounts/actions",{"users":["test-3"],"action":"activate","confirmed":True},403,self.other)
        self.assertNotIn(valid,self.admin.get("/api/audit").text)

    def test_mail_and_recovery(self):
        with simulated_mail() as sent:
            self.manage("test-2",status=409,channel="mail")
            self.assertFalse(sent)
            self.manage(["test-3","test-5"],channel="mail")
            self.assertEqual(len(sent),2)
            self.login(self.other,"member@example.invalid",401)
            self.redeem("T005","activate",sent[1])
            self.redeem("T005","activate",sent[1],400)
            self.login(self.other,"MEMBER@example.invalid")
            known = self.call("/auth/forgot",{"identifier":"T005"})
            unknown = self.call("/auth/forgot",{"identifier":"T999"})
            self.assertEqual(known,unknown)
            self.assertEqual(len(sent),3)
            new = secrets.token_urlsafe(24)
            self.redeem("T005","reset",sent[-1],password=new)
            self.assertEqual(self.other.get("/api/auth/me").status_code,401)
            self.login(self.other,"T005",401)
            self.login(self.other,"T005",password=new)
            self.manage("test-5","email",email="changed@example.invalid")
            self.login(self.other,"member@example.invalid",401,password=new)
            self.login(self.other,"changed@example.invalid",401,password=new)
            self.manage("test-5","verify",channel="mail")
            self.redeem("T005","verify",sent[-1])
            self.login(self.other,"changed@example.invalid",password=new)
            self.call("/organization/import",[{**self.rows[3],"email":"CHANGED@example.invalid"}])
            self.login(self.other,"changed@example.invalid",401,password=new)
            for token in sent:
                self.assertNotIn(token,self.admin.get("/api/audit").text)
        self.activate(2)
        self.assertEqual(self.login(self.other,"T002")["role"],"hr")
        self.assertEqual(self.other.get("/api/accounts").status_code,403)
        self.login(self.other,"shared@example.invalid",401)

    def test_disable_role_lock_and_restoration(self):
        self.activate(3)
        self.activate(4)
        self.manage("test-1","disable",409)
        self.call("/people/test-1/role?role=employee",status=400,method="PUT")
        for _ in range(5):
            self.login(self.other,"T004",401,"wrong")
        self.login(self.other,"T004",401)
        self.manage("test-4","unlock")
        self.login(self.other,"T004")
        self.call("/people/test-4/role?role=manager&expected_role=employee",method="PUT")
        self.assertEqual(self.other.get("/api/auth/me").status_code,401)
        self.login(self.other,"T004")
        reset = self.manage("test-4","reset")["code"]
        self.manage(["test-3","test-4"],"disable")
        self.assertEqual(self.other.get("/api/auth/me").status_code,401)
        self.redeem("T004","reset",reset,400)
        self.manage("test-4","enable")
        self.login(self.other,"T004",401)
        self.activate(4)
        self.assertEqual(self.login(self.other,"T004")["role"],"employee")
        new = secrets.token_urlsafe(24)
        self.call("/auth/password",{"current":self.password,"password":new},client=self.other)
        self.assertEqual(self.other.get("/api/auth/me").status_code,401)
        self.login(self.other,"T004",password=new)

    def test_roster_and_privileges(self):
        self.activate(3)
        self.login(self.other,"T003")
        change = {**self.rows[2],"active":False}
        preview = self.call("/organization/import-preview",[change])
        self.assertEqual(preview["counts"]["disabled"],1)
        self.assertEqual(self.other.get("/api/auth/me").status_code,200)
        self.call("/organization/import",[self.rows[0],self.rows[2]])
        self.assertEqual(self.other.get("/api/auth/me").json()["role"],"manager")
        self.call("/organization/import",[change])
        self.assertEqual(self.other.get("/api/auth/me").status_code,401)
        self.call("/organization/import",[{**change,"active":True}])
        self.login(self.other,"T003",401)
        self.manage("test-3","enable")
        self.activate(3)
        self.assertEqual(self.login(self.other,"T003")["role"],"employee")
        self.call("/organization/import",[{**self.rows[3],"employee_no":"T003"}],409)
        self.call("/organization/import",[{**self.rows[3],"manager_id":"test-4"}],400)
        self.call("/organization/import",[{**self.rows[3],"employee_no":"T006","id":"test-6","role":"admin"}])
        self.login(self.other,"T006",401)
        with SessionLocal() as db:
            self.assertEqual(db.get(User,"test-6").role,"employee")
            self.assertIsNone(db.get(ac.Account,"test-6").approved_at)

    def test_shared_manager_peers(self):
        for n in range(2, 6):
            self.activate(n)
        self.login(self.other, "T002")
        bank = self.call("/banks", {"name": "互评题本", "unified": True, "items": [
            {"id": "q1", "dimension": "沟通", "prompt": "及时同步工作进展。"}]}, 201, self.other)
        project = self.call("/projects", {
            "name": "跨部门平级互评", "bank_id": bank["id"], "participants": ["test-2", "test-3"],
            "end_at": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "rules": {"relation_min": {"up": 1, "down": 0, "peer": 1}},
        }, 201, self.other)
        path = "/projects/" + project["id"]
        self.call(path + "/publish", client=self.other)
        # Test-2 and test-3 report to test-1. Test-5 joins them only after publication.
        with SessionLocal.begin() as db:
            db.get(User, "test-5").manager_id = "test-1"
        for subject, peer in (("test-2", "test-3"), ("test-3", "test-2")):
            url = path + "/relations/" + subject
            data = self.call(url, method="GET")
            candidates = {p["id"]: p for p in data["candidates"]}
            self.assertNotIn("test-5", candidates)
            self.assertEqual(candidates[peer]["org_relation"], "peer")
            self.assertTrue(candidates[peer]["can_peer"])
            self.assertFalse(candidates[peer]["can_down"])
            for relation in ("peer", "up", "down"):
                rows = self.call(url + "/candidates?relation=" + relation, method="GET")["items"]
                self.assertEqual(next(p["selectable"] for p in rows if p["id"] == peer), relation == "peer")
            fixed = data["assignments"]
            self.call(url, {"assignments": fixed + [{"rater_id": peer, "relation": "down"}]}, 403, method="PUT")
            self.call(url, {"assignments": fixed + [{"rater_id": "test-5", "relation": "peer"}]}, 403, method="PUT")
            choices = fixed + [{"rater_id": peer, "relation": "peer"}]
            self.call(url + "?submit=false", {"assignments": choices}, method="PUT")
            self.assertEqual(self.call(url, {"assignments": choices}, method="PUT")["review"], "review")
            if subject == "test-2":
                with SessionLocal.begin() as db:
                    db.get(User, peer).manager_id = None
                self.call(url + "/approve", status=409, client=self.other)
                with SessionLocal.begin() as db:
                    db.get(User, peer).manager_id = "test-1"
            self.assertEqual(self.call(url + "/approve", client=self.other)["review"], "approved")

    def test_cross_department_project(self):
        for n in range(2,6):
            self.activate(n)
        self.login(self.other,"T002")
        def hr(path,body=None,status=200,method="POST"):
            return self.call(path,body,status,self.other,method)
        bank = hr("/banks",{"name":"验收题本","unified":True,"items":[
            {"id":"q1","dimension":"沟通","prompt":"及时同步工作进展。"}]},201)
        project = hr("/projects",{"name":"独立组织","purpose":"跨部门主管验收","bank_id":bank["id"],
                     "participants":["test-5"],"automatic_relationships":True,
                     "end_at":(datetime.now(timezone.utc)+timedelta(days=2)).isoformat(),
                     "rules":{"central_release":True,"min_seconds":0,"min_other_raters":1,
                              "relation_min":{"up":1,"down":0,"peer":0}}},201)
        path="/projects/"+project["id"]
        self.assertEqual(hr(path+"/precheck")["expected"],1)
        self.assertEqual(hr(path+"/publish")["queued"],1)
        with SessionLocal() as db:
            current=roster(db)
            self.assertTrue(permitted(current,"test-5","test-3","test-2"))
            self.assertTrue(permitted(current,"test-5","test-4","test-2", "peer"))
            self.assertFalse(permitted(current,"test-5","test-4","test-2", "down"))
            self.assertTrue(all(job.payload["channel"]=="inbox" for job in db.scalars(select(Delivery))))
        manager = TestClient(app)
        self.login(manager,"T003")
        url=path+"/relations/test-5"
        candidates = {p["id"]: p for p in self.call(url, client=manager, method="GET")["candidates"]}
        self.assertTrue(candidates["test-4"]["can_peer"])
        self.assertFalse(candidates["test-4"]["can_down"])
        assignments=[{"rater_id":"test-5","relation":"self"},{"rater_id":"test-3","relation":"up"}]
        self.call(url,{"assignments":assignments+[{"rater_id":"test-2","relation":"peer"}]},403,manager,"PUT")
        self.call(url,{"assignments":assignments+[{"rater_id":"test-4","relation":"down"}]},403,manager,"PUT")
        assignments.append({"rater_id":"test-4","relation":"peer"})
        self.call(url,{"assignments":assignments},200,manager,"PUT")
        self.assertEqual(hr(path+"/issue")["queued"],3)
        employee = TestClient(app)
        self.login(employee,"T005")
        peer = TestClient(app)
        self.addCleanup(peer.close)
        self.login(peer, "T004")
        for client,score in [(manager,4),(employee,3),(peer,5)]:
            task = next(entry for entry in client.get("/api/tasks").json() if entry["project_id"]==project["id"])
            target = "/tasks/"+task["id"]
            self.call(target, status=404, client=manager if client==employee else employee, method="GET")
            self.call(target+"/start",client=client)
            self.call(target+"/answers",{"answers":{"q1":score},"submit":True},200,client,"PUT")
        hr(path+"/close")
        self.assertEqual(hr(path+"/score")["calculated"],1)
        report = hr(path+"/reports/test-5",status=201)
        report_path="/reports/"+report["id"]
        for step in ("review","approve","confirm"):
            revision=hr(report_path,method="GET")["revision"]
            confirmed=hr(report_path+"/"+step+f"?revision={revision}")
        hr(report_path+"/grants",{"revision":confirmed["revision"],"grant_revision":0,
           "changes":[{"recipient_id":"test-5","can_view":True}]},method="PATCH")
        ready=hr(report_path,method="GET")
        hr(path+"/send",{"report_ids":[report["id"]],"revisions":{report["id"]:ready["revision"]},
                         "grant_revisions":{report["id"]:ready["grant_revision"]}})
        self.assertEqual(self.call(report_path,client=employee,method="GET")["status"],"published")
        self.call(report_path,client=manager,method="GET",status=404)
        self.manage("test-5","disable")
        self.manage("test-5","enable")
        self.activate(5)
        self.login(employee,"T005")
        self.call(report_path,client=employee,method="GET",status=404)
        employee.close()
        self.manage("test-3","disable")
        self.assertEqual(manager.get("/api/auth/me").status_code,401)
        manager.close()

    def test_existing_questions_resume_only_after_approval(self):
        from app.core.models import Project, Participant, Task
        self.activate(4)
        self.login(self.other,"T004")
        with SessionLocal.begin() as db:
            from app.core.models import QuestionBank
            bank=QuestionBank(name="测试",version=1,items=[])
            db.add(bank)
            db.flush()
            project=Project(name="测试",status="active",bank_id=bank.id,rules={})
            db.add(project)
            db.flush()
            db.add(Participant(project_id=project.id,subject_id="test-5",review="approved"))
            task=Task(project_id=project.id,subject_id="test-5",rater_id="test-4",relation="peer")
            db.add(task)
            db.flush()
            key=task.id
        with patch.dict(ac.settings.__dict__, {"dual":True}):
            self.assertEqual(self.other.get("/api/tasks").json(),[])
            self.assertEqual(self.other.get("/api/tasks/"+key).status_code,403)
            self.manage("test-4","oa",numbers={"test-4":"T004"})
            self.assertEqual(self.other.get("/api/auth/me").status_code,401)
            from app.assessment.api import tasks
            with SessionLocal() as db:
                self.assertEqual(tasks(db,db.get(User,"test-4")),[])
            self.manage("test-5","oa",numbers={"test-5":"T005"})
            with SessionLocal() as db:
                self.assertEqual([r["id"] for r in tasks(db,db.get(User,"test-4"))],[key])

            self.manage("test-4", "local", 409, numbers={"test-4":"T004"})
            self.manage("test-5", "local", 409, numbers={"test-5":"T005"})
            from app.core.models import Report
            with SessionLocal.begin() as db:
                task = db.get(Task, key)
                task.status, task.answers = "submitted", {"q1": 4}
                db.get(Project, task.project_id).status = "closed"
                report = Report(project_id=task.project_id, subject_id="test-5", version=1,
                                source="test", content={"text":"保留"}, score={})
                db.add(report)
                db.flush()
                report_id = report.id
            self.manage("test-4", "local", numbers={"test-4":"T004"})
            self.manage("test-5", "local", numbers={"test-5":"T005"})
            self.assertEqual(self.admin.get("/api/assignable").json(), [])
            with SessionLocal() as db:
                self.assertEqual(db.get(Task, key).answers, {"q1":4})
                self.assertEqual(db.get(Report, report_id).content, {"text":"保留"})
                self.assertIsNone(db.get(ac.OAMember, "test-5"))
            self.login(self.other, "T005", 401)
            with simulated_mail() as sent:
                self.manage("test-5", "activate", channel="mail")
                self.redeem("T005", "activate", sent[0])
            self.login(self.other, "T005")
            self.assertEqual(self.other.get("/api/tasks").json(), [])

    def test_project_mail_status_counts_unique_pending_raters_only(self):
        from app.core.models import Project, ProjectOfficer, QuestionBank, Task
        with SessionLocal.begin() as db:
            bank = QuestionBank(name="邮箱检查", version=1, items=[])
            db.add(bank)
            db.flush()
            project = Project(name="检查", bank_id=bank.id, status="active", rules={})
            db.add(project)
            db.flush()
            path = f"/projects/{project.id}/mail-status"
            db.add(ProjectOfficer(project_id=project.id, user_id="test-1", granted_by="test-1"))
            for rater, subject, state in [(5, 4, "pending"), (5, 5, "pending"), (4, 4, "pending"),
                                          (3, 3, "submitted"), (2, 4, "pending")]:
                db.add(Task(project_id=project.id, subject_id=f"test-{subject}", rater_id=f"test-{rater}",
                            relation="self" if rater == subject else "peer", status=state))
            db.get(ac.Account, "test-2").disabled = True
        result = self.call(path, method="GET")
        self.assertEqual(result["pending_mailboxes"], {"total": 3, "missing": 1, "inactive": 1,
                                                      "unverified": 1, "verified": 0})
        self.assertNotIn("example.invalid", str(result))
        with SessionLocal.begin() as db:
            db.get(ac.Account, "test-5").verified_email = "member@example.invalid"
        self.assertEqual(self.call(path, method="GET")["pending_mailboxes"]["verified"], 1)
        self.manage("test-5", "email", email="new@example.invalid")
        self.assertEqual(self.call(path, method="GET")["pending_mailboxes"]["unverified"], 1)

    def test_dual_report_delivery_and_notification_email_verification(self):
        from app.assessment.workflow import ReminderWindow
        from app.core.models import Project, QuestionBank, Report
        from app.platform import delivery, e9
        from app.reports.grants import Grant
        uid = "test-5"
        self.enterContext(patch.dict(ac.settings.__dict__, {"dual": True, "oa_e9_enabled": True,
                               "oa_entry": "https://oa.example.invalid/entry"}))
        self.enterContext(patch("app.platform.oa_login.ready", return_value=True))
        self.manage(uid, "oa", numbers={uid: "T005"})
        with SessionLocal.begin() as db:
            bank = QuestionBank(name="通知验收", version=1, items=[])
            db.add(bank)
            db.flush()
            project = Project(name="报告授权", bank_id=bank.id, status="closed", rules={})
            db.add(project)
            db.flush()
            db.add(ReminderWindow(project_id=project.id, config={"email_events": ["report"]}))
            report = Report(project_id=project.id, subject_id=uid, version=1, source="test",
                            content={}, score={}, status="published")
            db.add(report)
            db.flush()
            grant = Grant(report_id=report.id, recipient_id=uid, recipient_type="self", status="active",
                          granted_by="test-1", granted_at=ac.timestamp())
            db.add(grant)
            delivery.notify_report(db, project, report, grant, "batch", "grant")
            key = grant.notification_id
            email_key = db.scalar(select(Delivery.id).where(Delivery.kind == "email"))
        with patch.object(e9, "send", return_value="accepted") as push, patch.object(mail, "dispatch") as smtp:
            delivery.cycle_once()
            smtp.assert_not_called()
            self.assertEqual(push.call_args.args[1:3], ("report_release", "T005"))
            with SessionLocal() as db:
                self.assertEqual(db.get(Delivery, key).status, "accepted")
                failed = db.get(Delivery, email_key)
                self.assertEqual(failed.status, "failed")
                self.assertIn("验证", failed.error)
        with simulated_mail() as sent:
            self.manage(uid, "verify", 400)
            self.manage(uid, "verify", 409, channel="mail", email="previous@example.invalid")
            self.manage(uid, "verify", channel="mail", email="member@example.invalid")
            self.redeem("T005", "reset", sent[0], 400)
            self.assertTrue(self.redeem("T005", "verify", sent[0])["oa"])
            self.redeem("T005", "verify", sent[0], 400)
            self.manage(uid, "reset", 409, channel="mail")
            self.call("/auth/forgot", {"identifier": "member@example.invalid"})
            self.assertEqual(len(sent), 1)
        self.login(self.other, "member@example.invalid", 401)
        with SessionLocal() as db:
            self.assertIsNone(db.get(ac.Account, uid).password_hash)
        self.call("/deliveries/" + email_key + "/retry")
        with patch.object(e9, "send") as push, patch.object(mail, "account", return_value={"url":"https://example.invalid/"}), \
                patch.object(mail, "dispatch", return_value=("sent", None)) as smtp:
            delivery.cycle_once()
            push.assert_not_called()
            self.assertEqual(smtp.call_args.args[0][1], "member@example.invalid")
            self.assertIn("https://oa.example.invalid/entry?device=pc&page=my-report&id=", smtp.call_args.args[0][3])
        self.manage(uid, "email", email="new@example.invalid")
        with SessionLocal() as db:
            self.assertIsNone(db.get(ac.Account, uid).verified_email)

    def test_internal_routes_only_approved_recipients_to_enabled_e9(self):
        from app.platform import delivery, e9
        with patch.dict(ac.settings.__dict__, {"oa_e9_enabled": True}):
            with self.assertRaises(RuntimeError):
                ac.check_config()
            with patch.dict(ac.settings.__dict__, {"dual": True, "oa_token_enabled": True,
                    "secure_cookie": True, "public_url": "https://test.example.invalid"}), \
                    patch.dict("os.environ", {"SENDEX_LOCAL_ONLY":"0", "DATABASE_HOST":"example.invalid"}):
                with self.assertRaises(RuntimeError):
                    ac.check_config()
                with patch.object(e9, "ready", return_value=True):
                    ac.check_config()
                    self.assertTrue(self.admin.get("/api/auth/capabilities").json()["oa_push"])
        with patch.dict(ac.settings.__dict__, {"dual": True}):
            self.manage("test-5", "oa", numbers={"test-5":"T005"})
            with SessionLocal.begin() as db:
                delivery.enqueue(db, "disabled", "task_reminder", "test-5", {"channels":["oa"]})
                delivery.enqueue(db, "oa-only", "task_reminder", "test-5", {"channel":"oa_only"})
                self.assertEqual(db.get(Delivery, "oa-only").status, "skipped")
                with patch.dict(ac.settings.__dict__, {"oa_e9_enabled": True}):
                    delivery.enqueue(db, "local", "anomaly_review", "test-2", {})
                    delivery.enqueue(db, "inbox", "task_create", "test-5", {"channel":"inbox"})
                    delivery.enqueue(db, "receipt", "task_cancel", "test-5", {"task_id":"a","attempt":1})
                for key in ("disabled", "local", "inbox", "receipt"):
                    self.assertEqual(db.get(Delivery, key).payload["channels"], ["inbox"])

    def test_dual(self):
        self.activate(4)
        self.activate(2)
        secret = secrets.token_urlsafe(32)
        domain = "https://test.example.invalid"
        with patch.dict(ac.settings.__dict__, {
            "dual": True, "oa_token_enabled": True, "oa_token_secret": secret, "secure_cookie": True,
            "public_url": domain, "oa_entry": "https://oa.example.invalid"
        }), closing(TestClient(app, base_url=domain)) as browser:
            def exchange(no, status=403):
                return self.call("/auth/sso/token", {"employee_no": no}, status, browser,
                                 headers={"Authorization": "Bearer " + secret})

            self.assertEqual(self.admin.get("/api/assignable").json(), [])
            for n in ("T001", "T002", "T003", "T004", "T005", "missing"):
                exchange(n)
            self.manage("test-1", "oa", 409, numbers={"test-1":"T001"})
            self.manage("test-2", "oa", 409, numbers={"test-2":"wrong"})
            self.manage("test-3", "oa", 409, numbers={"test-3":"wrong"})
            self.manage(["test-3","test-4"], "oa", numbers={"test-3":"T003","test-4":"T004"})
            self.assertEqual({u["id"] for u in self.admin.get("/api/assignable").json()}, {"test-3","test-4"})
            self.login(self.other,"T004",401)
            self.manage("test-4","activate",409)
            self.call("/people/test-4/role?role=admin",status=409,method="PUT")
            self.call("/people/test-4/role?role=hr",method="PUT")
            self.assertTrue(next(u for u in self.admin.get("/api/people").json() if u["id"]=="test-4")["oa"])
            token = exchange("T004",200)["token"]
            path = "/api/auth/sso/token/login?token=" + token
            self.assertEqual(browser.get(path,follow_redirects=False).status_code,303)
            self.assertEqual(self.other.get(domain + path,follow_redirects=False).status_code,401)
            self.assertTrue(browser.get("/api/auth/me").json()["oa"])
            self.assertEqual(browser.get("/api/auth/me").json()["role"], "hr")
            result=self.manage(["test-4","test-5"],"oa",numbers={"test-4":"T004","test-5":"T005"})
            self.assertEqual(result, {"count":1,"skipped":1})
            self.assertEqual(browser.get("/api/accounts").status_code,403)
            self.login(self.other,"T002")
            hr = TestClient(app,base_url=domain)
            self.login(hr,"T002")
            bank = self.call("/banks",{"name":"验收题本","unified":True,"items":[
                {"id":"q1","dimension":"沟通","prompt":"及时同步工作进展。"}]},201,hr)
            with SessionLocal.begin() as db:
                db.get(User, "test-5").manager_id = "test-1"
            body={"name":"双入口","automatic_relationships":False,"purpose":"核验","bank_id":bank["id"],"participants":["test-2"],
                  "end_at":(datetime.now(timezone.utc)+timedelta(days=2)).isoformat(),
                  "rules":{"central_release":True,"min_seconds":0,"min_other_raters":1,
                           "relation_min":{"up":1,"down":0,"peer":0}}}
            self.call("/projects",body,400,hr)
            project=self.call("/projects",{**body,"participants":["test-4"]},201,browser)
            path="/projects/"+project["id"]
            self.call(path+"/publish",client=browser)
            with closing(TestClient(app,base_url=domain)) as manager:
                link="/api/auth/sso/token/login?token="+exchange("T003",200)["token"]
                self.assertEqual(manager.get(link,follow_redirects=False).status_code,303)
                url = path + "/relations/test-4"
                data = self.call(url, method="GET", client=manager)
                self.assertTrue(data["company_wide_peers"])
                self.assertNotIn("test-2", {u["id"] for u in data["candidates"]})
                matches = self.call(url+"/candidates?relation=peer&keyword=T005", method="GET", client=manager)
                peer, = matches["items"]
                self.assertTrue(peer["selectable"] and peer["can_peer"])
                self.assertFalse(peer["can_down"])
                fixed = data["assignments"]
                self.call(url, {"assignments":fixed+[{"rater_id":"test-5","relation":"down"}]},403,manager,"PUT")
                choices = {"assignments":fixed+[{"rater_id":"test-5","relation":"peer"}]}
                self.call(url+"?submit=false",choices,200,manager,"PUT")
                self.call(url,choices,200,manager,"PUT")
            self.call(url+"/approve",client=browser)
            self.call(path+"/issue",client=browser)
            with closing(TestClient(app,base_url=domain)) as colleague:
                link="/api/auth/sso/token/login?token="+exchange("T005",200)["token"]
                self.assertEqual(colleague.get(link, follow_redirects=False).status_code,303)
                assigned = colleague.get("/api/tasks").json()
                self.assertTrue(any(t["project_id"]==project["id"] and t["relation"]=="peer" for t in assigned))
            task=next(t for t in browser.get("/api/tasks").json() if t["project_id"]==project["id"])
            target="/tasks/"+task["id"]
            self.call(target+"/start",client=browser)
            self.call(target+"/answers",{"answers":{"q1":4},"submit":True},200,browser,"PUT")
            edit = "/admin" + path + target
            self.call(edit, client=browser, method="GET", status=403)
            item = self.call(edit, method="GET")
            patch_form = {k: item[k] for k in ("attempt", "version", "revision")}
            self.call(edit, {**patch_form, "answers":{"q1":5}, "reason":"双入口问卷核对"}, method="PUT")
            self.assertEqual(self.call(edit, method="GET")["answers"]["q1"], 5)
            person = "/admin" + path + "/people/test-4"
            version = self.call(person, method="GET")["version"]
            self.call(person + "/scores", {"values":{"overall":4.5}, "version":version,
                                           "reason":"双入口评分核对"}, method="PUT")
            self.assertEqual(self.call(person, method="GET")["result"]["overall"], 4.5)
            self.manage("test-2","oa",numbers={"test-2":"T002"})
            self.assertEqual(hr.get("/api/auth/me").status_code,401)
            exchange("T002",200)
            hr.close()
            self.manage("test-4","local",409,numbers={"test-4":"T004"})
            unused=exchange("T004",200)["token"]
            self.manage("test-4","disable")
            self.assertEqual(browser.get("/api/auth/me").status_code,401)
            self.assertEqual(browser.get("/api/auth/sso/token/login?token="+unused).status_code,401)
            exchange("T004")

    def test_limits(self):
        for _ in range(4):
            self.call("/auth/forgot",{"identifier":"unknown"})
        self.call("/auth/forgot",{"identifier":"unknown"},429)
        with SessionLocal() as db:
            self.assertTrue(all("unknown" not in entry.key for entry in db.scalars(select(ac.Limit))))


if __name__=="__main__":
    unittest.main(verbosity=2)
