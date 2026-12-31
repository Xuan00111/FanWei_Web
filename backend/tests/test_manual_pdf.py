from unittest import TestCase

import test_platform as fixture


class PersonalPDF(TestCase):
    setUp = fixture.PlatformTests.setUp
    login = fixture.PlatformTests.login
    call = fixture.PlatformTests.call
    project = fixture.PlatformTests.project
    content = b"%PDF-1.7\n" + b"0" * 3000000 + b"%%EOF"

    def upload(self, edition, status=201, data=None):
        res = self.client.post("/api" + self.base + "/personal-pdfs/subject-one/" + edition,
                               content=self.content if data is None else data, headers={"Content-Type": "application/pdf"})
        self.assertEqual(res.status_code, status, res.text)
        return res.json()

    def test_permissions(self):
        self.base = self.project()
        self.upload("standard", 422, b"no")
        self.upload("standard", 413, b"x" * (10 * 1024 * 1024 + 1))
        files = [self.upload(kind) for kind in ("standard", "manager")]
        self.upload("standard", 409)
        paths = ["/personal-pdfs/" + item["id"] for item in files]
        def grants(i, people, status=200, revision=1):
            return self.call("PUT", paths[i] + "/readers", dict(revision=revision, readers=people), status)
        def preview(i, allowed):
            res = self.client.get("/api" + paths[i] + "/preview")
            self.assertEqual(res.status_code, 200 if allowed else 404)
            if allowed:
                self.assertTrue(res.content == self.content)
                self.assertIn("no-store", res.headers["cache-control"])
        preview(0, True)
        self.assertTrue(self.call("GET", "/audit?reference=" + files[0]["id"]))
        self.login("subject-one")
        preview(0, False)
        self.login("hr-demo")
        grants(0, ["manager-demo"], 422)
        grants(1, ["subject-one"], 422)
        grants(1, ["peer-demo"], 422)
        grants(0, ["subject-one"])
        grants(1, ["manager-demo"])
        grants(1, [], 409)
        self.upload("standard?revision=2", 409)
        for uid, index in [("subject-one", 0), ("manager-demo", 1), ("peer-demo", -1), ("admin-demo", -1)]:
            self.login(uid)
            visible = self.call("GET", "/personal-pdfs")
            self.assertEqual([r["id"] for r in visible], [] if index < 0 else [files[index]["id"]])
            preview(0, index == 0)
            preview(1, index == 1)
        grants(0, [], 404, 2)
        self.upload("manager", 404)
        self.login("hr-demo")
        grants(0, [], revision=2)
        self.upload("standard?revision=3")
        self.login("subject-one")
        preview(0, False)
        from app.core.models import User, Delivery
        from app.reports.grants import reconcile
        with self.sessions.begin() as db:
            self.assertEqual(db.query(Delivery).count(), 0)
            db.get(User, "subject-one").manager_id = None
            reconcile(db, "hr-demo")
        self.login("manager-demo")
        preview(1, False)
        with self.sessions.begin() as db:
            db.get(User, "subject-one").manager_id = "manager-demo"
        preview(1, False)
