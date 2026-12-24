"""Nine-box definitions and role-scoped placement."""
from bisect import bisect_right
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import JSON, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.platform.auth import current_user, staff
from app.core.common import audit, get_or_404, is_staff, manages, require_project_staff
from app.core.db import Base, database, identifier, timestamp
from app.core.models import EmployeeProfile, Participant, Project, QuestionBank, User
from app.scoring.runs import current_scores
from app.talent.performance import TalentValue, Text, source_id, sources, year_of

router = APIRouter(prefix="/talent/boxes", tags=["ninebox"])


class NineBox(Base):
    __tablename__ = "nine_boxes"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    owner: Mapped[str]
    created: Mapped[str] = mapped_column(default=timestamp)
    config: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


class Axis(BaseModel):
    src: Literal["360", "ext"]
    key: str = ""
    pid: str = ""
    follow: bool = True
    modelId: str = Field(default="", max_length=64)
    scope: str = Field(default="all", pattern=r"^(all|dim:.+|code:.+)$", max_length=110)


class Cuts(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    x: tuple[float, float]
    y: tuple[float, float]


class Config(BaseModel):
    name: Text
    x: Axis
    y: Axis
    cuts: Cuts
    cutsByLevel: dict[Text, Cuts] = Field(default_factory=dict, max_length=100)
    cells: list[Text] = Field(min_length=9, max_length=9)
    showNames: bool = False
    on: bool = True
    granted: bool = False


def validate_model(db, axis, project):
    if not axis.modelId:
        return
    bank = get_or_404(db, QuestionBank, project.bank_id)
    items = [q for q in bank.items if q.get("kind") == "scale"]
    if not items or any(q.get("model_id") != axis.modelId for q in items):
        raise HTTPException(409, "所选项目与坐标轴的能力模型版本不一致")
    if axis.scope.startswith("dim:") and not any(q["dimension"] == axis.scope[4:] for q in items):
        raise HTTPException(422, "所选维度不属于当前题本")
    if axis.scope.startswith("code:") and not any(q["id"] == axis.scope[5:] for q in items):
        raise HTTPException(422, "所选题号不属于当前题本")


def validate(db, config):
    catalog = sources(db)
    if config.x.src == config.y.src == "ext" and config.x.key == config.y.key:
        raise HTTPException(400, "横纵轴不能使用同一外部数据源")
    for key in ("x", "y"):
        axis = getattr(config, key)
        if axis.src == "ext":
            if axis.modelId:
                raise HTTPException(422, "外部数据源不使用能力模型")
            if axis.key not in catalog:
                raise HTTPException(400, "数据源不存在")
            low, high = 0, catalog[axis.key].max
        else:
            if axis.modelId:
                from app.assessment.workflow import CompetencyModel
                get_or_404(db, CompetencyModel, axis.modelId)
            if not axis.follow:
                validate_model(db, axis, get_or_404(db, Project, axis.pid))
            low, high = 1, 5
        for cut in (config.cuts, *config.cutsByLevel.values()):
            a, b = getattr(cut, key)
            if not low <= a < b <= high:
                raise HTTPException(400, f"{key} 轴分界须在 {low} 到 {high} 之间且依次递增")


def view(box):
    return dict(id=box.id, owner=box.owner, created=box.created, revision=box.revision, **box.config)


def access(actor, box):
    return is_staff(actor) or (actor.role == "manager" and box.config["on"] and box.config["granted"])


@router.get("")
def boxes(db: Session = Depends(database), actor: User = Depends(current_user)):
    return [view(box) for box in db.scalars(select(NineBox).order_by(NineBox.created, NineBox.id))
            if access(actor, box)]


@router.post("", status_code=201)
def create(config: Config, db: Session = Depends(database), actor: User = Depends(staff)):
    validate(db, config)
    box = NineBox(owner=actor.name, config=config.model_dump(mode="json"))
    db.add(box)
    db.flush()
    audit(db, actor.id, "新增九宫格", box.id)
    db.commit()
    return view(box)


def checked(db, key, revision):
    box = get_or_404(db, NineBox, key)
    if revision != box.revision:
        raise HTTPException(409, "配置已更新，请刷新后重试")
    return box


@router.put("/{key}")
def update(key: str, revision: int, config: Config, db: Session = Depends(database), actor: User = Depends(staff)):
    box = checked(db, key, revision)
    validate(db, config)
    box.config = config.model_dump(mode="json")
    audit(db, actor.id, "更新九宫格", key, f"启用={config.on}, 授权={config.granted}")
    db.commit()
    return view(box)


@router.delete("/{key}")
def remove(key: str, revision: int, db: Session = Depends(database), actor: User = Depends(staff)):
    db.delete(checked(db, key, revision))
    audit(db, actor.id, "删除九宫格", key)
    db.commit()
    return {"deleted": key}


def weighted(score, scope):
    # Legacy other-only snapshots are never treated as four-way scores.
    if "weights" not in score:
        return None
    if scope == "all":
        return score["overall"]
    if scope.startswith("dim:"):
        return score["dimensions"].get(scope[4:], {}).get("weighted")
    return score["items"].get(scope[5:])


def axis_data(db, axis, project, catalog):
    if axis.src == "ext":
        target = source_id(axis.key, year_of(project))
        values = db.execute(select(TalentValue.person, TalentValue.value).where(TalentValue.source == target))
        return catalog[axis.key].name, dict(values.all())
    pid = project.id if axis.follow else axis.pid
    source = get_or_404(db, Project, pid)
    validate_model(db, axis, source)
    name = source.name
    values = current_scores(db, source)
    label = "全部能力项均分" if axis.scope == "all" else axis.scope.split(":", 1)[1]
    return f"{name} · 总分（加权） · {label}", {uid: weighted(score, axis.scope) for uid, (score, _) in values.items()}


def distribution(db, config, project, actor):
    if is_staff(actor):
        require_project_staff(db, actor, project.id)
        for axis in (config.x, config.y):
            if axis.src != "ext" and not axis.follow:
                require_project_staff(db, actor, axis.pid)
    else:
        from app.assessment.api import visible_project
        for axis in (config.x, config.y):
            if axis.src == "360" and not axis.follow and not visible_project(db, get_or_404(db, Project, axis.pid), actor):
                raise HTTPException(403, "无权查看固定项目")
    catalog = sources(db, year_of(project))
    xlabel, xs = axis_data(db, config.x, project, catalog)
    ylabel, ys = axis_data(db, config.y, project, catalog)
    rows = []
    allowed = set(db.scalars(select(Participant.subject_id).where(Participant.project_id == project.id)))
    from app.core.config import settings
    people = select(User, EmployeeProfile).outerjoin(EmployeeProfile).where(User.active.is_(True)).order_by(User.name)
    if not settings.dual:
        people = people.where(User.role.not_in(["admin", "hr"]))
    from app.platform.directory import assessment_scope
    for user, profile in db.execute(assessment_scope(people)):
        if not manages(db, actor, user.id):
            continue
        level = profile.level if profile else None
        cuts = config.cutsByLevel.get(level, config.cuts)
        x, y = (xs.get(user.id), ys.get(user.id)) if user.id in allowed else (None, None)
        cell = None if x is None or y is None else bisect_right(cuts.y, y)*3 + bisect_right(cuts.x, x)
        rows.append(dict(id=user.id, name=user.name, department=user.department, level=level,
                         x=x, y=y, cell=cell, cuts=cuts))
    return {"x": xlabel, "y": ylabel, "rows": rows}


@router.get("/{key}/grid")
def grid(key: str, project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    box = get_or_404(db, NineBox, key)
    if not access(actor, box):
        raise HTTPException(403, "九宫格未开放")
    row = get_or_404(db, Project, project)
    if not is_staff(actor):
        from app.assessment.api import visible_project
        if not visible_project(db, row, actor):
            raise HTTPException(403, "项目未开放")
    return distribution(db, Config.model_validate(box.config), row, actor)


@router.post("/preview")
def preview(config: Config, project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    validate(db, config)
    return distribution(db, config, get_or_404(db, Project, project), actor)
