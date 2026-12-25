import asyncio
import logging
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, Field, StrictInt, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform.auth import current_user, initiator, staff
from app.assessment.catalog import BankOptions, Edition, ModelOptions, bank_options, check_available, model_view, require_model
from app.core.common import managed_projects, project_staff, reviewers
from app.core.models import ProjectOfficer
from app.assessment.workflow import ReminderWindow, notification_policy
from app.core.config import settings
from app.platform.directory import can_participate
from app.demo.prototype import PROGRESS_PREFIX, nomination_scope, survey_project
from app.reports.reader_rules import ReaderRule, preset, save_preset, freeze_granted
from app.core.common import audit, get_or_404, is_staff, locked_project, manages, participants
from app.core.db import SessionLocal, database, timestamp, identifier
from app.platform.delivery import cancel_pending_tasks, enqueue, finish_relations
from app.platform.integrations import link_to
from app.platform.notice_text import assignment_text
from app.core.models import AnswerArchive, EmployeeProfile, Score, Delivery, Participant, Project, QuestionBank, Task, User
from app.platform import mail
from app.assessment.workflow import (previous_return, ReturnScope, CompetencyModel, ReplacedAttempt, GROUPS, ProjectSetup, QuestionBankSettings, RelationshipException, ReminderSchedule, AssignmentSchedule, direct_manager, issue_tasks,
    notify_assignment, rule_summary, TASK_MESSAGES, task_notice)
from app.assessment.policy import (scoring_rules, ActiveClock, BankRelease, StaffingDecision, SlotWindow, absent_groups, cancel_slot,
    central, check_pilot, deadline, expiry_map, tick, validate_candidates, validate_weights)
from app.assessment.wording import ProjectWording, TaskWording, wording_for
from app.corrections.records import CorrectionLog
from app.scoring.adjustments import ManualScore
from app.scoring.review import assess_submission, correction_for
from app.scoring.rules import check_review_items, fingerprint
from app.core.receipts import Operation, RetryKey
from app.platform.directory import DirectoryEntry, Publication, roster, candidates, assignments_allowed, page, permitted, prototype_directory
from app.core.schemas import FREQUENCY_LABELS, Question, Rules, Relation, AnswerInput, Assignment, BankInput, PolicyInput, ProjectInput, RelationInput, to_timestamp

logger = logging.getLogger(__name__)

@asynccontextmanager
async def reminder_lifespan(_):
    stop = asyncio.Event()

    async def run_schedules():
        while not stop.is_set():
            try:
                await asyncio.to_thread(apply_scheduled_reminders)
            except Exception:
                logger.exception("Assessment reminder scheduler failed")
            try:
                await asyncio.wait_for(stop.wait(), timeout=30)
            except TimeoutError:
                pass

    worker = asyncio.create_task(run_schedules())
    try:
        yield
    finally:
        stop.set()
        await worker

router = APIRouter(tags=["assessments"], lifespan=reminder_lifespan)

class NoticeInput(BaseModel):
    launch: str = Field(default="", max_length=500)
    launch_title: str = Field(default="", max_length=80)
    anomaly: str = Field(default="", max_length=500)
    anomaly_title: str = Field(default="", max_length=80)
    return_message: str = Field(default="", max_length=500)
    return_title: str = Field(default="", max_length=80)
    reminder_self: str = Field(default="", max_length=500)
    report_other: str = Field(default="", max_length=500)
    task: str = Field(default="", max_length=500)
    task_up: str = Field(default="", max_length=500)
    task_down: str = Field(default="", max_length=500)
    task_peer: str = Field(default="", max_length=500)
    task_self: str = Field(default="", max_length=500)
    reminder: str = Field(default="", max_length=500)
    reminder_title: str = Field(default="", max_length=80)
    assignment_title: str = Field(default="", max_length=80)
    assignment_reminder: str = Field(default="", max_length=500)
    report: str = Field(default="", max_length=500)
    task_title: str = Field(default="", max_length=80)
    report_title: str = Field(default="", max_length=80)


class ReminderOptions(BaseModel):
    channels: list[Literal["oa", "email"]] = Field(default_factory=lambda: ["oa"], min_length=1, max_length=2)
    note: str = Field(default="", max_length=500)

    def delivery(self):
        return {"channels": sorted(set(self.channels)), "note": self.note.strip()}


class PolicyChange(PolicyInput):
    reader_rule: ReaderRule | None = None
    expected_policy_version: str | None = None


def policy_version(db, project):
    manual = sorted(p.subject_id for p in participants(db, project.id) if p.manual_only)
    return fingerprint([project.send_mode, project.open_at, manual, preset(db, project.id)])

AutoChannel = Literal["off", "inbox", "oa", "oa_only"]


class ReminderScheduleInput(BaseModel):
    email_events: list[Literal["launch", "assignment", "release", "answer", "anomaly", "return", "report"]] = Field(default_factory=list, max_length=7)
    email_sender: Literal["company", "personal", "keep"] = "keep"
    email_days: list[StrictInt] = Field(default_factory=lambda: [7, 2, 1], max_length=10)
    email_overdue: bool = True
    launch_channel: AutoChannel = "oa"
    release_channel: AutoChannel = "oa"
    return_channel: AutoChannel = "oa"
    report_channel: AutoChannel = "oa"
    anomaly_channel: AutoChannel = "oa"
    assignment_channel: AutoChannel = "oa"
    answer_channel: AutoChannel = "oa"
    answer_relations: list[Literal["up", "down", "peer", "self"]] = Field(
        default_factory=lambda: list(GROUPS), min_length=1, max_length=4)
    cooldown_hours: StrictInt = Field(default=24, ge=24, le=168)
    local_hour: StrictInt | None = Field(default=None, ge=0, le=23)
    assignment_daily: bool | None = None
    answers_daily: bool | None = None
    answers_overdue: bool = False
    days_before: list[StrictInt] = Field(default_factory=list, max_length=10)
    assignment_days_before: list[StrictInt] | None = Field(default=None, max_length=10)

class ReminderTargets(ReminderOptions):
    kind: Literal["assignment", "answers"]
    subjects: dict[str, str | None] = Field(min_length=1, max_length=250)

class CompetencyInput(BaseModel):
    level: str = Field(default="", max_length=100)
    weight: float | None = Field(default=None, ge=0, le=100)
    category: str = Field(min_length=1, max_length=100)
    code: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=1500)
    low: str = Field(default="", max_length=500)
    middle: str = Field(default="", max_length=500)
    high: str = Field(default="", max_length=500)
    active: bool = True

class ModelInput(BaseModel):
    audience: str = Field(default="", max_length=100)
    name: str = Field(min_length=1, max_length=100)
    items: list[CompetencyInput] = Field(max_length=200)
    description: str = Field(default="", max_length=1500)
    version_label: str = Field(default="", max_length=64)
    categories: list[str] = Field(default_factory=list, max_length=200)
    draft: bool = False

    @model_validator(mode="after")
    def validate_catalog(self):
        names = [name.strip() for name in self.categories]
        if len(set(names)) != len(names) or any(not s or len(s) > 100 for s in names):
            raise ValueError("维度名称须为 1 至 100 字且不能重复")
        if not self.draft and (not self.items or set(names) - {x.category.strip() for x in self.items}):
            raise ValueError("没有能力项的模型或维度只能保存为草稿")
        self.categories = names
        return self

@router.get("/competency-models")
def competency_models(db: Session = Depends(database), _: User = Depends(staff)):
    models = db.scalars(select(CompetencyModel).order_by(CompetencyModel.name, CompetencyModel.version.desc()))
    return [v for model in models if not (v := model_view(db, model)).get("deleted")]

@router.get("/competency-models/{model_id}")
def competency_model(model_id: str, db: Session = Depends(database), _: User = Depends(staff)):
    view = model_view(db, get_or_404(db, CompetencyModel, model_id))
    if view.get("deleted"):
        raise HTTPException(404, "模型版本不存在")
    return view

@router.post("/competency-models", status_code=201)
def save_competencies(payload: ModelInput, db: Session = Depends(database), actor: User = Depends(staff)):
    name = payload.name.strip()
    if not name or any(not item.category.strip() or not item.name.strip() for item in payload.items):
        raise HTTPException(400, "模型、维度与能力项名称均不能为空")
    if (len({item.code for item in payload.items}) != len(payload.items)
            or len({(item.category.strip(), item.name.strip()) for item in payload.items}) != len(payload.items)):
        raise HTTPException(400, "能力项编码须唯一，同一维度内能力项名称不能重复")
    version = db.scalar(select(func.max(CompetencyModel.version)).where(CompetencyModel.name == name))
    model = CompetencyModel(name=name, version=(version or 0)+1, items=[item.model_dump() for item in payload.items])
    db.add(model)
    db.flush()
    db.add(ModelOptions(model_id=model.id, audience=payload.audience.strip(), active=not payload.draft))
    if payload.description or payload.version_label or payload.categories or payload.draft:
        db.add(Edition(kind="model", version_id=model.id, info=payload.model_dump(
            include={"description", "version_label", "categories", "draft"})))
    audit(db, actor.id, "新增能力模型版本", model.id)
    db.commit()
    return model_view(db, model)

class WorkspaceQuestion(Question):
    model_id: str = Field(default="", max_length=64)
    competency_code: str = Field(default="", max_length=64)
    category: str = Field(default="", max_length=100)
    subdimension: str = Field(default="", max_length=100)
    definition: str = Field(default="", max_length=1500)
    benchmark: str = Field(default="", max_length=1500)
    max_chars: int = Field(default=2000, ge=1, le=2000)

class WorkspaceRules(Rules):
    no_down_weights: dict[str, float] | None = None

    @model_validator(mode="after")
    def check_no_down(self):
        weights = self.no_down_weights
        if weights is not None and (set(weights) != {"up", "self", "peer"}
                or not all(0 <= w <= 100 for w in weights.values())
                or abs(sum(weights.values()) - 100) > 1e-8):
            raise ValueError("无下属权重须包含上级、自评、平级，合计 100%")
        return self

    central_release: bool = False
    allow_exemption: bool = True
    max_raters: int = Field(default=25, ge=2, le=25)
    seconds_per_question: int | None = Field(default=None, ge=0, le=60)

class WorkspaceBankInput(BankInput):
    staged: bool = False
    pilot: bool = False
    items: list[WorkspaceQuestion] = Field(max_length=200)
    draft: bool = False
    audience: str = Field(default="", max_length=100)
    version_label: str = Field(default="", max_length=64)
    unified: bool = False

    @model_validator(mode="after")
    def unique_questions(self):
        if self.draft and not self.items and not self.pilot:
            return self
        return super().unique_questions()

