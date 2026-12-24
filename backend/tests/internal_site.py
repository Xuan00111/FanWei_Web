"""Serve a temporary, synthetic internal site for browser tests only."""
import json
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from run_internal import configure, serve


def people():
    return [{"id": f"test-{n}", "employee_no": f"T00{n}", "name": name, "department": department,
             "role": role, "job_title": job, "team_name": department, "region": "测试总部",
             "email": email, "manager_id": None if n == 1 else "test-1" if n < 4 else "test-3"}
            for n, (name, department, role, job, email) in enumerate([
                ("测试管理员", "人事部", "admin", "主管", "shared@example.invalid"),
                ("测评专员", "人事部", "hr", "部员", "shared@example.invalid"),
                ("测试主管", "技术部", "manager", "主管", "lead@example.invalid"),
                ("测试员工", "技术部", "employee", "部员", None),
                ("测试员工", "市场部", "employee", "部员", "member@example.invalid"),
            ], 1)]


def closed_project(db):
    from app.core.models import Participant, Project, QuestionBank, Task
    from app.core.schemas import Question, Rules

    bank = QuestionBank(id="history-bank", name="内部复核题本", version=1,
                        items=[Question(id="q1", dimension="协作", prompt="及时沟通").model_dump(mode="json")])
    db.add(bank)
    db.flush()
    db.add(Project(id="history", name="历史项目核对", bank_id=bank.id, status="closed", rules=Rules().model_dump()))
    db.flush()
    db.add(Participant(project_id="history", subject_id="test-5", review="approved"))
    db.add(Task(id="past", project_id="history", subject_id="test-5", rater_id="test-3",
                relation="up", status="submitted", disposition="valid", answers={"q1": 3}))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        port = int(sys.argv[1])
        configure(Path(tmp), port)
        from app.internal_setup import initialize, bootstrap, SessionLocal, engine
        from app.platform.accounts import consume
        initialize(json.dumps(people()))
        _, purpose, code = bootstrap()
        with SessionLocal.begin() as db:
            consume(db, "test-1", code, purpose, os.environ.pop("INTERNAL_FIXTURE_SECRET"))
            closed_project(db)
        serve(port, launch=False, stdin=True)
        engine.dispose()
