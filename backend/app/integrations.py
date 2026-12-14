import json
from pathlib import Path
from urllib.parse import urlencode

import httpx

from .config import settings
from .schemas import ReportText, RosterItem

def oa_headers() -> dict:
    return {"Authorization": f"Bearer {settings.oa_token}"} if settings.oa_token else {}

def fetch_roster() -> list[RosterItem]:
    if not settings.oa_roster_url:
        raise ValueError("组织同步接口未配置")
    response = httpx.get(settings.oa_roster_url, headers=oa_headers(), timeout=20)
    response.raise_for_status()
    payload = response.json()
    rows = payload.get("people") if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        raise ValueError("花名册应返回人员数组")
    return [RosterItem.model_validate(row) for row in rows]

def deliver(kind: str, recipient: str, payload: dict, key: str) -> str:
    if not settings.oa_delivery_url:
        if settings.demo:
            return "simulated"
        raise ValueError("OA 投递适配器未配置")
    response = httpx.post(settings.oa_delivery_url, json={
        "event": kind, "recipient_id": recipient, "payload": payload, "idempotency_key": key
    }, headers={**oa_headers(), "Idempotency-Key": key}, timeout=12)
    response.raise_for_status()
    if response.content.strip():
        content_type = response.headers.get("content-type", "").lower()
        if "text/html" in content_type:
            raise ValueError("通知接口返回网页，请核对接口地址与认证配置")
        if "json" not in content_type and not response.content.lstrip().startswith(b"{"):
            if response.text.strip().lower() in {"ok", "success"}:
                return "sent"
            raise ValueError("通知回执格式无效")
        result = response.json()
        if not isinstance(result, dict):
            raise ValueError("通知回执格式无效")
        if "success" in result and result["success"] is not True:
            raise ValueError("通知被接收方拒绝")
        if "code" in result and str(result["code"]) not in ("SUCCESS", "0", "200"):
            raise ValueError("通知被接收方拒绝")
    return "sent"

def link_to(page: str, key: str, *, project: str | None = None) -> str:
    params = {"page": page, "id": key}
    if project is not None:
        params["project"] = project
    return f"{settings.public_url.rstrip('/')}/?{urlencode(params)}"

def write_report(score: dict) -> tuple[ReportText, str]:
    known = [(name, data.get("weighted", data["other"])) for name, data in score["dimensions"].items()
             if data.get("weighted", data["other"]) is not None]
    known.sort(key=lambda item: item[1], reverse=True)
    fallback = ReportText(
        summary=f"本轮综合得分为 {score['overall'] if score['overall'] is not None else '样本不足'}。",
        strengths=f"本轮相对优势维度为{known[0][0]}。" if known else "当前样本不足，暂不判断优势维度。",
        development=f"可优先复盘{known[-1][0]}相关行为，并结合实际工作事例讨论。" if known else "可在补齐评估信息后确认发展重点。",
        actions="建议与直属上级约定一项可观察的行为目标，并在下一次回顾时检查进展。",
    )
    if not (settings.ai_enabled and settings.ai_base_url and settings.ai_key and settings.ai_model):
        return fallback, "template"
    reference = ""
    try:
        if settings.ai_reference:
            reference = Path(settings.ai_reference).read_text(encoding="utf-8")[:8000]
        # Only rule-aggregated scores are eligible for outbound processing.
        response = httpx.post(f"{settings.ai_base_url}/chat/completions",
            headers={"Authorization": f"Bearer {settings.ai_key}"},
            json={"model": settings.ai_model, "response_format": {"type": "json_object"}, "messages": [
                {"role": "system", "content": "根据脱敏后的360分数生成报告。JSON仅包含summary、strengths、development、actions四个中文字符串。不要推断身份、修改分数或给出晋升结论。"},
                {"role": "user", "content": json.dumps({"scores": {"overall": score["overall"], "dimensions": known},
                    "approved_reference": reference}, ensure_ascii=False)}
            ]}, timeout=30)
        response.raise_for_status()
        content = ReportText.model_validate_json(response.json()["choices"][0]["message"]["content"])
        return content.model_copy(update={"feedback": ""}), "ai"
    except (ValueError, KeyError, IndexError, OSError, TypeError, httpx.HTTPError):
        return fallback, "template_fallback"
