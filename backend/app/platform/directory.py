"""Organization data used by the OA importer and assessment authorization."""
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import ForeignKey, JSON, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.common import is_staff
from app.core.config import settings
from app.core.db import Base, identifier, timestamp
from app.core.models import Audit, EmployeeProfile, User, Project
from app.demo.prototype import DIRECTORY_MARKER


class DirectoryEntry(Base):
    __tablename__ = "directory_entries"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    department_id: Mapped[str]
    parent_id: Mapped[str | None]
    position: Mapped[str | None]
    synthetic: Mapped[bool] = mapped_column(default=False)


class EmployeeContact(Base):
    __tablename__ = "employee_contacts"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    email: Mapped[str | None]


class DirectoryVersion(Base):
    __tablename__ = "directory_version"
    id: Mapped[int] = mapped_column(primary_key=True)
    revision: Mapped[str] = mapped_column(default=identifier)
    synced_at: Mapped[str] = mapped_column(default=timestamp)


class Publication(Base):
    __tablename__ = "project_publications"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    snapshot_id: Mapped[str] = mapped_column(default=identifier, unique=True)
    captured_at: Mapped[str] = mapped_column(default=timestamp)
    roster: Mapped[dict] = mapped_column(JSON)


def legacy_department(name):
    return "flat-" + sha256(name.encode()).hexdigest()[:24]


def directory_id(user, entry):
    return entry.department_id if entry else legacy_department(user.department)


def record_import(db, rows, synthetic=False, previous=None):
    entries = {e.user_id: e for e in db.scalars(select(DirectoryEntry))}
    for row in rows:
        entry = entries.get(row.id)
        if entry is None:
            entry = DirectoryEntry(user_id=row.id)
            db.add(entry)
        partial = previous is not None and row.id in previous
        same_dept = partial and previous[row.id]["department"] == row.department
        if not same_dept or "department_id" in row.model_fields_set:
            entry.department_id = getattr(row, "department_id", None) or legacy_department(row.department)
        if not same_dept or previous[row.id]["department_id"] != entry.department_id or "parent_department_id" in row.model_fields_set:
            entry.parent_id = getattr(row, "parent_department_id", None)
        if not partial or "position" in row.model_fields_set:
            entry.position = getattr(row, "position", None)
        entry.synthetic = synthetic
    db.flush()
    tree = departments(db)
    # Validate the final merged tree, including parents from earlier batches.
    for node in tree:
        seen = set()
        while node:
            if node not in tree or node in seen:
                raise HTTPException(400, "部门上级不存在或存在循环")
            seen.add(node)
            node = tree[node]["parent_id"]
    db.merge(DirectoryVersion(id=1, revision=identifier(), synced_at=timestamp()))


def has_demo_roster(db):
    # The seed marker persists when switching the same database out of demo mode.
    return db.scalar(select(Audit.id).where(Audit.action == DIRECTORY_MARKER).limit(1)) is not None


def prototype_directory(db):
    return settings.demo and has_demo_roster(db)


def departments(db):
    tree = {}
    if prototype_directory(db):
        # The two centers and IT have no employees of their own in the prototype.
        from app.demo.prototype import departments as prototype_departments
        tree = {node["id"]: node for node in prototype_departments()}
    for user, entry in db.execute(select(User, DirectoryEntry).outerjoin(DirectoryEntry).order_by(User.department, User.id)):
        key = directory_id(user, entry)
        node = {"id": key, "name": user.department, "parent_id": entry.parent_id if entry else None}
        if tree.setdefault(key, node) != node:
            raise HTTPException(400, "同一部门 ID 的名称或上级不一致")
    return tree


def can_participate(db, *ids):
    if not settings.dual:
        return True
    from app.platform.accounts import oa_participants
    return set(ids) == set(db.scalars(oa_participants().where(User.id.in_(ids))))


def assessment_scope(query):
    if settings.dual:
        from app.platform.accounts import oa_participants
        return query.where(User.id.in_(oa_participants()))
    return query


