"""Scoped reporting, revalidated exports and requests for unapproved operations."""
import csv
from collections import Counter, defaultdict
from io import StringIO
from statistics import mean
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import Field
from sqlalchemy import JSON, func, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.platform.auth import admin, current_user, staff
from app.assessment.wording import custom_prompts, project_items, project_prompts
from app.core.common import audit, get_or_404, require_project_staff
from app.core.db import Base, database, identifier, timestamp
from app.reports.development import Material
from app.platform.directory import DirectoryEntry, identity
from app.reports.grants import can_read
from app.core.models import EmployeeProfile, Participant, Project, QuestionBank, Report, Score, Task, User
from app.core.receipts import digest
from app.reports.templates import active_template
from app.platform.workspace import Input, Name, Note, config, save_config

router = APIRouter(tags=["analysis"])


class Limits(Input):
    revision: int = Field(ge=0)
    export_disabled: bool


@router.get("/roles")
def roles(db: Session = Depends(database), _: User = Depends(staff)):
    return {role: identity(db, User(id="role-" + role, role=role, department=""))["permissions"]
            for role in ("employee", "manager", "hr", "admin")}


def permissions(db, user):
    return config(db, "limit:" + user.id, {"export_disabled": False})


@router.get("/people/{person}/permissions")
def read_limits(person: str, db: Session = Depends(database), _: User = Depends(admin)):
    user = get_or_404(db, User, person)
    return {**permissions(db, user), "role": user.role, "permissions": identity(db, user)["permissions"]}


@router.put("/people/{person}/permissions")
def set_limits(person: str, payload: Limits, db: Session = Depends(database), actor: User = Depends(admin)):
    user = get_or_404(db, User, person)
    result = save_config(db, actor, "limit:" + user.id, payload.revision,
                         {"export_disabled": payload.export_disabled}, "调整匿名统计导出权限")
    db.commit()
    return result


class Comparison(Input):
    kind: Literal["scores", "progress", "relations", "reports"] = "scores"
    projects: list[Name] = Field(default_factory=list, max_length=100)
    people: list[Name] = Field(default_factory=list, max_length=500)
    dimensions: list[Name] = Field(default_factory=list, max_length=100)
    group: Literal["project", "department", "position", "person"] = "project"


def compare(db, actor, data, export=False):
    query = select(Report).where(Report.status == "published").order_by(Report.version.desc())
    if data.projects:
        query = query.where(Report.project_id.in_(data.projects))
    if data.people:
        query = query.where(Report.subject_id.in_(data.people))
    groups, seen, columns = defaultdict(list), set(), set()
    minimum = max(3, config(db, "parameters")["data"].get("min_sample", 3))
    for row in db.scalars(query):
        key = row.project_id, row.subject_id
        if key in seen or not can_read(db, row, actor):
            continue
        if export:
            require_project_staff(db, actor, row.project_id)
        seen.add(key)
        user, project = db.get(User, row.subject_id), db.get(Project, row.project_id)
        entry = db.get(DirectoryEntry, user.id)
        label = {"department": user.department, "position": (entry.position if entry else None) or "未填岗位",
                 "project": project.name, "person": user.name}[data.group]
        group = (project.id, project.bank_id, user.id if data.group == "person" else label, label)
        groups[group].append(row)
        columns.update(row.score.get("dimensions", {}))
    ordered = sorted(columns.intersection(data.dimensions) if data.dimensions else columns)
    rows = []
    for (pid, bank, _, label), reports in sorted(groups.items()):
        def average(values):
            valid = [x for x in values if x is not None]
            if len(valid) < (1 if data.group == "person" else minimum):
                return None
            return round(mean(valid), 2)

        def value(r, name):
            group = r.score["dimensions"].get(name, {})
            return group.get("weighted", group.get("other"))

        rows.append({"label": label, "project": db.get(Project, pid).name, "project_id": pid, "bank": bank,
                     "count": len(reports), "overall": average(r.score.get("overall") for r in reports),
                     "dimensions": {k: average(value(r, k) for r in reports) for k in ordered},
                     "report": reports[0].id if data.group == "person" else None})
    return {"minimum": minimum, "columns": ordered, "items": rows, "template": active_template(db, "team")}


@router.post("/analytics/comparisons")
def comparisons(payload: Comparison, db: Session = Depends(database), actor: User = Depends(current_user)):
    return compare(db, actor, payload)


