"""Development plans and private documents. No public file URLs."""
import base64
import binascii
from datetime import date
from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from fastapi import APIRouter, Depends, HTTPException, Response, Request
from pydantic import Field
from sqlalchemy import ForeignKey, JSON, LargeBinary, select, UniqueConstraint
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.platform.auth import current_user, staff
from app.core.common import audit, get_or_404, require_project_staff
from app.core.db import Base, database, identifier, timestamp
from app.core.models import Participant, Project, User
from app.platform.workspace import Input, Name, Note

router = APIRouter(tags=["development"])


class Plan(Base):
    __tablename__ = "development_plans"
    __table_args__ = (UniqueConstraint("project", "subject", "title"),)
    title: Mapped[str]
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    subject: Mapped[str] = mapped_column(ForeignKey("users.id"))
    data: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


class Material(Base):
    __tablename__ = "private_materials"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    subject: Mapped[str] = mapped_column(ForeignKey("users.id"))
    owner: Mapped[str] = mapped_column(ForeignKey("users.id"))
    plan: Mapped[str | None] = mapped_column(ForeignKey("development_plans.id"))
    external: Mapped[bool]
    name: Mapped[str]
    label: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=timestamp)
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class MaterialInput(Input):
    project: Name
    subject: Name
    name: Name
    label: Name
    content: str = Field(min_length=1, max_length=2800000)


def file_bytes(payload, external=False):
    try:
        raw = base64.b64decode(payload.content, validate=True)
        if not 0 < len(raw) <= 2097152:
            raise ValueError()
        ext = Path(payload.name).suffix.lower()
        if ext == ".pdf":
            if not raw.startswith(b"%PDF-") or b"%%EOF" not in raw[-2048:]:
                raise ValueError()
        elif not external and ext in {".docx", ".xlsx"}:
            with ZipFile(BytesIO(raw)) as archive:
                main = "word/document.xml" if ext == ".docx" else "xl/workbook.xml"
                if main not in archive.namelist() or any("vbaproject" in f.lower() for f in archive.namelist()):
                    raise ValueError()
        else:
            raise ValueError()
        return raw
    except (BadZipFile, ValueError, binascii.Error):
        raise HTTPException(422, "文件类型或内容不匹配，单个文件限 2 MB") from None


def participant(db, project, subject):
    person = get_or_404(db, User, subject)
    if not person.active or not db.get(Participant, (project, subject)):
        raise HTTPException(404, "项目中找不到该人员")
    return person


def plan_access(db, project, subject, actor):
    person = participant(db, project, subject)
    if actor.id != subject and not (actor.role in {"manager","hr","admin"} and actor.id == person.manager_id):
        raise HTTPException(404, "找不到该计划")
    if db.get(Project, project).status == "draft":
        raise HTTPException(409, "项目尚未发布")


def material_view(row):
    return {key:getattr(row,key) for key in ("id","project","subject","name","label","created_at","owner")}


def plan_view(db, row):
    actions = [a for goal in row.data["goals"] for a in goal["actions"]]
    completed = round(100*sum(a["done"] for a in actions)/len(actions)) if actions else 0
    return {**row.data, "id":row.id, "revision":row.revision, "project":row.project, "subject":row.subject,
            "progress":row.data.get("recorded_progress", completed),
            "materials":[material_view(f) for f in db.scalars(select(Material).where(Material.plan == row.id))]}


def accessible(db, key, actor, revision=None):
    row = get_or_404(db, Plan, key)
    plan_access(db, row.project, row.subject, actor)
    if revision is not None and row.revision != revision:
        raise HTTPException(409, "计划已更新，请重新读取")
    return row


class PlanInput(Input):
    title: Name
    reason: str = Field(default="", max_length=600)


class GoalInput(Input):
    revision: int
    title: Name
    due: date
    actions: list[Name] = Field(min_length=1, max_length=30)


class Feedback(Input):
    revision: int
    note: Note
    kind: Name
    attachments: list[Name] = Field(default_factory=list, max_length=5)


class Status(Input):
    revision: int
    done: bool


@router.get("/idp/people")
def my_people(db: Session = Depends(database), actor: User = Depends(current_user)):
    condition = User.id == actor.id
    if actor.role in {"manager", "admin", "hr"}:
        condition = condition | (User.manager_id == actor.id)
    rows = db.execute(select(Participant, User, Project).join(User, Participant.subject_id == User.id)
        .join(Project, Participant.project_id == Project.id).where(condition, User.active.is_(True),
            Project.status != "draft").order_by(Project.start_at.desc(), Project.name, User.name))
    return [{"project":p.id,"name":p.name,"subject":u.id,"person":u.name} for _,u,p in rows]