def identity(db, user):
    entry = db.get(DirectoryEntry, user.id)
    sync = db.get(DirectoryVersion, 1)
    permissions = ["tasks.own", "reports.read", "messages.own"]
    if user.role == "manager" or is_staff(user):
        permissions.append("relations.assign")
    if is_staff(user):
        permissions += ["people.read", "projects.manage", "relations.review", "scores.manage",
                        "reports.grants", "reports.edit", "reports.review", "reports.confirm", "reports.send", "deliveries.retry"]
    if user.role == "admin":
        permissions += ["organization.import", "people.role", "projects.correct", "scores.correct"]
    extra = {}
    if settings.dual:
        extra["oa"] = bool(db.scalar(assessment_scope(select(User.id).where(User.id == user.id))))
        if not extra["oa"]:
            permissions.remove("tasks.own")
    return {**extra, "user_id": user.id, "roles": [user.role], "permissions": permissions,
            "department_id": directory_id(user, entry), "position": entry.position if entry else None,
            "scope": {"assignment": "direct" if is_staff(user) or user.role == "manager" else "none",
                      "cross_department": "direct_manager" if settings.internal else
                      "synthetic_only" if settings.demo and entry and entry.synthetic else "disabled",
                      "cross_department_peers": "same_manager"},
            "org_snapshot_id": sync.revision if sync else None, "synced_at": sync.synced_at if sync else None}


def page(rows, cursor, limit):
    if cursor > len(rows):
        raise HTTPException(400, "分页位置已失效，请重新查询")
    end = cursor + limit
    return {"items": rows[cursor:end], "total": len(rows), "next_cursor": end if end < len(rows) else None}


def search_people(db, department_id, keyword, include_children, active_only, show_email=False):
    accepted = {department_id}
    if department_id and include_children:
        tree = departments(db)
        queue = [department_id]
        while queue:
            parent = queue.pop()
            for key, node in tree.items():
                if key not in accepted and node["parent_id"] == parent:
                    accepted.add(key)
                    queue.append(key)
    query = (select(User, DirectoryEntry, EmployeeProfile).outerjoin(DirectoryEntry, DirectoryEntry.user_id == User.id)
             .outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id).order_by(User.department, User.name, User.id))
    if active_only:
        query = query.where(User.active.is_(True))
    if keyword.strip():
        term = keyword.strip()
        query = query.where(User.name.contains(term, autoescape=True) | User.id.contains(term, autoescape=True)
                            | EmployeeProfile.employee_no.contains(term, autoescape=True)
                            | DirectoryEntry.position.contains(term, autoescape=True)
                            | EmployeeProfile.level.contains(term, autoescape=True))
    active = set(db.scalars(select(User.id).where(User.active.is_(True))))
    if settings.dual and active_only:
        from app.platform.accounts import oa_participants
        active = set(db.scalars(oa_participants()))
        query = query.where(User.id.in_(oa_participants()))
    output = []
    members = None
    if settings.dual and show_email:
        from app.platform.accounts import OAMember
        members = set(db.scalars(select(OAMember.user_id)))
    contacts = dict(db.execute(select(EmployeeContact.user_id, EmployeeContact.email)).all()) if show_email else {}
    for user, entry, profile in db.execute(query):
        dept = directory_id(user, entry)
        if department_id and dept not in accepted:
            continue
        item = {k: getattr(user, k) for k in ("id", "name", "department", "manager_id", "role", "active")}
        item.update(department_id=dept, position=entry.position if entry else None,
                    manager_missing=user.manager_id not in active)
        item.update(employee_no=profile.employee_no if profile else None, level=profile.level if profile else None)
        if show_email:
            item["email"] = contacts.get(user.id)
            if members is not None:
                item["oa"] = user.id in members
        output.append(item)
    return output


def roster(db):
    enabled = None
    if settings.dual:
        from app.platform.accounts import oa_participants
        enabled = set(db.scalars(oa_participants()))
    elif settings.internal:
        from app.platform.accounts import Account
        enabled = set(db.scalars(select(Account.user_id).where(
            Account.disabled.is_(False), Account.password_hash.is_not(None))))
    return {u.id: {"department_id": directory_id(u, e), "manager_id": u.manager_id,
                   "active": u.active and (enabled is None or u.id in enabled),
                   **({"role": u.role} if settings.internal else {}),
                   "position": e.position if e else None, "synthetic": bool(e and e.synthetic)}
            for u, e in db.execute(select(User, DirectoryEntry).outerjoin(DirectoryEntry))}


