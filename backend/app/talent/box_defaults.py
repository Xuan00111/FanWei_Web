"""Initial vendor templates. Keep deleted templates deleted across restarts."""
from sqlalchemy import select

from app.core.models import Audit
from app.talent.ninebox import Config, NineBox


def initialize_boxes(db, demo):
    if db.scalar(select(Audit.id).where(Audit.action == "初始化九宫格").limit(1)):
        return
    templates = [
        ("能力 × 绩效九宫格", "360", "perfCur", [3.5, 4.1], [70, 85],
         "待改进 合格员工 专业能手 潜力待提升 中坚力量 高绩效骨干 待观察 业务骨干 明星员工"),
        ("锐途潜力 × 绩效九宫格", "pot", "perfCur", [68, 82], [70, 85],
         "待改进 稳定贡献 高绩效专家 潜力待观察 中坚力量 核心骨干 高潜待用 高潜骨干 未来领袖"),
        ("锐途管理能力 × 锐途潜力九宫格", "ruitu", "pot", [70, 85], [68, 82],
         "待发展 稳定贡献 管理能手 潜力待观察 中坚力量 管理骨干 高潜待用 高潜骨干 管理梯队"),
    ]
    levels = {"主管": {"x": [3.4, 4], "y": [72, 86]}, "经理": {"x": [3.6, 4.2], "y": [75, 88]}}
    for index, (name, x, y, xcuts, ycuts, cells) in enumerate(templates, 1):
        config = Config.model_validate(dict(name=name, x={"src": "360"} if x == "360" else {"src": "ext", "key": x},
            y={"src": "ext", "key": y}, cuts={"x": xcuts, "y": ycuts}, cells=cells.split(),
            cutsByLevel=levels if index == 1 else {}, on=index != 3, granted=demo and index != 3))
        db.add(NineBox(id=f"NB{index}", owner="系统", config=config.model_dump(mode="json")))
    db.add(Audit(actor="system", action="初始化九宫格", reference="v1"))
