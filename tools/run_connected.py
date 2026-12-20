"""Local-only, same-origin launcher for the December UI and a dedicated demo database."""
import argparse
import os
from pathlib import Path
import sys
import tempfile
import threading
import webbrowser

ROOT = Path(__file__).resolve().parents[1]


def serve(data: Path, port: int, open_browser: bool, check: bool = False):
    dist = ROOT / "frontend" / "connected-1217" / "dist"
    if not (dist / "mobile.html").is_file() or not (dist / "index.html").is_file():
        raise SystemExit("Build frontend with npm run build:connected first.")
    for key in list(os.environ):
        if key.startswith(("OA_", "SSO_", "AI_", "DATABASE_", "POSTGRES_", "BOOTSTRAP_")):
            del os.environ[key]
    data.mkdir(exist_ok=True, parents=True)
    url = f"http://127.0.0.1:{port}"
    # Keep any previous local trial intact. This comparison dataset has its own database.
    os.environ.update(DATABASE_URL="sqlite:///" + (data / "sendex-prototype-1217.sqlite3").resolve().as_posix(),
                      DEMO_MODE="true", COOKIE_SECURE="false", PUBLIC_URL=url)
    sys.path.insert(0, str(ROOT / "backend"))
    import uvicorn
    from fastapi.staticfiles import StaticFiles
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    from app.main import app

    if check:
        import asyncio
        from app.core.db import SessionLocal, engine
        from app.core.models import Project, Report, Task
        from sqlalchemy import select

        async def verify():
            async with app.router.lifespan_context(app):
                with SessionLocal() as session:
                    if (not session.get(Project, "P2026") or not session.get(Task, "T1")
                            or not session.scalar(select(Report.id))):
                        raise RuntimeError("Demo data missing")
        asyncio.run(verify())
        engine.dispose()
        print("OK - Sendex 360 / UI / API / SQLite")
        return
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    app.mount("/", StaticFiles(directory=dist, html=True), name="connected")
    print(f"Sendex 360 PC   {url}/\nMobile          {url}/mobile.html", flush=True)
    if open_browser:
        def launch():
            import time
            import urllib.request
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(40):
                try:
                    with opener.open(url + "/api/health", timeout=.5) as response:
                        if response.status == 200:
                            webbrowser.open(url)
                            return
                except OSError:
                    time.sleep(.3)
        threading.Thread(target=launch, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=port, access_log=False, log_level="warning", proxy_headers=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18019)
    parser.add_argument("--temporary", action="store_true")
    parser.add_argument("--open", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.temporary or args.check:
        with tempfile.TemporaryDirectory(prefix="sendex-test-", ignore_cleanup_errors=True) as tmp:
            serve(Path(tmp), args.port, args.open, args.check)
    else:
        serve(Path.home() / ".sendex360" / "connected-1217", args.port, args.open)
