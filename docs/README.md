# 360 测评接口与联调

第一次接手项目，先读[换版交接](开发与交付/乙方原型换版交接.md)和[分工与共享字段](开发与交付/四人优化分工与接口约定.md)。需要运行本地服务时，见[启动说明](../README.md)。

## B、C 组接口文档

**[查看接口总览和答卷交接流程](接口文档/README.md)**

| 组别 | 开发与联调 | 补充资料 |
| --- | --- | --- |
| B 测评 | [现有接口与差异](接口文档/B组测评/README.md) | [需求评审稿](接口文档/B组测评/接口需求评审稿.md) · [换版前验收](接口文档/B组测评/换版前流程与验收.md) |
| C 计分 | [异常、重发、计分与导出](接口文档/C组计分/README.md) | [新版计分结果 JSON](接口文档/C组计分/计分结果示例.json) |

## 报告与通知

[报告接口](../backend/app/results.py)保存生成时的 `Report.score` 快照。历史报告读原快照。报告开放与[通知投递](../backend/app/delivery.py)分别记录。通知失败时检查投递结果，避免重复发布报告。

## D 组资料的适用范围

- [D 接口样例与验收](D接口样例与验收.md)包含[计分数据](examples/scoring-to-report.json)、[历史报告](examples/report-cases.json)、[修订和发送请求](examples/report-requests.json)。前两份 JSON 可验证历史版本、缺失分数和匿名展示，未覆盖新版的全部计分字段。
- [D 模块开发与联调](D模块开发与联调.md)记录旧版页面和验收目标。[PDF 样例](examples/D-report-sample.pdf)供版式参考。当前联调页见 [reports.js](../frontend/src/reports.js) 和 [reportLogic.ts](../frontend/src/reportLogic.ts)。旧 Vue 版的编辑、对比、历史趋势、批量打印和超时恢复等功能需在新版逐项复验。
