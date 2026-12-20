import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import database, timestamp
from app.platform.directory import identity, prototype_directory
from app.core.models import Login, Report, User
from app.core.common import get_or_404, require_project_staff

router = APIRouter(prefix="/auth", tags=["identity"])
COOKIE = "assessment_session"

def sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()

def current_user(request: Request, db: Session = Depends(database)) -> User:
    token = request.cookies.get(COOKIE)
    login = db.get(Login, sha(token)) if token else None
    user = db.get(User, login.user_id) if login and login.expires_at > timestamp() else None
    if user is None or not user.active:
        raise HTTPException(401, "请登录")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        expected = urlsplit(settings.public_url).netloc
        if origin and urlsplit(origin).netloc not in {request.url.netloc, expected}:
            raise HTTPException(403, "请求来源不匹配")
    return user

def staff(request: Request, user: User = Depends(current_user), db: Session = Depends(database)) -> User:
    if user.role not in {"hr", "admin"}:
        raise HTTPException(403, "需要测评管理员权限")
    # Do this before reading a cached idempotency response, even on retries.
    project = request.path_params.get("project")
    if "report" in request.path_params:
        project = get_or_404(db, Report, request.path_params["report"]).project_id
    if project is not None:
        require_project_staff(db, user, project)
    return user


def initiator(user: User = Depends(staff)) -> User:
    if user.role != "hr":
        raise HTTPException(403, "仅测评管理员可以发起测评")
    return user

def admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "需要超级管理员权限")
    return user

def public_user(user: User) -> dict:
    return {key: getattr(user, key) for key in ("id", "name", "department", "role", "manager_id", "active")}

def open_session(response: Response, db: Session, user: User):
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(hours=8)).isoformat(timespec="seconds")
    db.add(Login(token_hash=sha(token), user_id=user.id, expires_at=expires))
    db.commit()
    response.set_cookie(COOKIE, token, httponly=True, secure=settings.secure_cookie, samesite="lax", max_age=28800)

@router.get("/capabilities")
def capabilities():
    return {"demo": settings.demo, "sso": bool(settings.sso_issuer and settings.sso_client_id)}

@router.get("/demo-users")
def demo_users(db: Session = Depends(database)):
    if not settings.demo:
        raise HTTPException(404)
    users = list(db.scalars(select(User).where(User.active.is_(True)).order_by(User.id)))
    if prototype_directory(db):
        from app.demo.prototype import snapshot
        data = snapshot()
        order = {uid: i for i, uid in enumerate(data["accounts"])}
        # Retain accounts added by local testers after the initial import.
        others = {u["id"] for u in data["people"]} - order.keys()
        users = sorted((u for u in users if u.id not in others), key=lambda u: order.get(u.id, len(order)))
    return [public_user(user) for user in users]

@router.post("/demo/{user_id}")
def demo_login(user_id: str, response: Response, db: Session = Depends(database)):
    if not settings.demo:
        raise HTTPException(404)
    user = db.get(User, user_id)
    if user is None or not user.active:
        raise HTTPException(404, "演示用户不存在")
    open_session(response, db, user)
    return public_user(user)

@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(database)):
    return {**public_user(user), **identity(db, user)}

@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(database), user: User = Depends(current_user)):
    login = db.get(Login, sha(request.cookies[COOKIE]))
    if login:
        db.delete(login)
        db.commit()
    response.delete_cookie(COOKIE)
    return {"ok": True}

def discovery(client: httpx.Client):
    if not settings.sso_issuer.startswith("https://") or not settings.sso_client_id:
        raise HTTPException(503, "泛微 OIDC 尚未配置")
    response = client.get(f"{settings.sso_issuer}/.well-known/openid-configuration")
    response.raise_for_status()
    metadata = response.json()
    keys = ("authorization_endpoint", "token_endpoint", "userinfo_endpoint")
    if metadata.get("issuer") != settings.sso_issuer or not all(str(metadata.get(k, "")).startswith("https://") for k in keys):
        raise HTTPException(502, "OIDC 元数据不符合配置")
    return metadata

def notice_query(page: str, item: str, project: str = "") -> str:
    """Only round-trip known internal destinations. Each API still checks access."""
    if page in {"survey", "my-report"}:
        return urlencode({"page": page, "id": item}) if re.fullmatch(r"[0-9a-f]{32}", item) else ""
    if page == "scores":
        if not re.fullmatch(r"[0-9a-f]{32}", item) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", project):
            return ""
        return urlencode({"page": page, "id": item, "project": project})
    if page not in {"todo", "rel-hr"} or not 1 <= len(item) <= 64:
        return ""
    params = {"page": page, "id": item}
    if project:
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", project):
            return ""
        params["project"] = project
    elif page == "rel-hr":
        return ""
    return urlencode(params)


@router.get("/sso/start")
def start_sso(page: str = "", id: str = "", project: str = ""):
    state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
    from base64 import urlsafe_b64encode
    challenge = urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    try:
        with httpx.Client(timeout=10) as client:
            endpoint = discovery(client)["authorization_endpoint"]
    except (ValueError, httpx.HTTPError):
        raise HTTPException(502, "无法读取泛微 OIDC 配置")
    query = urlencode({"client_id": settings.sso_client_id, "response_type": "code",
        "redirect_uri": f"{settings.public_url}/api/auth/sso/callback", "scope": "openid profile",
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})
    response = RedirectResponse(f"{endpoint}{'&' if '?' in endpoint else '?'}{query}")
    target = notice_query(page, id, project)
    response.set_cookie("assessment_sso", f"{state}.{verifier}.{target}", httponly=True, secure=settings.secure_cookie, samesite="lax", max_age=300)
    return response

@router.get("/sso/callback")
def finish_sso(request: Request, code: str, state: str, db: Session = Depends(database)):
    flow = request.cookies.get("assessment_sso", "").split(".", 2)
    if len(flow) != 3 or not secrets.compare_digest(flow[0], state):
        raise HTTPException(400, "SSO 状态已失效")
    try:
        with httpx.Client(timeout=12) as client:
            metadata = discovery(client)
            response = client.post(metadata["token_endpoint"], data={
                "grant_type": "authorization_code", "code": code,
                "client_id": settings.sso_client_id, "client_secret": settings.sso_client_secret,
                "redirect_uri": f"{settings.public_url}/api/auth/sso/callback", "code_verifier": flow[1]})
            response.raise_for_status()
            token = response.json()["access_token"]
            identity = client.get(metadata["userinfo_endpoint"], headers={"Authorization": f"Bearer {token}"})
            identity.raise_for_status()
            user_id = str(identity.json()[settings.sso_identity_claim])
    except (ValueError, KeyError, httpx.HTTPError):
        raise HTTPException(502, "泛微身份验证未完成")
    user = db.get(User, user_id)
    if user is None or not user.active:
        raise HTTPException(403, "账号尚未映射到平台人员")
    params = parse_qs(flow[2])
    target = notice_query(params.get("page", [""])[0], params.get("id", [""])[0],
                          params.get("project", [""])[0])
    location = "/?" + target if target else "/"
    response = RedirectResponse(location)
    open_session(response, db, user)
    response.delete_cookie("assessment_sso")
    return response
