"""Render project templates once, before storing the outgoing notification."""
import re
from datetime import datetime, timedelta, timezone


def notice_text(project, code, body, *, subject, end=None, **fields):
    until = (datetime.fromisoformat(end).astimezone(timezone(timedelta(hours=8)))
             .strftime("%Y-%m-%d %H:%M（北京时间）") if end else "未设置")
    values = {"项目名称": project.name, "被评价者": subject, "截止日期": until, **fields}
    # Keep the original single-brace fields in relationship-specific messages.
    values.update({"项目名": project.name, "被评价人": subject, "截止时间": until})

    def fill(text):
        # Inserted names, including any braces in a project name, are never expanded again.
        return re.sub(r"\{\{([^{}]+)\}\}|\{(项目名|被评价人|截止时间)\}",
                      lambda m: values.get(m[1] or m[2], m[0]), text)

    title = (project.notice_templates or {}).get(code + "_title", "").strip()
    return fill(title), fill(body)