class ExportJob(Base):
    __tablename__ = "analytics_exports"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    owner: Mapped[str]
    params: Mapped[dict] = mapped_column(JSON)
    signature: Mapped[str]
    watermark: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=timestamp)


def project_summary(db, payload):
    minimum = max(3, config(db, "parameters")["data"].get("min_sample", 3))
    rows = []
    for pid in sorted(set(payload.projects)):
        people = list(db.scalars(select(Participant).where(Participant.project_id == pid)))
        if len(people) < minimum:
            continue
        tasks = list(db.scalars(select(Task).where(Task.project_id == pid)))
        if payload.kind == "progress":
            issued = {p.subject_id for p in people if p.review == "approved"}
            assigned = [t for t in tasks if t.subject_id in issued]
            done = sum(t.status == "submitted" for t in assigned)
            metrics = {"已发卷人数": len(issued), "应收": len(assigned), "已交": done, "待交": len(assigned) - done}
        elif payload.kind == "relations":
            counts = Counter(p.review for p in people)
            metrics = {"待指定": counts["draft"], "待审核": counts["review"], "已退回": counts["returned"],
                       "待统一发卷": counts["ready"], "已发卷": counts["approved"]}
        else:
            current = {}
            for row in db.scalars(select(Report).where(Report.project_id == pid).order_by(Report.version)):
                current[row.subject_id] = row.status
            counts = Counter(current.values())
            metrics = {"未生成": len(people) - len(current), "草稿": counts["draft"], "待审核": counts["review"],
                       "待确认": counts["customer"], "待发送": counts["confirmed"], "已开放": counts["published"]}
        rows.append({"project": db.get(Project, pid).name, "count": len(people), "dimensions": metrics})
    return {"items": rows, "columns": list(rows[0]["dimensions"]) if rows else []}


def export_data(db, actor, payload):
    if payload.group == "person" or permissions(db, actor)["data"]["export_disabled"]:
        raise HTTPException(403, "仅可导出已获准的匿名统计")
    if not payload.projects:
        raise HTTPException(422, "请指定导出项目")
    for pid in payload.projects:
        require_project_staff(db, actor, pid)
    if payload.kind != "scores":
        if payload.people or payload.dimensions or payload.group != "project":
            raise HTTPException(422, "进度、关系和报告摘要只接受整个项目范围")
        summary = project_summary(db, payload)
        if not summary["items"]:
            raise HTTPException(409, "项目人数不足匿名统计门槛")
        return summary
    data = compare(db, actor, payload, True)
    data["items"] = [row for row in data["items"] if row["count"] >= data["minimum"]]
    if not data["items"]:
        raise HTTPException(409, "没有达到最小样本量的已发布数据")
    return data


def job_info(job):
    return {"id": job.id, "created_at": job.created_at, "watermark": job.watermark, "status": "ready"}


class EvaluationScope(Input):
    projects: list[Name] = Field(min_length=1, max_length=100)
    department: str = Field(default="", max_length=256)
    people: list[Name] = Field(default_factory=list, max_length=500)


