"""Offline acceptance trial. Each run owns two loopback sockets and a fresh SQLite file."""
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import socket
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "frontend" / "dist"
sys.path.insert(0, str(ROOT / "backend"))


@contextmanager
def listener():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        sock.listen(32)
        yield sock, "http://127.0.0.1:" + str(sock.getsockname()[1])


@contextmanager
def serve(api, sock):
    import uvicorn
    server = uvicorn.Server(uvicorn.Config(api, log_level="warning", access_log=False, ws="none"))
    worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    worker.start()
    try:
        for _ in range(300):
            if server.started:
                break
            if not worker.is_alive():
                raise RuntimeError("本机服务意外退出")
            time.sleep(0.05)
        else:
            raise RuntimeError("本机服务启动超时")
        yield worker
    finally:
        server.should_exit = True
        worker.join(20)


def options(site, mock, path):
    for key in tuple(os.environ):
        if key.upper().startswith(("SSO_", "AI_", "OA_", "DATABASE_", "BOOTSTRAP_ADMIN_", "UVICORN_")):
            del os.environ[key]
    os.environ.update(DATABASE_URL="sqlite:///" + path.as_posix(), DEMO_MODE="true",
                      COOKIE_SECURE="false", AI_ENABLED="false", PUBLIC_URL=site,
                      OA_ROSTER_URL=mock + "/people", OA_DELIVERY_URL=mock + "/events",
                      OA_DAILY_SYNC="false", NO_PROXY="127.0.0.1,localhost")


def exercise(site, mock):
    import httpx
    with httpx.Client(base_url=site, trust_env=False, timeout=15) as client:
        assert client.get("/api/health").json() == {"status": "ok"}
        assert client.get("/").status_code == client.get("/mobile.html").status_code == 200
        for template in ("roster", "model", "questions"):
            assert client.get(f"/templates/{template}.xlsx").content.startswith(b"PK")
        client.post("/api/auth/demo/hr-demo").raise_for_status()
        assert any(p["id"] == "demo-project" for p in client.get("/api/projects").json())
        assert isinstance(client.get(mock + "/inbox").json(), list)
        draft = client.post("/api/projects", json={"name": "便携包自检", "participants": ["subject-one"],
                                                         "bank_id": "demo-bank"})
        draft.raise_for_status()
        client.post("/api/projects/" + draft.json()["id"] + "/publish").raise_for_status()
        for _ in range(60):
            messages = client.get(mock + "/events").json()
            if any(m["payload"].get("project_id") == draft.json()["id"] and m["event"] == "relation_assignment"
                   and m["recipient_id"] == "manager-demo" for m in messages):
                print("自检通过。网页、三份模板、模拟身份、建项、发布和模拟待办均可用。", flush=True)
                return
            time.sleep(.25)
        raise RuntimeError("未收到模拟待办")


def main():
    if not (UI / "index.html").is_file():
        raise SystemExit("缺少网页文件，请解压整个试跑包。源码版请先构建 frontend。")
    with ExitStack() as stack:
        tmp = Path(stack.enter_context(TemporaryDirectory(prefix="sandex-local-")))
        sock, site = stack.enter_context(listener())
        oa_sock, mock = stack.enter_context(listener())
        db = tmp / "trial.sqlite3"
        options(site, mock, db)
        from fastapi.staticfiles import StaticFiles
        from app.main import app
        from app.db import engine
        from app.config import settings
        from dev_oa import app as local_oa
        if (engine.url.get_backend_name() != "sqlite" or Path(engine.url.database).resolve() != db.resolve()
                or not settings.demo or settings.ai_enabled or settings.sso_issuer
                or settings.oa_delivery_url != mock + "/events" or settings.oa_roster_url != mock + "/people"):
            raise RuntimeError("试跑仅允许全新临时库和本机模拟服务")
        stack.callback(engine.dispose)
        app.mount("/", StaticFiles(directory=UI, html=True), name="trial")
        stack.enter_context(serve(local_oa, oa_sock))
        stack.enter_context(serve(app, sock))
        if "--check" in sys.argv:
            exercise(site, mock)
            return
        print("测评平台本机试跑  " + site + "/", flush=True)
        print("手机布局预览      " + site + "/mobile.html", flush=True)
        print("模拟 OA 收件记录   " + mock + "/events", flush=True)
        print("待填写问卷         " + mock + "/inbox", flush=True)
        print("只用虚构人物。各身份共用本次临时数据。请先导出文件，按回车结束并清空本次数据。", flush=True)
        if "--no-open" not in sys.argv:
            import webbrowser
            webbrowser.open(site + "/")
        try:
            input()
        except (EOFError, KeyboardInterrupt):
            pass


if __name__ == "__main__":
    main()
