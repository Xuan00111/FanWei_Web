"""Local-only acceptance for OA service issuance and cross-origin browser handoff."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import logging
import secrets
from tempfile import TemporaryDirectory
from threading import Barrier
from dataclasses import replace
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from test_oa import OASetup, app, seed
from app.core.config import settings
from app.core.db import Base
from app.core.models import Audit, EmployeeProfile, Login, User
from app.demo.prototype import DIRECTORY_MARKER
from app.platform import oa_token, oa_login

ISSUE = "/api/auth/sso/token"
LOGIN = ISSUE + "/login"
ORIGIN = "https://oa.example.invalid"


class TokenLogin(OASetup, TestCase):
    populate = staticmethod(seed)

    def setUp(self):
        super().setUp()
        self.cfg = replace(settings, demo=False, secure_cookie=True, public_url="https://app.example.invalid",
                           oa_token_enabled=True, oa_jwt_enabled=False, oa_token_secret=secrets.token_urlsafe(32),
                           oa_entry=ORIGIN + "/launch")
        self.enterContext(patch("app.platform.auth.settings", self.cfg))
        self.web = TestClient(app, base_url=self.cfg.public_url, follow_redirects=False)
        self.addCleanup(self.web.close)
        self.auth = {"Authorization": "Bearer " + self.cfg.oa_token_secret}
        with self.sessions.begin() as db:
            db.add(EmployeeProfile(user_id="rater-demo", employee_no="0007"))

    def issue(self, **fields):
        return self.web.post(ISSUE, headers=self.auth, json={"employee_no": "0007", **fields})

    def login_token(self, raw, origin=ORIGIN, **extra):
        return self.web.post(LOGIN, data={"token": raw, **extra}, headers={"Origin": origin})

    def test_handoff(self):
        for device, path in (("mobile", "/mobile.html"), ("pc", "/")):
            response = self.issue(device=device, page="tasks")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["cache-control"], "no-store")
            self.assertNotIn("set-cookie", response.headers)
            result = response.json()
            self.assertEqual(result["expires_in"], 60)
            self.assertEqual(result["login_url"], self.cfg.public_url + LOGIN)
            raw = result["token"]
            with self.sessions() as db:
                ticket = db.scalar(select(oa_token.Ticket))
                self.assertTrue(ticket.fingerprint != raw)
            redirect = self.login_token(raw)
            self.assertEqual(redirect.status_code, 303)
            self.assertEqual(redirect.headers["location"], path + "?page=tasks")
            self.assertTrue(all(x in redirect.headers["set-cookie"] for x in ("HttpOnly","Secure")))
            self.assertEqual(self.web.get("/api/auth/me").json()["id"], "rater-demo")
            self.web.cookies.clear()
            self.assertEqual(self.login_token(raw).status_code, 401)
            self.assertEqual(self.web.get("/api/auth/me").status_code, 401)

    def test_service_only(self):
        for headers in ({}, {"Authorization":"Bearer " + secrets.token_urlsafe(32)}, {**self.auth,"Origin":ORIGIN}):
            self.assertEqual(self.web.post(ISSUE, headers=headers, json={"employee_no":"0007"}).status_code,401)
        self.assertEqual(self.client.post(ISSUE, headers=self.auth, json={"employee_no":"0007"}).status_code,401)
        self.assertEqual(self.web.get(ISSUE).status_code,405)
        self.assertEqual(self.web.post(ISSUE+"?extra=1", headers=self.auth, json={}).status_code,400)
        self.assertEqual(self.web.post(ISSUE, headers=self.auth, json={"pad":"x"*5000}).status_code,413)
        for params in ({"employee_no":7},{"employee_no":""},{"device":"other"},{"role":"admin"},
                       {"page":"https://elsewhere.invalid/"},{"redirect":"/"}):
            self.assertEqual(self.issue(**params).status_code,400)
        self.assertEqual(self.issue(employee_no="7").status_code,403)

    def test_browser_only(self):
        raw = self.issue().json()["token"]
        self.assertEqual(self.web.get(LOGIN).status_code,400)
        self.assertEqual(self.web.post(LOGIN, data={"token":raw}).status_code,403)
        self.assertEqual(self.login_token(raw, origin="https://other.invalid").status_code,403)
        self.assertEqual(self.login_token(raw, role="admin").status_code,400)
        self.assertEqual(self.web.post(LOGIN+"?extra=1", data={"token":raw}).status_code,400)
        self.assertEqual(self.login_token(raw).headers["location"], "/")
        self.assertEqual(self.web.get("/api/auth/me").json()["role"], "employee")

    def test_get_address_bar_pc_mobile_and_shared_one_use(self):
        for device, path in (("pc", "/"), ("mobile", "/mobile.html")):
            raw = self.issue(device=device, page="tasks").json()["token"]
            # No Origin header in an address-bar navigation.
            reply = self.web.get(LOGIN, params={"token": raw})
            self.assertEqual(reply.status_code,303)
            self.assertEqual(reply.headers["location"],path+"?page=tasks")
            self.assertNotIn(raw,reply.headers["location"])
            self.assertNotIn(raw,reply.headers["set-cookie"])
            self.assertEqual(reply.headers["cache-control"],"no-store")
            self.assertEqual(reply.headers["referrer-policy"],"no-referrer")
            self.assertEqual(self.web.get("/api/auth/me").json()["id"],"rater-demo")
            self.web.cookies.clear()
            self.assertEqual(self.web.get(LOGIN,params={"token":raw}).status_code,401)
            self.assertEqual(self.login_token(raw).status_code,401)
        raw = self.issue().json()["token"]
        self.assertEqual(self.login_token(raw).status_code,303)
        self.web.cookies.clear()
        self.assertEqual(self.web.get(LOGIN,params={"token":raw}).status_code,401)

    def test_get_rejects_malformed_untrusted_or_prefetch_without_consuming(self):
        raw = self.issue().json()["token"]
        attempts = [
            (LOGIN+"?token="+raw+"&token="+raw, {}, 400),
            (LOGIN+"?token="+raw+"&redirect=https://evil.invalid", {}, 400),
            (LOGIN+"?token=invalid", {}, 400),
            (LOGIN+"?token="+raw, {"Origin":"https://evil.invalid"}, 403),
            (LOGIN+"?token="+raw, {"Referer":"https://evil.invalid/"}, 403),
            (LOGIN+"?token="+raw, {"Sec-Purpose":"prefetch;prerender"}, 403),
            (LOGIN+"?token="+raw, {"Sec-Fetch-Mode":"cors"}, 403),
        ]
        for url, headers, status in attempts:
            result=self.web.get(url,headers=headers)
            self.assertEqual(result.status_code,status)
            self.assertNotIn(raw,result.text)
            self.assertEqual(result.headers["cache-control"],"no-store")
            self.assertEqual(result.headers["referrer-policy"],"no-referrer")
        self.assertEqual(self.client.get(LOGIN,params={"token":raw}).status_code,403)
        self.assertEqual(self.web.head(LOGIN,params={"token":raw}).status_code,405)
        response=self.web.get(LOGIN,params={"token":raw},headers={"Referer":ORIGIN+"/launch","Sec-Fetch-Mode":"navigate"})
        self.assertEqual(response.status_code,303)

    def test_get_expired_suspended_and_disabled(self):
        raw = self.issue().json()["token"]
        with self.sessions.begin() as db:
            db.scalar(select(oa_token.Ticket)).expires=1
        self.assertEqual(self.web.get(LOGIN,params={"token":raw}).status_code,401)
        raw=self.issue().json()["token"]
        with patch("app.platform.auth.settings",replace(self.cfg,oa_token_enabled=False)):
            self.assertEqual(self.web.get(LOGIN,params={"token":raw}).status_code,503)
        with self.sessions.begin() as db:
            db.get(User,"rater-demo").active=False
        self.assertEqual(self.web.get(LOGIN,params={"token":raw}).status_code,401)

    def test_uvicorn_callback_query_redacted(self):
        raw=secrets.token_urlsafe(32)
        f=oa_token.RedactTicketAccessLog()
        for path in (LOGIN+"?token="+raw, LOGIN+"/?token="+raw):
            record=logging.LogRecord("uvicorn.access",logging.INFO,"",0,"%s - %s %s %s %d",
                                     ("local","GET",path,"1.1",303),None)
            self.assertTrue(f.filter(record))
            self.assertNotIn(raw,record.getMessage())
        record=logging.LogRecord("uvicorn.access",logging.INFO,"",0,"%s - %s %s %s %d",
                                 ("local","GET","/api/projects?test=1","1.1",200),None)
        f.filter(record)
        self.assertIn("test=1",record.getMessage())

    def test_expiry_and_suspension(self):
        raw = self.issue().json()["token"]
        with self.sessions.begin() as db:
            db.scalar(select(oa_token.Ticket)).expires = 1
        self.assertEqual(self.login_token(raw).status_code,401)
        raw = self.issue().json()["token"]
        with self.sessions.begin() as db:
            db.get(User,"rater-demo").active = False
        self.assertEqual(self.issue().status_code,403)
        self.assertEqual(self.login_token(raw).status_code,401)
        with self.sessions.begin() as db:
            db.get(User,"rater-demo").active = True
            self.assertIsNone(db.scalar(select(Login)))
        self.assertEqual(self.login_token(raw).status_code,401)

    def test_mapping_rechecked(self):
        raw = self.issue().json()["token"]
        with self.sessions.begin() as db:
            db.get(EmployeeProfile,"rater-demo").employee_no = "0008"
        self.assertEqual(self.login_token(raw).status_code,401)

    def test_startup_rejects_trial_data(self):
        with self.sessions.begin() as db:
            db.add(Audit(actor="demo", action=DIRECTORY_MARKER, reference="prototype-1217"))
        with patch("app.main.settings", self.cfg), patch("app.main.SessionLocal", self.sessions), \
                patch("app.main.engine", self.sessions.kw["bind"]):
            with self.assertRaisesRegex(RuntimeError, "禁止将演示库直接接入 OA"):
                with TestClient(app):
                    self.fail("trial data accepted")

    def test_two_workers_only_one_redemption(self):
        with TemporaryDirectory() as folder:
            engine = create_engine("sqlite:///" + (Path(folder) / "worker.db").as_posix())
            try:
                Base.metadata.create_all(engine)
                sessions = sessionmaker(engine)
                with sessions.begin() as db:
                    db.add(User(id="sample", name="示例", department="示例", role="employee"))
                    db.flush()
                    db.add(EmployeeProfile(user_id="sample", employee_no="0007"))
                with sessions() as db:
                    raw = oa_token.issue(db, "0007", "/")
                barrier = Barrier(2)
                def redeem():
                    with sessions.begin() as db:
                        barrier.wait(timeout=5)
                        return oa_token.redeem(db, raw) is not None
                with ThreadPoolExecutor(max_workers=2) as pool:
                    results = [pool.submit(redeem) for _ in range(2)]
                    self.assertEqual(sum(task.result() for task in results), 1)
            finally:
                engine.dispose()

    def test_configuration(self):
        self.assertTrue(oa_login.ready(self.cfg))
        for params in ({"demo":True},{"secure_cookie":False},{"oa_token_secret":""},
                       {"oa_jwt_enabled":True},{"oa_token":self.cfg.oa_token_secret},{"oa_entry":"http://oa.invalid"}):
            self.assertFalse(oa_login.ready(replace(self.cfg, **params)))
        self.assertEqual(self.web.post("/api/auth/sso/jwt",data={"other":"1"}).status_code,503)
        with patch("app.platform.auth.settings",replace(self.cfg,oa_token_enabled=False)):
            self.assertEqual(self.issue().status_code,503)
