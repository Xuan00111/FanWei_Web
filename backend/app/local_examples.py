"""Historical, fully synthetic cases for the local trial only. Never inserted into an existing database."""
from sqlalchemy import select

from .assessment_workflow import task_message
from .common import audit
from .db import identifier
from .grants import Audience, Grant
from .integrations import write_report
from .models import Delivery, Participant, Project, ProjectOfficer, QuestionBank, Report, Score, Task, User
from .reports_plus import Generation, active_template
from .score_calculator import calculated
from .talent import TalentValue


def history(db):
    db.flush()
    bank = db.get(QuestionBank, "demo-bank")
    active = db.get(Project, "demo-project")
    actor = "hr-demo"
    db.add(Delivery(id="sample-welcome", kind="notice", recipient_id=actor, status="sent",
                    payload={"project_id": active.id, "title": "本机验收指引",
                             "message": "在项目总览查看回收进度。切换至王佳完成待交问卷，再切回陈敏关闭回收并计分。往期项目可直接查阅报告与九宫格。"}))
    pending = db.scalar(select(Task).where(Task.project_id == active.id, Task.status == "pending"))
    db.add(Delivery(id=f"task:{pending.id}:1", kind="task_create", recipient_id=pending.rater_id,
                    status="simulated", payload={"task_id": pending.id, "project_id": active.id, "attempt": 1,
                                                 "title": "测评邀请", "message": task_message(
                                                     active, pending, db.get(User, pending.subject_id).name, active.end_at)}))
    for year in (2024, 2025):
        pid = f"sample-{year}"
        at = f"{year}-12-16T08:00:00+00:00"
        rules = {**active.rules, "year": year}
        db.add(Project(id=pid, name=f"往期样例 · {year} 年生产序列管理者测评", bank_id=bank.id,
                       start_at=f"{year}-11-01T00:00:00+00:00", end_at=f"{year}-12-15T15:00:00+00:00",
                       status="closed", rules=rules))
        db.flush()
        for uid in (actor, "admin-demo"):
            db.add(ProjectOfficer(project_id=pid, user_id=uid, granted_by="demo", granted_at=at))
        for i, subject in enumerate(("subject-one", "subject-two", "subject-three")):
            db.add(Participant(project_id=pid, subject_id=subject, review="approved"))
            tasks = []
            for j, (rel, uid) in enumerate((("self", subject), ("up", "manager-demo"), ("peer", "peer-demo"),
                                            ("down", "rater-demo"))):
                entries = {f"q{k+1}": min(5, 2 + ((i + j + k * 2) % 3) + year - 2024 + (i == 0)) for k in range(3)}
                tasks.append(Task(project_id=pid, subject_id=subject, rater_id=uid, relation=rel,
                                  status="submitted", disposition="valid", answers=entries, submitted_at=at))
            db.add_all(tasks)
            result = calculated(bank.items, tasks, rules)
            db.add(Score(project_id=pid, subject_id=subject, result=result, calculated_at=at))
            db.add(TalentValue(person=subject, source=f"perf:{year}", value=(84, 78, 64)[i] + (year - 2024) * 5))
            content, source = write_report(result, template_only=True)
            rid = identifier()
            db.add(Report(id=rid, project_id=pid, subject_id=subject, version=1, status="published",
                          score=result, content=content.model_dump(), source=source, confirmed_by=actor,
                          confirmed_at=at, published_at=at))
            db.flush()
            db.add(Generation(project=pid, subject=subject, report=rid, actor=actor, section="all", source=source,
                              elapsed_ms=0, created_at=at, snapshot={"content": content.model_dump(), "template": active_template(db)}))
            db.add(Audience(report_id=rid))
            for kind, uid in (("self", subject), ("manager", "manager-demo")):
                db.add(Grant(report_id=rid, recipient_id=uid, recipient_type=kind, status="active",
                             granted_by=actor, granted_at=at))
        audit(db, actor, "初始化本机往期样例", pid)
