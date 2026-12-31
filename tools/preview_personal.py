"""Local-only preview. Run with a folder containing paired personal PDFs."""
import os
from pathlib import Path
import sys
import subprocess
import tempfile

from run_connected import ROOT, serve


def initialize(folder):
    from fastapi.testclient import TestClient
    from app.main import app
    from app.core.db import Base, engine, SessionLocal
    from app.core.models import User, QuestionBank, Project, ProjectOfficer, Participant
    from app.core.schemas import Rules

    files = {}
    for file in folder.glob("360个人评估报告_*.pdf"):
        name, edition = file.stem.removeprefix("360个人评估报告_").rsplit("_", 1)
        kind = {"标准版": "standard", "上级阅览版": "manager"}[edition]
        files.setdefault(name, {})[kind] = file
    if not files or not all(len(pair) == 2 for pair in files.values()):
        raise SystemExit("请检查文件夹和两个版本的 PDF 文件名")
    Base.metadata.create_all(engine)
    with SessionLocal.begin() as db:
        db.add_all([User(id="pdf-hr", name="报告管理员", role="hr", department="本机演示"),
                    User(id="pdf-manager", name="演示上级", role="manager", department="本机演示"),
                    QuestionBank(id="pdf-bank", name="演示", version=1, items=[])])
        db.flush()
        db.add(Project(id="pdf-local", name="个人报告预览（本机演示）", status="active",
                       bank_id="pdf-bank", rules=Rules().model_dump()))
        subjects = {name: f"pdf-{i}" for i, name in enumerate(sorted(files), 1)}
        for name, uid in subjects.items():
            db.add(User(id=uid, name=name, manager_id="pdf-manager", department="本机演示"))
        db.flush()
        db.add(ProjectOfficer(project_id="pdf-local", user_id="pdf-hr", granted_by="local"))
        for uid in subjects.values():
            db.add(Participant(project_id="pdf-local", subject_id=uid))
    with TestClient(app) as client:
        def login(uid):
            client.post("/api/auth/demo/" + uid).raise_for_status()

        for name, pair in files.items():
            uid = subjects[name]
            for kind, file in pair.items():
                login("pdf-hr")
                raw = file.read_bytes()
                result = client.post(f"/api/projects/pdf-local/personal-pdfs/{uid}/{kind}",
                                     content=raw, headers={"Content-Type": "application/pdf"})
                result.raise_for_status()
                path = "/api/personal-pdfs/" + result.json()["id"]
                reader = uid if kind == "standard" else "pdf-manager"
                client.put(path + "/readers", json={"revision": 1, "readers": [reader]}).raise_for_status()
                for account in [*subjects.values(), "pdf-manager", "pdf-hr"]:
                    login(account)
                    response = client.get(path + "/preview")
                    if account in (reader, "pdf-hr"):
                        if response.status_code != 200 or response.content != raw:
                            raise RuntimeError("原件比对失败")
                    elif response.status_code != 404:
                        raise RuntimeError("阅读权限校验失败")
                print(uid, kind, len(raw), "verified", flush=True)
    engine.dispose()


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve(strict=True)
    data = ROOT / "backend" / ".local-pdf"
    data.mkdir(exist_ok=True)
    for key in list(os.environ):
        if key.startswith(("OA_", "SSO_", "AI_", "DATABASE_", "POSTGRES_", "BOOTSTRAP_", "SENDEX_")):
            del os.environ[key]
    db_path = data / "demo.sqlite3"
    os.environ.update(DATABASE_URL="sqlite:///" + db_path.as_posix(), DEMO_MODE="true",
                      COOKIE_SECURE="false", SENDEX_MAIL_SIMULATE="1",
                      PUBLIC_URL="http://127.0.0.1:18039/app/")
    sys.path.insert(0, str(ROOT / "backend"))
    if len(sys.argv) == 4 and sys.argv[2] == "--init":
        os.environ["DATABASE_URL"] = "sqlite:///" + Path(sys.argv[3]).as_posix()
        initialize(folder)
        sys.exit(0)
    if not db_path.exists():
        with tempfile.TemporaryDirectory(dir=data) as tmp:
            staged = Path(tmp) / "demo.sqlite3"
            subprocess.run([sys.executable, "-X", "utf8", __file__, str(folder), "--init", str(staged)], check=True)
            staged.rename(db_path)
    serve(data, 18039, False)
