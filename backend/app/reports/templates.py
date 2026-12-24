"""Report authoring. All previews are local and never authorize a reader."""
from time import monotonic
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import Field
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.reports import grants
from app.platform.auth import staff
from app.core.common import audit, get_or_404, locked_project, participants
from app.core.db import Base, database, identifier, timestamp
from app.platform.integrations import write_report
from app.core.models import Project, Report, User
from app.reports.reader_rules import ReaderRule, ReportPreset, effective, resolve, validate_people
from app.scoring.runs import current_scores, ReportSource
from app.platform.workspace import Input, Name, Revision, Update, checked, config, save_config

router = APIRouter(tags=["authoring"])
TemplateName = Literal["personal", "team"]
Section = Literal["summary", "strengths", "development", "actions", "feedback"]


class Template(Input):
    title: Name = "360° 个人发展报告"
    color: str = Field(default="#176c80", pattern=r"^#[0-9a-fA-F]{6}$")
    intro: str = Field(default="本报告汇总本次测评结果，供个人发展参考。", max_length=500)
    instructions: str = Field(default="", max_length=3000)
    published: bool = True


def active_template(db, code="personal"):
    rows = db.scalars(select(Revision).where(Revision.name == "report:" + code).order_by(Revision.version.desc()))
    for row in rows:
        if row.data["published"]:
            return {"revision": row.version, **{k: row.data[k] for k in ("title", "color", "intro")}}
    return {"revision": 0, **defaults(code).model_dump(include={"title", "color", "intro"})}


def defaults(code):
    return Template() if code == "personal" else Template(title="团队对比报告", intro="仅展示满足最小样本量的统计值。")


@router.get("/report-templates/{template}")
def template_detail(template: TemplateName, db: Session = Depends(database), _: User = Depends(staff)):
    key = "report:" + template
    rows = db.scalars(select(Revision).where(Revision.name == key).order_by(Revision.version.desc()))
    return {**config(db, key, defaults(template).model_dump()), "active": active_template(db, template),
            "history": [{"revision": r.version, "updated": r.created_at, "data": r.data} for r in rows]}


@router.put("/report-templates/{template}")
def set_template(template: TemplateName, payload: Update, db: Session = Depends(database), actor: User = Depends(staff)):
    result = save_config(db, actor, "report:" + template, payload.revision, checked(Template, payload.data), "保存报告模板")
    db.commit()
    return result


@router.post("/report-templates/preview")
def preview(payload: Template, _: User = Depends(staff)):
    return {**payload.model_dump(exclude={"instructions"}), "sample": "示例样本 · 沟通协作 4.20 · 目标管理 3.75",
            "source": "local"}


class Generation(Base):
    __tablename__ = "report_generation_events"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    subject: Mapped[str]
    report: Mapped[str | None] = mapped_column(ForeignKey("reports.id"), index=True)
    actor: Mapped[str]
    source: Mapped[str]
    section: Mapped[str]
    elapsed_ms: Mapped[int]
    created_at: Mapped[str] = mapped_column(default=timestamp)
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict)


def record(db, actor, row, source, start, section="all"):
    data = {"content": row.content, "template": active_template(db)} if section == "all" else {}
    db.add(Generation(project=row.project_id, subject=row.subject_id, report=row.id, actor=actor.id,
                      source=source, section=section, elapsed_ms=int((monotonic()-start)*1000), snapshot=data))


def original(db, row):
    # Corrections establish a new restore point. Several can occur in the same second.
    return db.scalar(select(Generation).where(Generation.report == row.id, Generation.section == "all")
                     .order_by(Generation.snapshot["revision"].as_integer().desc().nulls_last()))


def public_style(db, row):
    event = original(db, row)
    return event.snapshot["template"] if event else None


def logs(db, query):
    return [{"id": e.id, "report": e.report, "subject": db.get(User, e.subject).name, "section": e.section,
             "source": e.source, "time": e.created_at, "elapsed_ms": e.elapsed_ms,
             "reason": {"failed": "正文生成失败，请核对计分结果后重试",
                        "template_fallback": "外部生成不可用，已采用本地模板"}.get(e.source, "")}
            for e in db.scalars(query.order_by(Generation.created_at.desc(), Generation.id.desc()).limit(500))]


@router.get("/reports/{report}/generation-logs")
def history(report: str, db: Session = Depends(database), _: User = Depends(staff)):
    return logs(db, select(Generation).where(Generation.report == report))


