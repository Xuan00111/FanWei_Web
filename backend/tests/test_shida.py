"""No external calls or live keys. Exercise the inbound SSO and outbound queue boundaries."""
import base64
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import secrets
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select

from test_oa import OASetup, app, seed
from app.core.config import settings
from app.demo.prototype import DIRECTORY_MARKER
from app.core.models import Audit, Delivery, EmployeeProfile, Login, Task, User
from app.core.schemas import RosterItem
from app.platform import delivery, e9, oa_login, roster_sync
from app.assessment.workflow import issue_tasks

ORIGIN = "https://oa.example.invalid"
CALLBACK = "/api/auth/sso/jwt"


class Handshake(OASetup, TestCase):
    populate = staticmethod(seed)

    def setUp(self):
        super().setUp()
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048).public_key()
        self.cfg = replace(settings, demo=False, secure_cookie=True, public_url="https://app.example.invalid",
                           oa_jwt_enabled=True, oa_entry=ORIGIN + "/launch?menu=test",
                           oa_jwt_key=secrets.token_hex(32), oa_app_code="test", oa_company_code="org",
                           oa_e9_enabled=True, oa_e9_url=ORIGIN, oa_e9_source="OA", oa_e9_app="OA",
                           oa_e9_secret=secrets.token_urlsafe(16),
                           oa_e9_public_key=base64.b64encode(key.public_bytes(
                               serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode())
        for module in ("auth", "delivery", "roster_sync", "organization"):
            self.enterContext(patch(f"app.platform.{module}.settings", self.cfg))
        self.web = TestClient(app, base_url=self.cfg.public_url, follow_redirects=False)
        self.addCleanup(self.web.close)
        with self.sessions.begin() as db:
            db.add(EmployeeProfile(user_id="rater-demo", employee_no="0007"))
            self.task = db.scalar(select(Task.id).where(Task.status == "pending"))

    def ticket(self, shift=0, key=None, **changes):
        now = datetime.now(timezone(timedelta(hours=8))) + timedelta(seconds=shift)
        claims = dict(OP_CODE="test", OP_COCODE="org", USER_ID="0007", VERI_TYPE=5,
                      STARTTIME=now.strftime("%Y-%m-%d %H:%M:%S"), EXPIRETIMEBYMINUTES="2",
                      jti=secrets.token_hex(12))
        return jwt.encode({**claims, **changes}, key or self.cfg.oa_jwt_key, algorithm="HS256")

    def login_form(self, raw, origin=ORIGIN, **fields):
        return self.web.post(CALLBACK, data=dict(JWT_OBJ=raw, **fields), headers={"Origin": origin})

    def test_pc_mobile_and_single_use_across_sessions(self):
        for mobile in (False, True):
            raw = self.ticket()
            entry = self.web.get("/api/auth/sso/start", params={"device":"mobile" if mobile else "pc",
                                                               "page":"survey","id":self.task})
            route = urlsplit(entry.headers["location"])
            self.assertEqual(route.hostname, "oa.example.invalid")
            params = {k:v[0] for k,v in parse_qs(route.query).items()}
            result = self.login_form(raw, **params)
            self.assertEqual(result.status_code, 303)
            self.assertEqual(result.headers["location"], ("/mobile.html" if mobile else "/")+"?page=survey&id="+self.task)
            self.assertIn("HttpOnly", result.headers["set-cookie"])
            self.assertIn("Secure", result.headers["set-cookie"])
            self.assertEqual(self.web.get("/api/auth/me").json()["id"], "rater-demo")
            self.web.cookies.clear()
            self.assertEqual(self.login_form(raw).status_code, 409)
            self.assertEqual(self.web.get("/api/auth/me").status_code, 401)

    def test_rejects_wrong_audience_time_or_identity(self):
        for values in [dict(shift=-150), dict(shift=60), dict(VERI_TYPE=1), dict(OP_COCODE="other"),
                       dict(OP_CODE="other"), dict(USER_ID=7), dict(key=secrets.token_hex(32)),
                       dict(EXPIRETIMEBYMINUTES=6), dict(STARTTIME=""), dict(exp=1)]:
            self.assertEqual(self.login_form(self.ticket(**values)).status_code,401)
        self.assertEqual(self.login_form(self.ticket(), origin="https://other.invalid").status_code,401)
        self.assertEqual(self.login_form(self.ticket(), OP_CODE="other").status_code,401)
        self.assertEqual(self.login_form(self.ticket(USER_ID="7")).status_code,403)
        self.assertEqual(self.web.get(CALLBACK).status_code,405)
        self.assertEqual(self.web.post(CALLBACK+"?device=pc",data={"a":"b"}).status_code,400)
        self.assertFalse(oa_login.ready(replace(self.cfg, oa_jwt_key="")))
        self.assertFalse(oa_login.ready(replace(self.cfg, demo=True)))
        with self.sessions.begin() as db:
            db.get(User,"rater-demo").active = False
        self.assertEqual(self.login_form(self.ticket()).status_code,403)
        with self.sessions() as db:
            self.assertIsNone(db.scalar(select(Login)))

    def test_no_open_redirect_or_role_escalation(self):
        result = self.login_form(self.ticket(role="admin"), page="https://other.invalid", id="X")
        self.assertEqual(result.headers["location"], "/")
        self.assertEqual(self.web.get("/api/auth/me").json()["role"],"employee")
        self.assertEqual(self.web.get("/api/auth/demo-users").status_code,404)

    def test_oa_startup_rejects_persisted_demo_roster_after_mode_switch(self):
        with self.sessions.begin() as db:
            db.add(Audit(actor="demo", action=DIRECTORY_MARKER, reference="prototype-1217"))
        for module in ("main", "platform.directory"):
            self.enterContext(patch(f"app.{module}.settings", self.cfg))
        self.enterContext(patch("app.main.SessionLocal", self.sessions))
        self.enterContext(patch("app.main.engine", self.sessions.kw["bind"]))
        with self.assertRaisesRegex(RuntimeError, "禁止将演示库直接接入 OA"):
            with TestClient(app):
                self.fail("OA started with a demo roster")

    def test_no_account_rebinding(self):
        with self.sessions.begin() as db:
            with self.assertRaises(HTTPException):
                roster_sync.preview_import(db, "admin-demo", [
                    RosterItem(id="rater-demo", employee_no="9999", name="示例", department="甲")])

    def queue(self):
        with self.sessions.begin() as db:
            task = db.get(Task, self.task)
            from app.core.models import Project
            issue_tasks(db, db.get(Project, task.project_id), [task])
        return f"task:{self.task}:1"

    def process(self, handler):
        client = httpx.Client(transport=httpx.MockTransport(handler))
        with patch("app.platform.e9.httpx.Client",return_value=client):
            delivery.cycle_once()

    def test_release_to_inbox_and_dual_links(self):
        key = self.queue()
        pushed = []
        token = secrets.token_hex(12)
        def handler(req):
            if req.url.path.endswith("/applytoken"):
                self.assertIn("secret",req.headers)
                self.assertEqual(req.headers["appid"],"OA")
                self.assertEqual(req.headers["time"],"1800")
                self.assertNotEqual(req.headers["secret"], self.cfg.oa_e9_secret)
                return httpx.Response(200,json={"status":True,"code":0,"token":token})
            self.assertTrue(req.url.path.endswith("/sendCustomMessageSingle"))
            self.assertTrue(req.headers.get("token")==token)
            pushed.append(parse_qs(req.content.decode()))
            return httpx.Response(200,json=True)
        self.process(handler)
        self.process(handler)
        self.assertEqual(len(pushed),1)
        fields = pushed[0]
        self.assertEqual(fields["workCodeList"],["0007"])
        self.assertEqual(fields["code"],["OA"])
        self.assertNotIn("bizState", fields)
        for field,device in (("linkUrl","pc"), ("linkMobileUrl","mobile")):
            dest = urlsplit(fields[field][0])
            self.assertEqual(dest.hostname,"oa.example.invalid")
            params = parse_qs(dest.query)
            self.assertEqual(params["id"],[self.task])
            self.assertEqual(params["device"],[device])
            self.assertNotIn("JWT_OBJ", params)
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery,key).status,"accepted")

    def test_e9_utf8_form_and_v3_receipt(self):
        cfg = replace(self.cfg, oa_e9_source="7351")
        payload = {"task_id": self.task, "title": "测评邀请 · 研发 & 销售", "message": "王老师，您好！\nA+B = 50%"}
        paths = []
        def handler(req):
            paths.append(req.url.path)
            self.assertEqual(req.method, "POST")
            self.assertEqual(req.headers["Content-Type"], "application/x-www-form-urlencoded; charset=utf-8")
            self.assertEqual(req.headers["appid"], cfg.oa_e9_app)
            if req.url.path.endswith("/applytoken"):
                self.assertEqual(req.content, b"")
                self.assertIn("secret", req.headers)
                self.assertNotIn("token", req.headers)
                return httpx.Response(200, json={"status": True, "code": "0", "token": "mock-token"})
            self.assertNotIn("secret", req.headers)
            self.assertEqual(req.headers["skipsession"], "1")
            self.assertEqual(req.headers["token"], "mock-token")
            fields = parse_qs(req.content.decode("ascii"), encoding="utf-8", errors="strict", strict_parsing=True)
            self.assertEqual(set(fields), {"workCodeList", "code", "title", "context", "linkUrl", "linkMobileUrl"})
            self.assertEqual(fields["code"], ["7351"])
            self.assertEqual(fields["workCodeList"], ["0007"])
            self.assertEqual(fields["title"], [payload["title"]])
            self.assertEqual(fields["context"], [payload["message"]])
            return httpx.Response(200, json={"msg": "ok", "code": 0, "msgShowType": "none", "status": True})
        client = httpx.Client(transport=httpx.MockTransport(handler))
        with patch("app.platform.e9.httpx.Client", return_value=client):
            self.assertEqual(e9.send(cfg, "task_create", "0007", payload), "accepted")
        self.assertEqual(paths, ["/api/ec/dev/auth/applytoken", "/api/ec/dev/message/sendCustomMessageSingle"])
        self.assertEqual(e9.message_receipt('{"status":true,"code":"0"}'), "v3")

    def test_duplicate_token_status_stops_before_sending(self):
        def handler(req):
            self.assertTrue(req.url.path.endswith("/applytoken"))
            return httpx.Response(200, text='{"status":false,"status":true,"code":0,"token":"mock-token"}')
        client = httpx.Client(transport=httpx.MockTransport(handler))
        with patch("app.platform.e9.httpx.Client", return_value=client), self.assertRaises(e9.PushError):
            e9.send(self.cfg, "task_create", "0007", {"task_id": self.task})

    def test_text_plain_status_ack_is_accepted_once_without_logging_private_data(self):
        key = self.queue()
        paths = []
        def handler(req):
            paths.append(req.url.path)
            if req.url.path.endswith("/applytoken"):
                return httpx.Response(200, json={"status": True, "code": 0, "token": "private-token"})
            return httpx.Response(200, text='{"status":true}')
        with self.assertLogs("app.platform.e9", level="INFO") as logs:
            self.process(handler)
            self.process(handler)
        self.assertEqual(len(paths), 2)
        with self.sessions() as db:
            job = db.get(Delivery, key)
            self.assertEqual((job.status, job.attempts, job.error), ("accepted", 1, None))
        output = " ".join(logs.output)
        self.assertIn("sendCustomMessageSingle HTTP 200 receipt=status", output)
        for private in ("private-token", self.cfg.oa_e9_secret, "0007", self.task):
            self.assertNotIn(private, output)

    def test_auth_outage_requeues_then_revalidates(self):
        key = self.queue()
        self.process(lambda req:httpx.Response(503))
        with self.sessions.begin() as db:
            job = db.get(Delivery,key)
            self.assertEqual(job.status,"queued")
            self.assertIsNotNone(job.lease_until)
            job.lease_until = None
            db.get(User,"rater-demo").active=False
        self.process(lambda req:self.fail("no calls on stale invite"))
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery,key).status,"skipped")

    def test_stale_lease_requires_check_before_resend(self):
        key = self.queue()
        with self.sessions.begin() as db:
            job = db.get(Delivery, key)
            job.status, job.lease_until = "sending", "2000-01-01"
        self.process(lambda req:self.fail("uncertain delivery must not resend automatically"))
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery,key).status,"failed")

    def test_negative_and_ambiguous_receipts_are_not_success(self):
        key = self.queue()
        def handler(req):
            if req.url.path.endswith("/applytoken"):
                return httpx.Response(200,json={"status":True,"code":"0","token":secrets.token_hex(12)})
            raise httpx.ReadTimeout("uncertain")
        self.process(handler)
        with self.sessions() as db:
            self.assertEqual(db.get(Delivery,key).status,"failed")
            self.assertIn("核对",db.get(Delivery,key).error)
        for response in ("false", "<html>login</html>", "", "1", '"true"', '{"status":false}',
                         '{"status":1}', '{"status":"true"}', '{"status":true,"code":-1}',
                         '{"status":false,"status":true}', '{"status":true,"success":false}',
                         '{"status":true,"code":false}', '{"status":true,"code":-1,"code":0}',
                         '{"status":true,"code":0,"msg":"error"}', '{"status":true,"code":0,"data":false}',
                         '{"status":false,"code":0,"msg":"ok"}', '{"status":true,"code":0,"result":false}'):
            def refused(req):
                if req.url.path.endswith("/applytoken"):
                    return httpx.Response(200,json={"status":True,"code":"0","token":secrets.token_hex(12)})
                return httpx.Response(200,text=response)
            client = httpx.Client(transport=httpx.MockTransport(refused))
            with patch("app.platform.e9.httpx.Client",return_value=client), self.assertRaises(e9.PushError):
                e9.send(self.cfg,"task_create","0007",{"task_id":self.task})


    def test_v3_auth_rejection_never_sends_message(self):
        for body in ({"status":False,"code":0,"token":"fake-token"},
                     {"status":True,"code":-1,"token":"fake-token"},
                     {"code":0,"token":"fake-token"},
                     {"status":True,"code":True,"token":"fake-token"},
                     {"status":True,"code":0,"token":"bad token"}):
            paths = []
            def denied(req):
                paths.append(req.url.path)
                return httpx.Response(200,json=body)
            client = httpx.Client(transport=httpx.MockTransport(denied))
            with patch("app.platform.e9.httpx.Client",return_value=client), self.assertRaises(e9.PushError):
                e9.send(self.cfg,"task_create","0007",{"task_id":self.task})
            self.assertEqual(paths,["/api/ec/dev/auth/applytoken"])
