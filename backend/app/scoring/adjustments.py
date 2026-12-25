"""Explicit person-level corrections. A score run always retains the raw calculation."""
from collections import Counter
from copy import deepcopy

from fastapi import HTTPException
from sqlalchemy import ForeignKeyConstraint, JSON, false, inspect, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.scoring.calculator import OTHERS, average, rounded


class ManualScore(Base):
    __tablename__ = "manual_scores"
    __table_args__ = (ForeignKeyConstraint(
        ["project_id", "subject_id"], ["participants.project_id", "participants.subject_id"],
        ondelete="CASCADE"),)
    project_id: Mapped[str] = mapped_column(primary_key=True)
    subject_id: Mapped[str] = mapped_column(primary_key=True)
    values: Mapped[dict] = mapped_column(JSON)
    # Imported scores may have neither answers nor a ScoreRun. Keep the unadjusted
    # snapshot so clearing an override restores the exact original, even years later.
    original: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # A replacement response can bring the count back up without restoring the
    # original sample. This choice must survive resetting every numeric override.
    preserve_import: Mapped[bool] = mapped_column(default=False, server_default=false())


def upgrade_manual_scores(engine):
    """Keep previously entered scores when upgrading a pre-release corrections database."""
    def missing(connection):
        return not any(c["name"] == "preserve_import" for c in inspect(connection).get_columns(ManualScore.__tablename__))

    if not missing(engine):
        return
    with engine.begin() as conn:
        if conn.dialect.name == "sqlite":
            # SQLite lacks ADD COLUMN IF NOT EXISTS. Check again after taking the write lock.
            conn.exec_driver_sql("BEGIN IMMEDIATE")
            if not missing(conn):
                return
        clause = "IF NOT EXISTS " if conn.dialect.name == "postgresql" else ""
        conn.exec_driver_sql(f"ALTER TABLE manual_scores ADD COLUMN {clause}preserve_import BOOLEAN NOT NULL DEFAULT FALSE")


def adjustments(db, project_id, subject=None):
    query = select(ManualScore).where(ManualScore.project_id == project_id)
    if subject is not None:
        query = query.where(ManualScore.subject_id == subject)
    return {r.subject_id: r for r in db.scalars(query)}


def sample_count(result):
    # Missing metadata on an imported result is not evidence of zero responses.
    count = result.get("valid_count")
    return count if type(count) is int and count >= 0 else None


def incomplete_import(result, retained):
    count = sample_count(result)
    return count is None or retained < count


def weighted(groups, weights):
    available = [(value, weights.get(key, 0)) for key, value in groups.items() if value is not None]
    total = sum(weight for _, weight in available)
    return rounded(sum(value * weight for value, weight in available) / total) if total else None


def project_average(dimensions, metric, items, item_scores):
    # Calculated projects give every rated item one vote. Imported summaries
    # have no item scores, so each available dimension receives one vote.
    counts = Counter(q["dimension"] for q in items if q["kind"] == "scale"
                     and item_scores.get(q["id"]) is not None)
    return average(d.get(metric) for name, d in dimensions.items() for _ in range(counts.get(name, 1)))


def adjusted_result(base, values, items, *, weights=None):
    """Apply only the chosen fields. Recalculate dependent aggregates from visible inputs."""
    if not values and weights is None:
        return base
    result = deepcopy(base)
    if values:
        # Let the report describe manually verified values accurately without
        # exposing the operator, private reasons or any original answers.
        result["adjusted"] = True
    dimensions = result.setdefault("dimensions", {})
    if weights is not None and any(d.get("groups") for d in dimensions.values()):
        result["weights"] = weights
    changed_weighted = changed_other = False
    for name in values.get("dimensions", {}):
        if name not in dimensions:
            raise HTTPException(409, f"计分维度「{name}」已变化，请先核对人工分值")
    for name, d in dimensions.items():
        fields = values.get("dimensions", {}).get(name, {})
        if not fields and weights is None:
            continue
        # Very old reports have only a combined other score. We cannot split
        # this value between up, peer and down retroactively.
        if weights is not None and not d.get("groups") and not fields:
            continue
        # An imported aggregate may have no group breakdown or weights. A new
        # field alone cannot reconstruct the missing inputs for that aggregate.
        breakdown = bool(d.get("groups"))
        group_edits = {g: fields[g] for g in OTHERS if g in fields}
        if group_edits:
            d["groups"] = {**(d.get("groups") or {}), **group_edits}
        groups = d.get("groups") or {}
        if "self" in fields:
            d["self"] = fields["self"]
        # Never reconstruct an anonymous, suppressed statistic from hidden answers.
        # Only a directly supplied value can replace such a gap.
        has_samples = sample_count(base) != 0
        if "other" in fields:
            d["other"] = fields["other"]
            changed_other = True
        elif group_edits and breakdown and (d.get("other") is not None or not has_samples):
            d["other"] = average(groups.get(g) for g in OTHERS)
            changed_other = True
        if "weighted" in fields:
            d["weighted"] = fields["weighted"]
            changed_weighted = True
        elif (breakdown and result.get("weights") and (weights is not None or "self" in fields or group_edits)
              and (d.get("weighted") is not None or not has_samples)):
            d["weighted"] = weighted({**groups, "self": d.get("self")}, result["weights"])
            changed_weighted = True
    for total, metric, changed in (("overall", "weighted", changed_weighted), ("other_overall", "other", changed_other)):
        if total in values:
            result[total] = values[total]
        elif changed and (base.get(total) is not None or sample_count(base) == 0):
            result[total] = project_average(dimensions, metric, items, result.get("items", {}))
    return result
