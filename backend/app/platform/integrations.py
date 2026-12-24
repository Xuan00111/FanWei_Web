import json
from pathlib import Path
from urllib.parse import urlencode

import httpx

from app.core.config import settings
from app.core.schemas import ReportText, RosterItem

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

def write_report(score: dict, *, template_only=False) -> tuple[ReportText, str]:
    basis = "核定" if score.get("adjusted") else "加权" if score.get("weights") else "他评"
    known = [(name, data.get("weighted", data.get("other"))) for name, data in score.get("dimensions", {}).items()
             if data.get("weighted", data.get("other")) is not None]
    known.sort(key=lambda item: item[1], reverse=True)
    strengths = f"暂无可用的{basis}分数，暂不判断优势。"
    development = f"待有可用的{basis}分数后，再讨论发展重点。"
    actions = "建议先与测评负责人核实可用样本情况。"
    if known:
        high, low = known[0][1], known[-1][1]
        actions = "未来四周，每周记录一次具体工作行为、他人反馈和结果。第四周与直属上级回顾记录，约定下一步行动。"
        if high == low:
            reason = f"仅一个维度有{basis}分数" if len(known) == 1 else f"可用维度的{basis}分数相同"
            strengths = f"{reason}，暂不区分相对优势。"
            development = "建议结合近期工作目标选取一个维度复盘，避免仅凭分数判断短板。"
        else:
            highest = "、".join(name for name, value in known if value == high)
            lowest = "、".join(name for name, value in known if value == low)
            strengths = f"本轮{basis}结果中，{highest}得分相对较高（{high:.2f} 分）。"
            development = f"{lowest}得分相对较低（{low:.2f} 分），可选取近期工作事例复盘。"
    fallback = ReportText(
        summary=(f"本轮{basis}综合分为 {score['overall']:.2f} 分。"
                 if score.get("overall") is not None else f"暂无可用的{basis}综合分。"),
        strengths=strengths, development=development, actions=actions,
    )
    if template_only or not known or not (settings.ai_enabled and settings.ai_base_url and settings.ai_key and settings.ai_model):
        return fallback, "template"
    reference = ""
    try:
        if settings.ai_reference:
            reference = Path(settings.ai_reference).read_text(encoding="utf-8")[:8000]
        # Only rule-aggregated scores are eligible for outbound processing.
        response = httpx.post(f"{settings.ai_base_url}/chat/completions",
            headers={"Authorization": f"Bearer {settings.ai_key}"},
            json={"model": settings.ai_model, "response_format": {"type": "json_object"}, "messages": [
                {"role": "system", "content": f"根据脱敏后的360分数生成报告。仅输出四个非空中文字符串组成的JSON。summary概述{basis}结果；strengths说明相对优势；development提出复盘方向；actions给出可观察的行为、时间和回顾方式。仅一个维度或全部同分时不判断相对高低，并列维度同等对待。不得推断身份、编造反馈或事例、修改分数或给出晋升结论。"},
                {"role": "user", "content": json.dumps({"scores": {"overall": score["overall"], "dimensions": known},
                    "approved_reference": reference}, ensure_ascii=False)}
            ]}, timeout=30)
        response.raise_for_status()
        fields = json.loads(response.json()["choices"][0]["message"]["content"])
        if (not isinstance(fields, dict) or set(fields) != {"summary", "strengths", "development", "actions"}
                or any(not isinstance(value, str) or not value.strip() for value in fields.values())):
            return fallback, "template_fallback"
        return ReportText.model_validate({key: value.strip() for key, value in fields.items()}), "ai"
    except (ValueError, KeyError, IndexError, OSError, TypeError, httpx.HTTPError):
        return fallback, "template_fallback"
