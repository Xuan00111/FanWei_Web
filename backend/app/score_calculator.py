"""Item-first scoring. Only anonymized results leave this module."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from statistics import mean

from .schemas import DEFAULT_WEIGHTS

OTHERS = ("up", "peer", "down")
ALGORITHM = "item-v2"


def rounded(value, digits=2):
    return float(Decimal(str(value)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


def average(values):
    present = [v for v in values if v is not None]
    return rounded(mean(present)) if present else None


def scoring_settings(config):
    weights = config.get("weights") or DEFAULT_WEIGHTS
    if "self" not in weights:
        weights = DEFAULT_WEIGHTS
    return {"weights": {key: float(weights[key]) for key in DEFAULT_WEIGHTS},
            "min_other_raters": config["min_other_raters"],
            "group_min": {g: config["group_min"].get(g, 1) for g in OTHERS},
            "missing_groups": "normalize_available", "visibility": "suppress_derived"}


def item_result(groups, rules):
    counts = {g: len(groups[g]) for g in OTHERS}
    enough = sum(counts.values()) >= rules["min_other_raters"]
    hidden = {g for g in OTHERS if counts[g] and (not enough or counts[g] < rules["group_min"][g])}
    values = {g: mean(groups[g]) if counts[g] and g not in hidden else None for g in OTHERS}
    values["self"] = average(groups["self"])
    weights = rules["weights"]
    available = [g for g, v in values.items() if v is not None and weights[g]]
    divisor = sum(weights[g] for g in available)
    # A group with no data differs from a non-empty group protected by the policy.
    weighted = None
    if divisor and not hidden:
        weighted = rounded(sum(values[g] * weights[g] for g in available) / divisor)
    other = None if hidden else average(values[g] for g in OTHERS)
    return {**values, "other": other, "weighted": weighted}, hidden


def score_items(items, tasks, rules, breakdown=None):
    ratings = defaultdict(lambda: defaultdict(list))
    for task in tasks:
        for key, value in task.answers.items():
            if type(value) is int:
                ratings[key][task.relation].append(value)

    dimensions = defaultdict(list)
    totals, suppressed = {}, {}
    for item in items:
        if item["kind"] != "scale":
            continue
        key, dimension = item["id"], item["dimension"]
        row, hidden = item_result(ratings[key], rules)
        if breakdown is not None:
            breakdown[key] = {"dimension": dimension, "prompt": item["prompt"],
                "groups": {g: None if row[g] is None else
                    {"score": rounded(row[g]), "count": len(ratings[key][g])} for g in (*OTHERS, "self")}}
        if hidden:
            suppressed[key] = sorted(hidden)
        totals[key] = row["weighted"]
        dimensions[dimension].append((row, hidden))

    result = {}
    for name, rows in dimensions.items():
        restricted = set().union(*(hidden for _, hidden in rows))
        result[name] = {
            "self": average(row["self"] for row, _ in rows),
            "other": None if restricted else average(row["other"] for row, _ in rows),
            "weighted": None if restricted else average(row["weighted"] for row, _ in rows),
            "groups": {g: None if g in restricted else average(row[g] for row, _ in rows) for g in OTHERS},
        }
    output = {
        "overall": None if suppressed else average(totals.values()),
        "items": totals, "dimensions": result,
        "other_overall": None if suppressed else average(row["other"] for rows in dimensions.values() for row, _ in rows),
        "valid_count": len(tasks), "weights": rules["weights"],
    }
    return output, suppressed


def calculated(items, tasks, config):
    """Keep the existing pure function for callers that do not need the audit evidence."""
    return score_items(items, tasks, scoring_settings(config))[0]
