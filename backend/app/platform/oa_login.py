"""Inbound employee-number SSO. No token, personal profile or destination in logs."""
import hashlib
import re
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlsplit

import jwt
from fastapi import HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import EmployeeProfile, User


class UsedTicket(Base):
    __tablename__ = "oa_used_tickets"
    fingerprint: Mapped[str] = mapped_column(primary_key=True)
    expires: Mapped[int] = mapped_column(index=True)


def origin(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username is not None or parts.fragment:
        raise ValueError("OA origin")
    return "https://" + parts.netloc


def ready(cfg):
    if not cfg.oa_employee_login:
        return bool(cfg.sso_issuer and cfg.sso_client_id)
    try:
        origin(cfg.oa_entry)
        if cfg.oa_token_enabled:
            if (cfg.oa_jwt_enabled or not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", cfg.oa_token_secret)
                    or cfg.oa_token_secret in (cfg.oa_jwt_key, cfg.oa_token, cfg.oa_e9_secret, cfg.sso_client_secret)):
                return False
        elif len(cfg.oa_jwt_key.encode()) < 32 or not (cfg.oa_app_code and cfg.oa_company_code):
            return False
        return (not cfg.demo and cfg.secure_cookie and origin(cfg.public_url) == cfg.public_url
                and not any(k.lower() in {"page", "id", "project", "device", "jwt_obj", "token"}
                            for k, _ in parse_qsl(urlsplit(cfg.oa_entry).query, keep_blank_values=True)))
    except ValueError:
        return False


def entry_link(cfg, target, mobile):
    # The OA launcher authenticates the browser and echoes only these routing fields.
    if not ready(cfg):
        raise ValueError("OA entry not configured")
    base = cfg.oa_entry
    return base + ("&" if "?" in base else "?") + "device=" + ("mobile" if mobile else "pc") + (
        "&" + target if target else "")


async def ticket_form(request: Request):
    # Only a browser form POST. A query string would expose tickets in URL history.
    if request.url.query or request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/x-www-form-urlencoded":
        raise HTTPException(400, "请从 OA 入口重新进入")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 16384:
            raise HTTPException(413, "登录请求过长")
        data.extend(chunk)
    try:
        fields = {}
        for name, value in parse_qsl(data.decode(), keep_blank_values=True, max_num_fields=20, errors="strict"):
            if name in fields:
                raise ValueError("duplicate")
            fields[name] = value
        return fields
    except ValueError:
        raise HTTPException(400, "登录请求格式无效") from None


def valid_employee(number):
    return isinstance(number, str) and bool(re.fullmatch(r"[A-Za-z0-9_-]{1,64}", number))


def verify(cfg, form, source):
    if source != origin(cfg.oa_entry):
        raise ValueError("origin")
    raw = form["JWT_OBJ"]
    claims = jwt.decode(raw, cfg.oa_jwt_key, algorithms=["HS256"], options={
        "require": ["OP_CODE", "OP_COCODE", "USER_ID", "VERI_TYPE", "STARTTIME", "EXPIRETIMEBYMINUTES"]
    })
    if (claims["OP_CODE"] != cfg.oa_app_code or claims["OP_COCODE"] != cfg.oa_company_code
            or form.get("OP_CODE", cfg.oa_app_code) != cfg.oa_app_code
            or str(claims["VERI_TYPE"]) != "5"):
        raise ValueError("scope")
    employee = claims["USER_ID"]
    if not valid_employee(employee):
        raise ValueError("employee")
    start = datetime.strptime(claims["STARTTIME"], "%Y-%m-%d %H:%M:%S").replace(
        tzinfo=timezone(timedelta(hours=8))).timestamp()
    minutes = str(claims["EXPIRETIMEBYMINUTES"])
    if minutes not in {"1", "2", "3", "4", "5"}:
        raise ValueError("duration")
    expiry = int(start) + 60 * int(minutes)
    now = time.time()
    if start > now + 30 or expiry <= now:
        raise ValueError("expired")
    # Fingerprint the signed input, not a possibly re-encoded signature.
    identity = "jti:" + claims["jti"] if claims.get("jti") else raw.rsplit(".", 1)[0]
    return employee, UsedTicket(fingerprint=hashlib.sha256(identity.encode()).hexdigest(), expires=expiry)


def consume(db, employee, ticket):
    user = db.scalar(select(User).join(EmployeeProfile, User.id == EmployeeProfile.user_id).where(
        User.active.is_(True), EmployeeProfile.employee_no == employee))
    if user:
        db.execute(delete(UsedTicket).where(UsedTicket.expires <= int(time.time())))
        db.add(ticket)
        # Unique constraint and session creation share a transaction, including across workers.
        db.flush()
    return user
