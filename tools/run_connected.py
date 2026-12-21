"""Serve the production frontend and an isolated local demo database on loopback."""
import argparse
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import webbrowser

ROOT = Path(__file__).resolve().parents[1]


VERSION = (ROOT / "VERSION").read_text(encoding="utf-8").strip()


def serve(data: Path, port: int, open_browser: bool, check: bool = False, stdin: bool = False):
    dist = ROOT / "frontend" / "dist"
    if not (dist / "mobile.html").is_file() or not (dist / "index.html").is_file():
        raise SystemExit("Build frontend with npm run build first.")
    for key in list(os.environ):
        if key.startswith(("OA_", "SSO_", "AI_", "DATABASE_", "POSTGRES_", "BOOTSTRAP_")):
            del os.environ[key]
    data.mkdir(exist_ok=True, parents=True)
    url = f"http://127.0.0.1:{port}"
    # The launcher and links generated for new review tasks must use the same
    # entry. A cached /?page=... can load without ever reaching our redirect.
    ui_root = "/app/"
    refresh_path = ui_root + "refresh-cache"
    # Keep any previous local trial intact. This comparison dataset has its own database.
    os.environ.update(DATABASE_URL="sqlite:///" + (data / "demo.sqlite3").resolve().as_posix(),
                      DEMO_MODE="true", COOKIE_SECURE="false", PUBLIC_URL=url + ui_root)
    sys.path.insert(0, str(ROOT / "backend"))
    import uvicorn
    from fastapi.responses import FileResponse, RedirectResponse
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
    # A previous ZIP can have the same HTML size and timestamp, hence the same
    # static-file ETag. Start outside the old browser cache and keep query links
    # there. Serve the two small documents unconditionally, even on a reload.
    async def entry(request):
        mobile = request.url.path.endswith("/mobile.html")
        target = ui_root + ("mobile.html" if mobile else "")
        headers = {"Cache-Control": "no-store"}
        # Clear only the HTTP cache on launch, never cookies, storage or open tabs.
        # Browsers that ignore this header still follow the redirect to /app/.
        if request.url.path == refresh_path:
            headers["Clear-Site-Data"] = '"cache"'
        if request.url.path != target:
            query = "?" + request.url.query if request.url.query else ""
            return RedirectResponse(target + query, headers=headers)
        return FileResponse(dist / ("mobile.html" if mobile else "index.html"), headers=headers)

    for path in ("/", "/index.html", "/mobile.html", ui_root, ui_root + "mobile.html", refresh_path):
        app.add_route(path, entry, methods=["GET", "HEAD"], include_in_schema=False)
    app.mount("/", StaticFiles(directory=dist), name="connected")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False,
                                           log_level="warning", proxy_headers=False))
    # Bind before opening a browser or telling a test runner the server is ready.
    listener = server.config.bind_socket()
    print(f"Sendex 360 {VERSION}   {url}{ui_root}\nMobile          {url}{ui_root}mobile.html"
          f"\nRefresh cache   {url}{refresh_path}", flush=True)
    if stdin:
        def stop_on_eof():
            sys.stdin.buffer.read()
            server.should_exit = True
        threading.Thread(target=stop_on_eof, daemon=True).start()
    if open_browser:
        def launch():
            import time
            import urllib.request
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for _ in range(40):
                try:
                    with opener.open(url + "/api/health", timeout=.5) as response:
                        if response.status == 200:
                            webbrowser.open(url + refresh_path)
                            return
                except OSError:
                    time.sleep(.3)
        threading.Thread(target=launch, daemon=True).start()
    with listener:
        if stdin and sys.platform == "win32":
            # Edge can reset a socket as a page closes. On Windows the proactor
            # may then skip server detach and leave the test runner waiting forever.
            import asyncio
            with asyncio.Runner(loop_factory=asyncio.SelectorEventLoop) as runner:
                runner.run(server.serve(sockets=[listener]))
        else:
            server.run(sockets=[listener])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int)
    parser.add_argument("--stdin", action="store_true", help="Stop a test server on stdin EOF")
    parser.add_argument("--temporary", action="store_true")
    parser.add_argument("--open", action="store_true", help="Open the app and refresh this site's browser cache")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.port is None:
        args.port = 18019
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", args.port))
            except OSError:
                probe.bind(("127.0.0.1", 0))
                args.port = probe.getsockname()[1]
    if args.temporary or args.check:
        os.environ["SENDEX_MAIL_SIMULATE"] = "1"
        with tempfile.TemporaryDirectory(prefix="sendex-test-", ignore_cleanup_errors=True) as tmp:
            serve(Path(tmp), args.port, args.open, args.check, args.stdin)
    else:
        serve(Path.home() / ".sendex360" / VERSION, args.port, args.open)
