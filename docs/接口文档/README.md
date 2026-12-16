# 四组接口总览

[A 组公共接口 0.2.0](A组平台/README.md) · [OpenAPI](A组平台/openapi-0.2.0.json) · [四种模拟身份](A组平台/模拟身份.json)

| 你要做什么 | 从这里开始 |
| --- | --- |
| B 组开发测评、选人、作答和催办 | [测评接口核对表](B组测评/README.md)按页面列出已实现与缺少的接口。 |
| 核对 B 组提议的字段及业务规则 | [接口需求评审稿](B组测评/接口需求评审稿.md)保留原提案。[换版前流程与验收](B组测评/换版前流程与验收.md)用于回查旧需求。 |
| C 组处理答卷复核与计分 | [对接说明 v0.5](C组计分/README.md)列出项目级接口、作答轮次、待审状态和[分支核验结果](C组计分/README.md#6-核验结果)。 |
| D 组联调报告展示 | [报告与联调](D组报告/README.md) · [项目计分数组](C组计分/计分结果示例.json) · [报告中的 score 对象](C组计分/报告快照示例.json) |

## 一份答卷怎样进入报告

下表沿用主线调用方式。退回后每次重交均须 HR 复核的规则尚待接入。现有分支会自动通过未再命中异常的重交卷，详见[C 组复核说明](C组计分/README.md#2-交卷与复核)。

| 阶段 | 接口或数据 | 跨组约定 |
| --- | --- | --- |
| B 保存与交卷 | `PUT /api/tasks/{task}/answers` | 保存时带上最新 `revision`。正式交卷传 `submit: true`。前端收到的 `status` 表示作答进度。 |
| B → C 判断有效性 | `Task.status`、`Task.disposition`、`Task.attempt` | 提交答卷和计分共用后端任务记录。已提交的答卷可能仍待审核。重发保留任务 ID，轮次加一。 |
| C 复核、B 关卷、C 计分 | `GET /api/projects/{project}/anomalies` → `POST /api/projects/{project}/close` → `POST /api/projects/{project}/score` | 回收期内完成退回和重交。关卷后如仍有已交待审卷，计分返回 `409`。 |
| C → D 生成报告 | `GET /api/projects/{project}/scores` → `POST /api/projects/{project}/reports/{subject}` | 按项目和被评人 ID 匹配。报告生成后使用 `Report.score` 快照。缺失分数保留 `null`。 |
| D → A 报告开放与通知 | `POST /api/projects/{project}/send` → `GET /api/deliveries` | 报告确认后按开放时间发送。报告已开放但通知失败时，检查投递记录并按需重试。 |

## 联调入口

- [启动本地演示](../../README.md)后，打开 [OpenAPI](http://127.0.0.1:5173/api/docs)。联调使用 `/` 或 `/mobile.html`，原型预览不写业务库。
- [分工与共享字段](../开发与交付/四人优化分工与接口约定.md) · [登录与部署](../开发与交付/接口与部署.md) · [OA 联调](../功能与验收/A组OA联调与验收.md) · [返回文档首页](../README.md)
