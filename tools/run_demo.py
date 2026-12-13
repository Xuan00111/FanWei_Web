"""Run the local website with a disposable SQLite database and a loopback OA."""

import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]


def main():
    vite = ROOT / "frontend/node_modules/vite/bin/vite.js"
    node = shutil.which("node")
    if not node or not vite.is_file():
        raise SystemExit("请先安装 Node.js 并在 frontend 目录执行 npm ci")
    for port in (5173, 8000, 8765):
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                raise SystemExit(f"本机端口 {port} 已占用，请检查演示是否已经启动。")
    env = os.environ.copy()
    for key in list(env):
        if key.startswith(("SSO_", "AI_", "OA_", "DATABASE_", "BOOTSTRAP_ADMIN_")):
            del env[key]
    env.update(DEMO_MODE="true", COOKIE_SECURE="false", PUBLIC_URL="http://127.0.0.1:5173",
               OA_ROSTER_URL="http://127.0.0.1:8765/people", OA_DELIVERY_URL="http://127.0.0.1:8765/events",
               NO_PROXY="127.0.0.1,localhost")
    api = [sys.executable, "-m", "uvicorn", "--host", "127.0.0.1"]
    services = [
        ("backend", api + ["dev_oa:app", "--port", "8765"]),
        ("backend", api + ["app.main:app", "--port", "8000"]),
        ("frontend", [node, str(vite), "--host", "127.0.0.1", "--port", "5173", "--strictPort"]),
    ]
    children = []
    with TemporaryDirectory(prefix="demo-", dir=ROOT / "backend") as folder:
        env["DATABASE_URL"] = "sqlite:///" + (Path(folder) / "demo.sqlite3").as_posix()
        print("本地演示 · http://127.0.0.1:5173/ · Ctrl+C 停止，退出后重置演示数据", flush=True)
        try:
            for directory, command in services:
                children.append(subprocess.Popen(command, cwd=ROOT / directory, env=env))
            while all(child.poll() is None for child in children):
                time.sleep(0.5)
            raise SystemExit("演示服务提前退出，请查看上方启动信息。")
        except KeyboardInterrupt:
            pass
        finally:
            for child in children:
                if child.poll() is None:
                    child.terminate()
            for child in children:
                child.wait()


if __name__ == "__main__":
    main()
