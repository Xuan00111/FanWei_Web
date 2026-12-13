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
    return [RosterItem.model_validate(row) for row in (payload if isinstance(payload, list) else payload["people"])]

def deliver(kind: str, recipient: str, payload: dict, key: str) -> str:
    if not settings.oa_delivery_url:
        if settings.demo:
            return "simulated"
        raise ValueError("OA 投递适配器未配置")
    response = httpx.post(settings.oa_delivery_url, json={
        "event": kind, "recipient_id": recipient, "payload": payload, "idempotency_key": key
    }, headers={**oa_headers(), "Idempotency-Key": key}, timeout=12)
    response.raise_for_status()
    return "sent"

def link_to(page: str, key: str) -> str:
    return f"{settings.public_url}/?{urlencode({'page': page, 'id': key})}"

def write_report(score: dict) -> tuple[ReportText, str]:
    known = [(name, data["other"]) for name, data in score["dimensions"].items() if data["other"] is not None]
    known.sort(key=lambda item: item[1], reverse=True)
    strengths = "暂无可用的他评分数，暂不判断优势。"
    development = "待有可用的他评分数后，再讨论发展重点。"
    actions = "建议先与测评负责人核实可用样本情况。"
    if known:
        high, low = known[0][1], known[-1][1]
        actions = "未来四周，每周记录一次具体工作行为、他人反馈和结果。第四周与直属上级回顾记录，约定下一步行动。"
        if high == low:
            reason = "仅一个维度有他评分数" if len(known) == 1 else "可用维度的他评分数相同"
            strengths = f"{reason}，暂不区分相对优势。"
            development = "建议结合近期工作目标选取一个维度复盘，避免仅凭分数判断短板。"
        else:
            highest = "、".join(name for name, value in known if value == high)
            lowest = "、".join(name for name, value in known if value == low)
            strengths = f"本轮他评中，{highest}得分相对较高（{high:.2f} 分）。"
            development = f"{lowest}得分相对较低（{low:.2f} 分），可选取近期工作事例复盘。"
    fallback = ReportText(
        summary=(f"本轮他评综合分为 {score['overall']:.2f} 分。自评单独呈现。"
                 if score["overall"] is not None else "暂无可用的他评综合分。"),
        strengths=strengths, development=development, actions=actions,
    )
    if not known or not (settings.ai_enabled and settings.ai_base_url and settings.ai_key and settings.ai_model):
        return fallback, "template"
    reference = ""
    try:
        if settings.ai_reference:
            reference = Path(settings.ai_reference).read_text(encoding="utf-8")[:8000]
        # Only rule-aggregated scores are eligible for outbound processing.
        response = httpx.post(f"{settings.ai_base_url}/chat/completions",
            headers={"Authorization": f"Bearer {settings.ai_key}"},
            json={"model": settings.ai_model, "response_format": {"type": "json_object"}, "messages": [
                {"role": "system", "content": "根据脱敏后的360分数生成报告。仅输出四个非空中文字符串组成的JSON。summary概述他评结果；strengths说明相对优势；development提出复盘方向；actions给出可观察的行为、时间和回顾方式。仅一个维度或全部同分时不判断相对高低，并列维度同等对待。不得推断身份、编造反馈或事例、修改分数或给出晋升结论。"},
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
