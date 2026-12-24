"""Performance imports and project-relative talent sources."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from math import isfinite
from statistics import mean
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.platform.auth import staff
from app.core.common import require_project_staff
from app.core.common import audit, get_or_404
from app.core.db import Base, database, identifier, timestamp
from app.core.models import EmployeeProfile, Participant, Project, User
from app.scoring.calculator import rounded

router = APIRouter(prefix="/talent", tags=["talent"])
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Key = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,63}$")]
LOCAL = timezone(timedelta(hours=8))


class TalentSource(Base):
    __tablename__ = "talent_sources"
    key: Mapped[str] = mapped_column(primary_key=True)
    name: Mapped[str]
    unit: Mapped[str]
    maximum: Mapped[float]


class TalentValue(Base):
    __tablename__ = "talent_values"
    person: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    source: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[float]


class ImportLog(Base):
    __tablename__ = "talent_imports"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    created_at: Mapped[str] = mapped_column(default=timestamp)
    detail: Mapped[dict] = mapped_column(JSON)


class Source(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    key: Key
    name: Text
    unit: Text = "分"
    max: float = Field(default=100, gt=0, le=1000000)


def year_of(project):
    if project.start_at:
        return datetime.fromisoformat(project.start_at).astimezone(LOCAL).year
    return project.rules.get("year", datetime.now(LOCAL).year)


def sources(db, year=None):
    if year is None:
        year = datetime.now(LOCAL).year
    items = [
        Source(key="perfCur", name=f"{year} 年度综合绩效（当年度）"),
        Source(key="perfPrev", name=f"{year-1} 年度综合绩效（上一年度）"),
        Source(key="pot", name="锐途 · 潜力评估"),
        Source(key="ruitu", name="锐途 · 管理能力"),
    ]
    items.extend(Source(key=s.key, name=s.name, unit=s.unit, max=s.maximum)
                 for s in db.scalars(select(TalentSource).order_by(TalentSource.key)))
    return {s.key: s for s in items}


def source_id(key, year):
    # The same calendar year remains the same record when the project changes.
    return {"perfCur": f"perf:{year}", "perfPrev": f"perf:{year-1}"}.get(key, key)


@router.get("/sources")
def source_list(project: str, db: Session = Depends(database), actor: User = Depends(staff),
                log_id: str | None = None):
    require_project_staff(db, actor, project)
    year = year_of(get_or_404(db, Project, project))
    catalog = sources(db, year)
    ids = {source_id(k, year): k for k in catalog}
    data = defaultdict(dict)
    subjects = select(Participant.subject_id).where(Participant.project_id == project)
    for row in db.scalars(select(TalentValue).where(TalentValue.source.in_(list(ids)), TalentValue.person.in_(subjects))):
        data[row.person][ids[row.source]] = row.value
    query = select(ImportLog).where(ImportLog.detail["project"].as_string() == project)
    if log_id is not None:
        log = db.scalar(query.where(ImportLog.id == log_id))
        if not log:
            raise HTTPException(404, "未找到本项目的导入记录")
        return {"id": log.id, "time": log.created_at, **log.detail}
    logs = [{"id": log.id, "time": log.created_at, **{k: v for k, v in log.detail.items() if k != "rows"}}
            for log in db.scalars(query.order_by(ImportLog.created_at.desc(), ImportLog.id.desc()))]
    return {"sources": list(catalog.values()), "values": data, "logs": logs}


class InputRow(BaseModel):
    no: str = Field(default="", max_length=128)
    name: str = Field(default="", max_length=128)
    values: list[Annotated[str, Field(max_length=128)]] = Field(min_length=1, max_length=40)


class ImportInput(BaseModel):
    project: Text
    external: Text
    file: str = Field(min_length=1, max_length=255)
    target: Key
    create: Source | None = None
    rows: list[InputRow] = Field(min_length=1, max_length=5000)
    preview_ids: list[str | None] | None = None


def parse_score(text):
    number = float(text.strip().replace(",", "").replace("，", "").rstrip("%％"))
    if not isfinite(number) or number < 0 or number > 1e12:
        raise ValueError
    return number


def matched_rows(db, rows, maximum):
    numbers, names = {}, defaultdict(list)
    from app.platform.directory import assessment_scope
    query = select(User, EmployeeProfile).outerjoin(EmployeeProfile).where(User.active.is_(True))
    for user, profile in db.execute(assessment_scope(query)):
        if profile and profile.employee_no:
            numbers[profile.employee_no] = user
        names[user.name.strip()].append(user)
    output = []
    for i, row in enumerate(rows, 2):
        no, name = row.no.strip(), row.name.strip()
        matches = names[name]
        person = numbers.get(no) if no else (matches[0] if len(matches) == 1 else None)
        result = {"row": i, "id": person.id if person else None, "name": person.name if person else name,
                  "no": no, "error": "", "value": None, "capped": False}
        if not person:
            result["error"] = "同名人员，请填写工号" if not no and len(matches) > 1 else "未匹配到在职人员"
        elif name and name != person.name.strip():
            result["error"] = "工号与姓名不符"
        else:
            try:
                value = mean(parse_score(s) for s in row.values)
                result.update(value=rounded(min(value, maximum), 1), capped=value > maximum)
            except ValueError:
                result["error"] = "数值无法识别"
        output.append(result)
    counts = Counter(r["id"] for r in output if not r["error"])
    for r in output:
        if not r["error"] and counts[r["id"]] > 1:
            r["error"] = "人员重复"
    return output


@router.post("/import")
def import_values(payload: ImportInput, db: Session = Depends(database), actor: User = Depends(staff)):
    require_project_staff(db, actor, payload.project)
    year = year_of(get_or_404(db, Project, payload.project))
    catalog = sources(db, year)
    key = payload.target
    source = catalog.get(key)
    if payload.create:
        if source or payload.create.key != key:
            raise HTTPException(409, "数据源标识已存在或不一致")
        source = payload.create
    if not source:
        raise HTTPException(400, "请选择数据源")
    rows = matched_rows(db, payload.rows, source.max)
    subjects = set(db.scalars(select(Participant.subject_id).where(Participant.project_id == payload.project)))
    for row in rows:
        if not row["error"] and row["id"] not in subjects:
            row.update(error="人员不在该项目被评人范围内", value=None)
    valid = [r for r in rows if not r["error"]]
    if payload.preview_ids is None:
        return {"rows": rows}
    if payload.preview_ids != [None if r["error"] else r["id"] for r in rows]:
        raise HTTPException(409, "花名册或导入内容已变化，请重新预览")
    if not valid:
        raise HTTPException(400, "没有可导入的数据")
    if payload.create:
        db.add(TalentSource(key=key, name=source.name, unit=source.unit, maximum=source.max))
    target = source_id(key, year)
    existing = {r.person: r for r in db.scalars(select(TalentValue).where(TalentValue.source == target))}
    for row in valid:
        if row["id"] in existing:
            existing[row["id"]].value = row["value"]
        else:
            db.add(TalentValue(person=row["id"], source=target, value=row["value"]))
    detail = dict(who=actor.name, file=payload.file, external=payload.external, target=source.name,
                  ok=len(valid), fail=len(rows)-len(valid), capped=sum(r["capped"] for r in valid))
    db.add(ImportLog(detail={**detail, "project": payload.project, "rows": rows}))
    audit(db, actor.id, "导入数据结果", target, f"成功 {len(valid)} 条")
    db.commit()
    return detail


@router.delete("/imports/{key}")
def remove_log(key: str, db: Session = Depends(database), actor: User = Depends(staff),
               project: str | None = None):
    log = get_or_404(db, ImportLog, key)
    owner = log.detail.get("project")
    if not owner or (project is not None and owner != project):
        raise HTTPException(404, "未找到本项目的导入记录")
    require_project_staff(db, actor, owner)
    db.delete(log)
    audit(db, actor.id, "删除导入记录", key)
    db.commit()
    return {"deleted": key}