@router.get("/projects/{project}/report-jobs")
def jobs(project: str, db: Session = Depends(database), _: User = Depends(staff), overview: bool = False):
    current = current_scores(db, get_or_404(db, Project, project))
    pending = {r.subject_id for r in db.scalars(select(Report).where(
        Report.project_id == project, Report.status.notin_(("published", "superseded"))))}
    subjects = []
    for p in participants(db, project):
        sid = p.subject_id
        state = "待计分" if sid not in current else "已有待发送版本" if sid in pending else "可生成"
        subjects.append({"id": sid, "subject": db.get(User, sid).name, "state": state})
    result = {"subjects": subjects, "events": logs(db, select(Generation).where(Generation.project == project))}
    if overview:
        # Use the same score snapshot and revision check as the individual changes endpoint.
        reports = db.execute(select(Report, ReportSource, ReportPreset)
            .outerjoin(ReportSource, ReportSource.report_id == Report.id)
            .outerjoin(ReportPreset, ReportPreset.report_id == Report.id)
            .where(Report.project_id == project))
        versions = {}
        for report, source, override in reports:
            score = current.get(report.subject_id)
            versions[report.id] = {
                "changed": bool(score and (score[0] != report.score or (source.run_id if source else None) != score[1])),
                "needs_recalculation": not score, "override": bool(override),
                "rule": override.rule if override else None,
            }
        result["versions"] = versions
    return result


@router.get("/reports/{report}/changes")
def changes(report: str, db: Session = Depends(database), _: User = Depends(staff)):
    row = get_or_404(db, Report, report)
    current = current_scores(db, db.get(Project, row.project_id), row.subject_id).get(row.subject_id)
    old = db.get(ReportSource, report)
    return {"original": row.score.get("overall"), "current": current[0].get("overall") if current else None,
            "needs_recalculation": not current, "changed": bool(current and (
                current[0] != row.score or (old.run_id if old else None) != current[1]))}


class Regenerate(Input):
    revision: int = Field(ge=1)
    restore: bool = False


@router.post("/reports/{report}/sections/{section}/generate")
def generate(report: str, section: Section, payload: Regenerate, db: Session = Depends(database),
             actor: User = Depends(staff)):
    start = monotonic()
    row = get_or_404(db, Report, report)
    if row.revision != payload.revision or row.status in ("published", "superseded"):
        raise HTTPException(409, "报告状态或版本已变化")
    if payload.restore:
        event = original(db, row)
        if not event:
            raise HTTPException(409, "历史报告未记录初始正文")
        value, source = event.snapshot["content"][section], "original"
    else:
        content, source = write_report(row.score, template_only=True)
        value = getattr(content, section)
    record(db, actor, row, source, start, section)
    audit(db, actor.id, "预览报告章节", report, section)
    db.commit()
    return {"value": value, "source": source, "revision": row.revision}


@router.get("/reports/{report}/reader-rule")
def rule_detail(report: str, db: Session = Depends(database), _: User = Depends(staff)):
    row = get_or_404(db, Report, report)
    local = db.get(ReportPreset, report)
    people, issues = resolve(db, row)
    return {"revision": row.revision, "override": bool(local), "rule": effective(db, row),
            "readers": list(people.values()), "issues": issues,
            "editable": row.status not in ("published", "superseded") and not grants.revision(db, row)
                        and not grants.entries(db, row)}


@router.put("/reports/{report}/reader-rule")
@router.delete("/reports/{report}/reader-rule")
def set_rule(report: str, revision: int, payload: ReaderRule | None = None,
             db: Session = Depends(database), actor: User = Depends(staff), *, request: Request):
    row = get_or_404(db, Report, report)
    locked_project(db, row.project_id)
    db.refresh(row)
    if revision != row.revision or not rule_detail(report, db, actor)["editable"]:
        raise HTTPException(409, "已有授权记录或版本变化，请重新核对")
    local = db.get(ReportPreset, report)
    if request.method == "PUT":
        if not payload:
            raise HTTPException(422, "请填写读者范围")
        validate_people(db, payload)
        db.merge(ReportPreset(report_id=report, rule=payload.model_dump()))
    elif local:
        db.delete(local)
    row.revision += 1
    audit(db, actor.id, "调整单份报告读者预设", report, request.method)
    db.commit()
    return rule_detail(report, db, actor)
