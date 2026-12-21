"""Revisioned configuration, unfinished project forms and scoped internal notices."""
import base64
import binascii
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter
from sqlalchemy import JSON, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.platform.auth import admin, current_user, initiator, staff
from app.core.common import audit, get_or_404, locked_project, participants
from app.core.db import Base, database, identifier, timestamp
from app.core.models import Delivery, Task, User
from app.platform.organization import integration_status
from app.core.receipts import Operation, RetryKey, digest

router = APIRouter(tags=["workspace"])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Revision(Base):
    __tablename__ = "workspace_revisions"
    name: Mapped[str] = mapped_column(primary_key=True)
    version: Mapped[int] = mapped_column(primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)
    actor: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=timestamp)


def latest(db, name):
    return db.scalar(select(Revision).where(Revision.name == name).order_by(Revision.version.desc()).limit(1))


def config(db, name, default=None):
    row = latest(db, name)
    return {"revision": row.version, "data": row.data, "updated": row.created_at} if row else {
        "revision": 0, "data": default or {}, "updated": None}


def save_config(db, actor, name, version, data, action):
    previous = latest(db, name)
    if (previous.version if previous else 0) != version:
        raise HTTPException(409, "配置已变更，请刷新后再保存")
    db.add(Revision(name=name, version=version + 1, data=data, actor=actor.id))
    audit(db, actor.id, action, name, f"V{version + 1}")
    db.flush()
    return config(db, name)


class Update(Input):
    revision: int = Field(ge=0)
    data: dict


class Brand(Input):
    name: Name = "360人才测评系统"
    logo: str = Field(default="", max_length=400000)
    height: int = Field(default=30, ge=16, le=60)


class Dictionary(Input):
    levels: list[Name] = Field(default_factory=list, max_length=80)
    categories: list[Name] = Field(default_factory=list, max_length=80)


class Parameters(Input):
    min_sample: int = Field(default=3, ge=3, le=25)
    max_raters: int = Field(default=12, ge=2, le=25)
    autosave: int = Field(default=2, ge=2, le=120)


class Watermark(Input):
    text: Name = "内部资料"


class NoticeTemplate(Input):
    title_mode: Literal["optional", "required", "hidden"] = "optional"
    message_mode: Literal["optional", "required", "hidden"] = "optional"
    title: str = Field(default="", max_length=80)
    message: str = Field(default="", max_length=500)


# The delivery workflow adds the relationship, deadline and any staffing shortfalls.
DEFAULT_NOTICES = {
    "task": NoticeTemplate(
        title="【360测评】邀请您参与《{{项目名称}}》",
        message="请结合日常工作中观察到的行为，客观填写问卷。完成后请点击“提交答卷”并确认交卷。\n感谢您的参与和支持！\n{{作答链接}}"),
    "assignment": NoticeTemplate(
        title="【360测评】请为下属指定评价人",
        message="{{上级姓名}}，您好！您尚未完成《{{项目名称}}》中 {{下属姓名}} 的评价人指定。请在 {{截止日期}} 前核对各组人数并提交名单。\n如需申请人数豁免，请说明原因，交 HR 审核。\n{{指定链接}}"),
    "reminder": NoticeTemplate(
        title="【360测评】《{{项目名称}}》作答提醒",
        message="您在《{{项目名称}}》中的问卷尚未提交。请点击下方链接继续作答，并在截止前确认交卷。\n{{作答链接}}"),
    "report": NoticeTemplate(
        title="【360测评】测评报告已开放",
        message="{{读者姓名}}，您好！{{被评价者}}在《{{项目名称}}》中的 360 测评报告已向您开放，请登录系统查看。\n{{报告链接}}"),
}


def checked(schema, data):
    try:
        return TypeAdapter(schema).validate_python(data).model_dump()
    except ValueError:
        raise HTTPException(422, "字段缺失、格式错误或超出允许范围") from None


Section = Literal["branding", "dictionary", "parameters", "watermark"]
SCHEMAS = {"branding": Brand, "dictionary": Dictionary, "parameters": Parameters, "watermark": Watermark}
Code = Literal["task", "report", "reminder", "assignment"]


@router.get("/branding")
def public_brand(db: Session = Depends(database)):
    return config(db, "branding", Brand().model_dump())["data"]


@router.get("/preferences")
def preferences(db: Session = Depends(database), _: User = Depends(current_user)):
    values = config(db, "parameters")["data"]
    return {"autosave": values.get("autosave", 2)}


@router.get("/settings/{section}")
def read_settings(section: Section, db: Session = Depends(database), _: User = Depends(staff)):
    return config(db, section, SCHEMAS[section]().model_dump())


@router.put("/settings/{section}")
def save_settings(section: Section, payload: Update, db: Session = Depends(database), actor: User = Depends(admin)):
    data = checked(SCHEMAS[section], payload.data)
    if section == "branding" and data["logo"]:
        try:
            prefix, encoded = data["logo"].split(",", 1)
            raw = base64.b64decode(encoded, validate=True)
            if prefix != "data:image/png;base64" or not raw.startswith(b"\x89PNG\r\n\x1a\n") or len(raw) < 32:
                raise ValueError()
            if not all(0 < int.from_bytes(raw[i:i+4], "big") <= 2048 for i in (16, 20)):
                raise ValueError()
        except (ValueError, binascii.Error):
            raise HTTPException(422, "标识必须是尺寸不超过 2048 像素的 PNG 图片") from None
    if section == "dictionary" and any(len(v) != len(set(v)) for v in data.values()):
        raise HTTPException(422, "字典项不能重复")
    result = save_config(db, actor, section, payload.revision, data, "修改系统配置")
    db.commit()
    return result


