"""Exercise all projects, people and extant questionnaires in the isolated demo fixture."""
from unittest import TestCase
from unittest.mock import patch

from sqlalchemy import func, select

import test_platform as fixture
from app.core.models import Participant, Project, Report, Task
from app.demo.seed import seed


class AdminMatrix(TestCase):
    call = fixture.PlatformTests.call
    login = fixture.PlatformTests.login

    def setUp(self):
        with patch.object(fixture, "seed", seed):
            fixture.PlatformTests.setUp(self)

    def test_every_demo_record_round_trips(self):
        self.login("u14")
        seen = {model: 0 for model in (Project, Participant, Task, Report)}
        for row in self.call("GET", "/projects?overview=true"):
            base = "/admin/projects/" + row["id"]
            project = self.call("GET", base)
            purpose = "核对项目 " + row["id"]
            self.call("PUT", base, {**project["config"], "version": project["version"],
                                    "purpose": purpose, "reason": "验证跨项目权限"})
            self.assertEqual(self.call("GET", base)["config"]["purpose"], purpose)
            seen[Project] += 1
            for person in project["people"]:
                with self.subTest(project=project["id"], subject=person["id"]):
                    seen[Report] += self.correct_and_restore(base + "/people/" + person["id"])
                    seen[Participant] += 1
                    for task in person["tasks"]:
                        self.correct_task(base + "/tasks/" + task["id"])
                        seen[Task] += 1
        with self.sessions() as db:
            for model, count in seen.items():
                self.assertGreater(count, 0)
                self.assertEqual(count, db.scalar(select(func.count()).select_from(model)), model.__tablename__)

    def correct_and_restore(self, path):
        old = self.call("GET", path)
        target = 4.83 if old["result"]["overall"] != 4.83 else 4.72
        dimension = next(iter(old["result"]["dimensions"]))
        values = {"overall": target, "other_overall": 3.87, "dimensions": {dimension: {"self": 2.12, "up": 2.39,
                                                                                     "weighted": 3.57}}}
        receipt = self.call("PUT", path + "/scores", {"version": old["version"], "reason": "核对评分", "values": values})
        updated = self.call("GET", path)
        self.assertEqual(updated["result"]["overall"], target)
        self.assertEqual(updated["result"]["dimensions"][dimension]["weighted"], 3.57)
        self.assertEqual(receipt["synced"], len(old["reports"]))
        with self.sessions() as db:
            for report in old["reports"]:
                row = db.get(Report, report["id"])
                self.assertEqual(row.score, updated["result"])
                self.assertEqual(row.status, report["status"])
                self.assertEqual(row.revision, report["revision"] + 1)
                self.assertIn(str(target), row.content["summary"])
        self.call("PUT", path + "/scores", {"version": updated["version"], "reason": "恢复计分", "values": {}})
        self.assertEqual(self.call("GET", path)["result"], old["result"])
        return len(old["reports"])

    def correct_task(self, path):
        info = self.call("GET", path)
        q = next(q for q in info["items"] if q["kind"] == "scale")
        key = q["id"]
        answers = {key: next(int(n) for n in q["options"] if int(n) != info["answers"].get(key))}
        text = next((q["id"] for q in info["items"] if q["kind"] == "text"), None)
        if text:
            answers[text] = "开放题核对"
        fields = {k: info[k] for k in ("version", "attempt", "revision")}
        self.call("PUT", path, {**fields, "answers": answers, "prompts": {key: "独立题干核对"},
                                "reason": "逐份验证", "incomplete_action": "preserve"})
        result = self.call("GET", path)
        self.assertEqual(result["prompts"][key], "独立题干核对")
        self.assertEqual(result["answers"], {**info["answers"], **answers})
        self.assertEqual((result["status"], result["disposition"]), (info["status"], info["disposition"]))
