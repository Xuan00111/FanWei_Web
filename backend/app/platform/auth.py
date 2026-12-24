import hashlib
from base64 import urlsafe_b64encode
import re
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from app.platform import oa_login, oa_token
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import database, timestamp
from app.platform.directory import identity, prototype_directory
from app.core.models import Login, Report, User
from app.core.common import get_or_404, require_project_staff

router = APIRouter(prefix="/auth", tags=["identity"])
COOKIE = "sendex_internal_session" if settings.internal else "assessment_session"

def sha(value: str) -> str:
    prefix = "oa-jwt:" if settings.oa_jwt_enabled else ""
    if settings.oa_token_enabled and not settings.internal:
        prefix = "oa-token:"
    return hashlib.sha256((prefix + value).encode()).hexdigest()

def current_user(request: Request, db: Session = Depends(database)) -> User:
    token = request.cookies.get(COOKIE)
    login = db.get(Login, sha(token)) if token else None
    user = db.get(User, login.user_id) if login and login.expires_at > timestamp() else None
    if user is None or not user.active:
        raise HTTPException(401, "请登录")
    if settings.internal:
        from app.platform.accounts import usable, oa_participants
        if not usable(db, user.id) and not (settings.dual and db.scalar(
                oa_participants().where(User.id == user.id))):
            raise HTTPException(401, "请重新登录")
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
    if settings.internal:
        return {"demo": False, "sso": False, "internal": True,
                **({"oa_push": settings.oa_e9_enabled} if settings.dual else {})}
    return {"demo": settings.demo, "sso": oa_login.ready(settings)}

@router.get("/demo-users")
def demo_users(db: Session = Depends(database)):
    if settings.internal or not settings.demo:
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
    if settings.internal or not settings.demo:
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
    keys = ("authorization_endpoint", "token_endpoint", "userinfo_endpoint", "jwks_uri")
    if (not isinstance(metadata, dict) or metadata.get("issuer") != settings.sso_issuer or
            not all(isinstance(metadata.get(k), str) and metadata[k].startswith("https://")
                    and urlsplit(metadata[k]).hostname for k in keys)):
        raise HTTPException(502, "OIDC 元数据不符合配置")
    return metadata

def notice_query(page: str, item: str, project: str = "") -> str:
    """Only round-trip known internal destinations. Each API still checks access."""
    if page == "tasks":
        return "page=tasks"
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


def close_previous(request, db):
    value = request.cookies.get(COOKIE)
    login = db.get(Login, sha(value)) if value else None
    if login:
        db.delete(login)
        db.commit()


