"""A personal, read-only view of current workflows. Reading cannot close an OA task."""
from hashlib import sha256

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import ForeignKey, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.assessment.policy import deadline
from app.platform.auth import current_user
from app.core.db import Base, database, timestamp
from app.platform.delivery import current_payload
from app.core.models import Delivery, Participant, Project, Task, User

router = APIRouter(tags=["inbox"])
TITLES = {"task_create": "待作答", "task_reminder": "作答提醒", "task_complete": "提交回执",
          "relation_assignment": "指定评价人", "relation_exemption_review": "名单豁免待审",
          "anomaly_review": "答卷待复核", "report_release": "报告已开放", "notice": "项目通知"}


class MessageRead(Base):
    __tablename__ = "message_reads"
    delivery_id: Mapped[str] = mapped_column(ForeignKey("deliveries.id"), primary_key=True)
    read_at: Mapped[str] = mapped_column(default=timestamp)


class ReadInput(BaseModel):
    id: str = Field(min_length=1, max_length=180)


def message(db, actor, job):
    if (not job or job.recipient_id != actor.id or job.kind not in TITLES or job.status == "skipped"
            or job.payload.get("channel") == "oa_only"):
        return None
    payload = current_payload(db, job)
    if not payload:
        return None
    kind = job.kind
    page, key, pid = "", "", payload.get("project_id")
    if kind in {"task_create", "task_complete", "task_reminder"}:
        task = db.get(Task, payload.get("task_id"))
        if not task or task.rater_id != actor.id:
            return None
        if kind == "task_complete" and (task.status != "submitted" or task.attempt != payload.get("attempt")):
            return None
        pid, page, key = task.project_id, "survey", task.id
    project = db.get(Project, pid) if pid else None
    if not project:
        return None
    if kind == "task_create":
        until = deadline(db, project, task)
        if project.status != "active" or (until and until <= timestamp()):
            return None
    if kind in {"relation_assignment", "relation_exemption_review"}:
        key = payload.get("subject_id")
        participant = db.get(Participant, (pid, key))
        subject = db.get(User, key)
        if (not participant or not subject or not subject.active or project.status != "active"
                or (project.end_at and project.end_at <= timestamp())
                or db.get(Delivery, "done:" + sha256(job.id.encode()).hexdigest())):
            return None
        if kind == "relation_assignment":
            if (actor.role == "employee" or subject.manager_id != actor.id
                    or participant.review not in {"draft", "returned"}):
                return None
            page = "todo"
        else:
            if participant.review != "review":
                return None
            page = "rel-hr"
    elif kind == "anomaly_review":
        page, key = "scores", payload["task_id"]
        # Only the authorized HR inbox receives the review text. OA keeps the minimal payload.
        from app.platform.notice_text import review_text
        task = db.get(Task, key)
        title, text = review_text(project, actor.name, db.get(User, task.rater_id).name, payload["url"])
        payload = {**payload, "title": title, "message": text}
    elif kind == "report_release":
        page, key = "my-report", payload["report_id"]
    elif kind == "notice":
        page = "tasks"
    elif kind == "task_reminder" and payload.get("overdue"):
        page, key = "tasks", ""
    return {"id": job.id, "created_at": job.created_at, "title": payload.get("title") or TITLES[kind], "project": project.name,
            "message": payload.get("message", ""), "page": page, "target": key, "project_id": pid,
            "actionable": kind not in {"report_release", "task_complete", "notice"} and not payload.get("overdue")}


@router.get("/messages")
def inbox(summary: bool = False, db: Session = Depends(database), actor: User = Depends(current_user)):
    query = (select(Delivery, MessageRead.read_at).outerjoin(MessageRead)
                      .where(Delivery.recipient_id == actor.id, Delivery.kind.in_(TITLES),
                             Delivery.status != "skipped")
                      .order_by(Delivery.created_at.desc(), Delivery.id))
    if summary:
        query = query.where(MessageRead.delivery_id.is_(None))
    items = []
    for job, read in db.execute(query):
        view = message(db, actor, job)
        if view:
            items.append({**view, "read_at": read})
    if summary:
        return {"unread": len(items)}
    return {"unread": sum(not m["read_at"] for m in items), "items": items}


@router.put("/messages/read")
def read_message(payload: ReadInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    if not message(db, actor, db.get(Delivery, payload.id)):
        raise HTTPException(404, "消息不存在或已失效")
    marker = db.get(MessageRead, payload.id)
    if not marker:
        marker = MessageRead(delivery_id=payload.id)
        db.add(marker)
        db.commit()
    return {"read_at": marker.read_at}


class ReadSelection(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)


@router.put("/messages/read-all")
def mark_seen(payload: ReadSelection, db: Session = Depends(database), actor: User = Depends(current_user)):
    # Pinned to what the caller saw. New arrivals are never silently marked.
    visible = {item["id"] for item in inbox(False, db, actor)["items"] if not item["read_at"]}
    ids = visible.intersection(payload.ids)
    db.add_all(MessageRead(delivery_id=mid) for mid in ids)
    db.commit()
    return {"updated": len(ids), **inbox(True, db, actor)}
