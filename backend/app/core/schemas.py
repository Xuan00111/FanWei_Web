from datetime import datetime, timezone
from typing import Literal

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Relation = Literal["self", "up", "peer", "down"]
Role = Literal["employee", "manager", "hr", "admin"]
FREQUENCY_LABELS = ("几乎从不", "很少", "有时", "经常", "几乎总是")

def to_timestamp(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.astimezone(timezone.utc).isoformat(timespec="seconds")

class Question(BaseModel):
    id: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
    dimension: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=600)
    kind: Literal["scale", "text"] = "scale"
    role_prompts: dict[Relation, str] = Field(default_factory=dict)
    options: dict[int, str] = Field(default_factory=lambda: dict(enumerate(FREQUENCY_LABELS, 1)))
    required: bool = True

    @model_validator(mode="after")
    def check_options(self):
        if self.kind == "scale" and (len(self.options) < 2 or any(n < 1 or n > 5 for n in self.options)):
            raise ValueError("量表选项须包含至少两个 1–5 分选项")
        return self

class BankInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    items: list[Question] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def unique_questions(self):
        if len({q.id for q in self.items}) != len(self.items) or not any(q.kind == "scale" for q in self.items):
            raise ValueError("题目编号须唯一且至少包含一项量表题")
        return self

DEFAULT_WEIGHTS = {"up": 30, "self": 25, "peer": 20, "down": 25}


class ScoreWeights(BaseModel):
    weights: dict[Relation, float] = Field(default_factory=DEFAULT_WEIGHTS.copy)

    @model_validator(mode="after")
    def check_weights(self):
        if (self.weights.keys() != DEFAULT_WEIGHTS.keys()
                or any(not 0 <= n <= 100 for n in self.weights.values())
                or abs(sum(self.weights.values()) - 100) > 1e-8):
            raise ValueError("上级、自评、平级、下属四项权重合计必须为 100%")
        return self


class ReviewRules(BaseModel):
    check_speed: bool = True
    check_uniform: bool = True
    check_missing: bool = True
    flag_empty_feedback: bool = False
    min_seconds: int = Field(default=20, ge=0, le=600)
    uniform_ratio: float = Field(default=0.9, gt=0, le=1)
    missing_ratio: float = Field(default=0.5, gt=0, le=1)
    min_seconds_per_item: float | None = Field(default=None, gt=0, le=600)
    blank_subjective_ids: list[str] = Field(default_factory=list, max_length=200)


class Rules(ScoreWeights, ReviewRules):
    # Older clients sent {} for the default or three explicit relation weights.
    # Keep an explicit three-way choice by adding a zero self weight.
    @model_validator(mode="before")
    @classmethod
    def legacy_weights(cls, data):
        if not isinstance(data, dict) or not isinstance(data.get("weights"), dict):
            return data
        weights = data["weights"]
        if not weights:
            return {**data, "weights": DEFAULT_WEIGHTS.copy()}
        if set(weights) == {"up", "peer", "down"}:
            return {**data, "weights": {**weights, "self": 0}}
        return data


    group_min: dict[Literal["up", "peer", "down"], int] = Field(default_factory=lambda: {"up": 1, "peer": 1, "down": 1})
    relation_min: dict[Literal["up", "peer", "down"], int] = Field(default_factory=lambda: {"up": 0, "peer": 0, "down": 0})
    min_other_raters: int = Field(default=1, ge=1, le=20)
    dimension_weights: dict[str, float] = Field(default_factory=dict)

    @model_validator(mode="after")
    def positive_values(self):
        if any(n < 1 or n > 20 for n in self.group_min.values()):
            raise ValueError("匿名门槛应为 1–20")
        if any(n < 0 or n > 20 for n in self.relation_min.values()):
            raise ValueError("最低分组人数应为 0–20")
        if any(not 0 < n <= 100 for n in self.dimension_weights.values()):
            raise ValueError("权重应大于 0 且不超过 100")
        return self

class ProjectInput(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    bank_id: str
    participants: list[str] = Field(min_length=1, max_length=500)
    start_at: datetime | None = None
    end_at: datetime | None = None
    rules: Rules = Field(default_factory=Rules)

    @model_validator(mode="after")
    def check_window(self):
        if any(d is not None and d.tzinfo is None for d in (self.start_at, self.end_at)):
            raise ValueError("时间必须包含时区")
        if self.start_at and self.end_at and self.start_at >= self.end_at:
            raise ValueError("结束时间必须晚于开始时间")
        return self

class Assignment(BaseModel):
    rater_id: str
    relation: Relation

class RelationInput(BaseModel):
    assignments: list[Assignment] = Field(min_length=1, max_length=25)

class AnswerInput(BaseModel):
    answers: dict[str, int | str | None]
    submit: bool = False

class PolicyInput(BaseModel):
    mode: Literal["manual", "auto"]
    manual_people: list[str] = Field(default_factory=list, max_length=500)
    open_at: datetime | None = None

    @model_validator(mode="after")
    def check_time(self):
        if self.open_at and self.open_at.tzinfo is None:
            raise ValueError("开放时间必须包含时区")
        return self

class ReportText(BaseModel):
    summary: str = Field(min_length=1, max_length=4000)
    strengths: str = Field(min_length=1, max_length=4000)
    development: str = Field(min_length=1, max_length=4000)
    actions: str = Field(min_length=1, max_length=4000)
    feedback: str = Field(default="", max_length=4000)

class BatchInput(BaseModel):
    grant_revisions: dict[str, int] = Field(default_factory=dict, max_length=250)
    revisions: dict[str, int] = Field(default_factory=dict, max_length=250)
    report_ids: list[str] = Field(min_length=1, max_length=250)

class RosterItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    email: str | None = Field(default=None, max_length=254)
    department_id: str | None = Field(default=None, min_length=1, max_length=64)
    parent_department_id: str | None = Field(default=None, min_length=1, max_length=64)
    position: str | None = Field(default=None, max_length=100)
    employee_no: str | None = Field(default=None, max_length=64)
    region: str | None = Field(default=None, max_length=80)
    team_name: str | None = Field(default=None, max_length=100)
    job_title: str | None = Field(default=None, max_length=100)
    english_name: str | None = Field(default=None, max_length=100)
    level: str | None = Field(default=None, max_length=64)
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=100)
    department: str = Field(min_length=1, max_length=100)
    manager_id: str | None = Field(default=None, min_length=1, max_length=64)
    active: bool = True

    @field_validator("email")
    @classmethod
    def valid_email(cls, value):
        if not value:
            return None
        local, _, host = value.rpartition("@")
        if (not re.fullmatch(r"[^\s@<>(),;:]+", local) or len(local) > 64 or local.startswith(".")
                or local.endswith(".") or ".." in local or "." not in host or any(
                not re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", part)
                for part in host.split("."))):
            raise ValueError("企业邮箱格式不正确")
        return value
