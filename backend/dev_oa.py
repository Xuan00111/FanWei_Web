"""Local-only stand-in for the project's OA adapter. Start with uvicorn dev_oa:app."""

from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="测评平台 · 本地 OA 模拟服务")


class Event(BaseModel):
    event: Literal["task_create", "task_complete", "task_cancel", "task_reminder",
                   "relation_assignment", "relation_exemption_review", "report_release",
                   "relation_assignment_complete", "relation_exemption_review_complete", "anomaly_review"]
    recipient_id: str = Field(min_length=1, max_length=64)
    idempotency_key: str = Field(min_length=1, max_length=180)
    payload: dict


events: dict[str, Event] = {}
pending: dict[tuple[str, str, int], Event] = {}
closed: set[tuple[str, str, int]] = set()


@app.get("/people")
async def people():
    return {"people": [
        {"id": key, "name": name, "department": department, "manager_id": manager, "active": active}
        for key, name, department, manager, active in (
            ("manager-demo", "李文", "生产管理部", None, True),
            ("subject-one", "周明", "生产管理部", "manager-demo", True),
            ("rater-demo", "王佳", "生产一车间", "subject-one", True),
            ("oa-inactive", "停用样例", "生产一车间", "subject-one", False),
        )
    ]}


@app.post("/events")
async def receive(event: Event, idempotency_key: str = Header()):
    if event.idempotency_key != idempotency_key:
        raise HTTPException(400, "请求头与正文的幂等键不一致")
    previous = events.get(idempotency_key)
    if previous:
        if previous != event:
            raise HTTPException(409, "同一幂等键对应了不同的消息")
        return {"code": "SUCCESS", "duplicate": True}

    if event.event in {"task_create", "task_complete", "task_cancel"}:
        task = event.payload.get("task_id")
        attempt = event.payload.get("attempt")
        if not isinstance(task, str) or not task or type(attempt) is not int or attempt < 1:
            raise HTTPException(422, "缺少作答任务标识或轮次")
        identity = (event.recipient_id, task, attempt)
        if event.event == "task_create":
            # A delayed create must never reopen an already finished attempt.
            if identity not in closed:
                pending[identity] = event
        else:
            closed.add(identity)
            pending.pop(identity, None)
    events[idempotency_key] = event
    return {"code": "SUCCESS", "duplicate": False}


@app.get("/events")
async def history():
    return list(events.values())


@app.get("/inbox")
async def inbox(recipient_id: str | None = None):
    return [event for event in pending.values() if not recipient_id or event.recipient_id == recipient_id]