class WorkspaceProjectInput(ProjectInput):
    notification_schedule: ReminderScheduleInput | None = None
    participants: list[str] = Field(max_length=500)
    partial: bool = False
    reader_rule: ReaderRule | None = None
    expected_rules_version: str | None = Field(default=None, max_length=64)
    rules: WorkspaceRules = Field(default_factory=WorkspaceRules)
    purpose: str = Field(default="", max_length=1500)
    automatic_relationships: bool = False
    templates: NoticeInput = Field(default_factory=NoticeInput)

    @model_validator(mode="after")
    def require_people(self):
        if not self.participants and not self.partial:
            raise ValueError("请至少选择一名被评人，或保存为未完成草稿")
        return self

class WorkspaceRelationInput(RelationInput):
    reasons: dict[str, str] = Field(default_factory=dict, max_length=3)
    exemption_reason: str = Field(default="", max_length=1000)

class WorkspaceAnswerInput(AnswerInput):
    attempt: int | None = Field(default=None, ge=1)
    revision: int | None = Field(default=None, ge=1)

def frequency_item(item):
    options = {str(i): label for i, label in enumerate(FREQUENCY_LABELS, 1)}
    if item["kind"] == "scale" and set(item["options"]) == options.keys():
        return {**item, "options": options}
    return item


def bank_view(db, bank):
    release = db.get(BankRelease, bank.id)
    return {**bank_options(db, bank), **{key: getattr(bank, key) for key in ("id", "name", "version", "created_at")},
        "items": [frequency_item(item) for item in bank.items],
        "published": not release or bool(release.published_at), "batch": release.batch if release else None,
        "pilot": bool(release and release.pilot), "unified": bool(db.get(QuestionBankSettings, bank.id))}

@router.get("/banks")
def banks(db: Session = Depends(database), _: User = Depends(staff)):
    rows = db.scalars(select(QuestionBank).order_by(QuestionBank.name, QuestionBank.version.desc()))
    return [v for bank in rows if not (v := bank_view(db, bank)).get("deleted")]

@router.post("/banks", status_code=201)
def create_bank(payload: WorkspaceBankInput, db: Session = Depends(database), actor: User = Depends(staff)):
    payload.name = payload.name.strip()
    if not payload.name or any(not q.prompt.strip() or not q.dimension.strip() for q in payload.items):
        raise HTTPException(400, "题本名、维度和题干不能为空")
    if payload.unified and len({"".join(q.prompt.split()) for q in payload.items}) != len(payload.items):
        raise HTTPException(400, "统一题本中存在重复题干")
    if payload.unified and any(q.kind == "scale" and any(not value.strip() or len(value) > 100
            for value in q.options.values()) for q in payload.items):
        raise HTTPException(400, "评分锚点须为 1–100 字")
    if payload.unified and any(q.role_prompts or not q.required or (q.kind == "scale" and set(q.options) != set(range(1, 6)))
            for q in payload.items):
        raise HTTPException(400, "统一题本须使用通用题干、全部必答，等级题须提供 1–5 分锚点")
    models = {q.model_id for q in payload.items if q.model_id}
    if models:
        if len(models) != 1:
            raise HTTPException(400, "同一题本只可引用一个能力模型版本")
        model = require_model(db, models.pop())
        allowed = {item["code"]: (item["category"], item["name"]) for item in model.items if item["active"]}
        for q in payload.items:
            if q.kind == "text" and not q.model_id and not q.competency_code:
                continue
            if q.model_id != model.id or allowed.get(q.competency_code) != (q.category, q.dimension):
                raise HTTPException(400, f"{q.id} 未正确绑定该版本的在用能力项")
    elif any(q.competency_code for q in payload.items):
        raise HTTPException(400, "请同时选择能力模型版本")
    current = db.scalar(select(func.max(QuestionBank.version)).where(QuestionBank.name == payload.name))
    row = QuestionBank(name=payload.name, version=(current or 0) + 1, items=[q.model_dump(mode="json") for q in payload.items])
    if payload.pilot:
        if not payload.unified:
            raise HTTPException(400, "试点题本须使用统一题干")
        check_pilot(row.items)
    row.items = [frequency_item(item) for item in row.items]
    db.add(row)
    db.flush()
    if payload.audience or payload.version_label or payload.draft:
        db.add(Edition(kind="bank", version_id=row.id, info=payload.model_dump(
            include={"audience", "version_label", "draft"})))
    if payload.draft:
        db.add(BankOptions(bank_id=row.id, active=False))
    if payload.staged or payload.pilot or payload.draft:
        db.add(BankRelease(bank_id=row.id, batch=identifier(), pilot=payload.pilot))
    if payload.unified:
        db.add(QuestionBankSettings(bank_id=row.id, unified=True))
    audit(db, actor.id, "新增题本版本", row.id)
    db.commit()
    return bank_view(db, row)

@router.post("/banks/{bank}/publish")
def publish_bank(bank: str, db: Session = Depends(database), actor: User = Depends(staff)):
    version = get_or_404(db, QuestionBank, bank)
    check_available(db, version)
    release = db.scalar(select(BankRelease).where(BankRelease.bank_id == bank).with_for_update())
    if not release or release.published_at:
        raise HTTPException(409, "题本版本已发布")
    if release.pilot:
        check_pilot(version.items)
    release.published_by, release.published_at = actor.id, timestamp()
    audit(db, actor.id, "确认发布题本", bank, release.batch)
    db.commit()
    return bank_view(db, version)

def require_bank(db, key):
    check_available(db, get_or_404(db, QuestionBank, key))
    state = db.get(BankRelease, key)
    if state and not state.published_at:
        raise HTTPException(409, "须先核对并发布题本版本")

def has_results(db, project):
    from app.core.models import Report
    from app.scoring.runs import ScoreRun

    return any(db.scalar(select(model.project_id).where(model.project_id == project).limit(1))
               for model in (Score, ScoreRun, Report))


def project_view(db, row, actor):
    people = [p for p in participants(db, row.id) if p.subject_id == actor.id or manages(db, actor, p.subject_id)]
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_([p.subject_id for p in people])))}
    setup = db.get(ProjectSetup, row.id)
    alerts = {}
    if is_staff(actor):
        if row.status == "closed" and actor.role == "hr":
            alerts["can_reopen"] = not has_results(db, row.id)
        alerts["task_message_defaults"] = TASK_MESSAGES
        alerts["reader_rule"] = preset(db, row.id)
        alerts["policy_version"] = policy_version(db, row)
        alerts["rules_version"] = fingerprint(row.rules)
        alerts["can_extend"] = bool(row.status == "active" and row.end_at and not db.scalar(
            select(Score.project_id).where(Score.project_id == row.id).limit(1)))
        issued = [p.subject_id for p in people if p.review == "approved"]
        counts = dict(db.execute(select(Task.status, func.count(Task.id)).where(
            Task.project_id == row.id, Task.subject_id.in_(issued)).group_by(Task.status)).all())
        alerts["summary"] = {
            "staff": list(db.scalars(select(User.name).join(ProjectOfficer, ProjectOfficer.user_id == User.id)
                .where(ProjectOfficer.project_id == row.id, User.active.is_(True)).order_by(User.id))),
            "assigned": sum(counts.values()), "submitted": counts.get("submitted", 0),
            "relations_ready": sum(p.review in ("ready", "approved") for p in people)}
        alerts["pending_anomalies"] = db.scalar(select(func.count()).select_from(Task).where(
            Task.project_id == row.id, Task.status == "submitted", Task.disposition == "pending"))
    publication = db.get(Publication, row.id)
    if is_staff(actor):
        # The roster snapshot is created at publication. The survey start can be rescheduled.
        alerts["published_at"] = publication.captured_at if publication else None
    return {**alerts, "bank_version_id": row.bank_id, "org_snapshot_id": publication.snapshot_id if publication else None, **{key: getattr(row, key) for key in ("id", "name", "bank_id", "status", "start_at", "end_at", "open_at", "send_mode", "rules", "notice_templates")},
        "purpose": setup.purpose if setup else "",
        "automatic_relationships": setup.automatic_relationships if setup else False,
        "participants": [{"id": p.subject_id, "name": users[p.subject_id].name, "department": users[p.subject_id].department,
            "review": p.review, "manual_only": p.manual_only if is_staff(actor) else False} for p in people]}

def visible_project(db, row, actor):
    if is_staff(actor):
        return project_staff(db, actor, row.id)
    return any(p.subject_id == actor.id or manages(db, actor, p.subject_id) for p in participants(db, row.id))

def overview_summaries(db):
    """Only aggregate data for the admin overview. No individual tasks or roster snapshots."""
    staff_names = defaultdict(list)
    for pid, name in db.execute(select(ProjectOfficer.project_id, User.name)
                                .join(User, User.id == ProjectOfficer.user_id)
                                .where(User.active.is_(True)).order_by(User.id)):
        staff_names[pid].append(name)
    totals = select(Participant.project_id, func.count(),
                    func.count().filter(Participant.review.in_(("ready", "approved"))),
                    func.count().filter(Participant.review == "ready")).group_by(Participant.project_id)
    people = {pid: (total, ready, waiting) for pid, total, ready, waiting in db.execute(totals)}
    issued = (select(Task.project_id, func.count(), func.count().filter(Task.status == "submitted"))
              .join(Participant, (Participant.project_id == Task.project_id) &
                    (Participant.subject_id == Task.subject_id))
              .where(Participant.review == "approved").group_by(Task.project_id))
    tasks = {pid: (assigned, submitted) for pid, assigned, submitted in db.execute(issued)}
    published = dict(db.execute(select(Publication.project_id, Publication.captured_at)).all())

    def summary(row):
        total, ready, waiting = people.get(row.id, (0, 0, 0))
        assigned, submitted = tasks.get(row.id, (0, 0))
        return {"id": row.id, "name": row.name, "status": row.status, "read_only": True,
                "bank_id": row.bank_id, "send_mode": row.send_mode, "published_at": published.get(row.id),
                "start_at": row.start_at, "end_at": row.end_at, "participant_count": total,
                "rules": {k: row.rules[k] for k in ("year", "weights", "no_down_weights", "central_release")
                          if k in row.rules},
                "summary": {"staff": staff_names[row.id], "assigned": assigned, "submitted": submitted,
                            "relations_ready": ready, "all_waiting": total > 0 and waiting == total}}
    return summary


@router.get("/projects")
def projects(db: Session = Depends(database), actor: User = Depends(current_user), overview: bool = False):
    query = select(Project).order_by(Project.name, Project.id)
    if prototype_directory(db):
        query = query.order_by(None).order_by((Project.status == "active").desc(), Project.start_at.desc(),
                                               Project.name, Project.id)
    if overview and actor.role == "admin":
        managed = set(db.scalars(managed_projects(actor)))
        summary = overview_summaries(db)
        # read_only refers to the ordinary officer workflow. Cross-project
        # corrections use an independent permission and separate write routes.
        return [{**(project_view(db, row, actor) if row.id in managed else summary(row)), "can_correct": True}
                for row in db.scalars(query)]
    if is_staff(actor):
        query = query.where(Project.id.in_(managed_projects(actor)))
    return [project_view(db, row, actor) for row in db.scalars(query)
            if is_staff(actor) or visible_project(db, row, actor)]

