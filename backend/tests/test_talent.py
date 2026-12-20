"""Vendor scoring, roster, performance and nine-box integration on isolated SQLite."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from test_workflow import app
from app.talent.box_defaults import initialize_boxes
from app.core.db import Base
from app.core.schemas import Rules
from app.scoring.calculator import score_items, scoring_settings
from workflow_fixture import seed


PROJECT = "/projects/demo-project"
GRID = "/talent/boxes/NB1/grid?project=demo-project"
SOURCES = "/talent/sources?project=demo-project"


class Scoring(unittest.TestCase):
    def test_older_project_wizard_payloads(self):
        self.assertEqual(Rules(weights={}).weights["self"], 25)
        self.assertEqual(Rules(weights={"up": 40, "peer": 30, "down": 30}).weights["self"], 0)

    def test_average_items_not_dimensions_and_skip_missing_groups(self):
        items = [{"id": key, "dimension": dim, "kind": "scale"} for key, dim in
                 (("x", "A"), ("y", "A"), ("z", "B"))]
        tasks = [SimpleNamespace(relation=role, answers=dict(zip("xyz", values)))
                 for role, values in [("up", [5, 3, None]), ("self", [4, 1, None]),
                                      ("peer", [3, None, 5]), ("peer", [1, None, None]),
                                      ("down", [2, None, None])]]
        output, _ = score_items(items, tasks, scoring_settings(Rules().model_dump()))
        self.assertEqual(output["items"], {"x": 3.4, "y": 2.09, "z": 5})
        self.assertEqual(output["dimensions"]["A"]["weighted"], 2.75)
        self.assertEqual(output["overall"], 3.5)

    def test_masked_and_zero_weight_groups(self):
        rules = Rules(group_min={"up": 1, "peer": 2, "down": 2},
                      weights={"up": 60, "self": 0, "peer": 20, "down": 20}).model_dump()
        tasks = [SimpleNamespace(relation="peer", answers={"a": 1}),
                 SimpleNamespace(relation="self", answers={"a": 5})]
        result, _ = score_items([dict(id="a", dimension="A", kind="scale")], tasks, scoring_settings(rules))
        self.assertIsNone(result["overall"])
        self.assertIsNone(result["dimensions"]["A"]["groups"]["peer"])
        self.assertEqual(result["dimensions"]["A"]["self"], 5)


class TalentIntegration(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        sessions = sessionmaker(engine, expire_on_commit=False)
        with sessions.begin() as db:
            seed(db)
            initialize_boxes(db, True)
        self.enterContext(patch("app.core.db.SessionLocal", sessions))
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.login("hr-demo")

    def api(self, method, path, payload=None, status=200):
        response = self.client.request(method, "/api" + path, json=payload)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def login(self, user):
        self.api("POST", "/auth/demo/" + user)

    def score(self):
        self.api("POST", PROJECT + "/close")
        self.api("POST", PROJECT + "/score")

    def upload(self, rows, **kwargs):
        payload = {"file": "sample.csv", "project": "demo-project", "external": "年度考评",
                   "target": "perfCur", "rows": rows, **kwargs}
        preview = self.api("POST", "/talent/import", payload)["rows"]
        ids = [r["id"] if not r["error"] else None for r in preview]
        return self.api("POST", "/talent/import", dict(payload, preview_ids=ids))

    def test_update_weights_keeps_generated_snapshot(self):
        self.score()
        report = self.api("POST", PROJECT + "/reports/subject-one", status=201)
        self.assertEqual(report["score"]["overall"], 4.02)
        path = PROJECT + "/weights"
        self.api("PUT", path, {"weights": {"up": 40, "peer": 30, "down": 30}}, 422)
        self.api("PUT", path, {"weights": {"up": 40, "peer": 30, "down": 30, "self": 1}}, 422)
        self.api("PUT", path, {"weights": {"up": 0, "peer": 0, "down": 0, "self": 100}})
        scores = {s["subject_id"]: s for s in self.api("GET", PROJECT + "/scores")}
        self.assertEqual(scores["subject-one"]["overall"], 4.33)
        self.assertEqual(self.api("GET", "/reports/" + report["id"])["score"]["overall"], 4.02)

    def test_import_and_placement_cut_equality_and_permissions(self):
        self.score()
        rows = [{"no": "001", "name": "周明", "values": ["84", "88"]},
                {"no": "003", "values": ["85"]}, {"no": "404", "name": "林悦", "values": ["99"]},
                {"no": "002", "values": ["105"]}]
        log = self.upload(rows)
        self.assertEqual((log["ok"], log["fail"], log["capped"]), (3, 1, 1))
        grid = {r["id"]: r for r in self.api("GET", GRID)["rows"]}
        self.assertEqual((grid["subject-one"]["y"], grid["subject-one"]["cell"]), (86, 8))
        self.assertEqual(grid["subject-three"]["cell"], 7)
        self.assertEqual(grid["subject-two"]["y"], 100)
        self.assertIsNone(grid["peer-demo"]["cell"])
        self.login("manager-demo")
        self.assertNotIn("peer-demo", {r["id"] for r in self.api("GET", GRID)["rows"]})
        self.api("GET", SOURCES, status=403)
        self.api("GET", GRID.replace("NB1", "NB3"), status=403)
        self.login("subject-one")
        self.api("GET", GRID, status=403)
        self.assertEqual(self.api("GET", "/talent/boxes"), [])

    def test_roster_preserves_omitted_fields_no_guess_on_name_conflicts(self):
        self.login("admin-demo")
        person = dict(id="person", name="林悦", department="技术", employee_no="008", level="总监")
        self.api("POST", "/organization/import", [person])
        self.api("POST", "/organization/import", [{k: person[k] for k in ("id", "name", "department")}])
        row = next(p for p in self.api("GET", "/people") if p["id"] == "person")
        self.assertEqual((row["employee_no"], row["level"]), ("008", "总监"))
        rows = [dict(name="林悦", values=["2"]), dict(no="002", name="周明", values=["4"]),
                dict(no="008", values=["NaN"]), dict(no="001", values=["3"]), dict(no="001", values=["3"])]
        payload = dict(project="demo-project", external="复核", file="data.csv", target="perfPrev", rows=rows)
        preview = self.api("POST", "/talent/import", payload)["rows"]
        self.assertTrue(all(r["error"] for r in preview))
        self.api("POST", "/talent/import", dict(payload, preview_ids=["person"]), 409)
        self.assertFalse(self.api("GET", SOURCES)["values"])

    def test_annual_sources_and_custom_source(self):
        self.upload([dict(no="001", values=["75"])])
        self.upload([dict(no="001", values=["46"])], target="perfPrev")
        self.upload([dict(no="001", values=["8.25"])], target="skill",
                    create={"key": "skill", "name": "能力", "max": 10})
        values = self.api("GET", SOURCES)["values"]["subject-one"]
        self.assertEqual(values, {"perfCur": 75, "perfPrev": 46, "skill": 8.3})
        project = self.api("POST", "/projects", dict(name="新一年度", bank_id="demo-bank",
            start_at="2026-12-31T16:00:00Z", participants=["subject-one"]), 201)
        next_year = self.api("GET", "/talent/sources?project="+project["id"])
        self.assertEqual(next_year["values"]["subject-one"], {"perfPrev": 75, "skill": 8.3})

    def test_box_lifecycle(self):
        base = "/talent/boxes"
        config = self.api("GET", base)[0]
        config["cuts"]["x"] = [4, 3]
        self.api("POST", base, config, 400)
        config["cuts"]["x"] = [3, 4]
        new = self.api("POST", base, config, 201)
        url = base + "/" + new["id"] + "?revision="
        new["granted"] = False
        self.api("PUT", url + "1", new)
        self.api("PUT", url + "1", new, 409)
        self.login("manager-demo")
        self.api("GET", GRID.replace("NB1", new["id"]), status=403)
        self.login("hr-demo")
        self.api("DELETE", url + "2")
        self.assertEqual(len(self.api("GET", base)), 3)
