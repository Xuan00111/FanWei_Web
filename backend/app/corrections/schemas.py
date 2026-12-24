from typing import Annotated, Literal

from pydantic import (AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field,
                      StrictBool, StrictInt, StringConstraints, model_validator)

from app.core.schemas import Relation


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    version: str = Field(pattern=r"^[a-f0-9]{64}$")
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


Prompt = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]
Percent = Annotated[float, Field(strict=True, ge=0, le=100)]


class ProjectEdit(Edit):
    bank_id: str | None = Field(default=None, min_length=1, max_length=64)
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    purpose: str = Field(max_length=1500)
    start_at: AwareDatetime | None
    end_at: AwareDatetime | None
    weights: dict[Relation, Percent]
    no_down_weights: dict[Literal["up", "self", "peer"], Percent] | None = None
    prompts: dict[str, Prompt] = Field(max_length=200)

    @model_validator(mode="after")
    def check_fields(self):
        if self.start_at and self.end_at and self.start_at >= self.end_at:
            raise ValueError("测评开始时间须早于截止时间")
        if len(self.weights) != 4 or abs(sum(self.weights.values()) - 100) > 1e-8:
            raise ValueError("四组权重合计须为 100%")
        if self.no_down_weights is not None and (
                len(self.no_down_weights) != 3 or abs(sum(self.no_down_weights.values()) - 100) > 1e-8):
            raise ValueError("无下属权重合计须为 100%")
        return self


Feedback = Annotated[str, Field(max_length=4000)]


class TaskEdit(Edit):
    attempt: StrictInt = Field(ge=1)
    revision: StrictInt = Field(ge=1)
    answers: dict[str, StrictInt | str | None] = Field(default_factory=dict, max_length=200)
    clear: list[str] = Field(default_factory=list, max_length=200)
    prompts: dict[str, Prompt | None] = Field(default_factory=dict, max_length=200)
    confirm_valid: StrictBool = False
    incomplete_action: Literal["preserve", "recalculate"] | None = None
    feedback: Feedback | None = None


def cents(value):
    if round(value, 2) != value:
        raise ValueError("分数最多保留两位小数")
    return value


Rating = Annotated[float, Field(strict=True, ge=1, le=5), AfterValidator(cents)]
Metric = Literal["self", "up", "peer", "down", "other", "weighted"]


class Overrides(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    overall: Rating | None = None
    other_overall: Rating | None = None
    dimensions: dict[str, dict[Metric, Rating]] = Field(default_factory=dict, max_length=200)

    def entries(self):
        values = self.model_dump(exclude_none=True)
        values["dimensions"] = {k: v for k, v in self.dimensions.items() if v}
        if not values["dimensions"]:
            del values["dimensions"]
        return values


class ScoreEdit(Edit):
    values: Overrides
    feedback: Feedback | None = None
