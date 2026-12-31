"""Manual PDF editions have no scoring snapshot, release job or notification."""
from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import ForeignKey, JSON, LargeBinary, UniqueConstraint, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.common import audit, get_or_404, project_staff, require_project_staff
from app.core.db import Base, database, identifier, timestamp
from app.core.models import Participant, Project, User
from app.platform.auth import current_user, staff
from app.reports.development import participant

router = APIRouter(tags=["manual reports"])
Edition = Literal["standard", "manager"]


class ManualReport(Base):
    __tablename__ = "manual_reports"
    __table_args__ = (UniqueConstraint("project_id", "subject_id", "edition"),)
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    subject_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    edition: Mapped[str]
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    readers: Mapped[list] = mapped_column(JSON, default=list)
    uploaded_at: Mapped[str] = mapped_column(default=timestamp)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


class Readers(BaseModel):
    revision: int = Field(ge=1)
    readers: list[str] = Field(max_length=100)


def candidates(db, row):
    person = db.get(User, row.subject_id)
    if not person.active or not db.get(Participant, (row.project_id, person.id)):
        return {}
    if row.edition == "standard":
        return {person.id: person.name}
    people = {}
    while person.manager_id:
        person = db.get(User, person.manager_id)
        if not person or not person.active or person.id == row.subject_id or person.id in people:
            break
        people[person.id] = person.name
    return people


def reconcile(db, operator):
    for row in db.scalars(select(ManualReport)):
        if row.readers:
            eligible = candidates(db, row)
            save_readers(db, row, operator, [uid for uid in row.readers if uid in eligible])


def save_readers(db, row, actor, readers):
    before, after = set(row.readers), set(readers)
    for uid in sorted(before ^ after):
        audit(db, actor, "授权个人 PDF" if uid in after else "撤销个人 PDF 授权", row.id, uid)
    row.readers = readers


def view(db, row, managing):
    result = dict(id=row.id, subject=db.get(User, row.subject_id).name, subject_id=row.subject_id,
                  project=db.get(Project, row.project_id).name, project_id=row.project_id,
                  edition=row.edition, uploaded_at=row.uploaded_at)
    if managing:
        result.update(revision=row.revision, readers=row.readers, candidates=candidates(db, row))
    return result


@router.get("/personal-pdfs")
def listing(project: str | None = None, db: Session = Depends(database), actor: User = Depends(current_user)):
    query = select(ManualReport).order_by(ManualReport.uploaded_at.desc(), ManualReport.id)
    if project:
        require_project_staff(db, actor, project)
        query = query.where(ManualReport.project_id == project)
    return [view(db, row, bool(project)) for row in db.scalars(query)
            if project or (actor.id in row.readers and actor.id in candidates(db, row))]


@router.post("/projects/{project}/personal-pdfs/{subject}/{edition}", status_code=201)
def upload(project: str, subject: str, edition: Edition, content: bytes = Body(media_type="application/pdf"),
           revision: int | None = None, db: Session = Depends(database), actor: User = Depends(staff)):
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(413, "单份 PDF 不能超过 10 MB")
    if not content.startswith(b"%PDF-") or b"%%EOF" not in content[-2048:]:
        raise HTTPException(422, "请选择完整的 PDF 文件")
    participant(db, project, subject)
    row = db.scalar(select(ManualReport).filter_by(project_id=project, subject_id=subject, edition=edition))
    if row:
        if row.readers or revision != row.revision:
            raise HTTPException(409, "请刷新并撤销所有授权后再替换文件")
        row.revision += 1
        row.uploaded_at = timestamp()
    else:
        row = ManualReport(project_id=project, subject_id=subject, edition=edition)
        db.add(row)
    row.content = content
    db.flush()
    audit(db, actor.id, "上传个人 PDF", row.id, f"{project}/{subject}/{edition} V{row.revision}")
    db.commit()
    return view(db, row, True)


@router.put("/personal-pdfs/{file}/readers")
def authorize(file: str, body: Readers, db: Session = Depends(database), actor: User = Depends(staff)):
    row = get_or_404(db, ManualReport, file)
    require_project_staff(db, actor, row.project_id)
    if body.revision != row.revision:
        raise HTTPException(409, "文件或授权已变化，请刷新后重试")
    if not set(body.readers).issubset(candidates(db, row)):
        raise HTTPException(422, "阅读人不符合当前报告类型或组织关系")
    save_readers(db, row, actor.id, sorted(set(body.readers)))
    db.commit()
    return view(db, row, True)


@router.get("/personal-pdfs/{file}/preview")
def preview(file: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, ManualReport, file)
    if not project_staff(db, actor, row.project_id) and not (
            actor.id in row.readers and actor.id in candidates(db, row)):
        audit(db, actor.id, "拒绝查阅个人 PDF", row.id)
        db.commit()
        raise HTTPException(404, "报告不存在或未授权")
    content = row.content
    audit(db, actor.id, "查阅个人 PDF", row.id, row.edition)
    db.commit()
    return Response(content, media_type="application/pdf", headers={
        "Cache-Control": "private, no-store", "Content-Disposition": "inline; filename=report.pdf",
        "X-Content-Type-Options": "nosniff"})