def same_manager(first, second):
    return bool(first) and first == second


def peer_group(person, target):
    if settings.dual:
        return person.id not in (target.id, target.manager_id)
    return person.department == target.department or same_manager(person.manager_id, target.manager_id)


def permitted(people, subject, key, actor_id, relation=None):
    person, target = people.get(key), people.get(subject)
    if not person or not target or not person["active"] or not target["active"]:
        return False
    if settings.dual and relation == "peer":
        return key not in (subject, target.get("manager_id"))
    if person["department_id"] == target["department_id"]:
        return True
    manager_id = target.get("manager_id")
    if settings.internal and key == manager_id:
        return relation in (None, "up") and person.get("role") in {"manager", "hr", "admin"}
    if (not settings.internal and settings.demo and person.get("synthetic") and target.get("synthetic")
            and people.get(actor_id, {}).get("synthetic")):
        return True
    return (relation in (None, "peer") and key != manager_id
            and same_manager(manager_id, person.get("manager_id")))


def candidate_access(db, project, subject, actor):
    """The same relationship must be allowed both now and at publication."""
    current = roster(db)
    frozen = db.get(Publication, project)

    def allows(key, relation):
        return (permitted(current, subject, key, actor.id, relation)
                and (not frozen or permitted(frozen.roster, subject, key, actor.id, relation)))

    return allows


def assignments_allowed(db, project, subject, actor, assignments):
    allows = candidate_access(db, project, subject, actor)
    return all(allows(a.rater_id, a.relation) for a in assignments)


def candidates(db, project, subject, actor, keyword="", relation=None):
    allows = candidate_access(db, project, subject, actor)
    query = (select(User, DirectoryEntry, EmployeeProfile).outerjoin(DirectoryEntry, DirectoryEntry.user_id == User.id)
             .outerjoin(EmployeeProfile, EmployeeProfile.user_id == User.id)
             .where(User.active.is_(True)).order_by(User.name, User.id))
    if keyword.strip():
        term = keyword.strip()
        query = query.where(User.name.contains(term, autoescape=True) | EmployeeProfile.employee_no.contains(term, autoescape=True))
    results = []
    target = db.get(User, subject)
    central = db.get(Project, project).rules.get("central_release", False)
    manager_id = target.manager_id if target else None
    for u, entry, profile in db.execute(query):
        fixed = "self" if u.id == subject else "up" if u.id == manager_id else None
        if fixed:
            if not allows(u.id, fixed):
                continue
            can_peer = can_down = False
        else:
            can_peer = allows(u.id, "peer")
            can_down = allows(u.id, "down")
            if not (can_peer or can_down):
                continue
            if central:
                can_peer = can_peer and peer_group(u, target)
                can_down = can_down and u.manager_id == subject
        if relation == "up":
            valid = u.id == manager_id and u.id != subject and u.role in {"manager", "hr", "admin"}
            reason = "DIRECT_MANAGER_REQUIRED"
        else:
            valid = relation is None or (relation == "self") == (u.id == subject)
            reason = "SELF_MISMATCH"
        slots = {}
        if central or can_peer != can_down or (settings.internal and fixed):
            slots = {"can_peer": can_peer, "can_down": can_down}
        if relation in ("peer", "down") and slots.get("can_" + relation) is False:
            valid, reason = False, "RELATION_MISMATCH"
        org_relation = fixed or ("down" if u.manager_id == subject else "peer" if peer_group(u, target) else None)
        results.append({**slots, "employee_no": profile.employee_no if profile else None,
                        "position": entry.position if entry else None,
                        "level": profile.level if profile else None, "department_id": directory_id(u, entry),
                        "parent_id": entry.parent_id if entry else None, "org_relation": org_relation, "id": u.id, "name": u.name, "department": u.department, "active": u.active,
                        "user_id": u.id, "display_name": u.name, "department_name": u.department,
                        "selectable": valid, "reason_code": None if valid else reason})
    return results
