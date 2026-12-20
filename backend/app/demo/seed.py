"""Load the December 17 prototype into an empty demo database only."""
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.assessment.api import CompetencyInput, WorkspaceQuestion, WorkspaceRules
from app.assessment.workflow import (CompetencyModel, ProjectSetup, QuestionBankSettings,
                                  RelationshipException)
from app.assessment.catalog import BankOptions, Edition, ModelOptions
from app.platform.directory import Publication, roster
from app.demo.examples import seed_surveys, seed_results
from app.core.models import (Audit, Delivery, Participant, Project, ProjectOfficer, QuestionBank,
                     Task, User)
from app.demo.prototype import DIRECTORY_MARKER, HR, LOCAL, instant, people, snapshot, survey_project
from app.reports.reader_rules import ReaderPreset, ReaderRule
from app.platform.roster_sync import apply_rows
from app.core.schemas import RosterItem, to_timestamp


def seed_people(db, data):
    db.add(Audit(actor="demo", action=DIRECTORY_MARKER, reference="prototype-1217"))
    db.flush()
    rows = [RosterItem(**row) for row in people()]
    apply_rows(db, rows, None)
    managers = set(data["managers"].values())
    for user in db.scalars(select(User)):
        if user.id == HR:
            user.role = "hr"
        elif user.id == "u14":
            user.role = "admin"
        elif user.id in managers:
            user.role = "manager"
    db.flush()


def seed_catalog(db, data):
    competencies = {}
    for model in data["models"]:
        key = model["id"]
        items = {}
        for group in model["dims"]:
            for comp in group["items"]:
                code = comp["code"]
                bars = model["bars"].get(code, {})
                items[code] = CompetencyInput(category=group["dim"], code=code, name=comp["name"],
                    description=comp["desc"], low=bars.get("1", ""), middle=bars.get("3", ""),
                    high=bars.get("5", "")).model_dump()
        competencies[key] = items
        db.add(CompetencyModel(id=key, name=model["name"], version=1, items=list(items.values()),
                               created_at=instant(model["updated"])))
        db.add(Edition(kind="model", version_id=key, info={"version_label": model["ver"],
            "description": model["desc"], "categories": [g["dim"] for g in model["dims"]]}))
    db.flush()
    for model in data["models"]:
        db.add(ModelOptions(model_id=model["id"], active=model["on"], audience=model["seq"]))
    for bank in data["banks"]:
        key = bank["id"]
        items = []
        for index, q in enumerate(bank["qbank"], 1):
            comp = competencies[bank["modelId"]][q["comp"]]
            items.append(WorkspaceQuestion(id=f"Q{index}", prompt=q["stem"], dimension=comp["name"],
                category=comp["category"], model_id=bank["modelId"], competency_code=q["comp"],
                definition=comp["description"], benchmark="\n".join(
                    f"{n} 分 · {comp[k]}" for n, k in [(1, "low"), (3, "middle"), (5, "high")] if comp[k])))
        for q in bank["openQ"]:
            items.append(WorkspaceQuestion(id=q["id"], kind="text", dimension="开放题",
                prompt=q["text"], required=q["required"], max_chars=q["max"]))
        db.add(QuestionBank(id=key, name=bank["name"], version=1 if bank["on"] else 0,
            created_at=instant(bank["updated"]), items=[q.model_dump(mode="json") for q in items]))
        db.add(Edition(kind="bank", version_id=key, info={"version_label": bank["ver"], "audience": bank["scope"]}))
    db.flush()
    for bank in data["banks"]:
        db.add(BankOptions(bank_id=bank["id"], active=bank["on"]))
        db.add(QuestionBankSettings(bank_id=bank["id"], unified=True))
    return competencies


def project_rules(project, spec):
    rule, checks = project["rule"], project["anomalyRule"]
    groups = ("up", "peer", "down")
    rules = WorkspaceRules(weights=spec["scoreRule"], max_raters=rule["max"],
        relation_min={r: rule[r] for r in groups}, group_min={r: rule["minSample"] for r in groups},
        check_uniform=checks["straight"]["on"], uniform_ratio=checks["straight"]["pct"] / 100,
        check_speed=checks["fast"]["on"], min_seconds_per_item=checks["fast"]["secPerQ"],
        flag_empty_feedback=checks["open"]["on"], check_missing=False)
    return {**rules.model_dump(), "year": int(spec["start"][:4])}


