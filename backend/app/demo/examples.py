"""Map the independent survey examples, result snapshots and development plans to demo records."""
from datetime import datetime, timedelta
import re

from app.assessment.workflow import task_message
from app.reports.development import Plan
from app.reports.grants import Audience, Grant, candidates
from app.platform.integrations import link_to
from app.core.models import Delivery, Project, QuestionBank, Report, Score, Task, User
from app.talent.ninebox import Config, NineBox
from app.reports.templates import Generation, active_template
from app.scoring.review import SubmissionReview
from app.core.schemas import ReportText
from app.scoring.rules import fingerprint, review_settings
from app.demo.prototype import HR, PROGRESS_PREFIX, instant
from app.talent.performance import TalentValue, source_id


def survey_answers(data, task, bank):
    # The reference provides exact answers for T1, T7 and S3. It only carries
    # counters for the other partially filled / ready surveys (999 means ready).
    key = task["id"]
    if key in data["answers"]:
        return data["answers"][key]
    complete = task["status"] in ("已提交", "待提交", "已完成")
    count = len(bank.items) if complete else task["answered"]
    offset = int(key[1:]) if key[0] in "ST" else sum(map(ord, key))
    answers = {}
    for index, q in enumerate(bank.items[:count]):
        if q["kind"] == "scale":
            answers[q["id"]] = 3 + (index + offset) % 3
        else:
            sample = "本地自评示例，提交前可继续编辑。" if task["status"] == "待提交" else "原型未提供开放题原文。"
            answers[q["id"]] = sample if q["required"] else ""
    return answers


def issued_surveys(data, current, surveys):
    # Personal task cards override the generated progress counters for the same pair.
    cards = {(t["subject"], t["rater"]): t for t in data["tasks"]}
    for r in data["relations"]:
        if r["status"] != "approved":
            continue
        uid = r["subject"]
        for progress in data["progress"][uid]:
            rater = progress["uid"]
            card = cards.pop((uid, rater), None)
            yield current, card or {**progress, "subject": uid, "rater": rater,
                                    "id": f"{PROGRESS_PREFIX}{uid}-{rater}"}
    for card in cards.values():
        yield surveys, card


def seed_surveys(db, data, current, surveys):
    bank = db.get(QuestionBank, data["project"]["qbankId"])
    for pid, spec in issued_surveys(data, current, surveys):
        project = db.get(Project, pid)
        sent = spec["status"] in ("已提交", "已完成")
        at = instant(spec["lastSave"]) if spec["lastSave"] else None
        task = Task(id=spec["id"], project_id=pid, subject_id=spec["subject"], rater_id=spec["rater"],
                    relation=spec["roleKey"], started_at=at, submitted_at=at if sent else None,
                    status="submitted" if sent else "pending", disposition="valid" if sent else "pending",
                    answers=survey_answers(data, spec, bank))
        db.add(task)
        if not sent and not task.id.startswith(PROGRESS_PREFIX):
            name = db.get(User, task.subject_id).name
            db.add(Delivery(id=f"task:{task.id}:1", kind="task_create", recipient_id=task.rater_id,
                status="simulated", payload={"task_id": task.id, "project_id": pid, "attempt": 1,
                    "message": task_message(project, task, name, project.end_at), "url": link_to("survey", task.id)}))
    for spec in data["anomalies"]:
        seed_anomaly(db, db.get(Project, surveys), bank, spec)


def seed_anomaly(db, project, bank, spec):
    scale = [q["id"] for q in bank.items if q["kind"] == "scale"]
    # Three reference histograms total 54 for a 50-item bank. Scale their cumulative
    # counts to the actual bank, retaining the source distribution in the review evidence.
    dist = spec["dist"]
    values = []
    for i in range(1, len(dist) + 1):
        end = round(len(scale) * sum(dist[:i]) / sum(dist))
        values.extend([i] * (end - len(values)))
    answers = dict(zip(scale, values, strict=True))
    minutes, seconds = map(int, re.findall(r"\d+", spec["cost"]))
    seconds += 60 * minutes
    at = instant(spec["submittedAt"])
    start = datetime.fromisoformat(at) - timedelta(seconds=seconds)
    pending = spec["status"] == "待处理"
    task = Task(id=spec["id"], project_id=project.id, subject_id=spec["subject"], rater_id=spec["rater"],
                relation=spec["roleKey"], answers=answers, flags=[spec["type"]], status="submitted",
                submitted_at=at, started_at=start.isoformat(), disposition="pending" if pending else "valid")
    db.add(task)
    db.flush()
    rules = review_settings(project.rules)
    db.add(SubmissionReview(task_id=task.id, attempt=1, rater_id=task.rater_id, submitted_at=at,
        flags=task.flags, disposition=task.disposition, rules=rules, rule_version=fingerprint(rules),
        evidence={"seconds": seconds, "scale_count": len(scale), "rated": len(answers),
                  "distribution": dist, "description": spec["desc"], "suggestion": spec["suggest"]},
        reviewer_id=None if pending else HR, decided_at=None if pending else instant(spec["decidedAt"])))
    if pending:
        db.add(Delivery(id="review:" + task.id, kind="anomaly_review", recipient_id=HR, status="simulated",
            created_at=at, payload={"project_id": project.id, "task_id": task.id, "attempt": 1,
                                    "url": link_to("scores", task.id, project=project.id)}))


