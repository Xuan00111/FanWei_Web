# 360 测评接口与联调

第一次接手项目，先读[换版交接](开发与交付/乙方原型换版交接.md)和[分工与共享字段](开发与交付/四人优化分工与接口约定.md)。需要运行本地服务时，见[启动说明](../README.md)。

## B 组测评接口

| 要解决的问题 | 阅读入口 |
| --- | --- |
| 今天可以调用哪些接口？ | [B 组测评接口核对表](开发与交付/B组测评接口核对表.md)按 25 个页面动作逐项列出现有路由、缺少的路由和权限差异。 |
| B 组希望新增什么？ | [B 组测评流程接口需求与 A 组对接清单](开发与交付/B组测评流程接口需求与A组对接清单.md)是评审稿 v0.1。第 2 节列目标接口，第 4 节给出建议示例，第 5 节说明跨组交接。 |
| 如何核实字段与权限？ | 查看[接口与部署](开发与交付/接口与部署.md)。启动本地演示后打开 [OpenAPI](http://127.0.0.1:5173/api/docs)，再用相应角色核对响应与权限。 |

2026-12-14 对照 `c24180c` 核查。清单第 2 节共有 46 个方法与路径组合，30 个已登记，16 个缺失。已登记的接口也有字段或权限差异。例如保存问卷草稿返回 `status: pending` 和新 `revision`，个人进度从 `GET /api/tasks/workspace` 的 `progress` 读取。

## C、D 组从哪里取数据

| 交接 | 现有实现与核对重点 |
| --- | --- |
| B → C 答卷 | [答卷保存](../backend/app/assessment.py)按任务记录答案。区分任务提交状态 `status` 和有效性 `disposition`。异常重发保留任务 ID 并增加 `attempt`。只用本轮已提交且有效的答卷计分。 |
| C → D 分数 | [计分逻辑](../backend/app/scoring.py)生成结果，`GET /api/projects/{project}/scores` 提供分数。`overall` 为四组加权综合分，`other_overall` 为他评均分，`dimensions[维度].weighted` 为维度加权分。保留 `null`，不按零分处理。 |
| D → A 报告与通知 | [报告接口](../backend/app/results.py)保存生成时的 `Report.score` 快照。历史报告读原快照。报告开放与[通知投递](../backend/app/delivery.py)分别记录。通知失败时检查投递结果，避免重复发布报告。 |

评审稿中的独立题本快照 ID、统一业务回执、逐维度匿名抑制原因等仍需跨组确认。C、D 组开发时请保留对旧数据缺少字段的兼容。

## D 组资料的适用范围

- [D 接口样例与验收](D接口样例与验收.md)包含[计分数据](examples/scoring-to-report.json)、[历史报告](examples/report-cases.json)、[修订和发送请求](examples/report-requests.json)。前两份 JSON 可验证历史版本、缺失分数和匿名展示，未覆盖新版的全部计分字段。
- [D 模块开发与联调](D模块开发与联调.md)记录旧版页面和验收目标。[PDF 样例](examples/D-report-sample.pdf)供版式参考。当前联调页见 [reports.js](../frontend/src/reports.js) 和 [reportLogic.ts](../frontend/src/reportLogic.ts)。旧 Vue 版的编辑、对比、历史趋势、批量打印和超时恢复等功能需在新版逐项复验。
