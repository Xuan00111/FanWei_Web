# D组第二轮报告授权接口需求与A组对接清单

郑锦林（D）提交刘皓宇（A）评审 · 2026-12-16 · 草案 v0.1

基线为 main 的 25d99c7、[D 组 PR #4](https://github.com/Xuan00111/FanWei_Web/pull/4) 和 [A 组 PR #5](https://github.com/Xuan00111/FanWei_Web/pull/5) 的 9d27c6e。分支能力不等于主线已上线。全部样例为虚构数据。

## 1. 请 A 组确认

当前 results.py 的 can_read() 允许本人及管理链上的上级读取已发布报告，下载登记沿用同一判断。SRS v0.9 审阅稿中 FR-08-05 标为已确认。**组织关系用于确定候选人。实际阅读必须核对具体报告版本对当前账号的有效授权。**

|编号|优先级|待协调决定|
|---|---|---|
|A01|P0|独立授权表、授权集合修订号及迁移回滚负责人|
|A02|P0|候选上级是否限直属、组织批次和停用人员处理|
|A03|P0|列表、详情、旧链接和文件共用的服务端鉴权入口|
|A04|P0|授权管理权限、查询与变更协议|
|A05|P0|拟授权、正式开放与自动开放缺少名单时的处理|
|A06|P0|报告、授权并发变更及开放冲突处理|
|A07|P0|多接收人通知键、撤权后的排队消息和重试|
|A08|P0|历史报告迁移、旧链接、复算窗口可见性|
|A09|P0|#4、#5 都修改 reports.js，确认整合顺序及测试归属|
|A10|P1|调岗、换上级或离职是否触发旧授权复核|
|A11|P1|审计事件名、筛选字段、失败留痕及可查范围|
|A12|P1|下载独立授权、更正后的查看权、下载权与通知继承|

FR-08-01、02、04 为磋商记录，涉及逐人授权、生成和更正。03、07 的 AI 与导出范围待定。06、08 的撤权恢复和通知是建议。讨论题 56—71 用于澄清，不能代替甲方签认。

## 2. 交接关系和分工

按业务关系图提取报告相关路径，虚线为提醒。开放和访问校验节点是按 FR-08-05 补充的拟议流程。

```mermaid
flowchart TD
  A[身份与组织] -->|直属关系与候选人| B[评价关系]
  B -->|生效分配与变更| T[任务与答卷]
  T -->|提交版本| R[答卷复核]
  R -->|复核结论| C[计分]
  T -->|当前任务及提交| C
  P[个人测评] -->|适用规则版本| C
  C -->|计算批次与可展示结果| D[个人报告快照]
  D --> H[人工复核与客户确认]
  H --> G[确认授权对象并开放]
  G -.查阅提醒.-> N[通知与待办]
  N -.旧链接.-> V[服务端重新校验授权]
  L[列表与直接访问] --> V
```

- A 负责账号、组织范围、统一鉴权、审计、消息重试及模型配置。D 负责生成、修订审核、授权页面、业务条件和展示。授权模型与后端入口共同确认，公共文件由 A 协调。
- B 提供项目、被评人和题本归属。C 提供匿名处理后的可展示结果。D 使用 Report.score 快照，区分 overall、other_overall 和维度 weighted，保留 null，不用 valid_count 推算匿名门槛。
- 请 C 确认图中的计算批次如何追溯。计分批次、报告业务版 version、并发修订号 revision、通知 batch_id 不可混用。独立快照标识待确认。

## 3. 可复用接口

下表省略 /api 前缀。按 #5 评审分支说明，合并时核对 revision、幂等和标准错误扩展。

|方法与路径|用途|
|---|---|
|GET /auth/me、GET /people|读取 roles、permissions、scope 和人员资料，不把全员名单作为候选范围|
|GET /reports?project=p1、GET /reports/{id}|列表、详情、版本与快照|
|POST /projects/{project}/reports/{subject}|生成草稿，#5 检查重复草稿及生成期间分数变化|
|PUT /reports/{id}?revision=3|保存文字，重新送审|
|POST /reports/{id}/{action}?revision=4|review、approve、confirm、return。联调由 HR 或平台管理员登记客户确认|
|PUT /projects/{project}/send-policy|mode、open_at、manual_people。手动发送例外不授予阅读权|
|POST /projects/{project}/send|逐份开放及返回结果|
|GET /integrations/status|配置状态，真实联调另验|
|GET /deliveries、POST /deliveries/{key}/retry|按 project、report_id、batch_id、event、status 查询，仅重试失败通知|
|POST /reports/{id}/record-download、GET /audit|下载登记与审计，尚缺独立下载授权|

PUT /api/reports/r1?revision=3 请求与响应节选如下。下一步 POST /api/reports/r1/review?revision=4 使用返回值，不自行加一。

```json
{"summary":"各维度表现接近。","strengths":"暂不区分相对优势。","development":"复盘任务交接。","actions":"每周核对一次交付标准。","feedback":""}
```

```json
{"id":"r1","version":1,"revision":4,"status":"draft"}
```

POST /api/projects/p1/send 传 Idempotency-Key。复用 #5 的 reportReleasePayload()，绑定实际勾选报告及其修订号，缺失时刷新。queued 表示已排队，不能据此认定送达。

```json
{"report_ids":["r1","r2"],"revisions":{"r1":5,"r2":3}}
```

```json
[{"id":"r1","status":"queued"},{"id":"r2","status":"revision_conflict"}]
```

## 4. 授权模型提案

建议 ReportGrant 按 report_id 和 recipient_id 唯一定位当前授权。项目、被评人和版本从报告反查，保留历史事件。不得直接按当前管理链批量补授旧报告。

|字段|建议类型与作用|
|---|---|
|id、report_id、recipient_id|字符串，记录、具体报告版本、OA 接收人 ID|
|recipient_type|self 或 manager，服务端认定|
|can_view、can_download|布尔值，下载待 DEC-17，未启用时关闭|
|status|pending 拟授权、active 生效、revoked 撤销|
|granted_by、granted_at、revoked_by、revoked_at|操作人和带时区时间，未发生留空|
|grant_revision|整数，由报告级授权集合维护|

## 5. 待评审接口及扩展

下列新增路径、字段及错误码均为建议，未确认前只用模拟响应。

### D-A-01 查询授权和候选人员 · P0

GET /api/reports/{report_id}/grants，必填路径 ID，无请求体。仅授权管理人员可查。A 校验组织范围及在职状态，D 展示项目、版本、被评人、候选人员及当前授权。

```json
{"report_id":"r1","project_id":"p1","subject_id":"u1","version":1,"revision":5,"grant_revision":2,"status":"confirmed","subject":{"id":"u1","name":"示例甲"},"candidates":[{"id":"u1","name":"示例甲","type":"self","active":true},{"id":"u2","name":"示例乙","type":"manager","active":true}],"grants":[]}
```

### D-A-02 保存逐人授权 · P0

PATCH /api/reports/r1/grants，建议支持 Idempotency-Key。必填两个修订号与非空 changes。D 提交核对过的差异。服务端检查管理权限、项目归属、候选资格及两个版本。每份报告一次修改原子提交，未列出人员保持原状。开放前仅保存拟授权。

```json
{"revision":5,"grant_revision":2,"changes":[{"recipient_id":"u1","can_view":true,"can_download":false},{"recipient_id":"u2","can_view":true,"can_download":false}]}
```

```json
{"report_id":"r1","version":1,"revision":5,"grant_revision":3,"results":[{"recipient_id":"u1","status":"pending"},{"recipient_id":"u2","status":"pending"}]}
```

### D-A-03 撤销和恢复 · P0

复用 PATCH /api/reports/r1/grants。下面为开放后的示例。撤权应允许清理已调岗人员的原授权，下一次访问即失效，不改变其他人员权限。恢复须重新验证资格，建议默认只恢复查看。

```json
{"revision":6,"grant_revision":4,"changes":[{"recipient_id":"u2","can_view":false,"can_download":false}]}
```

```json
{"report_id":"r1","grant_revision":5,"results":[{"recipient_id":"u2","status":"revoked"}]}
```

### D-A-04 统一访问校验 · P0

扩展 GET /api/reports 和 GET /api/reports/{id}。A 提供统一鉴权，D 在列表、详情、提醒链接及文件入口复用。普通接收人必须同时满足已开放及有效授权。拒绝时不得返回正文、分数、图表和接收人名单。建议详情返回当前账号能力。

```json
{"id":"r1","version":1,"revision":6,"status":"published","access":{"can_view":true,"can_download":false,"can_edit":false,"can_manage_grants":false}}
```

### D-A-05 开放与通知 · P0

扩展 POST /api/projects/p1/send，保留原协议并建议增加 grant_revisions。以下为独立示例。

```json
{"report_ids":["r1"],"revisions":{"r1":5},"grant_revisions":{"r1":3}}
```

```json
[{"id":"r1","status":"queued","authorized_count":2,"notification_count":2}]
```

手动、定时均检查项目、审核、客户确认、开放时间、人员例外和有效名单。无名单建议暂停开放。不得把筛选范围当作选择范围。按报告逐项反馈。

当前通知键按报告生成，接收人为本人。请 A 确认按报告、接收人及事件去重，以及追加授权、撤权后排队消息、失败重试方案。D 分开展示开放与投递结果。通知失败不撤销授权，重试不重复开放。

### D-A-06 审计 · P0

复用 GET /api/audit。A 维护查询权限与基础设施，D 记录授权、撤销、恢复、权限调整、开放、阅读和下载。时间与操作者来自服务端。失败记录保留原因，不记录报告正文、密钥或原始答卷。

```json
{"event":"report_grant","actor_id":"hr-demo","report_id":"r1","project_id":"p1","subject_id":"u1","recipient_id":"u2","version":1,"result":"success","request_id":"demo-001","created_at":"2026-12-16T08:00:00Z"}
```

### D-A-07 文件下载 · P1 预留

若 DEC-17 批准，建议 GET /api/reports/r1/file?format=pdf，服务端逐份核验查看和下载资格，返回 200 application/pdf 或拒绝。旧文件链接重新鉴权，下载独立留痕。平台权限无法收回已下载副本。

```json
{"code":"report_download_denied","message":"没有该报告的下载权限。","request_id":"demo-002"}
```

### D-A-08 历史和更正 · P1

建议扩展 GET /api/reports/{id}，字段由 A、C、D 确认。

```json
{"id":"r2","version":2,"revision":1,"previous_report_id":"r1","is_current":true,"source_snapshot_id":"score-demo-002"}
```

生成失败不替换旧版。成功后同项目同人仅一个当前版本，保留追溯。复算期间可见性、旧链接、查看与下载继承、通知对象待 DEC-14、17。

## 6. 错误与幂等

|结果|D 组处理|
|---|---|
|401、403、404|统一登录、提示无权或报告不可用，不泄露存在性|
|409、428、422|保留输入重读、补齐前置版本、提示字段错误。#5 的 PUT 缺必填 revision 也可能返回 422|
|revision_conflict|即使 HTTP 成功也逐项检查，只重新核对冲突项|
|not_confirmed、not_open、already_sent、unknown|分别提示未确认、未到时间、已开放、项目内不可用|
|超时或 5xx|先查状态，禁止自动重复提交|

复用 api.ts 的 request 和 request_id。仅对支持幂等的接口传 Idempotency-Key。同次重试保持键和参数一致。改变名单或版本后重新确认并换键。建议新增 grant_revision_conflict、invalid_report_recipient、report_grant_required、report_download_denied。

## 7. 联合验收

|编号|本地模拟场景|预期|
|---|---|---|
|01|生成未开放|本人及上级均不可读|
|02|仅授权本人|管理链上级不可读|
|03|加授指定上级|仅该上级新增可见范围|
|04|撤销上级|下次访问失败，本人不受影响|
|05|访问旧提醒|按当前授权判断|
|06|同人不同项目|不能串用授权|
|07|同项目不同人|不泄露其他报告|
|08|并发修订内容或授权|旧请求被拒绝|
|09|重放批量开放|不重复开放或投递|
|10|模拟通知失败|授权有效，仅重试通知|
|11|仅查看无下载权|文件请求被拒绝|
|12|新版生成失败|旧版保留|
|13|筛选十份只选两份|只处理两份和对应人员|
|14|AI 超时、无他评、数字冲突|不虚构差异，不自动开放|
|15|查询审计|追溯操作人、时间、对象和结果|

## 8. 实施顺序

1. P0 A 协调 #4、#5 整合。D 在 reports.js、reportLogic.ts、reportDelivery.js 及测试中保留修订后送审、版本绑定和幂等逻辑。
2. P0 D 模拟名单、差异、冲突和撤权。A、D 确认模型后接入服务端，用隔离数据库验证越权，前端模拟不代替后端验收。
3. P1 核对计分批次与更正记录。DEC-15 确认前保留现有联调角色。按 DEC-16 验证 AI 字段、数字一致性、模板降级及人工复核。
4. P2 PDF、打印、水印、团队报告和大规模跨年度分析另行评审，本轮不扩大交付范围。
