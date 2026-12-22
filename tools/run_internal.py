"""Run a dedicated, mail-disabled internal acceptance site on loopback."""
import argparse
import os
from pathlib import Path
import sys
import threading
import webbrowser

ROOT = Path(__file__).resolve().parents[1]


def configure(folder, port):
    folder.mkdir(exist_ok=True, parents=True)
    for key in list(os.environ):
        if key.startswith(("OA_", "SSO_", "AI_", "DATABASE_", "POSTGRES_", "BOOTSTRAP_", "SENDEX_MAIL",
                           "SENDEX_ACCOUNT_MAIL")):
            del os.environ[key]
    os.environ.update(SENDEX_INTERNAL="true", SENDEX_LOCAL_ONLY="1", DEMO_MODE="false",
                      PUBLIC_URL=f"http://127.0.0.1:{port}", COOKIE_SECURE="false",
                      DATABASE_URL="sqlite:///" + (folder / "internal.sqlite3").resolve().as_posix())
    sys.path.insert(0, str(ROOT / "backend"))


def serve(port, launch=True, stdin=False):
    import uvicorn
    from fastapi.staticfiles import StaticFiles
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    from app.main import app
    from app.core.config import settings

    dist = ROOT / "frontend" / "dist-internal"
    if not (dist / "index.html").is_file():
        raise SystemExit("请先在 frontend 执行 npm run build:internal")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1"])
    app.mount("/", StaticFiles(directory=dist, html=True), name="internal")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False,
                                           log_level="warning", proxy_headers=False))
    listener = server.config.bind_socket()
    print(f"Sendex 360  乙方内部版  {settings.public_url}  本机验收，已关闭邮件\n"
          "使用期间请保持本窗口开启，按 Ctrl+C 停止服务。", flush=True)
    if stdin:
        def stop():
            sys.stdin.buffer.read()
            server.should_exit = True
        threading.Thread(target=stop, daemon=True).start()
    if launch:
        def open_site():
            import time
            for _ in range(150):
                if server.started:
                    webbrowser.open(settings.public_url)
                    break
                time.sleep(0.1)
        threading.Thread(target=open_site, daemon=True).start()
    server.run(sockets=[listener])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--port", type=int, default=18760)
    parser.add_argument("--init", type=Path)
    parser.add_argument("--recover-admin")
    args = parser.parse_args()
    configure(args.data.resolve(), args.port)
    from app.internal_setup import initialize, show_code
    if args.init:
        print(f"已初始化 {initialize(args.init.read_bytes())} 人，尚未发送邀请。")
        return
    show_code(args.recover_admin)
    serve(args.port)


if __name__ == "__main__":
    main()
