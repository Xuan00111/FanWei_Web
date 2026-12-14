# 360 测评平台 B 组接口需求与 A 组对接清单

2026-12-14　｜　提出人 B 李宇轩　｜　接口统筹 A 刘皓宇　｜　评审稿 v0.1

**请 A 优先统一人员和权限、题本版本、评价关系、答卷状态、OA 待办五项约定。** 原型源码替换期间，B 可以按这些约定准备页面数据。下文的“已有”仅指旧工程存在对应路由，新增字段、示例和优先顺序均为 B 的建议，待 A 纳入统一接口文档。

> **资料边界**　12 月 13 日 EleanorYang 会议要求登录，尚未取得逐字稿。下文没有将本次会议的发言或决议作为已核实依据。已对照 [主分支调查报告（197f5e0）](https://github.com/Xuan00111/FanWei_Web/blob/197f5e0/docs/现状调查/Sandex%20360%20评测平台项目-0期评测-现状调查-业务背景与原始需求.md)、[四人分工](https://github.com/Xuan00111/FanWei_Web/blob/197f5e0/docs/开发与交付/四人优化分工与接口约定.md)、[360 单文件原型](https://github.com/Xuan00111/FanWei_Web/blob/197f5e0/docs/项目资料/04-产品原型/360人才测评系统原型-单文件版.html)、上一轮会议和本次 Excel 样本。

## 1. A 需要先给 B 什么

| 优先级 | 请 A 提供或统一 | B 用在何处 | 双方交付边界 |
|---|---|---|---|
| P0 | 当前用户、可操作范围、人员唯一 ID、部门树、直属上级、组织快照 | 工作台、圈选被评人、指定评价人 | A 接泛微并校验范围，B 按项目和被评人查询候选人 |
| P0 | 题本、版本、维度和题目 ID，导入错误格式 | 能力模型、题本导入、组卷、历史回看 | B 定义解析和校验，A 统一共享模型及上传约定，C、D 复用版本 |
| P0 | 项目发布、名单审核、作答、异常四套独立状态 | 判断页面按钮、能否发卷、能否提交 | B 管项目和作答，C 管判定和计分，A 统一枚举 |
| P0 | OA 事件、业务定位参数、去重键、回执和单点登录回跳 | 选人、豁免审核、答题、提醒、办结 | B 发业务事件，A 负责投递、重试和登录后定位 |
| P0 | 统一错误码、并发版本、重复请求处理、接口样例 | PC 和手机续答、批量操作、重复点击 | A 出 OpenAPI 与示例，B 按示例接入新源码 |
| P1 | 单任务延期、换人、补发、催办时段、按角色组卷 | 后续改进 | 先保留字段及禁止操作的原因，业务确认后开启 |

**建议第一轮交付物**　A 提供一份带版本号的 OpenAPI、共享枚举和四套匿名样例数据，覆盖 HR、直属管理者、评价人、被评人。B 负责把原型页面操作对应到接口，反馈缺字段与状态冲突。泛微真实 URL、凭据、组织同步、AI 调用均由 A 侧适配，页面只使用平台接口。

## 2. 逐页接口清单

以下路径都加 `/api`。`{p}` 为项目 ID，`{s}` 为被评人 ID，`{t}` 为作答任务 ID，`{v}` 为不可变题本版本 ID。表内输入和返回列描述目标契约。**扩展**表示旧路由需补能力，**新增**表示建议新增，**沿用**表示可保留旧调用方式。

### 2.1 A 提供的公共接口

| 页面动作 | 方法与路径 | 状态 | 最小输入与返回 |
|---|---|---|---|
| 登录和返回目标页 | GET `/auth/sso/start`、GET `/auth/sso/callback` | 扩展 | 传受控目标标识，登录后恢复项目、被评人或任务，重新校验本人权限 |
| 加载角色菜单 | GET `/auth/me` | 扩展 | 返回 `user_id, roles[], permissions[], scope, org_snapshot_id, synced_at` |
| 按部门找人 | GET `/departments`、GET `/people` | 前者新增，后者扩展 | 按 `parent_id` 查树，按 `department_id, keyword, cursor` 查人。返回 ID、姓名、部门、岗位、在职状态、直属上级 ID |
| HR 选被评人 | GET `/assignable` | 扩展 | 传部门、关键词、是否含下级。返回授权范围内候选人、上级缺失等提示 |
| 管理者选评价人 | GET `/projects/{p}/relations/{s}/candidates` | 新增 | 传 `relation, keyword, cursor`。返回 `user_id, display_name, department_name, selectable, reason_code`，禁止借此拉全员名单 |
| 查投递结果 | GET `/deliveries`、POST `/deliveries/{key}/retry` | 扩展 | 按项目、事件或批次查，返回排队、送达、失败及重试结果，仅授权人员可操作 |

旧版 `/assignable` 要求管理员权限。给管理者单独提供限定范围的候选查询，避免扩大管理员权限。人员用平台稳定 ID 关联，姓名和部门名只作展示。发布时保存组织快照，后续同步发现调岗或离职时列出差异，禁止静默替换已发任务。

### 2.2 B 的题本、项目和评价关系

| 页面动作 | 方法与路径 | 状态 | 最小输入与返回 |
|---|---|---|---|
| 能力模型配置 | GET、POST `/competency-models`，GET `/competency-models/{id}` | 新增 | 树节点含 `id, parent_id, code, name, definition, benchmark, sort`。修改生成模型版本 |
| 上传预检、确认入库 | POST `/banks/imports/preview`、POST `/banks/imports/{import_id}/confirm` | 新增 | 上传 xlsx 和模板标识，回传第 3 节预检结果。确认传文件摘要和已确认警告，生成题本草稿 |
| 创建、查阅和发布题本 | GET、POST `/banks`，GET `/banks/versions/{v}`，POST `/banks/versions/{v}/publish` | 前两项扩展，其余新增 | 传题本名、模型版本、题目、量表和适用范围。返回逻辑题本 ID、版本 ID、状态及题量 |
| 编辑草稿、复制旧版 | PATCH `/banks/versions/{v}`、POST `/banks/versions/{v}/copy` | 新增 | 草稿可改，复制产生新版本。返回修改版本号及校验结果 |
| 发起、查询项目 | GET、POST `/projects`，GET `/projects/{p}` | 扩展 | 名称、目的、被评人、题本版本、起止时间、规则、模板。返回状态、版本、允许操作 |
| 修改、发布前检查 | PATCH `/projects/{p}`、POST `/projects/{p}/precheck` | 新增 | 草稿更新，检查上级缺失、人员失效、题本匹配、规则冲突及时间，返回阻断项和预计选人待办数 |
| 发布与结束 | POST `/projects/{p}/publish`、POST `/projects/{p}/close` | 扩展 | 带版本号，发布锁定快照并给指定人发待办。结束返回未交、待审数量及未完成事项 |
| 关系看板、查看名单 | GET `/projects/{p}/relationship-status`、GET `/projects/{p}/relations/{s}` | 扩展 | 返回负责指定人、各组已选数、缺口、豁免状态。名单明细单独授权 |
| 提交指定名单 | PUT `/projects/{p}/relations/{s}` | 扩展 | `assignments[], exemption_reason, revision`。返回缺口、审核状态、发卷数 |
| HR 处理豁免 | POST `/projects/{p}/relations/{s}/{decision}` | 扩展 | `approve` 或 `reject`，传原因和版本。通过一次发卷，退回重新选人，审核请求不接收替换名单 |
| 更换评价人 | POST `/projects/{p}/relations/{s}/replacements` | 新增，待确认 | 指定旧任务、新评价人、原因、期限，先预览影响，确认后返回新旧任务关联和办结结果 |

### 2.3 B 的答卷、进度和催办

| 页面动作 | 方法与路径 | 状态 | 最小输入与返回 |
|---|---|---|---|
| 我的工作 | GET `/tasks/workspace`、GET `/tasks` | 扩展 | 本人的选人、审核、评价待办分组，返回被评人、关系、截止时间、完成度、目标标识 |
| 进入问卷 | GET `/tasks/{t}`、POST `/tasks/{t}/start` | 扩展 | 详情返回锁定题本、题目顺序、草稿、轮次、版本、能否填写及原因。开始动作重复调用不重置计时 |
| 暂存与交卷 | PUT `/tasks/{t}/answers` | 扩展 | 见第 4 节。保存成功返回最新版本和服务端时间，提交成功返回回执 |
| HR 看回收 | GET `/projects/{p}/progress` | 扩展 | 按部门、被评人、状态筛选，回传应收、已交、有效、待审、待重填、未交和可催办数 |
| 员工看本人进度 | GET `/projects/{p}/progress/{s}` | 沿用并限制字段 | 普通用户仅本人汇总，禁止返回评价人、任务 ID、逐份时间、分数和评语 |
| 通知及计划 | PUT `/projects/{p}/templates`，GET、PUT `/projects/{p}/reminder-schedule` | 扩展 | `task, reminder, report` 模板及 `days_before, timezone, send_window, overdue_mode` |
| 催指定、催答卷 | POST `/projects/{p}/relations/{s}/reminders/queue`、POST `/projects/{p}/remind` | 扩展 | 前者催管理者，后者催未交评价人。回传 `batch_id, queued, skipped, failed, reasons`，区分人数和任务数 |
| 延期 | PATCH `/projects/{p}/deadline`、PATCH `/tasks/{t}/deadline` | 新增，待确认 | 新期限、原因、版本。返回生效范围、有效截止时间、受影响待办数。单份补交不改变其他人的期限 |

## 3. Excel 样本如何变成可替换的题本

来源为《某公司-360题本（多层级跨序列通用版） - 副本.xlsx》。Sheet1 有 123 行、11 列，Sheet2 和 Sheet3 为空。剔除总标题、表头及 13 行维度说明后，**实有 108 个不同题号、108 条不同题干，分属 3 个一级维度、13 个二级维度、45 个不同子维度名称**。一级维度分别为通用能力 70 题、个人特质 15 题、专业能力 23 题。

| Excel 位置 | 建议字段 | 处理约定 |
|---|---|---|
| A1 标题 | `declared_count` | 写有 110 题，分项 85 + 23 = 108。提示核实，不补造题目 |
| A3、A11 等分组行 | `dimension_id, benchmark` | 提取维度名、题量及达标参照，保留原行号，排除在题目列表外 |
| A 列题号 | `question_code` | 如 `C-01-01`，按字符串保存。系统另给 `question_id`，同版本题号唯一 |
| B、C、D 列 | `category_id, dimension_id, subdimension_id` | 按完整层级路径映射模型节点，禁止只按子维度名称关联 |
| E、F 列 | `definition, prompt` | 子维度定义与行为题干分开，重复题干提示对应行号 |
| G2 至 K2 | `scale.options[]` | 去除表头换行。1 几乎从不、2 很少、3 有时、4 经常、5 几乎总是。下方空格是填写位置 |
| 第 98、104、116 行起 | `optional_dimension_ids` | 合规守则 5 题、项目管理 11 题、善用数据 7 题。按样本列为备选，实际启用范围由项目确认 |

**导入预检建议响应**（示例 ID）

```json
{
  "import_id": "imp_01",
  "file_hash": "example_digest",
  "sheet": "Sheet1",
  "declared_count": 110,
  "parsed_count": 108,
  "core_count": 85,
  "optional_count": 23,
  "errors": [],
  "warnings": [
    {"cell": "A1", "code": "COUNT_MISMATCH", "message": "标题为110题，明细为108题，请确认是否缺题"}
  ],
  "requires_confirmation": true
}
```

建议允许预览，未核实差异前不发布。题号重复、题干为空、量表缺档、层级无法匹配时返回 `sheet, row, column, code, message`，不部分入库。样本没有独立的角色、权重、开放题或“不熟悉”列，不能据此自动推断。

**组卷与版本**　先导入完整题库，再按项目选择启用维度或题目。默认版本用 `bank_version_id`，可选 `form_bindings[]` 为指定岗位、层级或评价关系绑定版本。每个任务必须唯一匹配，零匹配且无默认值或多条规则冲突时阻止发布。保存 `form_snapshot_id` 固定模型、选题、顺序、量表及必答规则。发布后改题生成新版本，旧答卷和旧报告仍引用原快照。旧工程的 `bank_id` 已指向具体记录，迁移时先建立版本映射，禁止按同名题本取最新版。

## 4. 三个需要统一的调用示例

### 4.1 评价关系的提交与审核

原型参考值为自评 1、上级至少 1、平级至少 3、下级至少 3，总人数含自评最多 12。旧接口允许 25，调研问题 06、15、23 仍待确认。建议将 `relation_min, min_other_raters, max_total, include_self, review_mode` 放在项目规则内，和 C 的匿名展示门槛 `group_min` 分开。

示例按原型配置，自评由服务端补入，下级仅有 2 人。PUT `/api/projects/p1/relations/u8` 的目标请求如下。

```json
{
  "revision": 3,
  "assignments": [
    {"rater_id":"u1","relation":"up"},
    {"rater_id":"u2","relation":"peer"},
    {"rater_id":"u3","relation":"peer"},
    {"rater_id":"u4","relation":"peer"},
    {"rater_id":"u5","relation":"down"},
    {"rater_id":"u6","relation":"down"}
  ],
  "exemption_reason":"团队仅有两名直属下属"
}
```

预期返回 `{"review":"review","shortages":{"down":1},"issued_count":0,"revision":4}`。HR 批准后只生成 7 份任务，含自评。退回则不发卷。达标直接发卷适用于原型的仅豁免审核模式。旧字段 `automatic_relationships` 建议由适配层映射为 `review_mode=exceptions_only/all`，由 A 确认是否保留全审。

- 项目处于 `draft` 时，任何审核模式都不能发卷。发布后进入 `active`，先发指定待办。实际作答还要校验开始时间和截止时间。
- 指定人与评价人是两种身份。管理者能否为该被评人选人，由 A 的授权范围决定。HR 审核权限本身不授予代选权，管理者不能修改自己的被评名单。
- 同一人跨组重复、已离职、无指定权限或自评冒用，后端拒绝并返回原因。双上级、跨部门和无直属上级情形进入待确认清单。

### 4.2 手机续答与正式提交

PUT `/api/tasks/t1/answers`，示例为只答了两题的草稿。

```json
{"attempt":1,"revision":4,"answers":{"q101":4,"q102":5},"submit":false}
```

目标响应如下。

```json
{"task_id":"t1","attempt":1,"revision":5,"status":"in_progress","saved_at":"2026-12-14T15:20:00+08:00","answered_count":2,"required_count":85}
```

- 示例按已选基础 85 题计算，实际数量从快照读取。键使用快照中的题目 ID。建议 PUT 全量替换本轮草稿，重新进入先读取最新版本。旧页面带旧版本保存返回 409，不能覆盖新草稿。
- 正式提交传最新版本、完整答案和 `submit:true`。缺必答项返回 422 和 `missing_question_ids`。未作答省略键，只有题本允许“不熟悉”时才接受显式 `null`，不折算为 0。开放题按题目配置限制字数。
- 服务端记录开始、提交、有效作答时长及轮次。耗时过短先收卷，再交 C 标记。提交成功返回 `receipt_id, submitted_at, writable:false`，不向普通用户返回异常细节。
- C 确认有效、排除或重发沿用 POST `/projects/{p}/anomalies/{t}/{decision}`，决策为 `valid/excluded/resend`。重发只增加该任务的 `attempt`，旧轮次只读且不重复计分。已关闭项目能否重开、补交是否跨周末另行确认。

### 4.3 OA 待办与回跳

建议 B 通过内部 `enqueue` 交给 A，前端不直接请求泛微。一次指定待办示例如下。

```json
{
  "event": "relation_assignment",
  "recipient_id": "u1",
  "dedupe_key": "relation_assignment:p1:u8:u1:1",
  "target": {"page":"todo","project_id":"p1","subject_id":"u8"},
  "template_id": "assign_v1"
}
```

| 事件 | 收件人及定位 | 处理要求 |
|---|---|---|
| `relation_assignment` | 有权限的指定人，项目与被评人 | 发布或退回触发，提交名单后办结 |
| `relation_exemption_review` | 授权 HR，`rel-hr` 加项目与被评人 | 审核完成后关闭同一申请的待办 |
| `task_create / task_reminder / task_complete` | 评价人，`survey` 加任务和轮次 | 创建、催办、办结共用业务标识。合并催办时保留全部任务 ID |
| `anomaly_review`（建议新增） | 有权审核的 HR，异常单 ID | C 标记后触发，消息不含原始答案 |
| `task_cancel`（建议新增） | 原评价人，旧任务和轮次 | 换人或撤销后关闭旧待办，旧链接不可继续填写 |

现有单点登录需补齐选人和豁免审核目标。A 保存受控回跳参数，限制站内目标，登录后重新校验。通知排队、送达、业务办结分别记录。原型的 09:00–18:00 窗口与逾期每日提醒作为配置候选。发送前重新检查任务，已交、已取消、已关闭或已无法作答的任务跳过。若允许延期，再按实际补交期限催办。

## 5. 跨组数据与异常约定

- **B 给 C**　按 `task_id + attempt` 交接本轮提交。提供 `project_id, subject_id, relation, form_snapshot_id, bank_version_id, question_id, dimension_id, answers, submitted_at, duration_seconds`。答题人身份映射与答卷内容分开管理，计分数据不附姓名。C 返回 `validity, flags, review_status`。已提交、待审、有效分别统计，待审不先计有效。
- **B 给 D**　提供项目、被评人、题本及模型版本、维度定义和达标参照。D 从 C 获取可展示结果。项目配置沿用 PUT `/projects/{p}/send-policy` 的 `mode, manual_people, open_at`。客户确认后默认 HR 手动单发或批量发，自动模式下名单内人员仍手动。D 判定开放资格，A 投递。B 的交卷、结束项目均不直接发报告。
- **A 统一协议**　ID 按字符串处理，日期时间使用含时区的 ISO 8601，列表建议返回 `items, next_cursor, total`。发布、审批、交卷、重发、催办带 `Idempotency-Key`，同键同内容重试返回原结果，同键不同内容返回 409。批量操作按项返回成功或跳过原因。
- **错误返回**　统一 `code, message, request_id, details`。401 需登录，403 无操作权限，409 项目未发布、版本冲突、任务过期或轮次已变，422 题目或名单校验失败。日志保留请求号与操作结果，避免记录答案正文或登录凭据。

## 6. 评审时请逐项确认

| 调研问题 | 需要业务方确认 | 未确认前建议 |
|---|---|---|
| 01、02、18 | 标题 110 是否笔误，是否缺两题，试点选哪些维度，是否按角色分卷 | 108 题仅用于预检演示，确认后再发布试点版本 |
| 06、23 | 谁可发起、谁可选人，管理范围是直属还是全树，双上级与调岗如何处理 | 逐人授权，保留快照，换人先预览影响 |
| 07、15、16 | 指定人数、有效人数、匿名展示分别如何计算，是否允许“不熟悉” | 三种门槛分开，个人页只展示汇总 |
| 22、24 | 能否拒评、提交后能否修改、异常打回是否单独延期、催办如何合并 | 提交后锁定，授权重发开启新轮次，逾期未延期不催 |
| 24、25 | 谁能看评价关系、导出原始数据、处理本人相关异常 | 选人、审核、查分和导出分别授权，涉及本人时限制查看 |

**建议 A、B 首轮联调用同一组数据验证**

1. 导入样本得到 108 题并定位 A1 警告。复制新版本改一题，旧任务重新打开仍显示原题。
2. 草稿项目直接审批被拒绝。发布后从 OA 打开选人页，登录后仍定位到对应项目、被评人。
3. 上例下级缺 1 人，审批前 0 份，批准后 7 份，重复审批不增加任务。按原型配置第 13 人被拒绝。
4. 手机保存两题，电脑恢复两题，旧手机草稿不能覆盖电脑新版本。重复交卷仅生成一条回执。
5. 同一人提交 10 份，退回其中 1 份，其余 9 份不受影响。仅补交任务延期，催办只发给仍可填写的人。
6. 被评人接口查不到评价人和个人分数。即使项目已结束，客户确认前也不开放个人报告。

### 核对出处

上一轮 John 会议中，胡在 01:07–02:20 说明进度隐私，09:44–13:49 说明项目、选人、缺口和催办，17:15 讨论题本迭代。26:23–29:42 胡和 John 讨论泛微名单与上级关系。上述时间均属于上一轮录制。原型可检索“指定评价人”“豁免”“延长截止”相关页面及规则，题本达标参照的实际内容以 Excel 分组行为准。

旧工程核对位置为 `backend/app/assessment.py`、`assessment_workflow.py`、`schemas.py`、`auth.py`、`organization.py`、`delivery.py`、`results.py`。这些路径只用于追溯旧行为。后续换用原型源码时，按页面动作和数据契约对接。
