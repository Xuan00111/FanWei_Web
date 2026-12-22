"""Daily OA imports and manual updates share one transactional validation path."""
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import HTTPException
from sqlalchemy import JSON, delete, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Mapped, mapped_column

from app.core.common import audit
from app.core.config import settings
from app.core.db import Base, SessionLocal, identifier, timestamp
from app.platform.directory import DirectoryEntry, DirectoryVersion, EmployeeContact, directory_id, prototype_directory, record_import
from app.platform.integrations import fetch_roster
from app.reports.grants import reconcile
from app.core.models import EmployeeProfile, Login, ProjectOfficer, User


class SyncBatch(Base):
    __tablename__ = "roster_batches"
    id: Mapped[str] = mapped_column(primary_key=True)
    source: Mapped[str]
    operator: Mapped[str]
    started_at: Mapped[str] = mapped_column(default=lambda: datetime.now(timezone.utc).isoformat(timespec="microseconds"))
    finished_at: Mapped[str | None]
    status: Mapped[str] = mapped_column(default="running")
    imported: Mapped[int] = mapped_column(default=0)
    counts: Mapped[dict] = mapped_column(JSON, default=dict)
    changes: Mapped[list] = mapped_column(JSON, default=list)
    error: Mapped[str | None]

    def summary(self):
        return {k: getattr(self, k) for k in ("id", "source", "operator", "started_at", "finished_at",
                                             "status", "imported", "counts", "error")}


def snapshot(db):
    extra = {}
    if settings.internal:
        from app.platform.accounts import ATTRIBUTES, Employment
        extra = {item.user_id: {k: getattr(item, k) for k in ATTRIBUTES}
                 for item in db.scalars(select(Employment))}
    contacts = dict(db.execute(select(EmployeeContact.user_id, EmployeeContact.email)).all())
    query = select(User, DirectoryEntry, EmployeeProfile).outerjoin(
        DirectoryEntry, DirectoryEntry.user_id == User.id).outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
    return {u.id: dict(name=u.name, email=contacts.get(u.id), active=u.active, manager_id=u.manager_id, department=u.department,
                       department_id=directory_id(u, e), parent_id=e.parent_id if e else None,
                       position=e.position if e else None, employee_no=p.employee_no if p else None,
                       level=p.level if p else None, **extra.get(u.id, {})) for u, e, p in db.execute(query)}


def differences(rows, before, after):
    counts = dict(added=0, changed=0, disabled=0, restored=0, unchanged=0)
    changes = []
    for row in rows:
        prev, now = before.get(row.id), after[row.id]
        fields = [k for k in now if prev and prev[k] != now[k]]
        if prev is None:
            kind = "added"
        elif "active" in fields:
            kind = "restored" if now["active"] else "disabled"
        else:
            kind = "changed" if fields else "unchanged"
        counts[kind] += 1
        if kind != "unchanged":
            changes.append({"user_id": row.id, "kind": kind, "fields": fields})
    return counts, changes


def apply_rows(db, rows, operator, previous=None):
    # When numbers are login identifiers an ordinary spreadsheet update must not
    # rebind an existing account (especially one with elevated permissions).
    if settings.oa_employee_login and previous is not None:
        for row in rows:
            old = previous.get(row.id)
            if old and "employee_no" in row.model_fields_set and old["employee_no"] != row.employee_no:
                raise HTTPException(409, "登录工号与原账号不符，请先由管理员核实身份绑定")
    ids = {row.id for row in rows}
    if len(ids) != len(rows) or not rows or len(rows) > 5000:
        raise HTTPException(400, "花名册为空、人数超过限制或员工编号重复")
    if settings.internal:
        numbers = [r.employee_no for r in rows if r.employee_no]
        if len(numbers) != len(set(numbers)):
            raise HTTPException(409, "名册中有重复工号，请逐人核准后重试")
    existing = {user.id: user for user in db.scalars(select(User))}
    if any(row.manager_id and row.manager_id not in ids and row.manager_id not in existing for row in rows):
        raise HTTPException(400, "花名册引用了不存在的直属上级")
    hierarchy = {key: user.manager_id for key, user in existing.items()}
    for row in rows:
        if previous is None or row.id not in previous or "manager_id" in row.model_fields_set:
            hierarchy[row.id] = row.manager_id
        elif not settings.internal and (previous[row.id]["department"] != row.department or
              (row.department_id and previous[row.id]["department_id"] != row.department_id)):
            # Do not carry an unconfirmed reporting line across a department transfer.
            hierarchy[row.id] = None
    for row in rows:
        seen, person = set(), row.id
        while person:
            if person in seen:
                raise HTTPException(400, "组织关系存在循环")
            seen.add(person)
            person = hierarchy.get(person)
        account = existing.get(row.id)
        if account is None:
            account = User(id=row.id, name=row.name, department=row.department, active=row.active)
            existing[row.id] = account
            db.add(account)
        account.name, account.department = row.name, row.department
        if "active" in row.model_fields_set:
            if not row.active and account.id == operator:
                raise HTTPException(400, "不能通过导入停用当前操作账号")
            account.active = row.active
    admins = [user for user in existing.values() if user.role == "admin"]
    if admins and not any(user.active for user in admins):
        raise HTTPException(400, "至少保留一名在职平台管理员")
    db.flush()
    profiles = {p.user_id: p for p in db.scalars(select(EmployeeProfile))}
    for row in rows:
        existing[row.id].manager_id = hierarchy[row.id]
        if "email" in row.model_fields_set and (row.email or not settings.internal):
            db.merge(EmployeeContact(user_id=row.id, email=row.email))
        if not row.model_fields_set.intersection({"employee_no", "level"}):
            continue
        profile = profiles.get(row.id)
        if profile is None:
            profile = EmployeeProfile(user_id=row.id)
            db.add(profile)
        for field in ("employee_no", "level"):
            if field in row.model_fields_set:
                setattr(profile, field, (getattr(row, field) or "").strip() or None)
    # Replaying the unmodified local OA fixture must not drop its cross-department eligibility.
    synthetic = False
    if prototype_directory(db):
        from app.demo.prototype import people
        synthetic = [row.model_dump(exclude_unset=True) for row in rows] == list(people())
    record_import(db, rows, previous=previous, synthetic=synthetic)
    db.flush()
    if settings.internal:
        from app.platform.accounts import roster_applied
        roster_applied(db, rows, existing, previous, operator)
        db.flush()
    inactive = [r.id for r in rows if not existing[r.id].active]
    if inactive:
        from app.reports.reader_plans import invalidate_officers
        invalidate_officers(db, inactive)
        db.execute(delete(Login).where(Login.user_id.in_(inactive)))
        db.execute(delete(ProjectOfficer).where(ProjectOfficer.user_id.in_(inactive)))