@router.post("/exports/evaluations")
def evaluations(payload: EvaluationScope, response: Response, preview: bool = True,
                db: Session = Depends(database), actor: User = Depends(staff)):
    """Current submissions for manual scoring, independent of report publication."""
    response.headers["Cache-Control"] = "no-store"
    if permissions(db, actor)["data"]["export_disabled"]:
        raise HTTPException(403, "当前账号不能导出测评数据")
    ids = list(dict.fromkeys(payload.projects))
    for pid in ids:
        require_project_staff(db, actor, pid)

    # Only the subject is joined. Neither the rater nor potentially identifying task IDs
    # are part of the response. Preview never reads answer text.
    scope = [Task.project_id.in_(ids), Task.status == "submitted"]
    if payload.people:
        scope.append(Task.subject_id.in_(payload.people))
    if payload.department:
        scope.append(User.department == payload.department)
    if preview:
        counts = {pid: {"project_id": pid, "submitted": 0, "valid": 0, "pending": 0, "excluded": 0} for pid in ids}
        query = (select(Task.project_id, Task.disposition, func.count()).join(User, User.id == Task.subject_id)
                 .where(*scope).group_by(Task.project_id, Task.disposition))
        for pid, state, n in db.execute(query):
            counts[pid]["submitted"] += n
            counts[pid][state if state in ("valid", "excluded") else "pending"] += n
        return {"items": list(counts.values())}

    projects = {p.id: p for p in db.scalars(select(Project).where(Project.id.in_(ids)))}
    banks = {b.id: b for b in db.scalars(select(QuestionBank).where(
        QuestionBank.id.in_({p.bank_id for p in projects.values()})))}
    rows = defaultdict(list)
    personal = custom_prompts(db, ids)
    query = (select(Task.id, Task.project_id, Task.subject_id, User.name, User.department, EmployeeProfile.employee_no,
                    Task.relation, Task.disposition, Task.answers)
             .join(User, User.id == Task.subject_id).outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
             .where(*scope).order_by(Task.project_id, Task.subject_id, Task.relation, Task.id))
    for task, pid, uid, name, department, number, relation, state, answers in db.execute(query):
        rows[pid].append({"subject_id": uid, "subject": name, "department": department, "employee_no": number,
                          "relation": relation, "disposition": state, "answers": answers,
                          **({"prompts": personal[task]} if task in personal else {})})
    if not rows:
        raise HTTPException(409, "当前范围暂无已提交的答卷")
    items = []
    for pid in ids:
        if not rows[pid]:
            continue
        project = projects[pid]
        bank = banks[project.bank_id]
        questions = [{k: q.get(k) for k in ("id", "dimension", "kind", "prompt", "role_prompts")}
                     for q in project_items(bank.items, project_prompts(db, pid))]
        items.append({"project_id": pid, "project": project.name, "bank_id": bank.id,
                      "questions": questions, "responses": rows[pid]})
        audit(db, actor.id, "导出原始评价数据", pid, f"已提交答卷 {len(rows[pid])} 份")
    profile = db.get(EmployeeProfile, actor.id)
    number = (profile.employee_no if profile else None) or actor.id
    mark = config(db, "watermark")["data"].get("text", "内部资料")
    result = {"items": items, "watermark": f"{mark} · {actor.name} · {number} · {timestamp()}"}
    db.commit()
    return result


@router.post("/analytics/exports", status_code=201)
@router.post("/exports", status_code=201)
def export(payload: Comparison, db: Session = Depends(database), actor: User = Depends(staff)):
    data = export_data(db, actor, payload)
    mark = config(db, "watermark")["data"].get("text", "内部资料")
    job = ExportJob(owner=actor.id, params=payload.model_dump(), signature=digest(data),
                    watermark=f"{mark} · {actor.name} · {timestamp()}")
    db.add(job)
    db.flush()
    audit(db, actor.id, "生成统计导出", job.id, ",".join(payload.projects))
    db.commit()
    return job_info(job)


def safe(value):
    text = str(value if value is not None else "—")
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