@router.get("/projects/{project}/idp/{subject}/plans")
def plans(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    plan_access(db, project, subject, actor)
    return [plan_view(db, r) for r in db.scalars(select(Plan).where(Plan.project == project, Plan.subject == subject))]


@router.post("/projects/{project}/idp/{subject}/plans", status_code=201)
def create(project: str, subject: str, payload: PlanInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    plan_access(db, project, subject, actor)
    row = Plan(project=project, subject=subject, title=payload.title,
               data={**payload.model_dump(), "goals":[], "feedback":[]})
    db.add(row)
    db.flush()
    audit(db, actor.id, "登记发展计划", row.id)
    db.commit()
    return plan_view(db, row)


@router.post("/idp/plans/{plan}/goals")
def add_goal(plan: str, payload: GoalInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = accessible(db, plan, actor, payload.revision)
    goal = {"title":payload.title,"due":payload.due.isoformat(),"owner":row.subject,
            "actions":[{"id":identifier(),"text":s,"done":False} for s in payload.actions]}
    row.data = {**row.data,"goals":[*row.data["goals"],goal]}
    row.data.pop("recorded_progress", None)
    audit(db,actor.id,"补充发展目标",plan)
    db.commit()
    return plan_view(db,row)


@router.patch("/idp/plans/{plan}/actions/{action}")
def mark_action(plan: str, action: str, payload: Status, db: Session = Depends(database),
                actor: User = Depends(current_user)):
    from copy import deepcopy
    row = accessible(db,plan,actor,payload.revision)
    data = deepcopy(row.data)
    target = next((a for g in data["goals"] for a in g["actions"] if a["id"] == action),None)
    if not target:
        raise HTTPException(404,"行动项不存在")
    target["done"] = payload.done
    data.pop("recorded_progress", None)
    row.data = data
    audit(db,actor.id,"更新行动进度",plan)
    db.commit()
    return plan_view(db,row)


@router.get("/idp/plans/{plan}/feedback")
def feedback(plan:str, db: Session = Depends(database), actor: User = Depends(current_user)):
    return accessible(db,plan,actor).data["feedback"]


@router.post("/idp/plans/{plan}/feedback")
def add_feedback(plan: str, payload: Feedback, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = accessible(db, plan, actor, payload.revision)
    files = {f.id for f in db.scalars(select(Material).where(Material.plan == row.id, Material.owner == actor.id))}
    if set(payload.attachments) - files:
        raise HTTPException(422,"附件不属于当前计划或作者")
    note = {**payload.model_dump(exclude={"revision"}),"author":actor.name,"at":timestamp()}
    row.data = {**row.data,"feedback":[note,*row.data["feedback"]]}
    audit(db,actor.id,"新增发展反馈",plan)
    db.commit()
    return plan_view(db,row)


@router.post("/idp/plans/{plan}/attachments",status_code=201)
def attach(plan:str, payload: MaterialInput, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = accessible(db, plan, actor)
    if (payload.project,payload.subject)!=(row.project,row.subject):
        raise HTTPException(422,"材料归属不一致")
    file = Material(**payload.model_dump(exclude={"content"}),owner=actor.id,plan=plan,external=False,
                    content=file_bytes(payload))
    db.add(file)
    audit(db,actor.id,"添加发展材料",plan)
    db.commit()
    return material_view(file)


@router.delete("/idp/attachments/{file}")
def remove(file:str, db: Session = Depends(database), actor: User = Depends(current_user)):
    item = get_or_404(db,Material,file)
    if item.external or item.owner != actor.id:
        raise HTTPException(404,"未找到材料")
    row = accessible(db,item.plan,actor)
    if any(file in f["attachments"] for f in row.data["feedback"]):
        raise HTTPException(409,"已有反馈引用该材料")
    db.delete(item)
    audit(db,actor.id,"移除未引用的发展材料",file)
    db.commit()
    return {"removed":True}


@router.get("/projects/{project}/external-reports")
def archives(project:str, db: Session = Depends(database), _: User = Depends(staff)):
    return [material_view(f) for f in db.scalars(select(Material).where(Material.project == project,
        Material.external.is_(True)).order_by(Material.created_at.desc()))]


@router.post("/projects/{project}/external-reports",status_code=201)
def archive(project:str, payload:MaterialInput, db: Session = Depends(database), actor: User = Depends(staff)):
    if project != payload.project:
        raise HTTPException(422,"项目不一致")
    participant(db,project,payload.subject)
    row = Material(**payload.model_dump(exclude={"content"}), owner=actor.id,external=True,
                   content=file_bytes(payload,external=True))
    db.add(row)
    db.flush()
    audit(db,actor.id,"归档外部报告",row.id,project)
    db.commit()
    return material_view(row)


@router.get("/external-reports/{file}")
def info(file:str, db: Session = Depends(database), actor:User = Depends(staff)):
    row = get_or_404(db,Material,file)
    require_project_staff(db,actor,row.project)
    if not row.external:
        raise HTTPException(404,"未找到归档")
    return material_view(row)


@router.get("/external-reports/{file}/content")
@router.get("/idp/attachments/{file}/content")
def read_material(file:str, request: Request, db: Session = Depends(database), actor:User = Depends(current_user)):
    row = get_or_404(db,Material,file)
    if row.external != ("/external-reports/" in request.url.path):
        raise HTTPException(404, "文件不存在")
    if row.external:
        require_project_staff(db,actor,row.project)
    else:
        accessible(db,row.plan,actor)
    audit(db,actor.id,"查阅外部归档" if row.external else "查阅发展材料",file)
    db.commit()
    pdf = row.name.lower().endswith(".pdf")
    return Response(row.content,media_type="application/pdf" if pdf else "application/octet-stream",
        headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
                 "Content-Disposition":"inline" if pdf else "attachment; filename=material"+Path(row.name).suffix.lower()})
