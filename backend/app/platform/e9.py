"""Fanwei E9 HTTP notifications only. Registration is an operator action, never a scheduler job."""
import base64
import json
import logging
import re
from urllib.parse import urlsplit

import httpx
from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from sqlalchemy import select

from app.core.models import EmployeeProfile, User
from app.platform import oa_login
from app.platform.auth import notice_query

logger = logging.getLogger(__name__)

FORM_CONTENT_TYPE = "application/x-www-form-urlencoded; charset=utf-8"
ACCEPTED_RECEIPTS = {"boolean", "status", "v3"}

EVENTS = {
    "task_create": ("测评邀请", "survey", "task_id"),
    "task_reminder": ("测评作答提醒", "survey", "task_id"),
    "relation_assignment": ("请指定评价人", "todo", "subject_id"),
    "relation_exemption_review": ("评价关系待审核", "rel-hr", "subject_id"),
    "anomaly_review": ("异常答卷待复核", "scores", "task_id"),
    "report_release": ("测评报告已开放", "my-report", "report_id"),
}


class PushError(ValueError):
    """Only fixed local messages may appear in delivery diagnostics."""


def parse_public_key(encoded):
    try:
        key = serialization.load_der_public_key(base64.b64decode(encoded, validate=True))
        if isinstance(key, rsa.RSAPublicKey) and key.key_size >= 2048:
            return key
    except (ValueError, TypeError, UnsupportedAlgorithm):
        pass
    raise PushError("请核对 OA 应用公钥（需 RSA 2048 位及以上）")


def public_key(cfg):
    return parse_public_key(cfg.oa_e9_public_key)


def unique_fields(pairs):
    # Never silently pick the last of two conflicting status or code fields.
    body = dict(pairs)
    if len(body) != len(pairs):
        raise ValueError("duplicate E9 response field")
    return body


def accepted_auth(body):
    # V3 uses both status and code; code=0 alone can accompany status=false.
    return (isinstance(body, dict) and body.get("status") is True
            and type(body.get("code")) in (int, str) and body["code"] in (0, "0"))


def message_receipt(text):
    """An E9 acknowledgement confirms acceptance, not delivery to a user."""
    # Some installations label the JSON response as text/plain.
    try:
        value = json.loads(text, object_pairs_hook=unique_fields)
    except (ValueError, RecursionError):
        return "unknown"
    if type(value) is bool:
        return "boolean" if value else "rejected"
    if not isinstance(value, dict) or type(value.get("status")) is not bool:
        return "unknown"
    if not value["status"]:
        return "rejected"
    if len(value) == 1:
        return "status"
    # The V3 envelope must not mask a separate business error or a failed result.
    if (accepted_auth(value) and value.keys() <= {"status", "code", "msg", "msgShowType"}
            and isinstance(value.get("msg", ""), str)
            and value.get("msg", "").strip().lower() in ("", "ok", "success", "成功")
            and value.get("msgShowType", "none") in ("none", "")):
        return "v3"
    return "unknown"


def ready(cfg):
    if not cfg.oa_e9_enabled:
        return bool(cfg.oa_delivery_url)
    try:
        return bool(not cfg.demo and cfg.oa_e9_app and cfg.oa_e9_secret and cfg.oa_e9_source
                    and cfg.oa_employee_login and oa_login.ready(cfg) and public_key(cfg)
                    and oa_login.origin(cfg.oa_e9_url) and not urlsplit(cfg.oa_e9_url).query)
    except ValueError:
        return False


def recipient_code(db, uid):
    number = db.scalar(select(EmployeeProfile.employee_no).join(User, User.id == EmployeeProfile.user_id)
                       .where(User.id == uid, User.active.is_(True)))
    if not oa_login.valid_employee(number):
        raise PushError("未匹配到在职收件人工号")
    return number


def message(cfg, kind, number, payload):
    title, page, field = EVENTS[kind]
    if kind == "task_reminder" and payload.get("overdue"):
        page = "tasks"
    target = notice_query(page, payload.get(field) or "", payload.get("project_id") or "")
    if not target:
        raise PushError("通知目标不完整，请核对任务")
    # Rebuild links from trusted task fields. Never reuse a caller-supplied URL or session.
    return {"code": cfg.oa_e9_source, "workCodeList": number,
            "title": payload.get("title") or "360 测评 · " + title,
            "context": payload.get("message") or title + "，请点击查看。",
            "linkUrl": oa_login.entry_link(cfg, target, False),
            "linkMobileUrl": oa_login.entry_link(cfg, target, True)}


def send(cfg, kind, number, payload):
    if not ready(cfg):
        raise PushError("OA 登录或消息配置不完整")
    fields = message(cfg, kind, number, payload)
    # E9 example contract: pre-registered SPK (base64 DER), encrypted secrit, short-lived token.
    try:
        cipher = public_key(cfg).encrypt(cfg.oa_e9_secret.encode(), padding.PKCS1v15())
        headers = {"appid": cfg.oa_e9_app, "secret": base64.b64encode(cipher).decode("ascii"),
                   "time": "1800", "Content-Type": FORM_CONTENT_TYPE}
        base = cfg.oa_e9_url + "/api/ec/dev/"
        with httpx.Client(timeout=6, follow_redirects=False, trust_env=False) as client:
            result = client.post(base + "auth/applytoken", headers=headers)
            logger.info("E9 applytoken HTTP %s", result.status_code)
            result.raise_for_status()
            body = result.json(object_pairs_hook=unique_fields)
            token = body.get("token") if accepted_auth(body) else None
            if not isinstance(token, str) or not re.fullmatch(r"[\x21-\x7e]{1,4096}", token):
                raise PushError("OA 应用认证失败，请核对注册信息")
            try:
                reply = client.post(base + "message/sendCustomMessageSingle", data=fields,
                                    headers={"appid": cfg.oa_e9_app, "token": token, "skipsession": "1",
                                             "Content-Type": FORM_CONTENT_TYPE})
            except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
                raise
            except httpx.TransportError:
                raise PushError("OA 接收结果未知，重试前请先核对 OA 日志") from None
            receipt = message_receipt(reply.text) if reply.is_success else "http_error"
            # Never log the token, request headers, work codes, message or raw response.
            level = logging.INFO if receipt in ACCEPTED_RECEIPTS else logging.WARNING
            logger.log(level, "E9 sendCustomMessageSingle HTTP %s receipt=%s", reply.status_code, receipt)
            if reply.status_code >= 500:
                raise PushError("OA 接收结果未知，重试前请先核对 OA 日志")
            reply.raise_for_status()
            if receipt == "rejected":
                raise PushError("OA 拒绝受理，请核对消息来源、工号和泛微推送日志")
            if receipt not in ACCEPTED_RECEIPTS:
                raise PushError("无法识别 OA 回执，重试前请先核对泛微推送日志，避免重复通知")
            return "accepted"
    except PushError:
        raise
    except (ValueError, TypeError):
        raise PushError("OA 认证响应或配置无效") from None