@router.get("/audit/export.csv")
def export_audit(actor: str = Query("", max_length=100), action: str = Query("", max_length=100),
                 reference: str = Query("", max_length=200), before: int | None = Query(None, ge=1),
                 db: Session = Depends(database), viewer: User = Depends(staff)):
    from app.platform.organization import list_audit
    if permissions(db, viewer)["data"]["export_disabled"]:
        raise HTTPException(403, "当前账号不可导出")
    items = list_audit(actor, action, reference, before, 150, db, viewer)
    out = StringIO()
    writer = csv.writer(out, quoting=csv.QUOTE_ALL)
    writer.writerow(["时间", "操作人", "操作", "对象", "详情", "水印"])
    mark = config(db, "watermark")["data"].get("text", "内部资料") + " · " + viewer.name + " · " + timestamp()
    for row in items:
        writer.writerow(map(safe, (row["created_at"], row["actor"], row["action"], row["reference"], row["detail"], mark)))
    audit(db, viewer.id, "导出当前页审计记录", "audit", str(len(items)))
    db.commit()
    return Response("\ufeff" + out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=audit.csv", "Cache-Control": "no-store"})


@router.get("/exports/{job}")
def download(job: str, download: bool = False, db: Session = Depends(database), actor: User = Depends(staff)):
    item = get_or_404(db, ExportJob, job)
    if item.owner != actor.id:
        raise HTTPException(404, "任务不存在")
    data = export_data(db, actor, Comparison(**item.params))
    if digest(data) != item.signature:
        raise HTTPException(409, "数据已变更，请重新导出")
    if not download:
        return job_info(item)
    stream = StringIO()
    writer = csv.writer(stream, quoting=csv.QUOTE_ALL)
    scores = item.params.get("kind", "scores") == "scores"
    prefix = ["项目", "分组", "人数", "综合分"] if scores else ["项目", "被评人数"]
    writer.writerow([*prefix, *map(safe, data["columns"]), "水印"])
    for row in data["items"]:
        cells = [row["project"], row["label"], row["count"], row["overall"]] if scores else [row["project"], row["count"]]
        writer.writerow(map(safe, [*cells, *row["dimensions"].values(), item.watermark]))
    audit(db, actor.id, "下载匿名统计", item.id)
    db.commit()
    return Response(("\ufeff" + stream.getvalue()).encode(), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=statistics.csv", "Cache-Control": "no-store"})


class Proposal(Base):
    __tablename__ = "project_change_requests"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project: Mapped[str] = mapped_column(index=True)
    actor: Mapped[str]
    details: Mapped[dict] = mapped_column(JSON)
    snapshot: Mapped[dict] = mapped_column(JSON)
    state: Mapped[str] = mapped_column(default="pending")
    created_at: Mapped[str] = mapped_column(default=timestamp)
    revision: Mapped[int] = mapped_column(default=1)
    __mapper_args__ = {"version_id_col": revision}


class Change(Input):
    kind: Literal["score", "organization", "archive", "reopen", "review", "delivery", "access", "other"]
    subject: Name | None = None
    target: Name | None = None
    reason: Note
    value: float | None = Field(default=None, ge=0, le=100)


def view(row):
    return {"id": row.id, "author": row.actor, "revision": row.revision, "state": row.state,
            "created_at": row.created_at, "details": row.details, "before": row.snapshot}


def propose(db, project, actor, payload):
    row = get_or_404(db, Project, project)
    before = {"project_status": row.status}
    if payload.subject:
        person = get_or_404(db, Participant, (project, payload.subject))
        before.update(review=person.review, name=db.get(User, payload.subject).name)
    if payload.kind == "score":
        if not payload.subject or payload.value is None:
            raise HTTPException(422, "请填写被评人和建议分值")
        score = get_or_404(db, Score, (project, payload.subject))
        metric = payload.target or "overall"
        if metric != "overall" and metric not in score.result["dimensions"]:
            raise HTTPException(422, "指标不存在")
        old = score.result["overall"] if metric == "overall" else score.result["dimensions"][metric].get("weighted")
        before.update(calculated_at=score.calculated_at, value=old, version=digest(score.result))
    if payload.kind == "archive":
        item = get_or_404(db, Material, payload.target or "")
        if not item.external or item.project != project:
            raise HTTPException(404, "归档不存在")
        before.update(file=item.name, created=item.created_at)
    proposal = Proposal(project=project, actor=actor.id, snapshot=before, details=payload.model_dump())
    db.add(proposal)
    db.flush()
    audit(db, actor.id, "提交待确认事项", proposal.id, project + " " + payload.kind)
    db.commit()
    return view(proposal)


@router.get("/projects/{project}/requests")
def requests(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    return [view(r) for r in db.scalars(select(Proposal).where(Proposal.project == project)
                                      .order_by(Proposal.created_at.desc()))]


@router.post("/projects/{project}/requests", status_code=201)
def request_change(project: str, payload: Change, db: Session = Depends(database), actor: User = Depends(staff)):
    return propose(db, project, actor, payload)


@router.post("/projects/{project}/score-adjustments", status_code=202)
def adjust(project: str, payload: Change, db: Session = Depends(database), actor: User = Depends(staff)):
    return propose(db, project, actor, payload.model_copy(update={"kind": "score"}))


@router.post("/projects/{project}/organization-changes/{change}/decision", status_code=202)
def decision(project: str, change: str, payload: Change, db: Session = Depends(database), actor: User = Depends(staff)):
    return propose(db, project, actor, payload.model_copy(update={"kind": "organization", "target": change}))


@router.delete("/external-reports/{file}", status_code=202)
def remove(file: str, payload: Change, db: Session = Depends(database), actor: User = Depends(staff)):
    item = get_or_404(db, Material, file)
    require_project_staff(db, actor, item.project)
    return propose(db, item.project, actor, payload.model_copy(update={"kind": "archive", "target": file}))


@router.delete("/projects/{project}/requests/{key}")
def withdraw(project: str, key: str, revision: int, db: Session = Depends(database), actor: User = Depends(staff)):
    item = get_or_404(db, Proposal, key)
    if item.actor != actor.id or item.project != project:
        raise HTTPException(404, "申请不存在")
    if item.state != "pending" or item.revision != revision:
        raise HTTPException(409, "申请状态已变化")
    item.state = "withdrawn"
    audit(db, actor.id, "撤回待确认事项", key, project)
    db.commit()
    return view(item)
