"""OA back-channel exchange. A browser can redeem a ticket once, never choose its owner."""
import hashlib
import logging
import secrets
import time
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.config import settings
from app.core.db import Base
from app.core.models import EmployeeProfile, User
from app.platform import oa_login

TTL = 60
LOGIN_ROUTE = "/api/auth/sso/token/login"


class RedactTicketAccessLog(logging.Filter):
    def filter(self, record):
        # Uvicorn access log receives (client, method, path_with_query, version, status).
        # Preserve status/path, remove the entire query at the sensitive callback.
        if isinstance(record.args, tuple) and len(record.args) == 5:
            path = record.args[2]
            if isinstance(path, str) and path.split("?", 1)[0].rstrip("/").endswith(LOGIN_ROUTE):
                args = list(record.args)
                args[2] = path.split("?", 1)[0]
                record.args = tuple(args)
        return True


def protect_access_logs():
    logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, RedactTicketAccessLog) for f in logger.filters):
        logger.addFilter(RedactTicketAccessLog())


class Ticket(Base):
    __tablename__ = "oa_login_tickets"
    fingerprint: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str]
    employee_no: Mapped[str]
    destination: Mapped[str]
    expires: Mapped[int] = mapped_column(index=True)


class Exchange(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    employee_no: str
    device: Literal["pc", "mobile"] = "pc"
    page: str = Field(default="", max_length=32)
    id: str = Field(default="", max_length=64)
    project: str = Field(default="", max_length=64)


async def read_exchange(request: Request, cfg):
    if not cfg.oa_token_enabled or not oa_login.ready(cfg):
        raise HTTPException(503, "未启用 OA 换票")
    auth = request.headers.getlist("authorization")
    if (request.url.scheme != "https" or "origin" in request.headers or len(auth) != 1
            or not secrets.compare_digest(auth[0].encode(), ("Bearer " + cfg.oa_token_secret).encode())):
        raise HTTPException(401, "OA 服务认证失败")
    if request.url.query or request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        raise HTTPException(400, "请使用 JSON 请求体")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 4096:
            raise HTTPException(413, "请求过长")
        data.extend(chunk)
    try:
        fields = Exchange.model_validate_json(data)
    except ValidationError:
        raise HTTPException(400, "换票参数无效") from None
    if not oa_login.valid_employee(fields.employee_no):
        raise HTTPException(400, "工号格式无效")
    return fields


def active_employee(number):
    query = select(User).join(EmployeeProfile, EmployeeProfile.user_id == User.id).where(
        EmployeeProfile.employee_no == number, User.active.is_(True))
    if settings.dual:
        from app.platform.accounts import oa_participants
        query = query.where(User.id.in_(oa_participants())).with_for_update(of=User)
    return query


def fingerprint(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def issue(db, number, destination):
    user = db.scalar(active_employee(number))
    if not user:
        raise HTTPException(403, "未匹配到在职工号")
    now = int(time.time())
    db.execute(delete(Ticket).where(Ticket.expires <= now))
    raw = secrets.token_urlsafe(32)
    db.add(Ticket(fingerprint=fingerprint(raw), user_id=user.id, employee_no=number,
                  destination=destination, expires=now + TTL))
    db.commit()
    return raw


def redeem(db, raw):
    # The delete and the new session are committed together. Only one worker can win.
    row = db.execute(delete(Ticket).where(Ticket.fingerprint == fingerprint(raw)).returning(
        Ticket.user_id, Ticket.employee_no, Ticket.destination, Ticket.expires)).one_or_none()
    if not row:
        return None
    if row.expires > time.time():
        user = db.scalar(active_employee(row.employee_no).where(User.id == row.user_id))
        if user:
            return user, row.destination
    # Burn the ticket even if this account is later reactivated.
    db.commit()
    return None
