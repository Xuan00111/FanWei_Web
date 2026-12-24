"""Keep the current published copy and the working copy in sync after an admin correction."""
from copy import deepcopy

from sqlalchemy import select

from app.core.common import audit
from app.core.models import Report
from app.platform.integrations import write_report
from app.reports.templates import Generation, original
from app.scoring.runs import ReportSource


def related_reports(db, project_id, subject):
    rows = db.scalars(select(Report).where(
        Report.project_id == project_id, Report.subject_id == subject,
        Report.status != "superseded").order_by(Report.version.desc()))
    # Older published editions may still be accessible by different readers.
    # Do not disclose a later result to readers of a historical edition.
    result, published = [], False
    for row in rows:
        if row.status == "published":
            if published:
                continue
            published = True
        result.append(row)
    return result


def refreshed_content(row, source, score, feedback):
    content = dict(row.content)
    initial = dict(source.snapshot.get("content", {})) if source else {}
    restore = {**content, **initial}
    if row.score != score:
        # No remote AI calls under the project lock. Only the affected parts of
        # generated text are replaced; author-written sections are independent.
        fresh, _ = write_report(score, template_only=True)
        if score.get("other_overall") is not None:
            fresh.summary += f"他评均分为 {score['other_overall']:.2f} 分。"
        for field in ("summary", "strengths", "development"):
            if field != "summary" and row.score.get("dimensions") == score.get("dimensions"):
                continue
            restore[field] = getattr(fresh, field)
            if content.get(field) and content[field] != initial.get(field):
                continue
            content[field] = getattr(fresh, field)
    if feedback is not None:
        # The admin supplies a separate, anonymized summary. Never copy answers
        # or the identity of a rater into a reader-facing report.
        content["feedback"] = restore["feedback"] = feedback
    return content, restore


def synchronize(db, actor, reports, score, run_id, feedback=None):
    previous = []
    for row in reports:
        binding = db.get(ReportSource, row.id)
        old_run_id = binding.run_id if binding else None
        event = original(db, row)
        content, restore = refreshed_content(row, event, score, feedback)
        if row.score == score and content == row.content and old_run_id == run_id:
            continue
        previous.append({"id": row.id, "revision": row.revision, "version": row.version,
                         "score": row.score, "content": row.content, "run_id": old_run_id})
        # Update the same ID so existing grants, revocations and notification URLs
        # stay in force. Do not alter the publication state or enqueue a release.
        row.score, row.content = deepcopy(score), content
        row.revision += 1
        if run_id:
            if binding:
                binding.run_id = run_id
            else:
                db.add(ReportSource(report_id=row.id, run_id=run_id))
        elif binding:
            db.delete(binding)
        db.add(Generation(project=row.project_id, subject=row.subject_id, report=row.id,
                          actor=actor.id, source="correction", section="all", elapsed_ms=0,
                          snapshot={"content": restore, "template": event.snapshot.get("template") if event else None,
                                    "revision": row.revision}))
        audit(db, actor.id, "同步更正个人报告", row.id, f"V{row.version} · revision={row.revision}")
    return previous