def seed_results(db, data, competencies):
    template = active_template(db)
    for row in data["scores"]:
        pid, uid = row["pid"], row["id"]
        project = db.get(Project, pid)
        at = instant(row["updated"]) if row.get("updated") not in (None, "-") else project.end_at
        dimensions = {}
        for code, (own, up, peer, down, other, weighted) in row["dimensions"].items():
            dimensions[competencies[code]["name"]] = {
                "self": own, "other": other, "weighted": weighted,
                "groups": {"up": up, "peer": peer, "down": down}}
        # These are imported aggregates. Never invent per-question scores or a scoring run.
        result = {"overall": row["overall"], "other_overall": row["other"], "valid_count": row["valid"],
                  "items": {}, "dimensions": dimensions, "weights": project.rules["weights"]}
        db.add(Score(project_id=pid, subject_id=uid, calculated_at=at, result=result))
        if "ai" in row:
            seed_report(db, row, result, at, template)
        elif row.get("error"):
            db.add(Generation(project=pid, subject=uid, actor=HR, section="all", source="failed",
                              elapsed_ms=30000, created_at=at, snapshot={"error": row["error"]}))
    year = int(data["project"]["start"][:4])
    for uid, values in data["talent"].items():
        for key, value in values.items():
            db.add(TalentValue(person=uid, source=source_id(key, year), value=value))
    for box in data["boxes"]:
        db.merge(NineBox(id=box["id"], owner=box["owner"], created=instant(box["created"]),
                         config=Config.model_validate(box).model_dump(mode="json")))
    for uid, record in data["idp"].items():
        seed_plans(db, uid, record)


def seed_report(db, row, result, at, template):
    pid, uid = row["pid"], row["id"]
    ai = row["ai"]
    content = ReportText(
        summary=f"综合分 {row['overall']:.2f}，他评均分 {row['other']:.2f}。",
        strengths=ai["strength"], development=ai["improve"],
        actions="\n".join(f"{a['t']}（{a['owner']}，{a['due']}）" for a in ai["actions"]),
        feedback="\n".join(g["grp"] + "\n" + "\n".join(g["items"]) for g in row["open"])).model_dump()
    published = row["published"]
    report = Report(id=f"{pid}-{uid}-v1", project_id=pid, subject_id=uid, version=1,
        status="published" if published else "draft", score=result, content=content, source="prototype",
        confirmed_by=HR if published else None, confirmed_at=at if published else None,
        published_at=at if published else None)
    db.add(report)
    db.flush()
    db.add(Generation(project=pid, subject=uid, report=report.id, actor=HR, section="all",
                      source=report.source, elapsed_ms=0, created_at=at,
                      snapshot={"content": content, "template": template}))
    if published:
        db.add(Audience(report_id=report.id))
        for reader in candidates(db, report).values():
            db.add(Grant(report_id=report.id, recipient_id=reader["id"], recipient_type=reader["type"],
                         status="active", granted_by=HR, granted_at=at))


def seed_plans(db, uid, record):
    for plan in record["plans"]:
        pid = plan["cid"]
        title = pid[1:] + " 年个人发展计划"
        goals = [{"title": g["g"], "owner": uid, "due": g["due"], "competency": g["comp"],
                  "actions": [{"id": f"{pid}-{uid}-{i}-{j}", "text": a["t"], "done": a["done"]}
                              for j, a in enumerate(g["actions"])]}
                 for i, g in enumerate(plan.get("goals", []))]
        feedback = [{"author": f["who"], "at": instant(f["t"]), "kind": f["type"],
                     "note": f["note"], "attachments": []} for f in record["feedback"] if f["cid"] == pid]
        db.add(Plan(id=f"{pid}-{uid}", title=title, project=pid, subject=uid, data={
            "title": title, "reason": plan.get("reason") or plan.get("summary", ""), "goals": goals,
            "feedback": feedback, "recorded_progress": plan.get("progress", 0)}))
