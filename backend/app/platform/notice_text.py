"""Render project templates once, before storing the outgoing notification."""
import re
from datetime import datetime, timedelta, timezone


def notice_text(project, code, body, *, subject, end=None, **fields):
    until = (datetime.fromisoformat(end).astimezone(timezone(timedelta(hours=8)))
             .strftime("%Y-%m-%d %H:%M（北京时间）") if end else "未设置")
    values = {"项目名称": project.name, "被评价者": subject, "截止日期": until, **fields}
    # Keep the original single-brace fields in relationship-specific messages.
    values.update({"项目名": project.name, "被评价人": subject, "被评价人姓名": subject,
                   "下属姓名/被评价人姓名": subject, "截止时间": values["截止日期"]})
    if "上级姓名" in fields:
        values["项目发布顺延三个工作日的24点"] = values["截止日期"]
    if "读者姓名" in fields:
        values["获授权的人员姓名"] = fields["读者姓名"]

    def fill(text):
        # Inserted names, including any braces in a project name, are never expanded again.
        return re.sub(r"\{\{([^{}]+)\}\}|\{(项目名|被评价人|截止时间)\}",
                      lambda m: values.get(m[1] or m[2], m[0]), text)

    title = (project.notice_templates or {}).get(code + "_title", "").strip()
    return fill(title), fill(body)


def subject_fields(db, uid):
    from app.core.models import User
    from app.platform.directory import DirectoryEntry
    person = db.get(User, uid)
    entry = db.get(DirectoryEntry, uid)
    return {"部门": person.department or "", "岗位": (entry.position or "") if entry else ""}


def assignment_text(project, manager, subject, due, url, limits, *, reminder=False):
    code = "assignment" if reminder else "launch"
    key = "assignment_reminder" if reminder else code
    default = ("{{上级姓名}}，您好！您尚未为{{被评价人}}指定评价人。" if reminder else "{{上级姓名}}，您好！")
    body = (project.notice_templates or {}).get(key, "").strip() or default
    title, text = notice_text(project, code, body, subject=subject, 截止日期=due,
                              上级姓名=manager, 下属姓名=subject, 指定链接=url)
    if due not in text or subject not in text:
        text += f"请在 {due} 前为{subject}指定《{project.name}》的评价人。"
    text += "\n" + limits
    if project.rules.get("allow_exemption", True) and "豁免" not in text:
        text += "\n人员结构无法满足要求时，可提交豁免申请，由 HR 审核。"
    return title or (("【提醒】" if reminder else "") + f"请为下属{subject}指定评价人"), text


def report_text(db, project, report, recipient, url):
    from app.core.models import User
    templates = project.notice_templates or {}
    subject = db.get(User, report.subject_id).name
    own = recipient.id == report.subject_id
    body = ("" if own else templates.get("report_other", "").strip()) or templates.get("report", "").strip()
    if not body:
        who = "您" if own else "{{被评价人}}（{{部门}} {{岗位}}）"
        body = "{{读者姓名}}，您好！" + who + "在《{{项目名称}}》中的 360 评估报告已生成，请登录系统查看。"
    return notice_text(project, "report", body, subject=subject, end=project.end_at, 报告链接=url,
                       读者姓名=recipient.name, **subject_fields(db, report.subject_id))


def review_text(project, recipient, rater, url):
    body = (project.notice_templates or {}).get("anomaly", "").strip() or (
        "{{测评管理员姓名}}，您好！《{{项目名称}}》中{{评价人}}的答卷触发异常规则，请及时登录系统复核。")
    return notice_text(project, "anomaly", body, subject="", 测评管理员姓名=recipient,
                       评价人=rater, 异常答卷处理链接=url)
