"""Data shared by the local OA adapter and the December 17 demo. No database or browser needed."""
from datetime import datetime, timedelta, timezone
from functools import cache
import json
from pathlib import Path

LOCAL = timezone(timedelta(hours=8))
HR = "u13"
DIRECTORY_MARKER = "初始化原型花名册"
PROGRESS_PREFIX = "prototype-progress-"


def instant(value):
    local = datetime.fromisoformat(value).replace(tzinfo=LOCAL)
    return local.astimezone(timezone.utc).isoformat(timespec="seconds")


@cache
def snapshot():
    return json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))


def survey_project():
    return snapshot()["project"]["id"] + "-T"


def nomination_scope():
    """Only the reference nominations belong on the manager's assignment screen."""
    data = snapshot()
    return {data["project"]["id"]: {r["subject"] for r in data["relations"]}, survey_project(): set()}


def departments(nodes=None, parent=None):
    for node in snapshot()["org"] if nodes is None else nodes:
        yield {"id": node["id"], "name": node["name"], "parent_id": parent}
        yield from departments(node.get("children", []), node["id"])


def people():
    data = snapshot()
    orgs = {o["name"]: o for o in departments()}
    for u in data["people"]:
        org = orgs[u["org"]]
        yield dict(id=u["id"], name=u["name"], department=u["org"], department_id=org["id"],
                   parent_department_id=org["parent_id"], position=u["pos"], employee_no=u["no"],
                   level=u["level"], active=u["status"] == "在职", manager_id=data["managers"].get(u["id"]))