@router.get("/notification-templates/{code}")
def read_template(code: Code, db: Session = Depends(database), _: User = Depends(staff)):
    return config(db, "notice:" + code, DEFAULT_NOTICES[code].model_dump())


@router.put("/notification-templates/{code}")
def save_template(code: Code, payload: Update, db: Session = Depends(database), actor: User = Depends(staff)):
    data = checked(NoticeTemplate, payload.data)
    result = save_config(db, actor, "notice:" + code, payload.revision, data, "修改默认通知模板")
    db.commit()
    return result


@router.post("/integrations/{channel}/check")
def readiness(channel: Literal["sso", "delivery", "roster", "ai", "email"], actor: User = Depends(admin)):
    info = integration_status(actor)
    return {"channel": channel, "configured": info.get(channel + "_configured", False),
            "sent": False, "checked_at": timestamp(), "mode": "configuration"}


class Draft(Input):
    step: int = Field(ge=1, le=7)
    fields: dict = Field(max_length=80)
    revision: int = Field(default=0, ge=0)


class Wizard(Base):
    __tablename__ = "project_wizard_drafts"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    owner: Mapped[str] = mapped_column(index=True)
    data: Mapped[dict] = mapped_column(JSON)
    updated_at: Mapped[str]
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


def draft_view(row):
    return {"id": row.id, "revision": row.revision, "updated": row.updated_at, **row.data}


@router.get("/project-drafts")
def drafts(db: Session = Depends(database), actor: User = Depends(initiator)):
    return [draft_view(row) for row in db.scalars(select(Wizard).where(Wizard.owner == actor.id)
                                                 .order_by(Wizard.updated_at.desc()))]


def owned(db, key, actor, version):
    row = get_or_404(db, Wizard, key)
    if row.owner != actor.id:
        raise HTTPException(404, "未找到草稿")
    if row.revision != version:
        raise HTTPException(409, "草稿已更新，请重新读取")
    return row


@router.post("/project-drafts", status_code=201)
@router.patch("/project-drafts/{draft}")
def save_draft(payload: Draft, draft: str | None = None, db: Session = Depends(database),
               actor: User = Depends(initiator)):
    import json
    if len(json.dumps(payload.fields, ensure_ascii=False)) > 150000:
        raise HTTPException(422, "草稿过大")
    row = owned(db, draft, actor, payload.revision) if draft else Wizard(owner=actor.id)
    # Even identical saves in the same second consume the submitted revision.
    if draft:
        row.revision += 1
    elif payload.revision:
        raise HTTPException(409, "新草稿须从版本 0 开始")
    row.data = payload.model_dump(exclude={"revision"})
    row.updated_at = timestamp()
    db.add(row)
    db.commit()
    return draft_view(row)


@router.delete("/project-drafts/{draft}")
def discard(draft: str, revision: int, db: Session = Depends(database), actor: User = Depends(initiator)):
    db.delete(owned(db, draft, actor, revision))
    db.commit()
    return {"removed": True}


class Notice(Input):
    target: Literal["pending", "managers", "subjects", "selected"]
    people: list[Name] = Field(default_factory=list, max_length=500)
    title: str = Field(min_length=1, max_length=80)
    message: Note
    snapshot: str | None = None


@router.post("/projects/{project}/notifications")
def notify(project: str, payload: Notice, key: RetryKey = None, db: Session = Depends(database),
           actor: User = Depends(staff)):
    locked_project(db, project)
    op = Operation(db, actor, key, "notice", project, payload.model_dump())
    if op.previous is not None:
        return op.previous
    subjects = {p.subject_id:p.review for p in participants(db, project)}
    managers = {u.id:u.manager_id for u in db.scalars(select(User).where(User.id.in_(subjects)))}
    tasks = list(db.scalars(select(Task).where(Task.project_id == project)))
    if payload.target == "pending":
        audience = {t.rater_id for t in tasks if t.status == "pending"}
    elif payload.target == "managers":
        audience = {managers[uid] for uid, stage in subjects.items() if stage in {"draft", "returned"}}
    elif payload.target == "subjects":
        audience = set(subjects)
    else:
        audience = set(payload.people)
        valid = set(subjects) | set(managers.values()) | {t.rater_id for t in tasks}
        if audience - valid:
            raise HTTPException(422, "指定人员必须是该项目参与人")
    audience.discard(None)
    people = list(db.scalars(select(User).where(User.id.in_(audience), User.active.is_(True)).order_by(User.id)))
    snapshot = digest([project, payload.model_dump(exclude={"snapshot"}), [u.id for u in people]])
    if payload.snapshot is None:
        return {"snapshot": snapshot, "count": len(people), "skipped": len(audience)-len(people),
                "recipients": [u.name for u in people]}
    if not key or not people or snapshot != payload.snapshot:
        raise HTTPException(409, "人数或内容已变化，请重新预览并确认收件人")
    batch = identifier()
    for person in people:
        db.add(Delivery(id="notice:"+identifier(), recipient_id=person.id, status="sent", sent_at=timestamp(),
            kind="notice", payload={"batch_id": batch, "project_id": project, "channel": "inbox",
                                     "title": payload.title, "message": payload.message}))
    audit(db, actor.id, "站内通知", project, f"batch={batch} count={len(people)}")
    return op.commit({"batch_id": batch, "sent": len(people), "skipped": len(audience)-len(people)})