@router.post("/projects", status_code=201)
def create_project(payload: WorkspaceProjectInput, db: Session = Depends(database), actor: User = Depends(initiator)):
    return save_draft(db, actor, payload, None)

@router.patch("/projects/{project}")
def edit_project(project: str, payload: WorkspaceProjectInput, db: Session = Depends(database), actor: User = Depends(staff)):
    return save_draft(db, actor, payload, locked_project(db, project))

def save_draft(db, actor, payload, project):
    creating = project is None
    if not creating and (project.status != "draft" or db.scalar(select(Task.id).where(Task.project_id == project.id))):
        raise HTTPException(409, "仅可编辑尚未指定评价人的项目草稿")
    require_bank(db, payload.bank_id)
    if not creating and project.bank_id != payload.bank_id:
        if db.scalar(select(ManualScore.subject_id).where(ManualScore.project_id == project.id).limit(1)):
            raise HTTPException(409, "项目已保存人工分数，请先在问卷与评分中清除后再更换题本")
        wording = db.get(ProjectWording, project.id)
        if wording:
            db.delete(wording)
    if not creating and payload.expected_rules_version is not None and payload.expected_rules_version != fingerprint(project.rules):
        raise HTTPException(409, "复核或计分规则已更新，请刷新后再编辑项目")
    bank = get_or_404(db, QuestionBank, payload.bank_id)
    check_review_items(bank.items, payload.rules.blank_subjective_ids)
    ids = set(payload.participants)
    if not creating and db.scalar(select(ManualScore.subject_id).where(
            ManualScore.project_id == project.id, ManualScore.subject_id.notin_(ids)).limit(1)):
        raise HTTPException(409, "拟移除的被评人已有人工分数，请先由超级管理员核对并清除相应分数")
    active = set(db.scalars(select(User.id).where(User.active.is_(True), User.id.in_(ids))))
    if settings.dual:
        from app.platform.accounts import oa_participants
        if ids - set(db.scalars(oa_participants())):
            raise HTTPException(400, "仅可选择已核准 OA 登录的在职参评人员")
    if active != ids or not payload.name.strip():
        raise HTTPException(400, "请填写项目名称并选择在职人员")
    rules = payload.rules
    if rules.central_release and not payload.end_at and not payload.partial:
        raise HTTPException(400, "统一发卷需指定截止时间")
    required = 1 + rules.relation_min.get("peer", 0) + rules.relation_min.get("down", 0)
    if rules.relation_min.get("up", 0) > 1 or 1 + max(required, rules.min_other_raters) > rules.max_raters:
        raise HTTPException(400, "须保留本人和一位直属上级，最低人数不能超过总人数上限")
    year = datetime.now(timezone(timedelta(hours=8))).year
    if creating:
        project = Project()
        db.add(project)
    project.name, project.bank_id = payload.name.strip(), payload.bank_id
    next_rules = {**rules.model_dump(), "year": year}
    # SQLAlchemy skips equal JSON values (e.g. 30 and 30.0), but their fingerprints differ.
    # Keep the stored representation when the rules have not changed.
    if creating or project.rules != next_rules:
        project.rules = next_rules
    project.start_at, project.end_at = to_timestamp(payload.start_at), to_timestamp(payload.end_at)
    templates = payload.templates.model_dump(exclude_unset=True)
    if creating:
        from app.platform.workspace import config
        for code in ("task", "assignment", "reminder", "report"):
            preset_fields = config(db, "notice:" + code)["data"]
            for field, key in (("title", code + "_title"), ("message", "assignment_reminder" if code == "assignment" else code)):
                if field not in preset_fields:
                    continue
                mode = preset_fields.get(field + "_mode")
                if mode == "hidden" or key not in templates:
                    templates[key] = preset_fields[field]
                if mode == "required" and not templates[key].strip():
                    raise HTTPException(422, "请填写通知步骤的必填字段")
    project.notice_templates = {**(project.notice_templates or {}), **templates}
    db.flush()
    if creating:
        db.add(ProjectOfficer(project_id=project.id, user_id=actor.id, granted_by=actor.id))
    if "reader_rule" in payload.model_fields_set:
        save_preset(db, project.id, payload.reader_rule)
    existing = {p.subject_id: p for p in participants(db, project.id)}
    for key in existing.keys() - ids:
        db.delete(existing[key])
    db.add_all(Participant(project_id=project.id, subject_id=key) for key in ids - existing.keys())
    db.merge(ProjectSetup(project_id=project.id, purpose=payload.purpose.strip(),
                          automatic_relationships=payload.automatic_relationships))
    if payload.notification_schedule is not None:
        apply_schedule(db, project, payload.notification_schedule, actor)
    audit(db, actor.id, "创建项目" if creating else "修改项目草稿", project.id)
    db.commit()
    return project_view(db, project, actor)

