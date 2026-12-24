"""Offline mail regressions. No test connects to an external SMTP service."""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import select

from test_c_contracts import CProjectCase, PROJECT
from app.assessment.workflow import issue_tasks, notification_policy
from app.core.models import Delivery, Participant, Project, Report, Task
from app.platform import delivery, mail
from app.platform.directory import EmployeeContact
from app.reports.grants import Grant

ROUTE = PROJECT + "/reminder-schedule"
PID = "demo-project"


class MailCase(CProjectCase):
    def setUp(self):
        super().setUp()
        self.enterContext(patch("app.platform.delivery.SessionLocal", self.sessions))
        self.enterContext(patch.dict("os.environ", SENDEX_MAIL_SIMULATE="0"))
        self.enterContext(patch.object(mail, "profiles", return_value={}))
        self.ssl = self.enterContext(patch("smtplib.SMTP_SSL"))
        self.smtp = self.enterContext(patch("smtplib.SMTP"))
        self.enterContext(patch("app.platform.delivery.deliver", return_value="simulated"))

    def address(self, uid="rater-demo"):
        with self.sessions.begin() as db:
            db.merge(EmployeeContact(user_id=uid, email=uid + "@example.invalid"))

    def remind(self, channels=None):
        return self.api("POST", PROJECT + "/remind", {"channels": channels or ["email"], "note": "请及时处理"})

    def jobs(self):
        return self.api("GET", "/deliveries?event=email&project=" + PID)

    def test_invitations_wait_for_start_across_inbox_oa_and_mail(self):
        self.api("PUT", ROUTE, {"email_events": ["release"]})
        self.address()
        now = datetime.now(timezone.utc)
        with self.sessions.begin() as db:
            p = db.get(Project, PID)
            p.start_at = (now + timedelta(days=1)).isoformat()
            p.end_at = (now + timedelta(days=5)).isoformat()
            issue_tasks(db, p, [db.get(Task, self.task)])
        self.login("rater-demo")
        delivery.cycle_once()
        self.assertEqual(self.api("GET", "/messages")["items"], [])
        with self.sessions.begin() as db:
            jobs = db.scalars(select(Delivery).where(Delivery.kind.in_(("email", "task_create")))).all()
            self.assertEqual([(job.status, job.attempts) for job in jobs], [("queued", 0)] * 2)
            db.get(Project, PID).start_at = (now - timedelta(minutes=1)).isoformat()
        for _ in range(2):
            delivery.cycle_once()
        self.assertEqual(len(self.api("GET", "/messages")["items"]), 1)
        with self.sessions() as db:
            jobs = db.scalars(select(Delivery).where(Delivery.kind.in_(("email", "task_create"))))
            self.assertEqual([(job.status, job.attempts) for job in jobs], [("simulated", 1)] * 2)

    def test_overdue_reminder_never_reopens_a_closed_questionnaire(self):
        from app.assessment.api import apply_scheduled_reminders
        with self.sessions.begin() as db:
            db.get(Project, PID).end_at = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        self.api("PUT", ROUTE, {"answers_overdue": True, "answer_channel": "inbox"})
        with patch("app.assessment.api.SessionLocal", self.sessions):
            apply_scheduled_reminders()
            apply_scheduled_reminders()
        self.login("rater-demo")
        items = self.api("GET", "/messages")["items"]
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["page"], "tasks")
        self.assertFalse(items[0]["actionable"])
        self.assertIn("补交", items[0]["message"])
        self.api("GET", "/tasks/" + self.task, status=409)
        self.login("hr-demo")
        self.api("POST", PROJECT + "/close")
        self.api("PUT", ROUTE, {"report_channel": "inbox", "answers_overdue": True})
        self.login("rater-demo")
        self.assertFalse(self.api("GET", "/messages")["items"])

    def test_oa_only_does_not_create_an_inbox_message(self):
        self.api("PUT", ROUTE, {"release_channel": "oa_only"})
        with self.sessions.begin() as db:
            issue_tasks(db, db.get(Project, PID), [db.get(Task, self.task)])
        delivery.cycle_once()
        receipt = self.api("GET", "/deliveries?event=task_create")[0]
        self.assertEqual((receipt["channels"], receipt["status"]), (["oa"], "simulated"))
        self.login("rater-demo")
        self.assertEqual(self.api("GET", "/messages")["items"], [])

    def test_project_template_used_for_oa_inbox_and_email_without_duplicate_links(self):
        self.api("PUT", ROUTE, {"email_events": ["release"]})
        self.api("PUT", PROJECT + "/templates", {
            "task_title": "邀请您评价{{被评价人姓名}}",
            "task": "{{评价人}}，您好！请结合{{被评价人}}在{{部门}}{{岗位}}的表现评分。\n{{作答链接}}"})
        self.address()
        with self.sessions.begin() as db:
            issue_tasks(db, db.get(Project, PID), [db.get(Task, self.task)])
            job = db.scalar(select(Delivery).where(Delivery.kind == "email"))
            _, _, title, body = mail.prepare(db, job)
            invite = db.get(Delivery, f"task:{self.task}:1")
            self.assertEqual(title, "邀请您评价周明")
            self.assertEqual(title, invite.payload["title"])
            self.assertIn(invite.payload["message"], body)
            self.assertEqual(body.count("?page=survey"), 1)
            self.assertNotIn("{{", body)

    def test_sender_permissions_and_missing_recipient_retry(self):
        self.api("PUT", ROUTE, {"email_days": [31]}, 400)
        self.login("admin-demo")
        self.api("PUT", ROUTE, {"email_sender": "personal"}, 403)
        self.login("hr-demo")
        self.api("PUT", ROUTE, {"email_sender": "personal", "email_days": [1, 7, 1], "mail_owner": "hr:other"})
        self.assertEqual(self.api("GET", ROUTE)["email_days"], [7, 1])
        self.assertEqual(self.api("GET", ROUTE)["mail_owner"], "hr:hr-demo")
        self.assertEqual(self.remind()["queued"], 1)
        self.assertEqual(self.remind()["skipped"], 1)
        delivery.cycle_once()
        job, = self.jobs()
        self.assertEqual(job["status"], "failed")
        self.assertIn("花名册", job["error"])
        self.assertFalse(self.api("GET", "/deliveries?event=task_reminder"))
        self.address()
        self.api("POST", "/deliveries/" + job["id"] + "/retry")
        delivery.cycle_once()
        self.assertEqual(self.jobs()[0]["status"], "simulated")
        self.assertFalse(self.ssl.called or self.smtp.called)
        self.login("rater-demo")
        self.api("GET", PROJECT + "/mail-status", status=403)

    def test_personal_tls_and_separate_oa(self):
        self.address()
        self.api("PUT", ROUTE, {"email_sender": "personal"})
        cfg = {"enabled": True, "public_url": "https://example.invalid/app/",
               "hr:hr-demo": {"address": "hr@example.invalid", "security": "starttls",
                              "host": "smtp.invalid", "port": 587, "password": "unused"}}
        with patch.object(mail, "profiles", return_value=cfg):
            self.assertNotIn("unused", str(self.api("GET", PROJECT + "/mail-status")))
            self.remind(["email", "oa"])
            delivery.cycle_once()
        client = self.smtp.return_value.__enter__.return_value
        client.starttls.assert_called_once()
        message = client.send_message.call_args.args[0]
        self.assertEqual(str(message["From"]), "hr@example.invalid")
        self.assertEqual(str(message["To"]), "rater-demo@example.invalid")
        self.assertIn("https://example.invalid/app/?page=survey", message.get_content())
        self.assertIn("请及时处理", message.get_content())
        self.assertEqual(self.jobs()[0]["status"], "sent")
        self.assertEqual(self.api("GET", "/deliveries?event=task_reminder")[0]["channels"], ["oa"])

    def test_company_ssl_redacts_provider_error(self):
        self.address()
        self.remind()
        config = {"enabled": True, "public_url": "https://example.invalid",
                  "company": {"address": "company@example.invalid", "security": "ssl",
                              "host": "smtp.invalid", "port": 465, "password": "unused"}}
        client = self.ssl.return_value.__enter__.return_value
        client.login.side_effect = mail.smtplib.SMTPAuthenticationError(535, b"private diagnostic")
        with patch.object(mail, "profiles", return_value=config):
            delivery.cycle_once()
        self.assertIn("SMTP", self.jobs()[0]["error"])
        self.assertNotIn("private", str(self.jobs()))
        client.send_message.assert_not_called()

    def test_schedule_dedup_and_late_submission(self):
        self.api("PUT", ROUTE, {"email_events": ["answer", "assignment"]})
        now = datetime.now(timezone.utc).replace(hour=1, minute=0)
        with self.sessions.begin() as db:
            project = db.get(Project, PID)
            project.end_at = (now + timedelta(days=2)).isoformat()
            db.get(Participant, (PID, "subject-two")).review = "draft"
            policy = notification_policy(db, PID)
            mail.schedule(db, project, policy, now - timedelta(hours=1))
            self.assertFalse(db.scalar(select(Delivery).where(Delivery.kind == "email")))
            for _ in range(2):
                mail.schedule(db, project, policy, now)
            db.get(Task, self.task).status = "submitted"
            db.get(Participant, (PID, "subject-two")).review = "approved"
        delivery.cycle_once()
        self.assertEqual([j["status"] for j in self.jobs()], ["skipped", "skipped"])

    def test_release_and_return_instead_of_duplicate_invite(self):
        self.api("PUT", ROUTE, {"email_events": ["release", "return", "anomaly"], "release_channel": "off",
                                "return_channel": "inbox"})
        self.address()
        with self.sessions.begin() as db:
            project, task = db.get(Project, PID), db.get(Task, self.task)
            issue_tasks(db, project, [task])
            job = db.scalar(select(Delivery).where(Delivery.kind == "email"))
            self.assertIn("周明", mail.prepare(db, job)[3])
            task.status, task.flags = "submitted", ["作答过快"]
            delivery.enqueue(db, "complete:mail-test", "task_complete", task.rater_id,
                             {"task_id": task.id, "attempt": task.attempt})
        self.api("POST", PROJECT + "/anomalies/" + self.task + "/resend", {"reason": "请核实后重填"})
        with self.sessions() as db:
            jobs = {job.payload["event"]: job for job in db.scalars(select(Delivery).where(Delivery.kind == "email"))}
            self.assertEqual(set(jobs), {"release", "anomaly", "return"})
            self.assertFalse(mail.active(db, jobs["anomaly"]))
            self.assertFalse(mail.active(db, jobs["release"]))
            self.assertIn("请核实后重填", mail.prepare(db, jobs["return"])[3])
            self.assertEqual(db.get(Delivery, f"task:{self.task}:2").payload["channel"], "inbox")

    def test_launch_and_manual_assignment_use_current_supervisor(self):
        self.address("manager-demo")
        self.api("PUT", PROJECT + "/templates", {"launch_title":"请为{{被评价人姓名}}指定",
            "launch":"请在{{项目发布顺延三个工作日的24点}}前为{{下属姓名/被评价人姓名}}指定。\n{{指定链接}}"})
        with self.sessions.begin() as db:
            project = db.get(Project, PID)
            project.status = "draft"
            project.end_at = (datetime.now(timezone.utc) + timedelta(days=14)).isoformat()
            db.get(Participant, (PID, "subject-two")).review = "draft"
        self.api("PUT", ROUTE, {"email_events": ["launch"], "launch_channel": "off"})
        self.api("POST", PROJECT + "/publish")
        self.api("POST", PROJECT + "/reminders/scoped", {"kind": "assignment", "channels": ["email"],
                                                          "subjects": {"subject-two": "manager-demo"}})
        with self.sessions() as db:
            jobs = db.scalars(select(Delivery).where(Delivery.kind == "email")).all()
            self.assertEqual({j.payload["event"] for j in jobs}, {"launch", "assignment"})
            for j in jobs:
                self.assertEqual(j.recipient_id, "manager-demo")
                body = mail.prepare(db, j)[3]
                self.assertIn("24:00", body)
                self.assertIn("林悦", body)
                self.assertNotIn("{{", body)
                self.assertEqual(body.count("?page=todo"), 1)
                if j.payload["event"] == "launch":
                    self.assertEqual(mail.prepare(db, j)[2], "请为林悦指定")
        delivery.cycle_once()
        self.assertEqual([j["status"] for j in self.jobs()], ["simulated"] * 2)

    def test_overdue_opt_out(self):
        self.api("PUT", ROUTE, {"email_events": ["answer"], "email_overdue": False})
        now = datetime.now(timezone.utc).replace(hour=1, minute=0)
        with self.sessions.begin() as db:
            project = db.get(Project, PID)
            project.end_at = (now - timedelta(days=1)).isoformat()
            policy = notification_policy(db, PID)
            mail.schedule(db, project, policy, now)
            self.assertFalse(db.scalar(select(Delivery).where(Delivery.kind == "email")))
            mail.schedule(db, project, {**policy, "email_overdue": True}, now)
            self.assertTrue(db.scalar(select(Delivery).where(Delivery.kind == "email")))

    def test_revoked_report_never_sent(self):
        self.api("PUT", ROUTE, {"email_events": ["report"], "report_channel": "off"})
        self.address("subject-one")
        with self.sessions.begin() as db:
            report = Report(project_id=PID, subject_id="subject-one", version=1, status="published",
                            content={}, score={}, source="test")
            db.add(report)
            db.flush()
            grant = Grant(report_id=report.id, recipient_id=report.subject_id, recipient_type="self",
                          status="active", granted_by="hr-demo", granted_at=datetime.now(timezone.utc).isoformat())
            db.add(grant)
            delivery.notify_report(db, db.get(Project, PID), report, grant, "test", "manual")
            job = db.scalar(select(Delivery).where(Delivery.kind == "email"))
            self.assertIn("查看报告", mail.prepare(db, job)[3])
            self.assertEqual(db.get(Delivery, grant.notification_id).status, "skipped")
            grant.status = "revoked"
            self.assertIsNone(mail.prepare(db, job))