def sign_in_error(status, message):
    # Use local messages only. Never display provider data, codes or callback parameters.
    response = HTMLResponse(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>登录提示 · 360 人才测评系统</title>'
        '<main style="max-width:32rem;margin:12vh auto;padding:1.5rem;font:1rem/1.7 sans-serif;color:#203d57">'
        '<h1>未完成登录</h1><p>' + message + '</p>'
        '<a href="/api/auth/sso/start">重新登录</a>　<a href="/">返回首页</a></main></html>',
        status_code=status, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    response.delete_cookie(COOKIE)
    response.delete_cookie("assessment_sso")
    return response


def required_text(data, field):
    value = data.get(field) if isinstance(data, dict) else None
    if not isinstance(value, str) or not value.strip():
        raise ValueError(field)
    return value


def verified_subject(client, metadata, tokens, nonce, access_token):
    raw = required_text(tokens, "id_token")
    header = jwt.get_unverified_header(raw)
    if header.get("alg") != "RS256":
        raise ValueError("alg")
    keys = client.get(metadata["jwks_uri"])
    keys.raise_for_status()
    keyset = keys.json()
    if not isinstance(keyset, dict) or not isinstance(keyset.get("keys"), list):
        raise ValueError("jwks")
    matches = [k for k in keyset["keys"] if isinstance(k, dict) and k.get("kty") == "RSA"
               and k.get("use", "sig") == "sig" and k.get("alg", "RS256") == "RS256"
               and ("kid" not in header or k.get("kid") == header["kid"])]
    if len(matches) != 1:
        raise ValueError("kid")
    key = jwt.PyJWK.from_dict(matches[0], algorithm="RS256")
    claims = jwt.decode(raw, key=key, algorithms=["RS256"], issuer=settings.sso_issuer,
                        audience=settings.sso_client_id,
                        options={"require": ["iss", "aud", "sub", "exp", "iat", "nonce"]})
    audience = claims["aud"]
    multiple = isinstance(audience, list) and len(audience) > 1
    if ("azp" in claims or multiple) and claims.get("azp") != settings.sso_client_id:
        raise ValueError("azp")
    if not secrets.compare_digest(required_text(claims, "nonce").encode(), nonce.encode()):
        raise ValueError("nonce")
    if "at_hash" in claims:
        digest = hashlib.sha256(access_token.encode("ascii")).digest()[:16]
        if not secrets.compare_digest(urlsafe_b64encode(digest).rstrip(b"=").decode(), required_text(claims, "at_hash")):
            raise ValueError("at_hash")
    return required_text(claims, "sub")


def finish_employee_login(request, db, user, destination):
    previous = db.get(Login, sha(request.cookies[COOKIE])) if request.cookies.get(COOKIE) else None
    if previous:
        db.delete(previous)
    response = RedirectResponse(destination, status_code=303,
                                headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    open_session(response, db, user)
    return response


async def exchange_fields(request: Request):
    return await oa_token.read_exchange(request, settings)


@router.post("/sso/token")
def issue_login_token(fields: oa_token.Exchange = Depends(exchange_fields), db: Session = Depends(database)):
    query = notice_query(fields.page, fields.id, fields.project)
    if (fields.page or fields.id or fields.project) and not query:
        raise HTTPException(400, "请核对站内目标")
    path = "/mobile.html" if fields.device == "mobile" else "/"
    raw = oa_token.issue(db, fields.employee_no, path + ("?" + query if query else ""))
    return JSONResponse({"token": raw, "expires_in": oa_token.TTL,
                         "login_url": settings.public_url + "/api/auth/sso/token/login"},
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


def complete_token_login(request, db, raw):
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", raw):
        return sign_in_error(400, "登录请求格式无效，请从 OA 重新进入。")
    result = oa_token.redeem(db, raw)
    if not result:
        return sign_in_error(401, "登录凭证无效、已使用或已过期，请从 OA 重新进入。")
    # Redirect only to the stored, validated local path. Do not copy token into
    # Location, cookies, logs or subsequent page URLs.
    return finish_employee_login(request, db, *result)


@router.get("/sso/token/login")
def redeem_login_link(request: Request, db: Session = Depends(database)):
    if not settings.oa_token_enabled or not oa_login.ready(settings):
        return sign_in_error(503, "企业登录暂未启用，请联系管理员。")
    if request.url.scheme != "https":
        return sign_in_error(403, "请通过 HTTPS 从 OA 入口登录。")
    # Direct address-bar navigation carries no Origin header; when supplied,
    # accept only the trusted OA origin. A referrer's query is never used.
    trusted = oa_login.origin(settings.oa_entry)
    origin_headers = request.headers.getlist("origin")
    try:
        referers = request.headers.getlist("referer")
        if (origin_headers and origin_headers != [trusted]) or (
                referers and (len(referers) != 1 or oa_login.origin(referers[0]) != trusted)):
            return sign_in_error(403, "请从 OA 入口登录。")
    except ValueError:
        return sign_in_error(403, "请从 OA 入口登录。")
    # Don't consume tickets because a browser prefetches/previews a link.
    purpose = " ".join(request.headers.getlist("purpose") + request.headers.getlist("sec-purpose")).lower()
    if ("prefetch" in purpose or "prerender" in purpose or
            request.headers.get("sec-fetch-mode") not in (None, "navigate")):
        return Response(status_code=403, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    fields = request.query_params.multi_items()
    if len(fields) != 1 or fields[0][0] != "token":
        return sign_in_error(400, "登录请求格式无效，请从 OA 重新进入。")
    return complete_token_login(request, db, fields[0][1])


@router.post("/sso/token/login")
def redeem_login_token(request: Request, form: dict = Depends(oa_login.ticket_form), db: Session = Depends(database)):
    if not settings.oa_token_enabled or not oa_login.ready(settings):
        return sign_in_error(503, "企业登录暂未启用，请联系管理员。")
    if request.url.scheme != "https" or request.headers.getlist("origin") != [oa_login.origin(settings.oa_entry)]:
        raise HTTPException(403, "请从 OA 入口登录")
    if set(form) != {"token"}:
        return sign_in_error(400, "登录请求格式无效，请从 OA 重新进入。")
    return complete_token_login(request, db, form["token"])


@router.post("/sso/jwt")
def employee_login(request: Request, form: dict = Depends(oa_login.ticket_form), db: Session = Depends(database)):
    if not settings.oa_jwt_enabled or not oa_login.ready(settings):
        return sign_in_error(503, "企业登录暂未启用，请联系管理员。")
    try:
        number, ticket = oa_login.verify(settings, form, request.headers.get("origin"))
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError, KeyError, OSError):
        return sign_in_error(401, "登录凭证无效或已过期，请从 OA 重新进入。")
    try:
        user = oa_login.consume(db, number, ticket)
        if not user:
            return sign_in_error(403, "未匹配到在职工号，请联系管理员核对花名册。")
        target = notice_query(form.get("page", ""), form.get("id", ""), form.get("project", ""))
        mobile = form.get("device") == "mobile" or form.get("SOURCEAPPTYPE") in {"2", "3", "4"}
        path = "/mobile.html" if mobile else "/"
        return finish_employee_login(request, db, user, path + ("?" + target if target else ""))
    except IntegrityError:
        db.rollback()
        return sign_in_error(409, "登录凭证已使用，请从 OA 重新进入。")


@router.get("/sso/start")
def start_sso(request: Request, page: str = "", id: str = "", project: str = "", device: str = "",
              db: Session = Depends(database)):
    if settings.internal:
        raise HTTPException(404)
    close_previous(request, db)
    if settings.oa_employee_login:
        if not oa_login.ready(settings):
            return sign_in_error(503, "企业登录配置不完整，请联系管理员。")
        url = oa_login.entry_link(settings, notice_query(page, id, project), device == "mobile")
        return RedirectResponse(url, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    state, verifier, nonce = (secrets.token_urlsafe(32) for _ in range(3))
    challenge = urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    try:
        with httpx.Client(timeout=10) as client:
            endpoint = discovery(client)["authorization_endpoint"]
    except HTTPException as exc:
        return sign_in_error(exc.status_code, "登录服务配置暂不可用，请联系平台管理员。")
    except (ValueError, httpx.HTTPError):
        return sign_in_error(502, "无法连接登录服务，请稍后重试。")
    query = urlencode({"client_id": settings.sso_client_id, "response_type": "code",
        "redirect_uri": f"{settings.public_url}/api/auth/sso/callback", "scope": "openid profile",
        "state": state, "nonce": nonce, "code_challenge": challenge, "code_challenge_method": "S256"})
    response = RedirectResponse(f"{endpoint}{'&' if '?' in endpoint else '?'}{query}", headers={"Cache-Control": "no-store"})
    target = notice_query(page, id, project)
    response.delete_cookie(COOKIE)
    response.set_cookie("assessment_sso", f"{state}.{verifier}.{nonce}.{target}", httponly=True,
                        secure=settings.secure_cookie, samesite="lax", max_age=300)
    return response


@router.get("/sso/callback")
def finish_sso(request: Request, code: str = "", state: str = "", error: str = "", db: Session = Depends(database)):
    if settings.internal:
        raise HTTPException(404)
    close_previous(request, db)
    if settings.oa_employee_login:
        return sign_in_error(400, "登录方式已变更，请从 OA 重新进入。")
    flow = request.cookies.get("assessment_sso", "").split(".", 3)
    if len(flow) != 4 or not state or not secrets.compare_digest(flow[0].encode(), state.encode()):
        return sign_in_error(400, "本次登录已失效，请重新登录。")
    if error or not code:
        return sign_in_error(400, "已取消登录或未获授权，请重新登录。")
    try:
        with httpx.Client(timeout=12) as client:
            metadata = discovery(client)
            response = client.post(metadata["token_endpoint"], data={
                "grant_type": "authorization_code", "code": code,
                "client_id": settings.sso_client_id, "client_secret": settings.sso_client_secret,
                "redirect_uri": f"{settings.public_url}/api/auth/sso/callback", "code_verifier": flow[1]})
            response.raise_for_status()
            tokens = response.json()
            token = required_text(tokens, "access_token")
            subject = verified_subject(client, metadata, tokens, flow[2], token)
            identity = client.get(metadata["userinfo_endpoint"], headers={"Authorization": f"Bearer {token}"})
            identity.raise_for_status()
            profile = identity.json()
            if required_text(profile, "sub") != subject:
                raise ValueError("sub")
            user_id = required_text(profile, settings.sso_identity_claim)
    except (ValueError, KeyError, TypeError, OverflowError, jwt.PyJWTError, httpx.HTTPError, HTTPException):
        return sign_in_error(502, "身份验证未通过，请重试。若仍无法登录，请联系平台管理员。")
    user = db.get(User, user_id)
    if user is None or not user.active:
        return sign_in_error(403, "此账号尚未关联在职人员，请联系平台管理员核对。")
    params = parse_qs(flow[3])
    target = notice_query(params.get("page", [""])[0], params.get("id", [""])[0],
                          params.get("project", [""])[0])
    location = "/?" + target if target else "/"
    response = RedirectResponse(location, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    open_session(response, db, user)
    response.delete_cookie("assessment_sso")
    return response