@router.get("/projects/{project}")
def project_detail(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    return project_view(db, row, actor)

def publication_plan(db, row, actor):
    if central(row) and not row.end_at:
        raise HTTPException(409, "统一发卷请先补充截止时间")
    if row.status != "draft" or (row.end_at and row.end_at <= timestamp()):
        raise HTTPException(409, "仅可发布未到截止时间的草稿项目")
    require_bank(db, row.bank_id)
    people = participants(db, row.id)
    if not people:
        raise HTTPException(409, "项目未设置被评人")
    subjects = {u.id: u for u in db.scalars(select(User).where(User.id.in_([p.subject_id for p in people])))}
    managers = {u.id: u for u in db.scalars(select(User).where(
                User.id.in_([u.manager_id for u in subjects.values() if u.manager_id])))}
    directory = roster(db) if central(row) or settings.internal else {}
    invitations, issues = [], []
    for person in people:
        user = subjects[person.subject_id]
        if not user.active:
            raise HTTPException(409, f"{user.name}已离职，请先调整项目名单")
        if person.review not in {"draft", "returned"}:
            continue
        manager = managers.get(user.manager_id)
        if not user.manager_id:
            reason = "未设置直属上级"
        elif not manager or not manager.active:
            reason = "直属上级不存在或已停用"
        elif manager.id == user.id:
            reason = "直属上级不能是本人"
        elif settings.internal and not directory[manager.id]["active"]:
            reason = "直属上级账号未激活或已停用"
        elif settings.internal and not directory[user.id]["active"]:
            reason = "被评人账号未激活或已停用"
        elif manager.role not in {"manager", "hr", "admin"}:
            reason = "直属上级账号角色没有指定权限"
        elif central(row) and not all(permitted(directory, user.id, manager.id, viewer, "up")
                                      for viewer in (manager.id, actor.id)):
            reason = "直属上级不在可选范围内，请核对部门及汇报关系"
        else:
            invitations.append((person, manager, user.name))
            continue
        issues.append({"subject_id": user.id, "subject": user.name,
                       "manager": manager.name if manager else None, "reason": reason})
    return invitations, issues


@router.post("/projects/{project}/precheck")
def precheck(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    invitations, issues = publication_plan(db, get_or_404(db, Project, project), actor)
    return {"expected": len(invitations), "needs_hr": [i["subject"] for i in issues],
            **({"issues": issues} if issues else {})}

@router.post("/projects/{project}/publish")
def publish_project(project: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(initiator)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "publish_project", project)
    if op.previous is not None:
        return op.previous
    invitations, issues = publication_plan(db, row, actor)
    needs_hr = [i["subject"] for i in issues]
    if central(row) and needs_hr:
        raise HTTPException(409, "请先核对组织关系：" + "；".join(f"{i['subject']}（{i['reason']}）" for i in issues))
    snapshot = Publication(project_id=project, roster=roster(db))
    db.add(snapshot)
    db.flush()
    assignment_due = mail.assignment_deadline(db, row)
    policy = notification_policy(db, project)
    launch = policy.get("launch_channel", "oa")
    for person, manager, name in invitations:
        mail.queue(db, row, "launch", manager.id, person.subject_id, subject=person.subject_id, policy=policy)
        if launch == "off":
            continue
        title, message = assignment_text(row, manager.name, name, assignment_due,
            link_to("todo", person.subject_id, project=project), mail.assignment_limits(row))
        notify_assignment(db, row, person.subject_id, manager, f"assignment:{project}:{person.subject_id}",
                          message, title=title, channel=launch)
    waiting = len(invitations) if launch != "off" or "launch" in policy.get("email_events", []) else 0
    row.status = "active"
    audit(db, actor.id, "发布测评项目", project, f"已排队 {waiting} 条指定待办")
    db.flush()
    return op.commit({"queued": waiting, "needs_hr": needs_hr, "org_snapshot_id": snapshot.snapshot_id})


@router.get("/projects/{project}/organization-changes")
def organization_changes(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    snap = get_or_404(db, Publication, project)
    current = roster(db)
    relevant = {p.subject_id for p in participants(db, project)}
    relevant.update(db.scalars(select(Task.rater_id).where(Task.project_id == project)))
    changes = []
    for key in sorted(relevant):
        original, latest = snap.roster.get(key, {}), current.get(key, {})
        changed = [k for k in ("active", "manager_id", "department_id", "position") if original.get(k) != latest.get(k)]
        if changed:
            changes.append({"user_id": key, "fields": changed})
    return {"org_snapshot_id": snap.snapshot_id, "captured_at": snap.captured_at, "items": changes}

@router.put("/projects/{project}/templates")
def templates(project: str, payload: NoticeInput, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    row.notice_templates = {**row.notice_templates, **payload.model_dump(exclude_unset=True)}
    audit(db, actor.id, "修改通知模板", project)
    db.commit()
    return row.notice_templates

@router.get("/projects/{project}/reminder-schedule")
def reminder_schedule(project: str, db: Session = Depends(database), _: User = Depends(staff)):
    get_or_404(db, Project, project)
    row = db.get(ReminderSchedule, project)
    assignment = db.get(AssignmentSchedule, project)
    window = db.get(ReminderWindow, project)
    return {**(window.config if window else {}), "days_before": row.days_before if row else [],
            **({"assignment_days_before": assignment.days_before} if assignment else {})}


@router.get("/projects/{project}/mail-status")
def mail_status(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    owner = notification_policy(db, project).get("mail_owner", "company")
    result = sender_options(actor, owner)
    if settings.internal:
        result["pending_mailboxes"] = mail.pending_mailboxes(db, project)
    return result


@router.get("/project-notification-defaults")
def notification_defaults(actor: User = Depends(initiator)):
    return {"mail": sender_options(actor, "company"), "messages": TASK_MESSAGES}


def sender_options(actor, owner):
    personal = "hr:" + actor.id if actor.role == "hr" else None
    return {"company": mail.readiness("company"), "personal": mail.readiness(personal) if personal else None,
            "personal_key": personal, "sender": "company" if owner == "company" else
            "personal" if owner == personal else "keep", "current": mail.readiness(owner)}


@router.put("/projects/{project}/reminder-schedule")
def save_reminder_schedule(project: str, payload: ReminderScheduleInput, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    changed = apply_schedule(db, config, payload, actor)
    db.commit()
    return changed


def apply_schedule(db, config, payload, actor):
    project = config.id
    changed = {}
    extra = payload.model_dump(exclude={"days_before", "assignment_days_before"}, exclude_unset=True)
    sender = extra.pop("email_sender", "keep")
    if sender == "personal" and actor.role != "hr":
        raise HTTPException(403, "仅 HR 可选择本人邮箱")
    if sender != "keep":
        extra["mail_owner"] = "hr:" + actor.id if sender == "personal" else "company"
    if "email_days" in extra:
        if any(day < 1 or day > 30 for day in payload.email_days):
            raise HTTPException(400, "邮件提醒天数须在 1–30 天之间")
        extra["email_days"] = sorted(set(payload.email_days), reverse=True)
    if extra:
        old = db.get(ReminderWindow, project)
        window = {**(old.config if old else {}), **extra}
        if (not config.end_at or config.status == "closed") and any(
                window.get(key) and not (old and old.config.get(key))
                for key in ("assignment_daily", "answers_daily", "answers_overdue")):
            raise HTTPException(409, "自动提醒需要未关闭且已设置截止时间的项目")
        db.merge(ReminderWindow(project_id=project, config=window))
        changed.update(window)
    for name, model in (("days_before", ReminderSchedule), ("assignment_days_before", AssignmentSchedule)):
        values = getattr(payload, name)
        if values is None or (name not in payload.model_fields_set and payload.model_fields_set):
            continue
        days = sorted(set(values), reverse=True)
        if any(day < 1 or day > 30 for day in days):
            raise HTTPException(400, "提醒天数须在 1–30 天之间")
        if days and (not config.end_at or config.status == "closed") and (
                not (previous := db.get(model, project)) or previous.days_before != days):
            raise HTTPException(409, "自动提醒需要未关闭且已设置截止时间的项目")
        db.merge(model(project_id=project, days_before=days))
        changed[name] = days
    audit(db, actor.id, "设置自动提醒", project, str(changed))
    return changed

@router.put("/projects/{project}/send-policy")
def send_policy(project: str, payload: PolicyChange, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    people = participants(db, project)
    if set(payload.manual_people) - {p.subject_id for p in people}:
        raise HTTPException(400, "手动例外须属于当前项目")
    if payload.expected_policy_version and payload.expected_policy_version != policy_version(db, row):
        raise HTTPException(409, "授权设置已经变化，请重新核对")
    if "reader_rule" in payload.model_fields_set:
        if not payload.expected_policy_version:
            raise HTTPException(428, "修改默认对象前请先读取当前版本")
        freeze_granted(db, project)
        save_preset(db, project, payload.reader_rule)
        audit(db, actor.id, "更新读者预设，保留已授权名单", project)
    row.send_mode, row.open_at = payload.mode, to_timestamp(payload.open_at)
    for p in people:
        p.manual_only = p.subject_id in payload.manual_people
    audit(db, actor.id, "修改报告发送策略", project, f"{payload.mode}；手动例外 {len(payload.manual_people)} 人")
    db.commit()
    return project_view(db, row, actor)

def group_tasks(db, project, subject):
    return list(db.scalars(select(Task).where(Task.project_id == project, Task.subject_id == subject)))

def can_assign(db, actor, subject):
    manager = direct_manager(db, subject)
    return actor.role in {"manager", "hr", "admin"} and manager is not None and manager.id == actor.id and subject != actor.id

def check_scope(db, actor, subject, project):
    if not project_staff(db, actor, project) and not can_assign(db, actor, subject):
        raise HTTPException(403, "仅直属上级或测评管理员可管理评价关系")

def editable_assignments(db, project_id, subject):
    tasks = group_tasks(db, project_id, subject)
    if tasks:
        return [Assignment(rater_id=task.rater_id, relation=task.relation) for task in tasks]
    manager = direct_manager(db, subject)
    defaults = [Assignment(rater_id=subject, relation="self")]
    if manager:
        defaults.append(Assignment(rater_id=manager.id, relation="up"))
    return defaults

def relation_overview(db, row, project, assignments=None):
    choices = assignments if assignments is not None else editable_assignments(db, project.id, row.subject_id)
    exception = db.get(RelationshipException, (project.id, row.subject_id))
    manager = direct_manager(db, row.subject_id)
    return {"review": row.review, "subject_id": row.subject_id, "manager": manager.name if manager else None,
        "rule": rule_summary(project, choices), "exemption": {"reason": exception.reason, "state": exception.state} if exception else None}

@router.get("/projects/{project}/relationship-status")
def relationship_status(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    config = get_or_404(db, Project, project)
    scoped = project_staff(db, actor, project)
    if not scoped and actor.role != "manager":
        raise HTTPException(403, "需要评价关系管理权限")
    people = participants(db, project)
    subjects = {u.id: u for u in db.scalars(select(User).where(User.id.in_([p.subject_id for p in people])))}
    managers = {u.id: u for u in db.scalars(select(User).where(User.active.is_(True),
                User.id.in_([u.manager_id for u in subjects.values() if u.manager_id])))}
    visible = [p for p in people if scoped or subjects[p.subject_id].manager_id == actor.id]
    choices = defaultdict(list)
    for item in db.execute(select(Task.subject_id, Task.rater_id, Task.relation).where(
            Task.project_id == project, Task.subject_id.in_([p.subject_id for p in visible]))):
        choices[item.subject_id].append(item)
    exceptions = {e.subject_id: e for e in db.scalars(select(RelationshipException).where(
        RelationshipException.project_id == project))}
    result = []
    scope = nomination_scope().get(project) if prototype_directory(db) else None
    for person in visible:
        key = person.subject_id
        if scope is not None and key not in scope:
            continue
        manager = managers.get(subjects[key].manager_id)
        if manager and (manager.role not in {"hr", "admin", "manager"} or manager.id == key):
            manager = None
        assignments = choices[key] or [Assignment(rater_id=key, relation="self")]
        if not choices[key] and manager:
            assignments.append(Assignment(rater_id=manager.id, relation="up"))
        exception = exceptions.get(key)
        result.append({"review": person.review, "subject_id": key, "manager": manager.name if manager else None,
            "manager_id": manager.id if manager else None,
            "rule": rule_summary(config, assignments),
            "exemption": {"reason": exception.reason, "state": exception.state} if exception else None})
    return result

@router.get("/projects/{project}/relations/{subject}")
def relations(project: str, subject: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    check_scope(db, actor, subject, project)
    row = get_or_404(db, Participant, (project, subject))
    config = get_or_404(db, Project, project)
    assignments = editable_assignments(db, project, subject)
    decision = db.get(StaffingDecision, (project, subject))
    available = candidates(db, project, subject, actor)
    ids = {item["id"] for item in available}
    # The open roster is counted in the browser, including unsaved edits.
    loads = dict(db.execute(select(Task.rater_id, func.count(Task.subject_id.distinct()))
        .where(Task.project_id == project, Task.subject_id != subject, Task.relation != "self")
        .group_by(Task.rater_id)).all())
    for item in available:
        item["other_subject_count"] = loads.get(item["id"], 0)
    return {**relation_overview(db, row, config, assignments),
            "assignments": [item for item in assignments if item.rater_id in ids],
            "unavailable_count": sum(item.rater_id not in ids for item in assignments),
        "central_release": central(config), "allow_exemption": config.rules.get("allow_exemption", True),
        "reasons": decision.reasons if decision else {}, "feedback": decision.feedback if decision else "",
        "weights": scoring_rules(db, config, subject)["weights"] if project_staff(db, actor, project) else None,
        "revisions": {t.rater_id: t.revision for t in group_tasks(db, project, subject)
                      if t.rater_id in ids and t.relation in {"peer", "down"}} if row.review == "approved" and can_assign(db, actor, subject) else {},
        "can_assign": can_assign(db, actor, subject), "project_status": config.status,
        "manager_id": direct_manager(db, subject).id if direct_manager(db, subject) else None,
        "max_raters": config.rules.get("max_raters", 25),
        "company_wide_peers": settings.dual, "candidates": available}


@router.get("/projects/{project}/relations/{subject}/candidates")
def relation_candidates(project: str, subject: str, relation: Relation | None = None,
                        keyword: str = Query("", max_length=100), cursor: int = Query(0, ge=0),
                        limit: int = Query(50, ge=1, le=200), db: Session = Depends(database),
                        actor: User = Depends(current_user)):
    check_scope(db, actor, subject, project)
    get_or_404(db, Participant, (project, subject))
    return page(candidates(db, project, subject, actor, keyword, relation), cursor, limit)


def require_assignment(db, actor, subject, config):
    if not can_assign(db, actor, subject):
        raise HTTPException(403, "仅在职直属上级可指定评价人")
    if config.status != "active" or (config.end_at and config.end_at <= timestamp()):
        raise HTTPException(409, "请先发布项目并确认尚未截止")

@router.put("/projects/{project}/relations/{subject}")
def assign(project: str, subject: str, payload: WorkspaceRelationInput, submit: bool = True,
        db: Session = Depends(database), actor: User = Depends(current_user)):
    config = locked_project(db, project)
    require_assignment(db, actor, subject, config)
    row = get_or_404(db, Participant, (project, subject))
    if row.review in {"approved", "review", "ready"} or config.status == "closed":
        raise HTTPException(409, "该关系已发放或项目已关闭")
    assignments = payload.assignments
    ids = {a.rater_id for a in assignments}
    if len(ids) != len(assignments) or subject not in ids or any((a.rater_id == subject) != (a.relation == "self") for a in assignments):
        raise HTTPException(400, "评价人不可重复，且须包含被评人本人的自评")
    if not assignments_allowed(db, project, subject, actor, assignments):
        raise HTTPException(403, "名单中有人员已停用、评价关系不符或不在发布范围内，请重新选择")
    if [a.rater_id for a in assignments if a.relation == "up"] != [actor.id]:
        raise HTTPException(400, "直属上级不可更换")
    if len(ids) > config.rules.get("max_raters", 25):
        raise HTTPException(400, "超过项目评价人数上限")
    rule = rule_summary(config, assignments)
    reason = payload.exemption_reason.strip()
    incomplete = bool(rule["shortages"] or rule["other_needed"])
    validate_candidates(db, config, subject, assignments)
    if central(config):
        gaps = set(rule["shortages"])
        if rule["other_needed"]:
            gaps.add("other")
        reasons = {k: payload.reasons.get(k, "").strip() for k in sorted(gaps)}
        if any(len(v) > 300 for v in reasons.values()):
            raise HTTPException(400, "单项原因最多 300 字")
        if submit and incomplete and (not config.rules.get("allow_exemption", True) or not all(reasons.values())):
            labels = {"up": "上级", "peer": "平级", "down": "下属", "other": "他评"}
            counts = {**rule["shortages"], "other": rule["other_needed"]}
            missing = "、".join(f"{labels[k]}缺 {counts[k]} 人" for k in labels if k in gaps)
            hint = "请补足人数或逐组填写豁免原因" if config.rules.get("allow_exemption", True) else "本项目不允许豁免"
            raise HTTPException(400, f"{missing}，{hint}")
        reason = " / ".join(reasons.values()).strip()
        db.merge(StaffingDecision(project_id=project, subject_id=subject, reasons=reasons, feedback="", weights={}))
    elif submit:
        previous = db.get(StaffingDecision, (project, subject))
        if previous:
            previous.feedback = ""
    if submit and incomplete and not reason:
        raise HTTPException(400, "评价人数不满足项目规则，请补齐或填写豁免原因")
    if submit and rule["shortages"].get("up"):
        raise HTTPException(400, "请先补齐上级评价人")
    setup = db.get(ProjectSetup, project)
    automatic = setup is not None and setup.automatic_relationships
    if any(not get_or_404(db, User, id).active for id in ids):
        raise HTTPException(400, "仅可选择在职人员")
    for task in group_tasks(db, project, subject):
        db.delete(task)
    db.flush()
    tasks = [Task(project_id=project, subject_id=subject, rater_id=a.rater_id, relation=a.relation) for a in assignments]
    db.add_all(tasks)
    exception = db.get(RelationshipException, (project, subject))
    if incomplete and reason:
        state = "pending" if submit else "draft"
        if exception:
            exception.reason, exception.state = reason, state
        else:
            db.add(RelationshipException(project_id=project, subject_id=subject, reason=reason, state=state))
    elif exception:
        db.delete(exception)
    row.review = ("approved" if automatic and not incomplete else "review") if submit else "draft"
    if row.review == "approved" and central(config):
        row.review = "ready"
    if row.review == "approved":
        db.flush()
        issue_tasks(db, config, tasks)
    if submit:
        finish_relations(db, project, subject, "relation_assignment")
    if submit and incomplete:
        request_id = identifier()
        for reviewer_id in reviewers(db, project):
            enqueue(db, f"relation-review:{request_id}:{reviewer_id}", "relation_exemption_review", reviewer_id, {
                "project_id": project, "subject_id": subject, "message": "有评价关系豁免申请待审核。",
                "url": link_to("rel-hr", subject, project=project),
            })
    action = "提交规则豁免" if submit and incomplete else "提交评价关系" if submit else "保存评价关系草稿"
    audit(db, actor.id, action, f"{project}/{subject}", reason if submit and incomplete else "")
    db.commit()
    return relation_overview(db, row, config)

class ReplacementInput(BaseModel):
    previous: str
    replacement: str
    reason: str = Field(default="", max_length=500)
    revision: int = Field(ge=1)

@router.post("/projects/{project}/relations/{subject}/replacements")
def replace_rater(project: str, subject: str, payload: ReplacementInput,
                  db: Session = Depends(database), actor: User = Depends(current_user)):
    config = locked_project(db, project)
    if not can_assign(db, actor, subject):
        raise HTTPException(403, "仅直属主管可换人")
    person = get_or_404(db, Participant, (project, subject))
    if person.review != "approved" or db.get(Score, (project, subject)):
        raise HTTPException(409, "仅可更换已发放、未计分的评价人")
    tasks = {t.rater_id: t for t in group_tasks(db, project, subject)}
    task = tasks.get(payload.previous)
    if not task or task.revision != payload.revision:
        raise HTTPException(409, "任务已变更，请刷新后重新确认")
    replacement = Assignment(rater_id=payload.replacement, relation=task.relation)
    if not assignments_allowed(db, project, subject, actor, [replacement]):
        raise HTTPException(403, "接替人不在当前评价关系的可选范围内")
    check_window(config, deadline(db, config, task))
    if (task.relation not in {"peer", "down"} or payload.replacement in tasks
            or not get_or_404(db, User, payload.replacement).active):
        raise HTTPException(400, "仅可将平级或下属更换为尚未参与的在职人员")
    validate_candidates(db, config, subject, [replacement])
    if central(config) and not payload.reason.strip():
        raise HTTPException(400, "请说明换人原因")
    snapshot = {key: getattr(task, key) for key in ("status", "answers", "flags", "disposition",
                                                    "relation", "started_at", "submitted_at", "revision")}
    snapshot["reason"] = payload.reason.strip()
    db.add(ReplacedAttempt(task_id=task.id, attempt=task.attempt, previous_rater=task.rater_id,
                           replacement=payload.replacement, snapshot=snapshot))
    if task.status == "pending":
        enqueue(db, f"cancel:{task.id}:{task.attempt}", "task_cancel", task.rater_id,
                {"project_id": project, "task_id": task.id, "attempt": task.attempt})
    individual = db.get(TaskWording, task.id)
    if individual:
        db.delete(individual)
    task.attempt += 1
    task.rater_id, task.status, task.disposition = payload.replacement, "pending", "pending"
    task.started_at = task.submitted_at = None
    task.answers, task.flags = {}, []
    issue_tasks(db, config, [task])
    audit(db, actor.id, "更换评价人并作废原轮次", task.id, f"{payload.previous} → {payload.replacement}")
    db.commit()
    return {"attempt": task.attempt, "review": person.review}

class ReviewInput(BaseModel):
    feedback: str = Field(default="", max_length=500)
    weights: dict[str, float] | None = None

@router.post("/projects/{project}/relations/{subject}/{decision}")
def review_relationships(project: str, subject: str, decision: str, payload: ReviewInput | None = None, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    row = get_or_404(db, Participant, (project, subject))
    op = Operation(db, actor, key, "review_relationships", project, subject, decision, (payload or ReviewInput()).model_dump())
    if op.previous is not None:
        return op.previous
    if (row.review != "review" or config.status != "active" or (config.end_at and config.end_at <= timestamp())
            or decision not in ("approve", "reject")):
        raise HTTPException(409, "当前关系不允许此审核操作")
    payload = payload or ReviewInput()
    record = db.get(StaffingDecision, (project, subject))
    if central(config):
        if not record:
            raise HTTPException(409, "缺少名单记录")
        if decision == "reject" and not payload.feedback.strip():
            raise HTTPException(400, "退回须填写补正要求")
        record.feedback = payload.feedback.strip()
    elif decision == "reject" and payload.feedback.strip():
        db.merge(StaffingDecision(project_id=project, subject_id=subject, reasons={},
                                  feedback=payload.feedback.strip(), weights={}))
    row.review = "approved" if decision == "approve" else "returned"
    if decision == "approve":
        tasks = group_tasks(db, project, subject)
        if not tasks or not assignments_allowed(db, project, subject, actor, tasks):
            raise HTTPException(409, "名单已变动，请退回后重新指定")
        manager = direct_manager(db, subject)
        if (not manager or [t.rater_id for t in tasks if t.relation == "up"] != [manager.id]
                or any(not db.get(User, t.rater_id).active for t in tasks)):
            raise HTTPException(409, "组织关系已变化，请退回后重新指定")
        if central(config):
            validate_candidates(db, config, subject, tasks)
            empty = absent_groups(config, tasks)
            if empty:
                validate_weights(payload.weights or {}, empty)
                record.weights = payload.weights
            row.review = "ready"
        else:
            issue_tasks(db, config, tasks)
    exception = db.get(RelationshipException, (project, subject))
    if exception and exception.state == "pending":
        exception.state = "approved" if decision == "approve" else "rejected"
        finish_relations(db, project, subject, "relation_exemption_review")
    if decision == "reject":
        manager = direct_manager(db, subject)
        if manager and manager.role in {"manager", "hr", "admin"}:
            notify_assignment(db, config, subject, manager, "return:" + identifier(), "评价关系已退回，请重新指定。")
    audit(db, actor.id, "审核评价关系", f"{project}/{subject}", decision)
    return op.commit({"review": row.review})

@router.post("/projects/{project}/issue")
def issue_project(project: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    op = Operation(db, actor, key, "issue_project", project)
    if op.previous is not None:
        return op.previous
    if not central(config) or config.status != "active" or config.end_at <= timestamp():
        raise HTTPException(409, "该项目不允许统一发卷")
    people = participants(db, project)
    if not people or any(p.review != "ready" for p in people):
        raise HTTPException(409, "须所有名单通过且尚未发卷")
    batch = []
    for p in people:
        tasks = group_tasks(db, project, p.subject_id)
        if not tasks:
            raise HTTPException(409, "名单为空，无法发卷")
        if not assignments_allowed(db, project, p.subject_id, actor, tasks):
            raise HTTPException(409, "候选范围已变化，请退回并核对名单")
        validate_candidates(db, config, p.subject_id, tasks)
        missing = absent_groups(config, tasks)
        if missing:
            validate_weights(get_or_404(db, StaffingDecision, (project,p.subject_id)).weights, missing)
        batch.extend(tasks)
    for p in people:
        p.review = "approved"
    issue_tasks(db, config, batch)
    audit(db, actor.id, "统一发卷", project, str(len(batch)))
    return op.commit({"queued": len(batch)})

@router.post("/projects/{project}/relations/{subject}/reopen/list")
def reopen_list(project: str, subject: str, payload: ReviewInput, db: Session = Depends(database), actor: User = Depends(staff)):
    config = locked_project(db, project)
    person = get_or_404(db, Participant, (project,subject))
    if not central(config) or config.status != "active" or person.review != "ready" or not payload.feedback.strip():
        raise HTTPException(409, "仅发卷前待发名单可退回，请写明原因")
    record = get_or_404(db, StaffingDecision, (project,subject))
    record.feedback = payload.feedback.strip()
    person.review = "returned"
    if manager := direct_manager(db, subject):
        notify_assignment(db, config, subject, manager, "returned:" + identifier(), "请重新指定评价人")
    audit(db, actor.id, "退回待发名单", f"{project}/{subject}", record.feedback)
    db.commit()
    return {"review": person.review}

@router.get("/projects/{project}/progress")
def progress(project: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = get_or_404(db, Project, project)
    if not visible_project(db, row, actor):
        raise HTTPException(404, "项目不存在")
    people = project_view(db, row, actor)["participants"]
    approved = [p["id"] for p in people if p["review"] == "approved"]
    if not is_staff(actor):
        return [{**p, "other_pending": pending_others(db, project, p["id"], p["review"])} for p in people]
    by_subject = defaultdict(list)
    for task in db.execute(select(Task.id, Task.subject_id, Task.relation, Task.status, Task.started_at,
                                  Task.disposition, Task.attempt).where(
            Task.project_id == project, Task.subject_id.in_(approved))):
        by_subject[task.subject_id].append(task)
    returned = returned_slots(db, project)
    return [{**p, **summarize_tasks(by_subject[p["id"]], returned)} for p in people]

def pending_others(db, project, subject, review):
    if review != "approved":
        return 0
    return db.scalar(select(func.count(Task.id)).where(Task.project_id == project, Task.subject_id == subject,
                                                       Task.relation != "self", Task.status == "pending"))

def returned_slots(db, project):
    # C archives a submission on resend. A later replacement starts a new rater's history.
    last_change = select(func.max(ReplacedAttempt.attempt)).where(
        ReplacedAttempt.task_id == Task.id).correlate(Task).scalar_subquery()
    return set(db.scalars(select(Task.id).join(AnswerArchive, AnswerArchive.task_id == Task.id).where(
        Task.project_id == project, AnswerArchive.attempt > func.coalesce(last_change, 0),
        AnswerArchive.attempt < Task.attempt)))

def summarize_tasks(tasks, returned):
    # Preserve submitted (current round) for existing consumers. Count slots separately for BR-11.
    fields = ("assigned", "submitted", "in_progress", "ever_submitted", "valid", "under_review",
              "refill", "excluded", "outstanding")
    groups = {key: dict.fromkeys(fields, 0) for key in GROUPS}
    for task in tasks:
        group = groups[task.relation]
        group["assigned"] += 1
        if task.status == "submitted":
            group["submitted"] += 1
            group["ever_submitted"] += 1
            group[{"valid": "valid", "excluded": "excluded"}.get(task.disposition, "under_review")] += 1
        else:
            group["outstanding"] += 1
            if task.started_at:
                group["in_progress"] += 1
            if task.id in returned:
                group["refill"] += 1
                group["ever_submitted"] += 1
    totals = {field: sum(group[field] for group in groups.values()) for field in fields}
    return {**totals, "groups": groups}

@router.get("/tasks/workspace")
def my_workspace(db: Session = Depends(database), actor: User = Depends(current_user)):
    scope = nomination_scope() if prototype_directory(db) else {}
    own = db.execute(select(Participant, Project).join(Project, Project.id == Participant.project_id)
        .where(Participant.subject_id == actor.id, Project.status != "draft").order_by(Project.name)).all()
    progress = [{"project_id": p.id, "project": p.name, "end_at": p.end_at, "review": row.review,
        "other_pending": pending_others(db, p.id, actor.id, row.review)} for row, p in own
        if not scope or p.id != survey_project()]
    assignments, managed = [], []
    if actor.role in {"manager", "hr", "admin"}:
        rows = db.execute(select(Participant, Project, User).select_from(Participant).join(Project, Project.id == Participant.project_id)
            .join(User, User.id == Participant.subject_id)
            .where(User.manager_id == actor.id, User.active.is_(True), Project.status == "active",
                Project.end_at.is_(None) | (Project.end_at > timestamp()),
                Participant.review.in_(("draft", "returned", "approved", "review", "ready"))).order_by(Project.name, User.name))
        assignments = [{"project_id": project.id, "project": project.name, "subject_id": user.id, "name": user.name,
            "department": user.department, "end_at": project.end_at, "review": row.review} for row, project, user in rows
            if project.id not in scope or user.id in scope[project.id]]
        managed = [a for a in assignments if a["review"] in {"approved", "review", "ready"}]
        assignments = [a for a in assignments if a["review"] in {"draft", "returned"}]
    reminders = {}
    if assignments:
        for payload, created in db.execute(select(Delivery.payload, Delivery.created_at).where(
                Delivery.recipient_id == actor.id, Delivery.kind == "relation_assignment",
                Delivery.id.startswith("relation-remind:")).order_by(Delivery.created_at.desc())):
            reminders.setdefault((payload.get("project_id"), payload.get("subject_id")), created)
        for a in assignments:
            a["reminded_at"] = reminders.get((a["project_id"], a["subject_id"]))
    if not can_participate(db, actor.id):
        progress, assignments, managed = [], [], []
    workspace = {"progress": progress, "assignments": assignments, "managed": managed}
    if is_staff(actor):
        alerts = db.execute(select(Project.id, Project.name, func.count(Task.id)).join(Task)
            .where(Project.id.in_(managed_projects(actor)), Task.status == "submitted", Task.disposition == "pending")
            .group_by(Project.id, Project.name).order_by(Project.name))
        workspace["anomaly_reviews"] = [{"project_id": key, "project": name, "count": count}
                                        for key, name, count in alerts]
    return workspace

@router.get("/projects/{project}/progress/{subject}")
def progress_detail(project: str, subject: str, db: Session = Depends(database), _: User = Depends(staff)):
    person = get_or_404(db, Participant, (project, subject))
    if person.review != "approved":
        return []
    returned = returned_slots(db, project)
    config = get_or_404(db, Project, project)
    return [{"end_at": deadline(db, config, task), "id": task.id, "name": db.get(User, task.rater_id).name, "relation": task.relation, "status": task.status,
        "started": bool(task.started_at), "attempt": task.attempt,
        "collection_state": task.disposition if task.status == "submitted" else
            "refill" if task.id in returned else "in_progress" if task.started_at else "not_started"} for task in group_tasks(db, project, subject)]

def recent_reminder(db, prefix, policy):
    since = (datetime.now(timezone.utc) - timedelta(hours=policy.get("cooldown_hours", 24))).isoformat(timespec="seconds")
    return db.scalar(select(Delivery.id).where(Delivery.id.startswith(prefix, autoescape=True),
        Delivery.created_at > since).limit(1)) is not None

@router.post("/projects/{project}/remind")
def remind(project: str, subject: str | None = None, task_id: str | None = None,
        key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff),
        options: ReminderOptions | None = None):
    row = locked_project(db, project)
    delivery = options.delivery() if options else {}
    op = Operation(db, actor, key, "remind", project, subject, task_id, *([delivery] if options else []))
    if op.previous is not None:
        return op.previous
    check_window(row, max([row.end_at or "", *expiry_map(db, row).values()]))
    approved = {person.subject_id for person in participants(db, project) if person.review == "approved"}
    if subject is not None:
        get_or_404(db, Participant, (project, subject))
        approved &= {subject}
    if task_id is not None:
        task = get_or_404(db, Task, task_id)
        if task.project_id != project or task.subject_id not in approved:
            raise HTTPException(404, "该问卷任务不在本次催办范围")
    queued, skipped = queue_answer_reminders(db, row, approved, task_id=task_id, delivery=delivery)
    audit(db, actor.id, "催办答卷", project, f"{queued} 项；{skipped} 项在催办间隔内跳过")
    return op.commit({"queued": queued, "skipped": skipped})

def reminder_due(end, now, advance, window):
    due = datetime.fromisoformat(end)
    if window.get("local_hour") is not None:
        # At a fixed hour the day is a Beijing calendar day, even for evening deadlines.
        return (due.astimezone(mail.ZONE).date() - now.astimezone(mail.ZONE).date()).days == advance
    return timedelta() <= now - (due - timedelta(days=advance)) < timedelta(days=1)


def queue_answer_reminders(db, row, approved, task_id=None, scheduled_day=None, delivery=None, daily=None):
    query = select(Task, User.name).join(User, User.id == Task.subject_id).where(
        Task.project_id == row.id, Task.status == "pending", Task.subject_id.in_(approved))
    if settings.dual:
        from app.platform.accounts import oa_participants
        query = query.where(Task.rater_id.in_(oa_participants()), Task.subject_id.in_(oa_participants()))
    if task_id is not None:
        query = query.where(Task.id == task_id)
    policy = notification_policy(db, row.id)
    if scheduled_day or daily:
        if policy.get("answer_channel") == "off":
            return 0, 0
        if policy.get("answer_relations"):
            query = query.where(Task.relation.in_(policy["answer_relations"]))
        if policy.get("answer_channel") in ("inbox", "oa_only"):
            delivery = {"channel": policy["answer_channel"]}
    batch = identifier()
    queued, skipped = 0, 0
    extensions = expiry_map(db, row)
    now = datetime.now(timezone.utc)
    for task, subject_name in db.execute(query.order_by(Task.id)):
        end = max(row.end_at or "", extensions.get(task.id, ""))
        overdue = bool(end and datetime.fromisoformat(end) <= now)
        if overdue and not (daily and policy.get("answers_overdue")):
            if task_id:
                raise HTTPException(409, "该任务已截止")
            continue
        if daily and not overdue and not policy.get("answers_daily"):
            continue
        if scheduled_day and not reminder_due(end, now, scheduled_day, policy):
            continue
        prefix = f"answer-remind:{row.id}:{task.id}:{task.attempt}:"
        suffix = f"{int(datetime.fromisoformat(end).timestamp())}:auto-{scheduled_day}" if scheduled_day else identifier()
        if daily:
            suffix = "daily-" + daily
        key = prefix + suffix
        options = delivery or {}
        emailed = False
        if "email" in options.get("channels", []):
            emailed = mail.queue(db, row, "answer", task.rater_id, key, task=task, manual=True,
                                 note=options.get("note"), batch=batch, policy=policy)
            options = {**options, "channels": [c for c in options["channels"] if c != "email"]}
            if not options["channels"]:
                queued += int(emailed)
                skipped += int(not emailed)
                continue
        if recent_reminder(db, prefix, policy) or db.get(Delivery, key):
            queued += int(emailed)
            skipped += int(not emailed)
            continue
        if overdue:
            notice = {"overdue": True, "title": f"【{row.name}】作答已逾期",
                      "message": f"您对{subject_name}的评价已截止，尚未提交。请联系测评管理员确认补交安排。",
                      "url": link_to("tasks", "")}
        else:
            notice = task_notice(row, task, subject_name, end, reminder=True, db=db)
        if note := (delivery or {}).get("note"):
            notice["message"] += "\n" + note
        enqueue(db, key, "task_reminder", task.rater_id, {
            "batch_id": batch, "task_id": task.id, "task_ids": [task.id], "attempt": task.attempt,
            "attempts": {task.id: task.attempt}, "project_id": row.id,
            **options, **notice})
        queued += 1
    return queued, skipped

def apply_scheduled_reminders():
    with SessionLocal.begin() as db:
        expired = select(Project.id).where(Project.status == "active", Project.end_at <= timestamp())
        for project_id in db.scalars(expired.with_for_update()):
            config = db.get(Project, project_id)
            extensions = expiry_map(db, config)
            if not extensions:
                cancel_pending_tasks(db, project_id)
                continue
            for task in db.scalars(select(Task).where(Task.project_id == project_id, Task.status == "pending")):
                if extensions.get(task.id, "") <= timestamp() and db.get(Delivery, f"task:{task.id}:{task.attempt}"):
                    cancel_slot(db, task)
    with SessionLocal() as db:
        project_ids = list(db.scalars(select(Project.id).where(
            Project.status == "active",
            (Project.id.in_(select(ReminderSchedule.project_id))) |
            (Project.id.in_(select(AssignmentSchedule.project_id))) |
            (Project.id.in_(select(ReminderWindow.project_id))))))
    for project_id in project_ids:
        with SessionLocal.begin() as db:
            project = locked_project(db, project_id)
            if project.status != "active":
                continue
            now = datetime.now(timezone.utc)
            started = not project.start_at or datetime.fromisoformat(project.start_at) <= now
            assignment = db.get(AssignmentSchedule, project_id)
            config = db.get(ReminderWindow, project_id)
            window = config.config if config else {}
            mail.schedule(db, project, window, now)
            if not project.end_at:
                continue
            end = datetime.fromisoformat(project.end_at)
            local = now.astimezone(timezone(timedelta(hours=8)))
            if window.get("local_hour") is not None and local.hour != window["local_hour"]:
                continue
            day_key = local.date().isoformat()
            if window.get("assignment_daily") and end > now:
                count = sum(assignment_job(db, project, p, day="daily-" + day_key) == "queued"
                            for p in participants(db, project_id) if p.review in {"draft", "returned"})
                if count:
                    audit(db, "system", "每日指定提醒", project_id, str(count))
            if started and (window.get("answers_daily") or window.get("answers_overdue")):
                approved = {p.subject_id for p in participants(db, project_id) if p.review == "approved"}
                count, _ = queue_answer_reminders(db, project, approved, daily=day_key)
                if count:
                    audit(db, "system", "每日作答提醒", project_id, str(count))
            if assignment and end > now:
                for day in assignment.days_before:
                    if reminder_due(project.end_at, now, day, window):
                        queued = sum(assignment_job(db, project, p, day=day) == "queued"
                                     for p in participants(db, project_id) if p.review in {"draft", "returned"})
                        if queued:
                            audit(db, "system", "自动催办指定评价人", project_id, f"截止前 {day} 天，共 {queued} 项")
            schedule = db.get(ReminderSchedule, project_id)
            if not schedule or not started:
                continue
            deadlines = {project.end_at, *expiry_map(db, project).values()}
            days = {day for day in schedule.days_before if any(
                reminder_due(end, now, day, window) for end in deadlines)}
            for day in sorted(days):
                approved = {person.subject_id for person in participants(db, project_id) if person.review == "approved"}
                queued, _ = queue_answer_reminders(db, project, approved, scheduled_day=day)
                if queued:
                    audit(db, "system", "自动催办答卷", project_id, f"截止前 {day} 天，共 {queued} 项")

def assignment_job(db, row, person, expected=None, day=None, channels=None):
    subject = db.get(User, person.subject_id)
    if not subject.active or person.review not in {"draft", "returned"}:
        return "当前无需催办指定评价人"
    manager = direct_manager(db, subject.id)
    if manager is None or manager.role not in {"manager", "hr", "admin"} or manager.id == subject.id:
        return "暂无可接收指定待办的直属上级，请联系 HR"
    if expected is not None and manager.id != expected:
        return "主管已变化，请刷新重新核对"
    prefix = f"relation-remind:{row.id}:{subject.id}:"
    suffix = f"{int(datetime.fromisoformat(row.end_at).timestamp())}:auto-{day}" if day else identifier()
    key = prefix + suffix
    policy = notification_policy(db, row.id)
    emailed = False
    if channels and "email" in channels:
        emailed = mail.queue(db, row, "assignment", manager.id, key, subject=subject.id, manual=True, policy=policy)
        if "oa" not in channels:
            return "queued" if emailed else "recent"
    channel = policy.get("assignment_channel", "oa") if day else "oa"
    if channel == "off":
        return "disabled"
    if recent_reminder(db, prefix, policy) or db.get(Delivery, key):
        return "queued" if emailed else "recent"
    gaps = rule_summary(row, editable_assignments(db, row.id, subject.id))["shortages"]
    group_name = {"up": "上级", "peer": "平级", "down": "下属", "self": "自评"}
    missing = "、".join(f"{group_name[k]}还差 {count} 人" for k, count in gaps.items())
    title, template = assignment_text(row, manager.name, subject.name, mail.assignment_deadline(db, row),
        link_to("todo", subject.id, project=row.id), mail.assignment_limits(row), reminder=True)
    notify_assignment(db, row, subject.id, manager, key,
        "\n".join(filter(None, (template, missing))),
        title=title, channel=channel)
    return "queued"


@router.post("/projects/{project}/reminders/scoped")
def scoped_reminders(project: str, payload: ReminderTargets, key: RetryKey = None,
                     db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    delivery = payload.delivery()
    if payload.kind == "assignment" and delivery["note"]:
        raise HTTPException(422, "指定提醒不支持附加说明")
    op = Operation(db, actor, key, "remind_scoped", project, payload.model_dump(exclude_unset=True))
    if op.previous is not None:
        return op.previous
    people = {p.subject_id: p for p in participants(db, project) if p.subject_id in payload.subjects}
    if set(people) != set(payload.subjects):
        raise HTTPException(422, "请核对当前项目的被评人")
    if payload.kind == "assignment":
        if row.status != "active" or (row.end_at and row.end_at <= timestamp()):
            raise HTTPException(409, "当前无需催办指定评价人")
        if not all(payload.subjects.values()):
            raise HTTPException(422, "请同时核对每位被评人的直属主管")
        results = {uid: assignment_job(db, row, person, payload.subjects[uid], channels=delivery["channels"]) for uid, person in people.items()}
        queued = sum(status == "queued" for status in results.values())
        skipped = len(people) - queued
    else:
        check_window(row, max([row.end_at or "", *expiry_map(db, row).values()]))
        approved = {uid for uid, person in people.items() if person.review == "approved"}
        queued, skipped = queue_answer_reminders(db, row, approved, delivery=delivery)
        results = {}
    audit(db, actor.id, "按所选范围催办", project, f"{payload.kind}，被评人 {len(people)}，排队 {queued}，跳过 {skipped}")
    return op.commit({"queued": queued, "skipped": skipped, "results": results})


@router.post("/projects/{project}/relations/{subject}/reminders/queue")
def remind_assignment(project: str, subject: str, key: RetryKey = None, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "remind_assignment", project, subject)
    if op.previous is not None:
        return op.previous
    person = get_or_404(db, Participant, (project, subject))
    if row.status != "active" or (row.end_at and row.end_at <= timestamp()):
        raise HTTPException(409, "当前无需催办指定评价人")
    result = assignment_job(db, row, person)
    if result == "recent":
        return op.commit({"queued": 0, "skipped": 1})
    if result != "queued":
        raise HTTPException(409, result)
    audit(db, actor.id, "催办指定评价人", f"{project}/{subject}")
    return op.commit({"queued": 1, "skipped": 0})

class ExtensionInput(BaseModel):
    previous_end_at: datetime | None = None
    subject_id: str | None = None
    task_id: str | None = None
    preview: bool = False
    end_at: datetime
    reason: str = Field(default="", max_length=500)

@router.patch("/projects/{project}/deadline")
def extend_deadline(project: str, payload: ExtensionInput, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    if payload.end_at.tzinfo is None:
        raise HTTPException(400, "时间必须包含时区")
    end = to_timestamp(payload.end_at)
    if payload.previous_end_at is not None and (payload.previous_end_at.tzinfo is None
            or to_timestamp(payload.previous_end_at) != row.end_at):
        raise HTTPException(409, "项目截止日期已变化，请重新预览")
    now = timestamp()
    if row.status != "active" or not row.end_at or db.scalar(select(Score.subject_id).where(Score.project_id == project)):
        raise HTTPException(409, "仅可延期已设置截止时间、未关闭且未计分的项目")
    scoped = bool(payload.subject_id or payload.task_id)
    if payload.subject_id is not None and payload.task_id is not None:
        raise HTTPException(400, "一次只能选择一个延期范围")
    if end <= max(now, row.end_at):
        raise HTTPException(400, "新截止时间须晚于项目截止时间和当前时间")
    query = select(Task).join(Participant, (Task.subject_id == Participant.subject_id) &
        (Task.project_id == Participant.project_id)).where(Task.project_id == project, Participant.review == "approved")
    if payload.task_id:
        query = query.where(Task.id == payload.task_id)
    if payload.subject_id:
        query = query.where(Task.subject_id == payload.subject_id)
    slots = list(db.scalars(query))
    if scoped and not slots:
        raise HTTPException(404, "延期范围无已发任务")
    affected = [task for task in slots if deadline(db, row, task) < end]
    if scoped and not affected:
        raise HTTPException(409, "所选任务已有更晚或相同的截止时间")
    pending = [task for task in affected if task.status == "pending"]
    if payload.preview:
        return {"affected": len(affected), "pending": len(pending), "end_at": end}
    if (central(row) or scoped) and not payload.reason.strip():
        raise HTTPException(400, "请填写延期原因")
    resumed = []
    for task in pending:
        if deadline(db, row, task) <= now:
            cancel_slot(db, task)
            task.attempt += 1
            resumed.append(task)
        else:
            enqueue(db, "extension:" + identifier(), "task_reminder", task.rater_id, {
                "task_id": task.id, "task_ids": [task.id], "attempt": task.attempt, "project_id": project,
                "message": f"作答期限已延长至 {payload.end_at.isoformat()}", "url": link_to("survey", task.id)})
    if scoped:
        for task in affected:
            db.merge(SlotWindow(task_id=task.id, until=end))
    else:
        row.end_at = end
    issue_tasks(db, row, resumed)
    target = payload.task_id or payload.subject_id or "全项目"
    audit(db, actor.id, "延长测评截止时间", project, f"{target} → {end} {payload.reason.strip()}")
    db.commit()
    return {"end_at": end, "queued": len(resumed), "affected": len(affected), "pending": len(pending)}

@router.post("/projects/{project}/close")
def close_collection(project: str, db: Session = Depends(database), actor: User = Depends(staff)):
    row = locked_project(db, project)
    if row.status != "active":
        raise HTTPException(409, "只能关闭已启动的测评")
    returned = returned_slots(db, project) if central(row) else set()
    if central(row) and (any(p.review != "approved" for p in participants(db, project))
            or db.scalar(select(Task.id).where(Task.project_id == project, Task.status == "submitted", Task.disposition == "pending"))
            or any(t.id in returned for t in db.scalars(select(Task).where(
                Task.project_id == project, Task.status == "pending")))):
        raise HTTPException(409, "请先完成发卷、异常复核及重填")
    row.status = "closed"
    cancel_pending_tasks(db, project)
    audit(db, actor.id, "关闭问卷回收", project)
    db.commit()
    return {"status": row.status}

class ReopenInput(BaseModel):
    end_at: AwareDatetime | None = None
    confirmed: Literal[True]


@router.post("/projects/{project}/reopen")
def reopen_collection(project: str, payload: ReopenInput, key: RetryKey = None,
                      db: Session = Depends(database), actor: User = Depends(initiator)):
    row = locked_project(db, project)
    op = Operation(db, actor, key, "reopen", project, payload.model_dump(mode="json"))
    if op.previous is not None:
        return op.previous
    if row.status != "closed":
        raise HTTPException(409, "仅可重新启用已关闭的项目")
    if has_results(db, project):
        raise HTTPException(409, "项目已计分或已生成报告，不可重新启用")
    end = to_timestamp(payload.end_at) or row.end_at
    if end and (end <= timestamp() or (row.start_at and end <= row.start_at)):
        raise HTTPException(422, "请设置晚于当前时间和开始时间的新截止时间")
    if row.end_at and end < row.end_at:
        raise HTTPException(422, "新截止时间不能早于原截止时间")
    approved = {p.subject_id for p in participants(db, project) if p.review == "approved"}
    tasks = list(db.scalars(select(Task).where(Task.project_id == project, Task.status == "pending",
                                               Task.subject_id.in_(approved))))
    if settings.dual:
        members = {p.subject_id for p in participants(db, project)}
        members.update(db.scalars(select(Task.rater_id).where(Task.project_id == project)))
        if not can_participate(db, *members):
            raise HTTPException(409, "有参评人员已转为独立账号或已停用，请先核对 OA 参评资格")
    old_end = row.end_at
    row.end_at, row.status = end, "active"
    # Closed reminders have cancellation receipts. A new attempt gives the invitation
    # a fresh idempotency key without copying a questionnaire or clearing its draft.
    for task in tasks:
        clock = db.get(ActiveClock, (task.id, task.attempt))
        task.attempt += 1
        if clock:
            db.add(ActiveClock(task_id=task.id, attempt=task.attempt, seconds=clock.seconds))
    db.flush()
    issue_tasks(db, row, tasks)
    audit(db, actor.id, "重新启用测评项目", project,
          f"恢复未交任务 {len(tasks)} 份，截止时间 {old_end or '未设置'} → {end or '未设置'}")
    return op.commit({"status": row.status, "queued": len(tasks), "end_at": end})


def task_view(db, row):
    project = db.get(Project, row.project_id)
    items = db.get(QuestionBank, project.bank_id).items
    answers = row.answers
    archive = previous_return(db, row)
    scope = db.get(ReturnScope, (row.id, archive.attempt)) if archive else None
    if scope:
        items = [q for q in items if q["id"] in scope.question_ids]
    answered = sum(q["id"] in answers and (q["kind"] == "scale" or bool((answers[q["id"]] or "").strip()))
                   for q in items)
    return {"start_at": project.start_at, "project_status": project.status,
        "total_count": len(items), "answered_count": answered,
        **{key: getattr(row, key) for key in ("id", "project_id", "subject_id", "relation", "status", "attempt", "started_at")},
        "subject": db.get(User, row.subject_id).name, "project": project.name, "end_at": deadline(db, project, row)}

@router.get("/tasks")
def tasks(db: Session = Depends(database), actor: User = Depends(current_user)):
    rows = db.scalars(select(Task).join(Participant, (Task.project_id == Participant.project_id) &
        (Task.subject_id == Participant.subject_id)).where(Task.rater_id == actor.id,
        Participant.review == "approved")).all()
    if settings.dual:
        from app.platform.accounts import oa_participants
        allowed = set(db.scalars(oa_participants().where(User.id.in_({actor.id, *(t.subject_id for t in rows)}))))
        rows = [t for t in rows if actor.id in allowed and t.subject_id in allowed]
    # Show the most recent reminder only on a live task of the same round. OA delivery is separate.
    now = timestamp()
    pending = {(t.id, t.attempt) for t in rows if t.status == "pending"}
    reminders = {}
    if pending:
        messages = db.execute(select(Delivery.payload, Delivery.created_at).where(
            Delivery.recipient_id == actor.id, Delivery.kind == "task_reminder").order_by(Delivery.created_at.desc()))
        for payload, created in messages:
            for task_id in payload.get("task_ids") or [payload.get("task_id")]:
                attempt = payload.get("attempts", {}).get(task_id, payload.get("attempt", 1))
                if (task_id, attempt) in pending:
                    reminders.setdefault(task_id, {"created_at": created, "message": payload.get("message", "")})
    result = []
    for row in rows:
        # The reference HR dashboard includes additional progress samples that were
        # never issued as personal invitations. A resend or a reminder makes one live.
        if (settings.demo and row.id.startswith(PROGRESS_PREFIX) and row.attempt == 1
                and row.revision == 1 and row.id not in reminders):
            continue
        item = task_view(db, row)
        if (item["project_status"] == "active" and (not item["end_at"] or now < item["end_at"])
                and (not item["start_at"] or item["start_at"] <= now)):
            item["reminder"] = reminders.get(row.id)
        result.append(item)
    return result

def own_task(db, id, actor):
    row = get_or_404(db, Task, id)
    if not can_participate(db, actor.id, row.subject_id):
        raise HTTPException(403, "评价人和被评人均须核准 OA 身份")
    if row.rater_id != actor.id or db.get(Participant, (row.project_id, row.subject_id)).review != "approved":
        raise HTTPException(404, "任务不存在")
    return row

def check_window(row, effective_end=None):
    now = timestamp()
    end = effective_end or row.end_at
    if row.status != "active" or (row.start_at and row.start_at > now) or (end and end <= now):
        raise HTTPException(409, "当前不在作答时间窗")

@router.get("/tasks/{task}")
def task_detail(task: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    project = db.get(Project, row.project_id)
    bank = db.get(QuestionBank, project.bank_id)
    base = {**task_view(db, row), "bank_version": bank.version, "bank_version_id": bank.id,
            "revision": row.revision, "allow_na": db.get(QuestionBankSettings, bank.id) is None}
    if row.status == "submitted":
        return {**base, **answer_result(row), "writable": False, "items": [], "answers": {}}
    check_window(project, deadline(db, project, row))
    items = [frequency_item(item) for item in wording_for(db, row, bank.items)]
    correction = correction_for(db, row, items)
    items, answers = correction.form(items, row.answers)
    for item in items:
        if item["id"] in project.rules.get("blank_subjective_ids", ()):
            item["required"] = False
    subject = db.get(User, row.subject_id)
    entry = db.get(DirectoryEntry, row.subject_id)
    profile = db.get(EmployeeProfile, row.subject_id)
    setup = db.get(ProjectSetup, project.id)
    return {**base, "items": items, "answers": answers, "rework_mode": correction.mode, "active_clock": central(project),
            "subject_department": subject.department, "subject_position": entry.position if entry and entry.position else profile.level if profile else None,
            "purpose": setup.purpose if setup else "",
            "return_comment": correction.scope.comment if correction.scope else "",
            "return_reason": correction.reason,
            "return_flags": correction.archive.flags if correction.archive else [], "writable": True}

def answer_result(row):
    return {"task_id": row.id, "attempt": row.attempt, "revision": row.revision, "status": row.status,
            "submitted_at": row.submitted_at, "answered_count": len(row.answers),
            "receipt_id": f"complete:{row.id}:{row.attempt}" if row.status == "submitted" else None}

@router.post("/tasks/{task}/start")
def start_task(task: str, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    project = locked_project(db, row.project_id)
    db.refresh(row)
    if row.rater_id != actor.id or row.status != "pending":
        raise HTTPException(409, "任务已经变化")
    check_window(project, deadline(db, project, row))
    row.started_at = row.started_at or timestamp()
    if central(project):
        tick(db, row)
    db.commit()
    return {"started_at": row.started_at, "revision": row.revision}

@router.post("/tasks/{task}/clock")
def clock_event(task: str, attempt: int, running: bool, db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    project = locked_project(db, row.project_id)
    db.refresh(row)
    if (not central(project) or row.status != "pending" or row.rater_id != actor.id
            or attempt != row.attempt or not row.started_at):
        raise HTTPException(409, "当前任务不能更新计时")
    check_window(project, deadline(db, project, row))
    elapsed = tick(db, row, running)
    db.commit()
    return {"seconds": elapsed}

def validate_answers(items, answers, submit, allow_na, reviewable=()):
    if set(answers) - {item["id"] for item in items}:
        raise HTTPException(400, "答卷包含当前题本没有的题目")
    for item in items:
        key, value = item["id"], answers.get(item["id"])
        if item["kind"] == "scale":
            if key in answers and value is None and not allow_na:
                raise HTTPException(400, "该题本要求完成所有评分题")
            if key in answers and value is not None and (type(value) is not int or str(value) not in item["options"]):
                raise HTTPException(400, "量表选项无效")
            if key not in answers and submit and item["required"]:
                raise HTTPException(400, "请完成所有必答量表题")
        elif key in answers and (not isinstance(value, str) or len(value) > item.get("max_chars", 2000)):
            raise HTTPException(400, f"开放题最多 {item.get('max_chars', 2000)} 字")
        elif submit and item["required"] and key not in reviewable and not (value or "").strip():
            raise HTTPException(400, "请完成所有必答开放题")

@router.put("/tasks/{task}/answers")
def record_answers(task: str, payload: WorkspaceAnswerInput, key: RetryKey = None,
                   db: Session = Depends(database), actor: User = Depends(current_user)):
    row = own_task(db, task, actor)
    project = locked_project(db, row.project_id)
    db.refresh(row)
    if row.rater_id != actor.id:
        raise HTTPException(404, "任务不存在")
    op = Operation(db, actor, key, "record_answers", task, payload.model_dump())
    if op.previous is not None:
        return op.previous
    if row.attempt > 1 and payload.revision is None:
        raise HTTPException(409, "重发后需携带本轮答卷版本，请重新打开问卷")
    if payload.attempt is not None and payload.attempt != row.attempt:
        raise HTTPException(409, "任务轮次已变，请重新打开问卷")
    items = db.get(QuestionBank, project.bank_id).items
    correction = correction_for(db, row, items)
    answers = correction.merge(payload.answers, row.answers)
    if row.status == "submitted":
        if payload.submit and answers == row.answers:
            return op.commit(answer_result(row))
        raise HTTPException(409, "答卷已提交")
    if ((payload.revision is None and (row.attempt > 1 or db.get(ProjectWording, project.id)
            or db.scalar(select(CorrectionLog.id).where(CorrectionLog.task_id == row.id).limit(1))))
            or (payload.revision is not None and payload.revision != row.revision)):
        raise HTTPException(409, "答卷在其他页面更新过。请重新打开任务后继续。")
    check_window(project, deadline(db, project, row))
    validate_answers(items, answers, payload.submit, db.get(QuestionBankSettings, project.bank_id) is None,
                     project.rules.get("blank_subjective_ids", ()))
    row.answers = answers
    row.started_at = row.started_at or timestamp()
    seconds_active = tick(db, row, not payload.submit) if central(project) else None
    if payload.submit:
        row.status, row.submitted_at = "submitted", timestamp()
        assess_submission(db, project, row, items, correction, seconds_active)
        enqueue(db, f"complete:{row.id}:{row.attempt}", "task_complete", row.rater_id, {"task_id": row.id, "attempt": row.attempt})
        audit(db, actor.id, "提交答卷", row.id)
    db.flush()
    return op.commit(answer_result(row))
