"""Private draft settings. Resolving a rule never grants access."""
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.models import User


class ReaderPreset(Base):
    __tablename__ = "report_reader_presets"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    rule: Mapped[dict] = mapped_column(JSON)


class ReportPreset(Base):
    __tablename__ = "individual_reader_presets"
    report_id: Mapped[str] = mapped_column(ForeignKey("reports.id"), primary_key=True)
    rule: Mapped[dict | None] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


def effective(db, report):
    override = db.get(ReportPreset, report.id)
    return override.rule if override else preset(db, report.project_id)


def freeze_granted(db, project):
    from app.reports import grants
    from app.core.models import Report
    old = preset(db, project)
    for report in db.scalars(select(Report).where(Report.project_id == project)):
        if not db.get(ReportPreset, report.id) and (grants.revision(db, report) or grants.entries(db, report)):
            db.add(ReportPreset(report_id=report.id, rule=old))


class ReaderRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    include_self: StrictBool = False
    all_managers: StrictBool = False
    manager_levels: list[Annotated[int, Field(ge=1, le=100, strict=True)]] = Field(default_factory=list, max_length=100)
    specified_ids: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(default_factory=list, max_length=250)

    @model_validator(mode="after")
    def consistent(self):
        if self.all_managers and self.manager_levels:
            raise ValueError("上级层数和全部上级只能选一项")
        if len(set(self.manager_levels)) != len(self.manager_levels) or len(set(self.specified_ids)) != len(self.specified_ids):
            raise ValueError("请去掉重复的层级和指定人员")
        if not (self.include_self or self.manager_levels or self.all_managers or self.specified_ids):
            raise ValueError("请至少选一类授权对象，或清除预设")
        return self


def preset(db, project):
    row = db.get(ReaderPreset, project)
    return row.rule if row else None


def save_preset(db, project, rule):
    if rule is None:
        previous = db.get(ReaderPreset, project)
        if previous:
            db.delete(previous)
        return
    validate_people(db, rule)
    db.merge(ReaderPreset(project_id=project, rule=rule.model_dump()))


def validate_people(db, rule):
    ids = set(rule.specified_ids)
    if ids and ids != set(db.scalars(select(User.id).where(User.active.is_(True), User.id.in_(ids)))):
        raise HTTPException(422, "指定对象须为在职人员，请刷新后核对")


def resolve(db, row):
    """Resolve the live chain for this subject. Never substitute a missing level."""
    rule = effective(db, row)
    person = db.get(User, row.subject_id)
    people, issues = {}, []
    if not person or not person.active:
        return people, ["被评人已停用"]

    def include(user, kind):
        people.setdefault(user.id, {"id": user.id, "name": user.name, "active": True, "type": kind})

    if not rule or rule["include_self"]:
        include(person, "self")
    levels = set(rule["manager_levels"]) if rule else set()
    every = not rule or rule["all_managers"]
    seen = {person.id}
    depth = 0
    while person.manager_id and (every or levels):
        person = db.get(User, person.manager_id)
        if not person or not person.active or person.id in seen:
            issues.append("上级链不完整，请核对组织")
            break
        seen.add(person.id)
        depth += 1
        if every or depth in levels:
            include(person, "manager")
        levels.discard(depth)
    if levels or (every and depth == 0 and rule):
        issues.append("未找到预设的上级层级")
    for uid in rule["specified_ids"] if rule else []:
        user = db.get(User, uid)
        if user and user.active:
            include(user, "specified")
        else:
            issues.append("指定对象已停用")
    if len(people) > 250:
        issues.append("单份报告的授权对象超过 250 人，请逐份处理")
    return people, issues
