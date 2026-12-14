"""Project scoring, following the vendor's ScoreRule.item and ScoreRule.total."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from statistics import mean

from .schemas import DEFAULT_WEIGHTS


def rounded(value, digits=2):
    return float(Decimal(str(value)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def average(values):
    present = [v for v in values if v is not None]
    return rounded(mean(present)) if present else None


def calculated(items, tasks, config):
    weights = config.get("weights") or DEFAULT_WEIGHTS
    # Historical rows remain frozen until a user explicitly requests recomputation.
    if "self" not in weights:
        weights = DEFAULT_WEIGHTS
    by_item = defaultdict(lambda: defaultdict(list))
    for task in tasks:
        for key, value in task.answers.items():
            if type(value) is int:
                by_item[key][task.relation].append(value)

    dimensions = defaultdict(list)
    totals = {}
    others = ("up", "peer", "down")
    for item in items:
        if item["kind"] != "scale":
            continue
        key = item["id"]
        groups = by_item[key]
        enough = sum(len(groups[g]) for g in others) >= config["min_other_raters"]
        visible = {g: mean(groups[g]) if enough and len(groups[g]) >= config["group_min"].get(g, 1)
                   else None for g in others}
        values = {**visible, "self": average(groups["self"])}
        available = [g for g, v in values.items() if v is not None and weights[g]]
        divisor = sum(weights[g] for g in available)
        totals[key] = (rounded(sum(values[g] * weights[g] for g in available) / divisor)
                       if divisor else None)
        dimensions[item["dimension"]].append({**values, "other": average(visible.values()), "weighted": totals[key]})

    result = {}
    for dim, rows in dimensions.items():
        scores = {k: average(row[k] for row in rows) for k in (*others, "other", "self", "weighted")}
        result[dim] = {k: scores[k] for k in ("other", "self", "weighted")}
        result[dim]["groups"] = {g: scores[g] for g in others}
    return {"overall": average(totals.values()), "items": totals, "dimensions": result,
            "other_overall": average(r["other"] for rows in dimensions.values() for r in rows),
            "valid_count": len(tasks), "weights": weights}
