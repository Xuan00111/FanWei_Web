"""Small, isolated fixture for four-question workflow regressions only."""
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.models import EmployeeProfile, Participant, Project, ProjectOfficer, QuestionBank, Task, User
from app.platform.directory import record_import
from app.core.schemas import Question, Rules

def seed(db: Session):
    if db.scalar(select(User.id).limit(1)):
        return
    for row in (
        User(id="hr-demo", name="陈敏", department="人力资源部", role="hr"),
        User(id="admin-demo", name="平台管理员", department="信息技术部", role="admin"),
        User(id="manager-demo", name="李文", department="生产管理部", role="manager"),
        User(id="peer-demo", name="赵宁", department="生产管理部", role="employee"),
    ):
        db.add(row)
    db.flush()
    subjects = [("subject-one", "周明"), ("subject-two", "林悦"), ("subject-three", "程安")]
    for uid, name in subjects:
        db.add(User(id=uid, name=name, department="生产管理部", role="employee", manager_id="manager-demo"))
    db.add(User(id="rater-demo", name="王佳", department="生产一车间", role="employee", manager_id="subject-one"))
    db.flush()
    for index, (uid, _) in enumerate(subjects, 1):
        db.add(EmployeeProfile(user_id=uid, employee_no=f"00{index}", level=["主管", "经理", "组长"][index-1]))
    record_import(db, list(db.scalars(select(User))), synthetic=True)
    items = [
        Question(id="q1", dimension="战略理解", prompt="能将业务方向转化为清晰的团队目标。",
            role_prompts={"self": "我能将业务方向转化为清晰的团队目标。"}),
        Question(id="q2", dimension="协同沟通", prompt="能主动协调跨部门合作并有效传递信息。"),
        Question(id="q3", dimension="团队发展", prompt="能给予团队成员及时、具体的反馈。"),
        Question(id="q4", dimension="团队发展", prompt="请给出一项建议或可观察的行为事例。", kind="text", required=False),
    ]
    bank = QuestionBank(id="demo-bank", name="生产序列管理者 Demo 题本", version=1, items=[q.model_dump(mode="json") for q in items])
    db.add(bank)
    db.flush()
    # Fast demo rule thresholds are isolated to this sample project.
    rules = Rules(min_seconds=0).model_dump()
    rules["year"] = 2026
    project = Project(id="demo-project", name="2026 年生产序列管理者 360 测评", bank_id=bank.id,
        status="active", rules=rules)
    db.add(project)
    db.flush()
    # These two synthetic identities are explicitly assigned to the demo only.
    for uid in ("hr-demo", "admin-demo"):
        db.add(ProjectOfficer(project_id=project.id, user_id=uid, granted_by="demo"))
    for index, (uid, _) in enumerate(subjects):
        db.add(Participant(project_id=project.id, subject_id=uid, review="approved"))
        for rater, relation, values in [
            (uid, "self", [4, 4, 5]), ("manager-demo", "up", [5, 4, 3]),
            ("peer-demo", "peer", [4, 3, 4]), ("rater-demo", "down", [4, 4, 4])]:
            pending = index == 0 and rater == "rater-demo"
            db.add(Task(project_id=project.id, subject_id=uid, rater_id=rater, relation=relation,
                status="pending" if pending else "submitted", disposition="pending" if pending else "valid",
                answers={} if pending else {f"q{i+1}": max(1, value - index % 2) for i, value in enumerate(values)}))
