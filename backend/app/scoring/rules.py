"""Versioned project settings shared by submission review and score runs."""
from hashlib import sha256
import json

from fastapi import HTTPException
from pydantic import ConfigDict, Field
from sqlalchemy import ForeignKey, JSON
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, identifier, timestamp
from app.core.models import QuestionBank
from app.core.schemas import ReviewRules


class RuleChange(Base):
    __tablename__ = "scoring_rule_changes"
    id: Mapped[str] = mapped_column(primary_key=True, default=identifier)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    kind: Mapped[str]
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    previous: Mapped[dict] = mapped_column(JSON)
    settings: Mapped[dict] = mapped_column(JSON)
    version: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=timestamp)


class ReviewRuleUpdate(ReviewRules):
    model_config = ConfigDict(extra="forbid")
    expected_version: str = Field(min_length=1, max_length=64)


def fingerprint(data):
    encoded = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return sha256(encoded.encode("utf-8")).hexdigest()


def review_settings(rules):
    # Older B drafts use zero to disable the time check. C counts scale items only.
    effective = ReviewRules.model_validate(rules)
    legacy = rules.get("seconds_per_question")
    if legacy is not None and effective.min_seconds_per_item is None:
        if legacy == 0:
            effective.min_seconds = 0
        else:
            effective.min_seconds_per_item = legacy
    return effective.model_dump()


def check_review_items(items, ids):
    text = {item["id"] for item in items if item["kind"] == "text"}
    if len(set(ids)) != len(ids) or set(ids) - text:
        raise HTTPException(422, "空白检测仅支持当前题本中不重复的主观题编号")


def review_config(db, project):
    bank = db.get(QuestionBank, project.bank_id)
    rules = review_settings(project.rules)
    return {"version": fingerprint(rules), "rules": rules, "editable": project.status == "draft",
            "text_items": [{"id": q["id"], "prompt": q["prompt"], "required": q["required"]}
                           for q in bank.items if q["kind"] == "text"]}


def change_rules(db, project, actor, kind, before, after):
    if before == after:
        return
    project.rules = {**project.rules, **after}
    if kind == "review":
        # Clearing the per-item limit must not reactivate a legacy B value.
        project.rules = {**project.rules, "seconds_per_question": None}
    db.add(RuleChange(project_id=project.id, kind=kind, actor_id=actor.id,
                      previous=before, settings=after, version=fingerprint(after)))
