"""Loopback only: a short-lived HTTPS site and a separate localhost OA origin, no live configuration."""
import html
import ipaddress
import json
import os
from pathlib import Path
import secrets
import ssl
import httpx
import sys
import tempfile
import threading
from datetime import datetime, timezone, timedelta
from urllib.parse import urlencode

import jwt
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

ROOT = Path(__file__).resolve().parents[3]


def run(folder):
    now = datetime.now(timezone.utc)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "localhost")])
    cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=1)).not_valid_after(now + timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost"),
                            x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]), critical=False)
            .sign(key, hashes.SHA256()))
    crt, private = folder / "server.crt", folder / "server.key"
    crt.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    private.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                          serialization.NoEncryption()))
    config = uvicorn.Config("app.main:app", host="127.0.0.1", port=0, access_log=False, log_level="error",
                            ssl_certfile=str(crt), ssl_keyfile=str(private), proxy_headers=False)
    listener = config.bind_socket()
    port = listener.getsockname()[1]
    app_url = f"https://127.0.0.1:{port}"
    for name in list(os.environ):
        if name.startswith(("DATABASE_", "OA_", "AI_", "SSO_", "BOOTSTRAP_", "MAIL_", "SMTP_")):
            del os.environ[name]
    get_exchange = "--token-get" in sys.argv
    exchange = "--token" in sys.argv or get_exchange
    os.environ.update(DATABASE_URL="sqlite:///" + (folder / "test.sqlite3").as_posix(), DEMO_MODE="false",
                      COOKIE_SECURE="true", PUBLIC_URL=app_url, OA_JWT_ENABLED=str(not exchange),
                      OA_TOKEN_ENABLED=str(exchange), OA_TOKEN_SECRET=secrets.token_urlsafe(32),
                      OA_ENTRY_URL=f"https://localhost:{port}/launch", OA_JWT_KEY=secrets.token_hex(32),
                      OA_OP_CODE="test", OA_OP_COCODE="org")
    sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/tests")]
    from app.main import app
    from app.core.db import Base, SessionLocal, engine
    from app.core.config import settings
    from app.core.models import EmployeeProfile, Task
    from app.platform import e9
    from workflow_fixture import seed
    Base.metadata.create_all(engine)
    with SessionLocal.begin() as db:
        seed(db)
        db.add(EmployeeProfile(user_id="rater-demo", employee_no="0007"))
        item = db.scalar(select(Task.id).where(Task.status == "pending"))

    @app.get("/launch")
    def launch(request: Request):
        claims = dict(OP_CODE="test", OP_COCODE="org", USER_ID="0007", VERI_TYPE="5", jti=secrets.token_hex(12),
                      STARTTIME=datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S"),
                      EXPIRETIMEBYMINUTES=1)
        params = {k:request.query_params.get(k,"") for k in ("page","id","project","device")}
        endpoint = "jwt"
        if exchange:
            with httpx.Client(verify=ssl.create_default_context(cafile=str(crt)), trust_env=False) as client:
                response = client.post(app_url + "/api/auth/sso/token",
                                       headers={"Authorization": "Bearer " + settings.oa_token_secret},
                                       json={"employee_no": "0007", **params})
                response.raise_for_status()
            endpoint = "token/login"
            if response.json()["login_url"] != app_url + "/api/auth/sso/" + endpoint:
                raise ValueError("unexpected destination")
            params = {"token": response.json()["token"]}
            if get_exchange:
                return RedirectResponse(response.json()["login_url"]+"?"+urlencode(params), status_code=303,
                                        headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer"})
        else:
            params["JWT_OBJ"] = jwt.encode(claims, settings.oa_jwt_key, algorithm="HS256")
        inputs = "".join(f'<input type="hidden" name="{k}" value="{html.escape(v)}">' for k,v in params.items())
        return HTMLResponse(f'<form action="{app_url}/api/auth/sso/{endpoint}" method="post">{inputs}</form>'
                            '<script>document.forms[0].submit()</script>', headers={"Cache-Control":"no-store"})

    app.mount("/", StaticFiles(directory=ROOT / "frontend/dist", html=True))
    server = uvicorn.Server(config)
    def stop():
        sys.stdin.buffer.read()
        server.should_exit = True
    threading.Thread(target=stop, daemon=True).start()
    fields = e9.message(settings,"task_create","0007",{"task_id":item})
    print(json.dumps(dict(root=app_url, pc=fields["linkUrl"], mobile=fields["linkMobileUrl"])),flush=True)
    try:
        with listener:
            server.run(sockets=[listener])
    finally:
        engine.dispose()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        run(Path(tmp))
