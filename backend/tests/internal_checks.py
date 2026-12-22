"""Integration tests with a fresh synthetic organization for each case."""
import atexit
import json
import secrets
import tempfile
import unittest
from contextlib import contextmanager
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

    def test_limits(self):
        for _ in range(4):
            self.call("/auth/forgot",{"identifier":"unknown"})
        self.call("/auth/forgot",{"identifier":"unknown"},429)
        with SessionLocal() as db:
            self.assertTrue(all("unknown" not in entry.key for entry in db.scalars(select(ac.Limit))))


if __name__=="__main__":
    unittest.main(verbosity=2)
