# D 组报告与联调

[第二轮授权需求](D组第二轮报告授权接口需求与A组对接清单.md) · [A 组本地实现与双修订号请求示例](../A组平台/README.md#A-与-D-的报告授权联调--2026-12-16)

> 以下资料保留原核对时的结果。最新人员范围、版本参数及交接规则见 [A 组 0.2.0](../A组平台/README.md)。

[接口总览](../README.md) · [C 组计分接口](../C组计分/README.md) · [换版交接](../../开发与交付/乙方原型换版交接.md)

| 联调任务 | 文档与样例 |
| --- | --- |
| 对接当前计分结果 | [新版计分响应](../C组计分/计分结果示例.json)包含四组加权综合分、他评均分和维度加权分。 |
| 核对报告内容、版本及发送流程 | [D 接口样例与验收](D接口样例与验收.md) · [修订、审核与发送请求](examples/report-requests.json) |
| 验证历史数据兼容 | [旧版计分结果](examples/scoring-to-report.json) · [历史报告与通知状态](examples/report-cases.json) |
| 回查旧版交互和打印要求 | [D 模块开发与联调](D模块开发与联调.md) · [PDF 版式样例](examples/D-report-sample.pdf) |

## 当前联调入口

- 前端使用 [reports.js](../../../frontend/src/reports/reports.js) 和 [reportLogic.ts](../../../frontend/src/reports/reportLogic.ts)。两份原始文档保留了旧 Vue 版的测试记录，编辑、对比、历史趋势、批量打印及超时恢复等功能需在新版逐项复验。
- [报告接口](../../../backend/app/reports/api.py)在生成报告时保存 `Report.score` 快照。读取旧报告时保留原值，缺失字段按版本兼容，避免将 `null` 当作零分。
- 报告开放与[通知投递](../../../backend/app/platform/delivery.py)分别记录。通知失败时先查看投递状态，避免重复发布报告。