def seed_projects(db, data):
    primary = data["project"]
    current = primary["id"]
    specs = {p["id"]: p for p in data["projects"]}
    # The prototype shows already-issued surveys for people whose nomination is still a
    # draft, plus scores for submissions that still need review. Use a separate collection
    # for those surveys so neither the approval nor the score lock needs to be bypassed.
    surveys = survey_project()
    specs[surveys] = {**specs[current], "name": primary["name"] + "（作答与异常复核）"}
    frozen = roster(db)
    now = datetime.now(LOCAL)
    for pid, spec in specs.items():
        active = spec["status"] == "作答中"
        start = instant(spec["start"])
        end = instant(spec["end"] + " 23:59:59")
        if active:
            # Keep the original project year for performance data when extending a past demo.
            if start > to_timestamp(now):
                start = to_timestamp(now - timedelta(days=1))
            if end <= to_timestamp(now):
                end = to_timestamp(now + timedelta(days=19))
        rules = project_rules(primary, spec)
        db.add(Project(id=pid, name=spec["name"], bank_id=spec["bank"], start_at=start, end_at=end,
                       rules=rules, status="active" if active else "closed", send_mode="manual"))
    db.flush()
    for pid, spec in specs.items():
        db.add(ProjectOfficer(project_id=pid, user_id=HR, granted_by="demo"))
        db.add(Publication(project_id=pid, roster=frozen, captured_at=instant(spec["start"])))
        db.add(ProjectSetup(project_id=pid, purpose=primary["purpose"], automatic_relationships=True))
        db.add(ReaderPreset(project_id=pid, rule=ReaderRule(include_self=True, all_managers=True).model_dump()))
    nominations = {r["subject"]: r for r in data["relations"]}
    for row in data["scores"]:
        relation = nominations.get(row["id"]) if row["pid"] == current else None
        state = {"draft": "draft", "exempt": "review", "approved": "approved"}[relation["status"]] if relation else "approved"
        db.add(Participant(project_id=row["pid"], subject_id=row["id"], review=state, manual_only=row["manual"]))
    pending = {uid for uid, r in nominations.items() if r["status"] != "approved"}
    for uid in sorted(pending | {t["subject"] for t in data["anomalies"]}):
        db.add(Participant(project_id=surveys, subject_id=uid, review="approved"))
    db.flush()
    return current, surveys


def seed_relations(db, data, pid):
    for r in data["relations"]:
        uid = r["subject"]
        # Approved rosters are issued in seed_surveys, the others remain editable.
        if r["status"] != "approved":
            for item in data["progress"][uid]:
                db.add(Task(id=f"{pid}-{uid}-{item['uid']}", project_id=pid, subject_id=uid,
                            rater_id=item["uid"], relation=item["roleKey"]))
        if r.get("exemptReason"):
            db.add(RelationshipException(project_id=pid, subject_id=uid, reason=r["exemptReason"],
                    state="pending" if r["status"] == "exempt" else "approved"))
        if r["status"] in ("draft", "exempt"):
            draft = r["status"] == "draft"
            name = db.get(User, uid).name
            db.add(Delivery(id=f"list:{pid}:{uid}", kind="relation_assignment" if draft else "relation_exemption_review",
                recipient_id=r["by"] if draft else HR, status="simulated", payload={
                    "project_id": pid, "subject_id": uid,
                    "message": f"请为{name}指定评价人。" if draft else f"请审核{name}的评价人名单豁免申请。"}))
        for event in r["audit"]:
            db.add(Audit(actor=HR if event["who"] == "郑HR" else r["by"], action=event["act"],
                         reference=f"{pid}/{uid}", created_at=instant(event["t"])))


def seed(db: Session):
    if db.scalar(select(User.id).limit(1)) is not None:
        return
    data = snapshot()
    seed_people(db, data)
    models = seed_catalog(db, data)
    current, surveys = seed_projects(db, data)
    seed_relations(db, data, current)
    seed_surveys(db, data, current, surveys)
    seed_results(db, data, models[data["project"]["modelId"]])
    db.flush()