def preview_import(db, operator, rows):
    version = db.scalar(select(DirectoryVersion.revision).where(DirectoryVersion.id == 1))
    before = snapshot(db)
    savepoint = db.begin_nested()
    try:
        apply_rows(db, rows, operator, before)
        after = snapshot(db)
        counts, changes = differences(rows, before, after)
        result = {"revision": version or "initial", "counts": counts, "changes": changes}
        if settings.internal:
            from app.platform.accounts import frequencies
            emails = frequencies(db)
            affected = [row.id for row in rows if not after[row.id]["email"]
                        or emails[after[row.id]["email"].lower()] > 1]
            result["offline_only"] = affected
        return result
    finally:
        savepoint.rollback()


def synchronize(db, operator, rows=None, day=None, expected_revision=None):
    source = "daily" if day else "import" if rows is not None else "manual"
    key = f"daily-{day}" if day else identifier()
    batch = SyncBatch(id=key, source=source, operator=operator)
    db.add(batch)
    try:
        db.commit()  # Claim once across workers before contacting OA.
    except IntegrityError:
        db.rollback()
        if day and db.get(SyncBatch, key):
            return
        raise
    try:
        baseline = db.scalar(select(DirectoryVersion.revision).where(DirectoryVersion.id == 1))
        if rows is None:
            rows = fetch_roster()
        current = db.scalar(select(DirectoryVersion.revision).where(DirectoryVersion.id == 1).with_for_update())
        if settings.internal:
            actor = db.get(User, operator, populate_existing=True)
            if not actor or actor.role != "admin" or not actor.active:
                raise HTTPException(403, "需要超级管理员权限")
        if current != baseline or (expected_revision is not None and expected_revision != (current or "initial")):
            raise HTTPException(409, "拉取期间组织数据已变化，请重新同步")
        before = snapshot(db)
        apply_rows(db, rows, operator if not day else None, before)
        batch.counts, batch.changes = differences(rows, before, snapshot(db))
        if batch.changes:
            reconcile(db, operator)
        batch.imported = len(rows)
        batch.status, batch.finished_at = "success", timestamp()
        audit(db, operator, "同步组织", key, f"采纳 {len(rows)} 人，差异 {len(batch.changes)} 人")
        db.commit()
        return {"imported": len(rows)}
    except (httpx.HTTPError, ValueError, TypeError, KeyError, HTTPException, IntegrityError, OperationalError) as exc:
        db.rollback()
        error = HTTPException(502, "组织接口未配置或返回数据无效")
        if isinstance(exc, HTTPException):
            error = exc
        elif isinstance(exc, OperationalError):
            error = HTTPException(503, "数据库暂时无法写入，请稍后重试")
        elif isinstance(exc, IntegrityError):
            error = HTTPException(409, "工号或组织数据冲突，请核对后重试")
        batch.status, batch.finished_at, batch.error = "failed", timestamp(), error.detail
        audit(db, operator, "同步组织失败", key, error.detail)
        db.commit()
        raise error from None


def daily_sync(now=None):
    if not settings.oa_daily_sync or not settings.oa_roster_url:
        return
    local = (now or datetime.now(timezone.utc)).astimezone(timezone(timedelta(hours=8)))
    day = local.date().isoformat()
    with SessionLocal() as db:
        if db.get(SyncBatch, f"daily-{day}"):
            return
        try:
            synchronize(db, "system:roster", day=day)
        except HTTPException:
            # Sanitized result is in the batch history. Retry manually after review.
            return
