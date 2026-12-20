"""Run after the frontend build with Node on PATH. No real OA, model or database."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time

import uvicorn
from fastapi.staticfiles import StaticFiles


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    frontend = root.parent / "frontend"
    with tempfile.TemporaryDirectory(dir=root) as folder, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        os.environ.pop("DATABASE_HOST", None)
        os.environ.update(DATABASE_URL="sqlite:///" + (Path(folder) / "demo.db").as_posix(),
                          DEMO_MODE="true", COOKIE_SECURE="false", PUBLIC_URL=url, BOOTSTRAP_ADMIN_ID="",
                          AI_ENABLED="false", OA_DAILY_SYNC="false", OA_DELIVERY_URL="", OA_ROSTER_URL="",
                          SSO_ISSUER="")
        from app.main import app
        from app.core.db import engine
        app.mount("/", StaticFiles(directory=frontend / "dist", html=True))
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning"))
        worker = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        worker.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(.05)
            if not server.started:
                raise RuntimeError("Local server did not start")
            subprocess.run(["node", "tests/grants-live.mjs", url], cwd=frontend, check=True, timeout=60)
        finally:
            server.should_exit = True
            worker.join(10)
            engine.dispose()
