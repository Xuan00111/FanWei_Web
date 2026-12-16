# C 组答卷复核与计分接口

一期对接稿 v0.5　2026 年 12 月 16 日

[接口总览](../README.md) · [交卷与复核](#2-交卷与复核) · [计分与兼容](#3-计分与兼容) · [报告快照](#4-报告快照) · [核验结果](#6-核验结果)

**对外沿用项目、被评人、任务和作答轮次。** B 按原方式交卷，A 继续按任务和轮次投递待办，D 读取报告已有的 `score` 对象。C 在内部关联个人测评、提交版本、复核单和计算批次。其他组无需生成这些编号，也无需调用 C 内部的复核或计分函数。

第 1 节列出主线可调用的接口。文中标有“C 接入设计”的内容尚待实现。内部设计中的个人测评级路由、英文大写状态和批次快照不作为对外调用约定。

## 1. 对外接口清单

项目路径前缀为 `/api/projects/{project}`。下表列出六个 C 组入口，以及流程中由 B 负责的关卷入口。管理端使用现有登录会话，主线通过 `staff` 校验 `hr` 或 `admin`。前端使用 `request` 时从 `/projects/...` 起写，公共函数会补上 `/api`。

| 负责组 | 方法与相对路径 | 调用参数 | 成功响应 |
| --- | --- | --- | --- |
| C | `GET /anomalies` | 无请求体 | `200` 答卷数组。`id` 是任务编号，`disposition` 是有效状态 |
| C | `POST /anomalies/{task}/{decision}` | 决定放在路径中，现有页面不发请求体 | `200` `status`、`attempt`。此处 `status` 表示处置结果 |
| B | `POST /close` | 无请求体，项目须为 `active` | `200` `{"status":"closed"}`，同时撤回未完成的作答待办 |
| C | `POST /score` | 无请求体，项目须为 `closed` 且无已交待审卷 | `200` `{"calculated":3}`。数字为本次计分的被评人数 |
| C | `PUT /weights` | `{"weights":{"up":30,"self":25,"peer":20,"down":25}}` | `200` `weights`、`calculated`。已有成绩时同步重算 |
| C | `GET /scores` | 无请求体 | `200` [按被评人返回的数组](计分结果示例.json)，不加 `items` 分页外层 |
| C | `GET /answers.csv` | 无请求体 | `200 text/csv`，带 UTF-8 BOM，下载文件名为 `answers.csv` |

**调用顺序。** HR 通过 `GET /anomalies` 处理待审卷。需要重填的答卷应在回收期内退回，等重新提交和复核结束后再关卷。关卷后执行 `POST /score`，从 `GET /scores` 取 `subject_id` 交给报告生成入口。关卷接口只检查项目是否启动，不能把关卷成功当作所有答卷都已有效。已关卷时不能再重发。

## 2. 交卷与复核

### B 继续使用作答接口

作答人通过 `GET /api/tasks/{task}` 读取题本和当前状态，开始作答时调用 `POST /api/tasks/{task}/start`。草稿和正式交卷共用 `PUT /api/tasks/{task}/answers`。以下示例列出 A、B 分支都接受的请求字段，`revision` 取最近一次读取、开始作答或保存后返回的版本。

```http
PUT /api/tasks/task-01/answers
Content-Type: application/json

{"answers":{"q1":3,"q2":4,"q3":5},"submit":true,"revision":2,"attempt":1}
```

| 交接点 | 主线 | A、B 分支与 C 的处理 |
| --- | --- | --- |
| 请求 | `answers`、`submit`、`revision`。`submit` 默认为 `false` | 两个分支都接收 `attempt`，传入值与当前轮次不符时返回 `409`。重发后须带当前 `revision`。C 以服务端保存的任务和轮次为准 |
| 回执 | `status`、`revision` | 两个分支还返回 `task_id`、`attempt`、`submitted_at`、`answered_count`、`receipt_id`。C 不改变回执，也不要求 B 额外返回复核编号 |
| 计分依据 | `Task.project_id`、`subject_id`、`relation`、`answers`、`status`、`disposition` | 题本从项目锁定的 `bank_id` 读取。题号对应 `items[].id`。缺失键表示未答，题本允许时显式 `null` 表示无法评价，两者均不补零 |

`relation` 继续使用 `up`、`self`、`peer`、`down`。`Task.status` 记录作答进度，`Task.disposition` 记录有效性。`pending` 在两个字段里含义不同，必须一起读。

| `status` | `disposition` | B 的进度含义 | C 是否取样 |
| --- | --- | --- | --- |
| `pending` | `pending` | 本轮未交，可能在填写或等重填 | 否 |
| `submitted` | `pending` | 已交待审 | 否 |
| `submitted` | `valid` | 已交有效 | 当前分配生效且评价关系为 `approved` 时取样 |
| `submitted` | `excluded` | 已交无效 | 否 |

B 分支的 `submitted` 只统计当前轮已交，`ever_submitted` 另计当前分配下交过卷的名额，`refill` 为待重填，`under_review` 为已交待审。退回时 `submitted` 可以减少，`ever_submitted` 保持不变。C 不用这两个数字推算有效份数。

### HR 查询与处置

现有 `GET /anomalies` 返回有异常标记的已交卷，包含已经处置的记录。页面按 `disposition === "pending"` 判断是否显示处置按钮。下例为虚构数据，`subject` 是被评人显示名。

```json
[
  {
    "id": "task-01",
    "subject": "周明",
    "relation": "down",
    "flags": ["作答过快"],
    "disposition": "pending",
    "answers": {"q1": 3, "q2": 4, "q3": 5},
    "attempt": 1
  }
]
```

| `decision` | HR 操作 | 示例返回 | 任务变化 |
| --- | --- | --- | --- |
| `valid` | 确认有效 | `{"status":"valid","attempt":1}` | 保留已交状态 |
| `excluded` | 判无效 | `{"status":"excluded","attempt":1}` | 保留已交状态，排除计分 |
| `resend` | 退回重填 | `{"status":"pending","attempt":2}` | 归档原轮答案和标记，重开原任务，轮次加一 |

例如，HR 对示例卷调用 `POST /api/projects/demo-project/anomalies/task-01/resend`。主线要求任务属于该项目、已提交且有异常标记，被评人尚未计分。重发还要求项目处于 `active` 且未截止。条件不符返回 `409`。收到 `pending` 后重新读取列表和任务，不能把它解释为刚提交了一份新卷。

### C 接入设计　保留接口，调整判定

**每次退回后重交都要由 HR 人工复核。** 即使新卷没有异常，也要等 HR 确认有效后才能计分。仍有异常时，HR 可以再次退回。系统只标记，不自动退回。

| 情况 | 已核验的行为 | C 侧适配方案 |
| --- | --- | --- |
| 无异常的重交卷 | 三个后端版本均直接记为 `valid`。现有查询和处置都要求有 `flags` | C 在交卷事务中根据退回记录判定 `pending`，保留真实的 `flags: []`。原查询同时收录已交待审卷，原处置入口允许 HR 复核。待审统计、提醒、计分检查均以状态为准 |
| 同一人重交与换人 | B 换人、部分延期和重发都可能增加 `attempt`，换人也会复用任务编号 | C 按 `task_id + attempt` 区分轮次，结合 `AnswerArchive` 和 B 的 `previous_return(db, task, submitted=True)` 识别同一人的退回。查找不得跨越最近一次 `ReplacedAttempt`。不能只看 `attempt > 1` |
| 整卷重填 | 主线和 A 返回空卷。B 的任务详情在本轮无草稿时会读出归档答案 | 作答过快或重复分值时，C 在内部记为 `FULL_RETAKE`，多项异常时优先。保留归档，重新计时。任务详情需按该标记跳过旧答案回填，已有本轮草稿仍正常返回 |
| 仅主观题空白 | B 已提供 `record_return_scope(db, task, question_ids, comment)` 和原答案合并逻辑，主线未接通 | C 在内部记为 `SUBJECTIVE_ONLY`。同一事务内先归档并增加轮次，再由 C 依据题本选出待补填的文字题，连同非空退回说明传入该函数。由 B 合并原评分，C 只检查文字是否仍空白。HR 不选题，客户端不提交客观题改分 |

**现有标记有差异。** 主线和 A 使用“作答过快”“重复分值”“无法评价较多”。B 还可启用“开放题疑似无效”，其中包括空白和部分非空文字。C 保留原标记供核对，不能将“无法评价较多”直接当作选项一致，也不能把所有疑似无效文字都当作空白。必答文字题当前会在提交前被拦截。哪些题允许先交卷再补填、历史标记如何处理，留待评审。

**接入边界。** C 负责判定、查询、处置、取样和复核记录。B 的提交函数目前直接写有效性，任务详情也会自行回填旧答案。实施时由 C 提供判定和重填方式的读取逻辑，在这两处接入并与 B 联测。C 应在交卷事务提交前确定有效性，不能等 HR 打开列表后再改判。B 的页面仍读原来的 `items` 和 `answers`。

## 3. 计分与兼容

C 对外保留项目级 `POST /score`，内部可按 `project_id + subject_id` 定位个人测评，逐人建立计分记录。调用方不传个人测评编号、输入版本或批次号。`calculated` 是计算过的被评人数，`valid_count` 是某位被评人的有效答卷数，两者不能互换。

### 权重与计算

- 项目配置沿用 `rules.weights`。`up`、`self`、`peer`、`down` 分别表示上级、自评、平级和下属。调整时传齐四项百分数，每项为 0 至 100，合计为 100。创建项目时旧三组权重的兼容规则不适用于调整接口。
- `POST /score` 检查关卷状态和全项目已交待审数。条件不满足时返回 `409`。当前计算只取已批准关系下的有效提交，未交、待审、判无效的卷不参与。
- `PUT /weights` 在项目已有成绩时调用同一计算函数并返回重算人数。尚无成绩时 `calculated` 为 0。它没有复用 `POST /score` 的全部前置检查，不能把调权当作关卷或审批。旧报告保留生成时的快照。
- 主线按量表题计算。先按 `min_other_raters`、`group_min` 判断各他评组数据是否可用，再按可用组权重之和归一，得到题目加权分。各维度和总分由题目结果汇总。`other` 来自可用他评组均分，不含自评。文字题不计分。

**C 接入设计。** 保持权重保存、重算和返回结构不变。C 内部可保存规则版本、输入版本和批次，重算只更新当前成绩。主线的缺组归一算法用于复现当前结果，不代表已批准把缺失组的权重转给其他组。维度优先算法、缺组策略及匿名门槛须经评审并按版本区分。

### 答卷导出

`GET /answers.csv` 每行是一项答案，列顺序为“答卷编号、被评人、关系、题目、答案、有效状态”。前两列写任务编号和被评人编号。当前导出包含已交的待审卷和无效卷，不能用行数推算有效样本。该文件只供有权限的管理端使用，D 不从 CSV 生成报告。

## 4. 报告快照

管理端通过 `GET /api/projects/{project}/scores` 取得[计分结果数组](计分结果示例.json)，按 `subject_id` 选择被评人。`POST /api/projects/{project}/reports/{subject}` 由报告模块处理，成功返回 `201`。服务端从 `Score.result` 取分数并保存到 `Report.score`。D 从 `GET /api/reports/{report}` 的 `score` 字段读取[单人快照](报告快照示例.json)，无需调用新的批次查询。

| 字段 | 现有调用方式 |
| --- | --- |
| `subject_id`、`subject` | 项目分数数组的每一项都带这两个字段。报告详情在外层提供，`score` 内不重复放 |
| `overall`、`other_overall` | 四组加权综合分、他评均分。D 分栏显示。旧版只有他评的快照需保留原含义 |
| `weights`、`items` | 四组权重和按题号索引的加权分。九宫格会按总分、维度或题号取值 |
| `dimensions` | 保留按维度名称索引的对象。D 用 `Object.entries` 遍历，报告文字生成也按名称读取，不能直接替换为数组 |
| `dimensions[名称].self`、`other`、`weighted`、`groups` | 自评、他评、维度加权分和分组均分。D 以 `self - other` 显示差值，任一项为 `null` 时不计算差值 |
| `valid_count` | 当前被评人的有效卷总数，不等于某一道题或某一组的有效样本数 |

**样例核对。** 用演示账号完成最后一份答卷，前三道题分别填 3、4、5。`subject-one` 有 4 份有效卷。综合分为 `4.02`，他评均分为 `3.89`。`dimensions["协同沟通"]` 的 `self` 为 4，`other` 为 3.67，`weighted` 为 3.80。D 显示的差值为 +0.33。主线按维度名称取值，C 的内部维度编号不替换现有键。

**C 接入设计。** 在输出给列表、报告和文字生成之前执行匿名检查。样本不足的组返回 `null`。若可从 `other`、`weighted`、`items` 或总分反推受限原值，相关字段也应返回 `null`。保留字段和原有嵌套结构，不能补零。报告不接收原始答案、评价人标识、逐卷明细或复核理由。历史报告继续读原快照，不能在打开时用最新分数覆盖。

## 5. A 组平台与 C 组页面

| 交接点 | C 的处理 |
| --- | --- |
| 身份与权限 | 沿用登录会话、`staff` 和现有项目校验。服务端核对任务归属，不接收客户端指定的审核人。更细的项目授权随 A 的统一权限接入 |
| 作答待办 | 退回时沿用 `issue_tasks`，按 `task_id + attempt` 生成新邀请。`task_complete` 只办结对应轮次，旧回执不能关闭新邀请 |
| HR 复核提醒 | A 分支在有标记时发送 `anomaly_review`，带 `project_id`、`task_id`、`attempt` 和入口。C 接入时对无标记的重交待审卷也走同一提醒，沿用 `anomaly:{task}:{attempt}:{hr_id}` 去重，不另发第二份 |
| 重试 | A 分支的交卷与异常处置接收可选 `Idempotency-Key`。同一操作者对同一操作重试复用原键，下一轮决定换新键。主线未提供相同保证，超时后先刷新。`/score`、`/weights` 不依赖此请求头去重 |
| 失败响应 | 主线读取 `detail`。A 分支同时提供 `code`、`message`、`request_id`、`details`，保留 `detail`。C 沿用公共错误处理，不要求调用方解析另一套错误码 |

常见错误包括 `400` 答案不合法、`401` 未登录、`403` 权限不足、`404` 资源不存在、`409` 状态或版本冲突、`422` 请求参数校验失败。收到 `409` 时重新读取任务、项目和待审卷，不自动重放处置请求。

**旧页面的限制。** 原处置路径只传任务编号和决定，无法识别操作者打开的是哪一轮。A 的幂等键能防重复请求，不能代替轮次校验。C 拟让自己的复核页面随处置附带可选的 `attempt`。C 的服务端在项目锁内比对当前轮次和待审状态，过期请求返回 `409`。未携带轮次的旧请求仍有跨轮次误操作风险。此扩展尚未实现，其他组无需新增必填参数。

## 6. 核验结果

| 核对范围 | 结果 |
| --- | --- |
| [主线 25d99c7](https://github.com/Xuan00111/FanWei_Web/blob/25d99c72d00a8d65909698bc54604773371408fc/backend/app/results.py) · [计分页面](https://github.com/Xuan00111/FanWei_Web/blob/25d99c72d00a8d65909698bc54604773371408fc/frontend/src/scoring.js) | 用独立演示库核对退回、再次退回、关卷、计分、调权、报告快照和 CSV。分数数组按被评人编号核对，调权后已生成的报告保持原值 |
| [A 平台 9d27c6e](https://github.com/Xuan00111/FanWei_Web/blob/9d27c6e9868a9add957b1a3d5331e8745b83a3c3/docs/接口文档/A组平台/openapi-0.2.0.json) | 保留原有方法、路径与成功响应。重复退回使用同一幂等键只产生一轮，同键改决定返回 `409` |
| [B 测评 7d7c211](https://github.com/Xuan00111/FanWei_Web/blob/7d7c2115dfbdbc2a160a5448e526442411a92a18/backend/app/assessment.py) · [退回范围函数](https://github.com/Xuan00111/FanWei_Web/blob/7d7c2115dfbdbc2a160a5448e526442411a92a18/backend/app/assessment_workflow.py) | 同一人整卷退回后，任务详情预填了旧评分。4 个名额中退回 1 份时，`submitted=3`、`ever_submitted=4`、`refill=1` |
| [D 报告 c6eb649](https://github.com/Xuan00111/FanWei_Web/blob/c6eb6490961712474738aac0e599565fee6f6c10/frontend/src/reports.js) | 用单人快照、空值和历史格式单独核对报告页的计分展示函数。保留按名称索引的维度对象和旧版他评语义 |

各分支独立核验，尚未合并联调。主线、A 和 B 都能再次退回仍异常的答卷，但三者都将无异常重交卷直接判为有效。**重交必审尚待实现。** 接入验收还须覆盖整卷退回不预填、主观题补填保留原评分、无异常重交进入待审列表并提醒 HR、复核通过前不计分，以及旧轮次操作不影响新卷。

**第二轮需求评审保留项。** 同一任务是否限制退回次数、限制多少次，以及再次退回与判定无效是否有先后顺序，均待确认。示例中的轮次不代表次数上限。
