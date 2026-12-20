"""Lifecycle controls independent of immutable bank and competency versions."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StrictBool
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.assessment.workflow import CompetencyModel
from app.platform.auth import staff
from app.core.common import audit, get_or_404
from app.core.db import Base, database
from app.core.models import Project, QuestionBank, User

router = APIRouter(tags=["assessment"])


class ModelOptions(Base):
    __tablename__ = "assessment_model_options"
    model_id: Mapped[str] = mapped_column(ForeignKey("assessment_competency_models.id"), primary_key=True)
    active: Mapped[bool] = mapped_column(default=True)
    audience: Mapped[str] = mapped_column(default="")


class BankOptions(Base):
    __tablename__ = "assessment_bank_options"
    bank_id: Mapped[str] = mapped_column(ForeignKey("question_banks.id"), primary_key=True)
    active: Mapped[bool] = mapped_column(default=True)


class Availability(BaseModel):
    active: StrictBool
    previous: StrictBool | None = None


class Edition(Base):
    """Additional metadata for immutable model and question-bank versions."""
    __tablename__ = "catalog_editions"
    kind: Mapped[str] = mapped_column(primary_key=True)
    version_id: Mapped[str] = mapped_column(primary_key=True)
    info: Mapped[dict] = mapped_column(JSON)


def edition(db, kind, key):
    row = db.get(Edition, (kind, key))
    return row.info if row else {}


def model_view(db, model, *, detail=True):
    options = db.get(ModelOptions, model.id)
    metadata = {"id": model.id, "name": model.name, "version": model.version,
                "active": options.active if options else True, "audience": options.audience if options else ""}
    metadata.update(edition(db, "model", model.id))
    if detail:
        metadata.update(items=model.items, created_at=model.created_at)
    return metadata


def require_model(db, model_id):
    model = db.get(CompetencyModel, model_id, with_for_update=True)
    if not model or edition(db, "model", model_id).get("deleted"):
        raise HTTPException(404, "模型版本不存在")
    if not model_view(db, model, detail=False)["active"]:
        raise HTTPException(409, "能力模型版本已停用，请选用其他版本")
    return model


def bank_options(db, bank):
    option = db.get(BankOptions, bank.id)
    bound = next((q["model_id"] for q in bank.items if q.get("model_id")), None)
    model = model_view(db, get_or_404(db, CompetencyModel, bound), detail=False) if bound else None
    return {"active": option.active if option else True, "model": model, **edition(db, "bank", bank.id)}


def check_available(db, bank):
    db.get(QuestionBank, bank.id, with_for_update=True)
    if edition(db, "bank", bank.id).get("deleted"):
        raise HTTPException(404, "题本版本不存在")
    options = bank_options(db, bank)
    if not options["active"]:
        raise HTTPException(409, "题本版本已停用，请选用其他版本")
    if options["model"] and not options["model"]["active"]:
        raise HTTPException(409, "该题本绑定的模型版本已停用，请选用其他题本")


def change(db, actor, key, command, *, model):
    entity, meta, label = ((CompetencyModel, ModelOptions, "能力模型") if model
                           else (QuestionBank, BankOptions, "题本"))
    row = db.scalar(select(entity).where(entity.id == key).with_for_update())
    if row is None or edition(db, "model" if model else "bank", key).get("deleted"):
        raise HTTPException(404, "版本不存在")
    if command.active and edition(db, "model" if model else "bank", key).get("draft"):
        raise HTTPException(409, "草稿须补全并另存为完整版本后使用")
    options = db.get(meta, key)
    active = options.active if options else True
    if command.previous is not None and active != command.previous:
        raise HTTPException(409, "版本状态已变化，请重新加载")
    if active != command.active:
        if options is None:
            options = ModelOptions(model_id=key) if model else BankOptions(bank_id=key)
            db.add(options)
        options.active = command.active
        audit(db, actor.id, ("启用" if command.active else "停用") + label, key, f"V{row.version}")
        db.commit()
    return {"id": key, "active": command.active}


def archive_version(db, actor, kind, key):
    from app.platform.workspace import Wizard

    model = kind == "model"
    row = db.get(CompetencyModel if model else QuestionBank, key, with_for_update=True)
    info = edition(db, kind, key)
    if not row or info.get("deleted"):
        raise HTTPException(404, "版本不存在")
    if model:
        deleted = {e.version_id for e in db.scalars(select(Edition).where(Edition.kind == "bank"))
                   if e.info.get("deleted")}
        if any(b.id not in deleted and any(q.get("model_id") == key for q in b.items)
               for b in db.scalars(select(QuestionBank))):
            raise HTTPException(409, "已有题本引用该模型版本，可停用，不可删除")
    elif (db.scalar(select(Project.id).where(Project.bank_id == key).limit(1))
          or any(data["fields"].get("bank") == key for data in db.scalars(select(Wizard.data)))):
        raise HTTPException(409, "已有项目或向导草稿引用该题本版本，可停用，不可删除")
    # Retain the original edition and version sequence for historical audit.
    db.merge(Edition(kind=kind, version_id=key, info={**info, "deleted": True}))
    audit(db, actor.id, "删除模型版本" if model else "删除题本版本", key, f"{row.name} V{row.version}")
    db.commit()
    return {"id": key, "deleted": True}


@router.delete("/banks/{bank}")
def delete_bank(bank: str, db: Session = Depends(database), actor: User = Depends(staff)):
    return archive_version(db, actor, "bank", bank)


@router.delete("/competency-models/{model_id}")
def delete_model(model_id: str, db: Session = Depends(database), actor: User = Depends(staff)):
    return archive_version(db, actor, "model", model_id)


@router.put("/banks/{bank}/availability")
def bank_status(bank: str, command: Availability, db: Session = Depends(database), actor: User = Depends(staff)):
    return change(db, actor, bank, command, model=False)


@router.put("/competency-models/{model_id}/availability")
def model_status(model_id: str, command: Availability, db: Session = Depends(database), actor: User = Depends(staff)):
    return change(db, actor, model_id, command, model=True)
