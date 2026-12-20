# Sendex 360 · C 组答卷复核与计分开发报告

2026-12-16　·　源码版本 `e86ced1`　·　基线 `25d99c7`

**本地端到端验证**　王佳首次只交了三道评分，HR 退回空白主观题。第二轮只补了 q4，系统从第一轮归档恢复原评分。新卷没有异常，仍等 HR 确认。关卷计分后，周明有 4 份有效答卷，综合分为 4.02，他评为 3.89。此例使用演示账号。

## 用例导航

从业务问题找到用例，查看函数数据流和对应测试。函数索引给出入口、数据处理、返回或写入结果及源码行号。页面回调用 action. 前缀，嵌套函数按所在函数区分。

|用例|操作|涉及的主要函数|
|---|---|---|
|[UC01](#uc01)|主观题空白，补填后再复核|`survey.save` → `task_detail` → `decide_review`|
|[UC02](#uc02)|用时过短或同分，整卷再填|`detect_flags` → `issue_tasks` → `reopen_task`|
|[UC03](#uc03)|首次交卷、草稿与重复提交|`survey` → `Operation.__init__` → `Operation.commit`|
|[UC04](#uc04)|延期、换人和补填权限|`task_detail` → `Correction.mode` → `validate_answers`|
|[UC05](#uc05)|待审队列、确认有效或排除|`scoring` → `scoring.save` → `progress_summary`|
|[UC06](#uc06)|过期页面与重复处置|`action` → `locked_project` → `Operation.commit`|
|[UC07](#uc07)|办结、提醒与投递失败|`assess_submission` → `_enqueue_once` → `deliver`|
|[UC08](#uc08)|催办、回收进度与关卷|`progress_summary` → `pending_reminder` → `check_readiness`|
|[UC09](#uc09)|建项目与设置复核规则|`Rules.legacy_weights` → `percent` → `fingerprint`|
|[UC10](#uc10)|异常检测边界|`validate_answers` → `review_settings` → `rework_mode`|
|[UC11](#uc11)|关卷计分与样本筛选|`action.process` → `sample_status` → `audit`|
|[UC12](#uc12)|匿名保护与维度加权|`calculated` → `average` → `scores`|
|[UC13](#uc13)|调权重算与读取批次|`weightForm` → `change_rules` → `historyTable`|
|[UC14](#uc14)|生成报告和追溯旧版本|`action.generate` → `locked_project` → `report_view`|
|[UC15](#uc15)|导出已交答卷|`current_user` → `safe_csv` → `export_answers`|
|[UC16](#uc16)|启动、权限与事务冲突|`lifespan` → `locked_project` → `conflict`|

## 本地交付范围

开发分支 codex/c-review-scoring-1216 基于 origin/main 的 25d99c7。源码以 e86ced1 为准。原本地 main、评审文档分支和客户环境均未改动。

对外以 C 组 v0.5 为准。接入 A 组 1949457 的回执和按轮次投递逻辑，以及 B 组 7d7c211 的换人边界、退回范围和归档查询。保留 D 组按名称索引的维度对象。没有合并 A、B、D 整条开发分支。

原 C 组 6 个 HTTP 入口继续使用。另增 GET 和 PUT /review-rules，以及 GET /score-runs?subject_id=…，只供管理端查改项目规则和核对批次。完整前缀为 /api/projects/{project}。

## 已验证的结果

后端 43 项、前端单元测试 10 项、Edge 浏览器测试 10 项通过。TypeScript 类型检查和 Vite 构建通过。后端原有 22 项，本次增加 21 项。浏览器原有 6 项，本次增加 4 项。下方列出新增的测试与辅助函数。

另用本地 FastAPI、临时 SQLite 和 Edge 实测。手机提交 3、4、5 分，指定主观题 q4 留空。HR 退回，手机仅显示 q4，补填后 HR 看到原分数和新文字，确认后关卷计分。4 份有效答卷对应综合分 4.02、他评 3.89。报告读取结果相同。

计分时在两次读取之间改轮次，验证整笔回滚。模板生成期间另发调权请求，验证旧批次无法写入新报告。这些测试不等于 PostgreSQL 并发压测。

只用了合成数据、本地 OA 模拟及报告模板。尚未连接客户泛微、外部文字服务或生产库。测试环境为 Python 3.13.7、Node 24.14.1。FastAPI 测试客户端对 httpx 给出了弃用提示，未导致失败。

## 数据与接口兼容

沿用 Task.status 表示进度，Task.disposition 表示有效性。每次正式提交用 task_id 和 attempt 定位，revision 保护保存操作。SubmissionReview 保留本轮证据、规则快照、处理人和理由。退回时旧答案写 AnswerArchive，当前任务只保留新一轮。

首次处置兼容无请求体的旧调用。第 2 轮起，必须在查询参数或 JSON 中携带所见 attempt，缺失或过期返回 409。两处同时提供但不一致返回 422。相同幂等键与参数重放原回执，改参数须换键。重填保存需携带 revision。

HR 页面要求退回与判无效时填写理由。为了兼容原有调用，服务端允许旧请求省略理由。退回时的说明只留在复核记录，补填页使用固定指引。处理方式和题号由服务端决定。

项目沿用 group_min 和 min_other_raters。无数据组不补零，其余可用组按权重和归一。有数据但未达门槛时，隐藏受限组、受影响的题目加权分、相关维度的加权及他评，以及全卷两种汇总。自评和无关维度仍可展示。文字题不计分。

同一项目下，同一被评人的相同计分输入复用 ScoreRun。Score 保存当前投影，Report.score 保存生成时的分数，score_report_sources 保存报告和批次的关联。未对 D 增加 source_snapshot_id 字段。升级前没有批次的成绩沿用原值，需显式重算才能追溯。

## 迁移与合并注意事项

沿用 Base.metadata.create_all，新建 submission_reviews、scoring_rule_changes、score_runs、score_report_sources、operation_receipts、assessment_return_scopes、assessment_replaced_attempts 七张表。已有表不增列。若环境已有 A 或 B 的同名表，需先核对结构，create_all 不会改写旧表。

首次发布前备份，并先在预演库跑原有答卷、已发报告和重交样例。不追造历史复核依据。老卷没有独立复核单时沿用任务已有的 disposition。旧报告打开时仍读 Report.score。

合并 A 时保留 delivery.py 的最新报告授权逻辑，并让 task_complete 触发一次复核提醒。与 B 合并时只保留一份 ReturnScope、ReplacedAttempt 和 previous_return，整卷不得回填旧答案。与 D 合并时保留生成前后两次来源校验及报告授权逻辑。

权限沿用主线 staff 和资源归属校验，尚未新增按项目分配 HR 的权限。第二轮仍需决定哪些文字题须检测、退回次数和排除顺序、缺组计分及匿名门槛。当前仅显式选中的文字题触发空白复核，无预设退回上限。

## 本地提交

e26f469　拆分六个入口，保存开发计划和兼容性测试。

1f3b6ba　逐轮复核、退回与补填。

aedaedd　计分、匿名、批次与报告来源。

ca0e62e　同步 A 的回执、通知与身份核对。

e86ced1　接入管理页面、作答页与浏览器测试。

## 函数级数据流图

箭头按数据去向和业务顺序绘制，包含函数返回、不同请求之间的存储与读取以及后台投递。相邻节点不一定是直接调用。图中展示选定分支，同名函数再次出现表示返回上层、重复操作或重新核验。

<a id="uc01"></a>
### UC01　主观题空白，补填后再复核

3、4、5 分保留，补填页只出现 q4。补齐后 flags 为空，HR 确认前仍不能计分。

```mermaid
flowchart TD
    n0["survey.save"]
    n1["record_answers"]
    n0 -->|"首交 q1 至 q3，留空 q4"| n1
    n2["assess_submission"]
    n1 -->|"正式提交"| n2
    n3["detect_flags"]
    n2 -->|"检测本轮"| n3
    n4["anomalies"]
    n3 -->|"仅主观题空白"| n4
    n5["action.decide"]
    n4 -->|"取第 1 轮待审卷"| n5
    n6["review_anomaly"]
    n5 -->|"退回理由和轮次"| n6
    n7["decide_review"]
    n6 -->|"项目锁内"| n7
    n8["reopen_task"]
    n7 -->|"仍可处置"| n8
    n9["record_return_scope"]
    n8 -->|"旧卷归档，第 2 轮"| n9
    n10["task_detail"]
    n9 -->|"绑定原轮次与 q4"| n10
    n11["correction_for"]
    n10 -->|"重新打开原任务"| n11
    n12["Correction.form"]
    n11 -->|"确定补填范围"| n12
    n13["survey.save"]
    n12 -->|"只下发 q4"| n13
    n14["record_answers"]
    n13 -->|"只上传新文字"| n14
    n15["Correction.merge"]
    n14 -->|"第 2 轮"| n15
    n16["validate_answers"]
    n15 -->|"归档评分加新文字"| n16
    n17["assess_submission"]
    n16 -->|"核对合并结果"| n17
    n18["review_anomaly"]
    n17 -->|"无异常仍 pending"| n18
    n19["decide_review"]
    n18 -->|"HR 确认有效"| n19
    n19 --> done(["当前轮 valid"])
```

**对应测试**　[test_text_only_preserves_ratings_and_other_text_even_on_draft_and_retry](<../../backend/tests/test_c_review.py#L115>)、[主观题退回只传轮次和理由](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L43>)、[无标记的重交卷进入待审，操作绑定轮次且不能再次退回](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L29>)

<a id="uc02"></a>
### UC02　用时过短或同分，整卷再填

多项异常只生成一条复核单。整卷重开不预填旧答案，本轮草稿可恢复。若仍异常，HR 可再次退回。

```mermaid
flowchart TD
    n0["detect_flags"]
    n1["assess_submission"]
    n0 -->|"同时命中多个原因"| n1
    n2["action.decide"]
    n1 -->|"第 1 轮 pending"| n2
    n3["review_anomaly"]
    n2 -->|"resend 加所见轮次"| n3
    n4["decide_review"]
    n3 -->|"核对请求"| n4
    n5["reopen_task"]
    n4 -->|"验证状态"| n5
    n6["rework_mode"]
    n5 -->|"检查回收期"| n6
    n7["issue_tasks"]
    n6 -->|"FULL_RETAKE"| n7
    n8["task_detail"]
    n7 -->|"第 2 轮新邀请"| n8
    n9["Correction.form"]
    n8 -->|"读取新轮次"| n9
    n10["start_task"]
    n9 -->|"首次为空，已有草稿则恢复"| n10
    n11["record_answers"]
    n10 -->|"本轮重新计时"| n11
    n12["assess_submission"]
    n11 -->|"重新交整卷"| n12
    n13["decide_review"]
    n12 -->|"仍有异常，待人工决定"| n13
    n14["reopen_task"]
    n13 -->|"HR 再次退回"| n14
    n14 --> done(["第 3 轮"])
```

**对应测试**　[test_thresholds_and_combined_flags](<../../backend/tests/test_c_review.py#L20>)、[test_repeated_return_clean_resubmission_and_stale_hr](<../../backend/tests/test_c_review.py#L63>)、[test_failed_reopen_rolls_back_and_closed_project_can_only_adjudicate](<../../backend/tests/test_c_review.py#L188>)

<a id="uc03"></a>
### UC03　首次交卷、草稿与重复提交

暂存不建复核单。首次正式提交无异常时直接有效，同键重试返回原回执，不重复发办结。

```mermaid
flowchart TD
    n0["survey"]
    n1["step"]
    n0 -->|"读取任务"| n1
    n2["action.step"]
    n1 -->|"显示移动题序"| n2
    n3["survey.input"]
    n2 -->|"切换到下一题"| n3
    n4["survey.save"]
    n3 -->|"编辑后排队暂存"| n4
    n5["operationKey"]
    n4 -->|"草稿或提交"| n5
    n6["request"]
    n5 -->|"正式提交才生成键"| n6
    n7["record_answers"]
    n6 -->|"PUT answers"| n7
    n8["Operation.__init__"]
    n7 -->|"锁定本轮"| n8
    n9["Correction.merge"]
    n8 -->|"优先查回执"| n9
    n10["validate_answers"]
    n9 -->|"首交原样传递"| n10
    n11["assess_submission"]
    n10 -->|"检查题号和必答"| n11
    n12["detect_flags"]
    n11 -->|"仅正式提交时调用"| n12
    n13["enqueue"]
    n12 -->|"无标记则 valid"| n13
    n14["answer_result"]
    n13 -->|"本轮办结"| n14
    n15["Operation.commit"]
    n14 -->|"生成回执"| n15
    n15 --> done(["同事务提交"])
```

**对应测试**　[test_submission_receipt_and_queued_notice_are_attempt_scoped](<../../backend/tests/test_c_review.py#L241>)、[test_six_staff_routes_and_report_handoff](<../../backend/tests/test_c_contracts.py#L44>)

<a id="uc04"></a>
### UC04　延期、换人和补填权限

延期跨轮保留同一人退回范围。换人截断旧归档。补填夹带客观题返回 400，缺失范围返回 409。

```mermaid
flowchart TD
    n0["task_detail"]
    n1["own_task"]
    n0 -->|"打开当前任务"| n1
    n2["check_window"]
    n1 -->|"确认评价人"| n2
    n3["correction_for"]
    n2 -->|"检查时间窗"| n3
    n4["previous_return"]
    n3 -->|"查找本轮依据"| n4
    n5["Correction.mode"]
    n4 -->|"上次换人之后的归档"| n5
    n6["Correction.form"]
    n5 -->|"归档和范围决定方式"| n6
    n7["record_answers"]
    n6 -->|"按范围发题"| n7
    n8["Correction.merge"]
    n7 -->|"再次校验当前人"| n8
    n9["validate_answers"]
    n8 -->|"检查客户端题号"| n9
    n9 --> done(["只允许合法完整答案"])
```

**对应测试**　[test_replacement_and_extension_do_not_import_someone_elses_answers](<../../backend/tests/test_c_review.py#L166>)、[test_missing_scope_cannot_unlock_scores](<../../backend/tests/test_c_review.py#L145>)、[test_required_text_only_bypasses_validation_when_selected](<../../backend/tests/test_c_review.py#L155>)

<a id="uc05"></a>
### UC05　待审队列、确认有效或排除

HR 可以查询本轮依据。没有异常的重交卷仍可判有效或无效，不提供无依据退回。已提交和有效数量分别统计。

```mermaid
flowchart TD
    n0["scoring"]
    n1["anomalies"]
    n0 -->|"读取项目与队列"| n1
    n2["rework_mode"]
    n1 -->|"按本轮关联复核"| n2
    n3["priority"]
    n2 -->|"显示可用的退回方式"| n3
    n4["reviewRow"]
    n3 -->|"深链命中的待审卷置顶"| n4
    n5["action.decide"]
    n4 -->|"转义答案并显示证据"| n5
    n6["scoring.save"]
    n5 -->|"valid 或 excluded"| n6
    n7["review_anomaly"]
    n6 -->|"附轮次和键"| n7
    n8["decide_review"]
    n7 -->|"请求核验"| n8
    n9["decision_result"]
    n8 -->|"同步任务与复核单"| n9
    n10["audit"]
    n9 -->|"返回本轮结论"| n10
    n11["Operation.commit"]
    n10 -->|"记录操作"| n11
    n12["progress_summary"]
    n11 -->|"提交"| n12
    n12 --> done(["重新统计有效与待审"])
```

**对应测试**　[test_repeated_return_clean_resubmission_and_stale_hr](<../../backend/tests/test_c_review.py#L63>)、[test_text_only_preserves_ratings_and_other_text_even_on_draft_and_retry](<../../backend/tests/test_c_review.py#L115>)、[无标记的重交卷进入待审，操作绑定轮次且不能再次退回](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L29>)

<a id="uc06"></a>
### UC06　过期页面与重复处置

第 2 轮用新键提交 attempt=1，三种决定都返回 409。第 2 轮起不传轮次也拒绝。原键原参数重试只读回执。

```mermaid
flowchart TD
    n0["action"]
    n1["action.decide"]
    n0 -->|"按钮执行时禁用"| n1
    n2["operationKey"]
    n1 -->|"捕获列表所见的 attempt"| n2
    n3["scoring.save"]
    n2 -->|"生成操作键"| n3
    n4["request"]
    n3 -->|"同次重试沿用"| n4
    n5["review_anomaly"]
    n4 -->|"发送 Idempotency-Key"| n5
    n6["locked_project"]
    n5 -->|"查询与请求体轮次一致"| n6
    n7["Operation.__init__"]
    n6 -->|"锁定项目"| n7
    n8["digest"]
    n7 -->|"查询历史"| n8
    n9["decide_review"]
    n8 -->|"匹配操作指纹"| n9
    n10["decision_result"]
    n9 -->|"未命中回执才校验轮次"| n10
    n11["Operation.commit"]
    n10 -->|"通过才生成回执"| n11
    n11 --> done(["同键仅一份"])
```

**对应测试**　[test_old_query_and_missing_attempt_cannot_decide_second_round](<../../backend/tests/test_c_review.py#L222>)、[test_repeated_return_clean_resubmission_and_stale_hr](<../../backend/tests/test_c_review.py#L63>)

<a id="uc07"></a>
### UC07　办结、提醒与投递失败

先写 disposition，再排队 task_complete。每位在职 HR 每轮最多一条提醒，已处置和过期提醒跳过。投递故障不撤销退回。

```mermaid
flowchart TD
    n0["assess_submission"]
    n1["enqueue"]
    n0 -->|"确定 pending"| n1
    n2["_enqueue_once"]
    n1 -->|"首次办结"| n2
    n3["review_pending"]
    n2 -->|"按键落库"| n3
    n4["link_to"]
    n3 -->|"已交且待审"| n4
    n5["_enqueue_once"]
    n4 -->|"生成复核入口"| n5
    n6["Operation.commit"]
    n5 -->|"按轮次和 HR 排队"| n6
    n7["scheduler"]
    n6 -->|"答卷与待办一起提交"| n7
    n8["cycle_once"]
    n7 -->|"后台轮询"| n8
    n9["current_payload"]
    n8 -->|"认领消息"| n9
    n10["deliver"]
    n9 -->|"重查账号、范围、轮次、状态"| n10
    n10 --> done(["仅发送四个定位字段"])
```

**对应测试**　[test_submission_receipt_and_queued_notice_are_attempt_scoped](<../../backend/tests/test_c_review.py#L241>)、[test_delivery_failure_preserves_review_and_task](<../../backend/tests/test_c_review.py#L264>)

<a id="uc08"></a>
### UC08　催办、回收进度与关卷

同一名额退回后曾交数不减。催办只保留当前任务，关卷撤回已发未交邀请。即使关卷成功，待审仍阻止计分。

```mermaid
flowchart TD
    n0["progress_summary"]
    n1["previous_return"]
    n0 -->|"分别统计已交与待重填"| n1
    n2["queue_answer_reminders"]
    n1 -->|"只看当前分配"| n2
    n3["current_payload"]
    n2 -->|"记录收件人和任务轮次"| n3
    n4["pending_reminder"]
    n3 -->|"投递前复查"| n4
    n5["action.process"]
    n4 -->|"过滤过期催办"| n5
    n6["close_collection"]
    n5 -->|"HR 选择关卷"| n6
    n7["cancel_pending_tasks"]
    n6 -->|"active 改 closed"| n7
    n8["check_readiness"]
    n7 -->|"按轮次撤销未交邀请"| n8
    n8 --> done(["另查待审"])
```

**对应测试**　[test_old_query_and_missing_attempt_cannot_decide_second_round](<../../backend/tests/test_c_review.py#L222>)、[test_failed_reopen_rolls_back_and_closed_project_can_only_adjudicate](<../../backend/tests/test_c_review.py#L188>)

<a id="uc09"></a>
### UC09　建项目与设置复核规则

草稿可改，发布后锁定。主观题按题号显式启用。整卷秒数与每题秒数二选一，后者填写后优先。

```mermaid
flowchart TD
    n0["Rules.legacy_weights"]
    n1["Rules.positive_values"]
    n0 -->|"建项目兼容旧权重"| n1
    n2["create_project"]
    n1 -->|"人数门槛"| n2
    n3["check_review_items"]
    n2 -->|"题本绑定"| n3
    n4["get_review_rules"]
    n3 -->|"验证题号"| n4
    n5["review_config"]
    n4 -->|"读取草稿"| n5
    n6["reviewForm"]
    n5 -->|"配置与版本"| n6
    n7["percent"]
    n6 -->|"显示题本文字项"| n7
    n8["action.saveReviewRules"]
    n7 -->|"换算显示比例"| n8
    n9["rulePayload"]
    n8 -->|"提交表单"| n9
    n10["update_review_rules"]
    n9 -->|"比例换回小数"| n10
    n11["change_rules"]
    n10 -->|"检查 expected_version"| n11
    n12["review_settings"]
    n11 -->|"写项目和变更记录"| n12
    n13["fingerprint"]
    n12 -->|"下次交卷读取参数"| n13
    n13 --> done(["冻结规则版本"])
```

**对应测试**　[test_draft_rules_reject_invalid_scope_stale_writes_and_cross_project_actions](<../../backend/tests/test_c_review.py#L202>)、[草稿规则按题号保存，换算百分数并携带版本](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L50>)、[test_required_text_only_bypasses_validation_when_selected](<../../backend/tests/test_c_review.py#L155>)

<a id="uc10"></a>
### UC10　异常检测边界

测试设 85 道评分题、每题 3 秒、同分比例 95%。254 秒命中，255 秒不命中。81 题同分命中，80 题不命中。仅作测试。

```mermaid
flowchart TD
    n0["validate_answers"]
    n1["assess_submission"]
    n0 -->|"必答校验"| n1
    n2["review_settings"]
    n1 -->|"从本轮起止时间算秒数"| n2
    n3["detect_flags"]
    n2 -->|"提取生效参数"| n3
    n4["rework_mode"]
    n3 -->|"汇总原因和空白题号"| n4
    n4 --> done(["单一空白才补填"])
```

**对应测试**　[test_thresholds_and_combined_flags](<../../backend/tests/test_c_review.py#L20>)、[test_na_is_not_a_rating](<../../backend/tests/test_c_review.py#L37>)、[test_required_text_only_bypasses_validation_when_selected](<../../backend/tests/test_c_review.py#L155>)

<a id="uc11"></a>
### UC11　关卷计分与样本筛选

只取获批关系的当前有效卷。没有样本不凑数。相同输入复用批次，保存前发现输入改变则整笔回滚。

```mermaid
flowchart TD
    n0["action.process"]
    n1["calculate"]
    n0 -->|"POST score"| n1
    n2["refresh_scores"]
    n1 -->|"锁项目"| n2
    n3["check_readiness"]
    n2 -->|"启动计算"| n3
    n4["load_inputs"]
    n3 -->|"关卷且无待审"| n4
    n5["sample_status"]
    n4 -->|"按人读取当前任务"| n5
    n6["fingerprint"]
    n5 -->|"纳入或排除"| n6
    n7["score_items"]
    n6 -->|"计算输入版本"| n7
    n8["refresh_scores"]
    n7 -->|"新输入才计算"| n8
    n9["load_inputs"]
    n8 -->|"写 ScoreRun 与 Score"| n9
    n10["audit"]
    n9 -->|"再次核对版本"| n10
    n10 --> done(["核对通过才提交"])
```

**对应测试**　[test_reuse_and_report_source_survive_reweighting](<../../backend/tests/test_c_scoring.py#L57>)、[test_excluded_unapproved_and_stale_results](<../../backend/tests/test_c_scoring.py#L80>)、[test_changed_input_during_scoring_rolls_back](<../../backend/tests/test_c_scoring.py#L115>)

<a id="uc12"></a>
### UC12　匿名保护与维度加权

八份样例的维度加权分为 3.45，他评 3.33，自评分 4。改变受限组某个分值后，对外结果保持相同。

```mermaid
flowchart TD
    n0["calculated"]
    n1["scoring_settings"]
    n0 -->|"兼容纯函数示例"| n1
    n2["score_items"]
    n1 -->|"规范权重和门槛"| n2
    n3["item_result"]
    n2 -->|"按题汇集有效评分"| n3
    n4["average"]
    n3 -->|"区分缺组和被保护组"| n4
    n5["rounded"]
    n4 -->|"跳过空值"| n5
    n6["score_items"]
    n5 -->|"两位小数"| n6
    n7["current_scores"]
    n6 -->|"隐藏相关维度与全卷派生值"| n7
    n8["scores"]
    n7 -->|"正式计算落库后读取"| n8
    n8 --> done(["只返回可展示字段与被评人"])
```

**对应测试**　[test_eight_raters_reference_dimension](<../../backend/tests/test_c_scoring.py#L23>)、[test_privacy_applies_per_item_and_to_dependent_aggregates](<../../backend/tests/test_c_scoring.py#L33>)、[test_anonymous_values_reach_list_report_and_template_only](<../../backend/tests/test_c_scoring.py#L97>)

<a id="uc13"></a>
### UC13　调权重算与读取批次

权重合计须为 100%。已有成绩触发同一计算函数。旧批次保留，新输入另存，已生成报告的分数不变。

```mermaid
flowchart TD
    n0["weightForm"]
    n1["weights.input"]
    n0 -->|"展示四组权重"| n1
    n2["readWeights"]
    n1 -->|"响应编辑"| n2
    n3["action.saveWeights"]
    n2 -->|"读数并合计"| n3
    n4["ScoreWeights.check_weights"]
    n3 -->|"确认重算"| n4
    n5["update_weights"]
    n4 -->|"服务端复核"| n5
    n6["change_rules"]
    n5 -->|"锁项目"| n6
    n7["refresh_scores"]
    n6 -->|"保存前后值"| n7
    n8["action.history"]
    n7 -->|"存在成绩才重算"| n8
    n9["score_runs"]
    n8 -->|"按被评人查询"| n9
    n10["run_history"]
    n9 -->|"核对权限"| n10
    n11["historyTable"]
    n10 -->|"比较当前输入"| n11
    n11 --> done(["展示历史与样本数"])
```

**对应测试**　[test_reuse_and_report_source_survive_reweighting](<../../backend/tests/test_c_scoring.py#L57>)、[test_reweighting_cannot_skip_review_or_persist_on_failure](<../../backend/tests/test_c_scoring.py#L144>)、[显示空值与批次，保存前提示四组权重合计](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L62>)

<a id="uc14"></a>
### UC14　生成报告和追溯旧版本

生成时保存匿名快照和内部来源。写作期间输入变了就返回 409。打开旧报告只读原快照，不调用计分算法。

```mermaid
flowchart TD
    n0["action.generate"]
    n1["generate_report"]
    n0 -->|"选择被评人"| n1
    n2["get_report_snapshot"]
    n1 -->|"服务端开始生成"| n2
    n3["current_scores"]
    n2 -->|"第一次查当前批次"| n3
    n4["write_report"]
    n3 -->|"比对输入与成绩"| n4
    n5["locked_project"]
    n4 -->|"只读匿名结果"| n5
    n6["get_report_snapshot"]
    n5 -->|"重新进入事务"| n6
    n7["generate_report"]
    n6 -->|"再次核验内容和批次"| n7
    n8["reports"]
    n7 -->|"保存 Report 和 ReportSource"| n8
    n9["report_detail"]
    n8 -->|"页面跳转"| n9
    n10["report_view"]
    n9 -->|"核验报告可读性"| n10
    n10 --> done(["返回原版本 score"])
```

**对应测试**　[test_reuse_and_report_source_survive_reweighting](<../../backend/tests/test_c_scoring.py#L57>)、[test_report_rechecks_source_after_text_generation](<../../backend/tests/test_c_scoring.py#L131>)、[test_anonymous_values_reach_list_report_and_template_only](<../../backend/tests/test_c_scoring.py#L97>)

<a id="uc15"></a>
### UC15　导出已交答卷

仅管理端。按题导出已交答卷，含待审和无效卷。每人有效卷数以成绩 valid_count 为准。

```mermaid
flowchart TD
    n0["current_user"]
    n1["staff"]
    n0 -->|"登录会话"| n1
    n2["export_answers"]
    n1 -->|"HR 或管理员"| n2
    n3["safe_csv"]
    n2 -->|"按项目筛选 submitted"| n3
    n4["audit"]
    n3 -->|"逐格处理特殊前缀"| n4
    n5["export_answers"]
    n4 -->|"记录导出"| n5
    n5 --> done(["返回带 BOM 的 CSV"])
```

**对应测试**　[test_six_staff_routes_and_report_handoff](<../../backend/tests/test_c_contracts.py#L44>)

<a id="uc16"></a>
### UC16　启动、权限与事务冲突

应用按主线方式在启动时补表。管理接口使用主线角色校验，跨项目任务返回 404。并发写入冲突返回 409。

```mermaid
flowchart TD
    n0["lifespan"]
    n1["request"]
    n0 -->|"注册表并启动调度"| n1
    n2["current_user"]
    n1 -->|"浏览器携带会话"| n2
    n3["staff"]
    n2 -->|"校验会话和来源"| n3
    n4["locked_project"]
    n3 -->|"管理权限"| n4
    n5["get_or_404"]
    n4 -->|"锁定主管项目"| n5
    n6["decide_review"]
    n5 -->|"加载任务"| n6
    n7["Operation.commit"]
    n6 -->|"核对归属和状态"| n7
    n8["conflict"]
    n7 -->|"尝试提交"| n8
    n8 --> done(["仅在并发写入冲突时触发"])
```

**对应测试**　[test_six_staff_routes_and_report_handoff](<../../backend/tests/test_c_contracts.py#L44>)、[test_draft_rules_reject_invalid_scope_stale_writes_and_cross_project_actions](<../../backend/tests/test_c_review.py#L202>)、[test_failed_reopen_rolls_back_and_closed_project_can_only_adjudicate](<../../backend/tests/test_c_review.py#L188>)

## 函数与页面事件索引

收录本轮业务实现、拆分迁移、复用的关键依赖和页面事件，共 105 项。普通遍历回调随所在函数说明。数据库模型与入参类型见后面的表。本节用例编号指向上方同名数据流。

### `backend/app/review.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`Correction.mode` L51](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L51>)|本轮匹配到的归档与范围|没有归档返回空值，有范围为 SUBJECTIVE_ONLY，其余归档为 FULL_RETAKE。|UC04|
|[`Correction.form` L56](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L56>)|题本、本轮草稿|整卷只读本轮草稿。补填时仅下发范围内的文字题及其草稿。|UC01、UC02、UC04|
|[`Correction.merge` L63](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L63>)|本次提交的键值、归档原文|补填出现范围外键就返回 400。锁定内容取自原归档，再合并新文字，生成完整答案。|UC01、UC03、UC04|
|[`correction_for` L73](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L73>)|会话、任务、题本|找同一人最近一次退回，核对归档、评价人、方式与题号。缺失或矛盾时阻止继续。|UC01、UC04|
|[`detect_flags` L101](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L101>)|题本、答案、秒数、规则、方式|检查用时、同分比例、缺评比例及指定文字题空白，返回全部标记和证据。只补文字时跳过整卷检测。|UC01、UC02、UC03、UC10|
|[`assess_submission` L123](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L123>)|项目、已交任务、题本、退回上下文|按任务与轮次查重，冻结规则和证据，写 SubmissionReview 并同步 Task。首次无标记自动有效，重交一律待审。|UC01、UC02、UC03、UC07、UC10|
|[`rework_mode` L140](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L140>)|本轮异常标记|无异常不提供退回，只有主观题空白才补文字，其余有标记情况整卷重填。|UC02、UC05、UC10|
|[`reopen_task` L146](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L146>)|项目、待审任务、复核单|检查回收期和异常依据，归档旧卷、标记 returned，清空答案与计时，轮次加一。需要时记补填范围，再排队发卷。|UC01、UC02|
|[`decision_result` L164](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L164>)|已处理的复核单|退回返回 pending 和下一轮次，其他决定返回本轮结论和原轮次。|UC05、UC06|
|[`decide_review` L170](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/review.py#L170>)|项目、任务、操作者、决定、轮次和说明|校验归属、关系、轮次、待审状态及未计分条件。记录处理人和理由，执行有效、无效或退回。旧库待审卷首次处置时补建记录。|UC01、UC02、UC05、UC06、UC16|

### `backend/app/score_rules.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`fingerprint` L32](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_rules.py#L32>)|可序列化的规则或计分输入|按键排序后对 UTF-8 JSON 求 SHA-256，用于比较内容版本。|UC09、UC11|
|[`review_settings` L37](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_rules.py#L37>)|项目规则字典|按 ReviewRules 提取检测字段并补齐默认值，排除无关配置。|UC09、UC10|
|[`check_review_items` L41](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_rules.py#L41>)|所选题本和空白检测题号|只允许不重复的文字题号。未知、重复或量表题号返回 422。|UC09|
|[`review_config` L47](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_rules.py#L47>)|项目、锁定题本|返回复核参数、内容版本、草稿可编辑性及可供选择的文字题。|UC09|
|[`change_rules` L55](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_rules.py#L55>)|操作者、项目、变更类型、前后值|内容相同不写变更记录。不同则合并 Project.rules 并追加 RuleChange，事务由调用者提交。|UC09、UC13|

### `backend/app/score_calculator.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`rounded` L12](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L12>)|数值、保留位数|使用十进制 ROUND_HALF_UP 取舍，默认两位。|UC12|
|[`average` L16](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L16>)|含空值的数列|跳过 None，求均值后取舍。全部缺失返回 None。|UC12|
|[`scoring_settings` L21](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L21>)|项目权重与匿名门槛|规范四组权重、每组及他评总门槛，声明缺组归一和派生值隐藏策略。历史三组配置重算使用默认四组。|UC12|
|[`item_result` L31](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L31>)|一道量表题的分组评分、计分规则|检查实际样本，求各组均分和他评。无样本组不占权重，有样本但受保护时隐藏有关派生值。返回题目结果及受限组。|UC12|
|[`score_items` L48](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L48>)|题本、有效任务、规范化计分规则|只汇总整数评分。按题、维度和全卷形成匿名结果及受限题目表，不输出逐卷明细。|UC11、UC12|
|[`calculated` L85](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_calculator.py#L85>)|题本、任务、原始配置|保留主线纯函数调用方式，规范规则再调用 score_items，只返回成绩。批次保存直接调用 score_items。|UC12|

### `backend/app/score_runs.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`sample_status` L49](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L49>)|当前任务和同轮复核记录|区分未交、待审、有效、无效和记录冲突。没有独立复核单的旧卷沿用 Task.disposition。|UC11|
|[`load_inputs` L60](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L60>)|项目、可选被评人|只查获批关系的当前任务，按人筛选有效卷，生成样本依据与输入版本。评价人和答案参与摘要计算，不写进批次样本表。|UC11|
|[`check_readiness` L91](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L91>)|项目及各任务状态|未关卷或有已交待审卷时返回 409，阻止计分或生成报告。|UC08、UC11|
|[`refresh_scores` L100](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L100>)|锁内项目、操作者|逐人复用相同输入的批次或计算新批次，更新 Score，移除失效当前成绩，保留历史。刷新后再比输入，变化则整笔回滚。|UC11、UC13|
|[`current_scores` L137](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L137>)|项目或指定被评人|按当前输入和成绩内容匹配 ScoreRun，剔除过期结果。未建立过批次的旧成绩保留原结果，来源为空。|UC12、UC14|
|[`get_report_snapshot` L160](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L160>)|项目号、被评人号|检查成绩和出报告条件，返回允许展示的分数与内部批次号。存在过期成绩时返回 409。|UC14|
|[`run_history` L170](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/score_runs.py#L170>)|项目、被评人|核对成员归属，按时间列出批次、版本、权重、纳入排除统计和受保护题数，不传评价人或原答卷。|UC13|

### `backend/app/scoring.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`get_review_rules` L25](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L25>)|GET /review-rules|校验管理身份和项目，返回本项目的复核配置。|UC09|
|[`update_review_rules` L30](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L30>)|PUT /review-rules、expected_version、完整配置|核对草稿与旧版本、题号和参数，保存规则与审计，返回新配置。冲突返回 409。|UC09|
|[`anomalies` L45](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L45>)|GET /anomalies|按任务和当前轮关联复核单，列出带标记、已交待审或退回后重交的当前卷，含 HR 需要的答案和证据。|UC01、UC05|
|[`review_anomaly` L59](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L59>)|POST /anomalies/{task}/{decision}、轮次、理由、可选幂等键|锁项目，合并查询与请求体轮次，核查指纹。重试读回执，首次处理落审计和回执。|UC01、UC02、UC05、UC06|
|[`calculate` L79](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L79>)|POST /score|项目锁内调用正式计分，审计并提交，返回 calculated 被评人数。|UC11|
|[`update_weights` L88](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L88>)|PUT /weights、四组百分比|检查四组参数，保存改动。有既有成绩才重算，失败连同权重一起回滚。|UC13|
|[`scores` L102](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L102>)|GET /scores|为可用的成绩附上被评人编号和姓名，按编号排序，返回原有数组结构。|UC12|
|[`score_runs` L109](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L109>)|GET /score-runs、subject_id|按项目与被评人核对归属，沿用主线 staff 权限，向 HR 或管理员返回历史批次摘要。|UC13|
|[`safe_csv` L113](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L113>)|单元格的值|转文本，若首个非空白字符为 =、+、-、@，加单引号防止按公式解读。|UC15|
|[`export_answers` L118](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/scoring.py#L118>)|GET /answers.csv|只取本项目当前已交答卷，每项答案一行。空值留空，记录审计，返回带 UTF-8 BOM 的六列文件。|UC15|

### `backend/app/assessment.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`create_project` L113](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L113>)|项目配置、题本、参评人|创建前检验空白检测题号，使用主线的建项目、建成员和保存题本版本流程。|UC09|
|[`progress_summary` L329](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L329>)|个人参评记录、当前任务|统计已发、已交、作答中、曾交、待重填、已交待审与有效数。退回后当前已交数可下降。|UC05、UC08|
|[`queue_answer_reminders` L394](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L394>)|项目、获批集合、可选任务或计划日期|按收件人去重聚合并记各任务轮次。投递时可过滤过期催办。|UC08|
|[`close_collection` L467](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L467>)|POST /close|B 将 active 改为 closed，撤回未交邀请并审计。关卷不等同于答卷全有效。|UC08|
|[`own_task` L487](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L487>)|任务号、登录人|核对当前评价人及获批关系。无权访问时按记录不存在处理。|UC04|
|[`check_window` L493](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L493>)|项目及当前时间|限制在 active 和起止时间范围内作答，否则返回 409。|UC04|
|[`task_detail` L499](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L499>)|GET /tasks/{task}|套用关系题干，计算可写状态，返回本轮题目、草稿、版本及重填方式。显式允许空白复核的题目不标必填。|UC01、UC02、UC04|
|[`start_task` L522](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L522>)|POST /tasks/{task}/start|仅在待填且未开始时记录本轮起始时间，返回时间与修订号。|UC02|
|[`validate_answers` L530](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L530>)|题本、合并后的答案、提交标志、NA 与文字题配置|检查合法题号、量表值、必答与文字长度。仅放行配置为可空白送审的必答文字题。|UC01、UC03、UC04、UC10|
|[`record_answers` L548](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L548>)|PUT /tasks/{task}/answers、answers、attempt、revision、submit|核身份、项目锁、幂等、轮次和修订，保存草稿或正式提交。正式提交先判有效性，再记录办结及审计，同事务交回执。|UC01、UC02、UC03、UC04|
|[`answer_result` L584](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment.py#L584>)|刷新过的 Task|序列化任务、轮次、修订、状态、提交时间、答案键数和办结编号，不向评价人回传复核详情。|UC03|

### `backend/app/assessment_workflow.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`issue_tasks` L57](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment_workflow.py#L57>)|项目、任务列表|按任务和轮次排队 task_create，复用首发路径、入口和项目模板。|UC02|
|[`record_return_scope` L92](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment_workflow.py#L92>)|已重开的任务、待补题号、说明|在归档之后校验题号与说明，把 ReturnScope 绑定到原提交轮次。|UC01|
|[`previous_return` L108](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/assessment_workflow.py#L108>)|任务、是否允许查已交状态|从最近换人之后、当前轮之前查最新答卷归档。兼容延期导致的轮次跳跃。|UC04、UC08|

### `backend/app/delivery.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`_enqueue_once` L13](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L13>)|事件键、类型、收件人、载荷|按 Delivery 主键在保存点内写入，已存在则返回 False，其他完整性错误抛出。|UC07|
|[`review_pending` L27](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L27>)|任务|同时检查已提交和待审，不依赖异常标记或轮次大小。|UC07|
|[`enqueue` L32](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L32>)|待发事件|首次登记本轮作答办结时核对评价人及轮次。若待审，按在职 HR 分别入队一条复核提醒。|UC03、UC07|
|[`cancel_pending_tasks` L72](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L72>)|项目号|为本项目已发而未交的有效邀请排队撤销事件，键包含原轮次。|UC08|
|[`pending_reminder` L84](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L84>)|收件人、聚合催办|核对回收期、评价人、当前轮次和任务状态，仅保留仍可处理的任务。|UC08|
|[`current_payload` L102](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L102>)|出队消息|检查邀请、催办和复核提醒是否仍有效。复核提醒只放行四个定位字段，过期返回 None。|UC07、UC08|
|[`cycle_once` L133](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/delivery.py#L133>)|待投递队列|领取事件、复查载荷、跳过旧消息并更新状态。临时故障按现有间隔重试，不撤销已提交的复核结论。|UC07|

### `backend/app/receipts.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`digest` L23](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/receipts.py#L23>)|操作者和键，或操作参数|稳定序列化并取哈希，区分相同请求和同键不同参数。|UC06|
|[`Operation.__init__` L28](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/receipts.py#L28>)|数据库会话、操作者、键、操作参数|按操作者加键查去重凭据，指纹不符返回 409，相同则置 previous。未传键时不建凭据。|UC03、UC06|
|[`Operation.commit` L41](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/receipts.py#L41>)|业务返回对象|有键时写入 Receipt，随业务更新一同提交并返回原响应。|UC03、UC05、UC06、UC07、UC16|

### `backend/app/results.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`report_view` L16](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/results.py#L16>)|已存报告|把 Report.score 和报告状态、版本等拼为响应，读取历史时不重算。|UC14|
|[`report_detail` L40](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/results.py#L40>)|GET /reports/{report}|校验可读范围，记录查看审计，再返回已存版本。|UC14|
|[`generate_report` L49](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/results.py#L49>)|POST /reports/{subject}|读取分数及批次，防止重复草稿，释放事务生成文字，再锁项目复核。写入新 Report，若有来源则一并写 ReportSource。|UC14|

### `backend/app/schemas.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`ScoreWeights.check_weights` L46](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/schemas.py#L46>)|四种关系的百分数|校验键集合、各项 0 至 100 和合计 100，非法值由 FastAPI 返回 422。|UC13|
|[`Rules.legacy_weights` L67](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/schemas.py#L67>)|创建项目时的旧权重|空对象换为默认值，旧三组补自评 0。此兼容只在创建时生效。|UC09|
|[`Rules.positive_values` L84](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/schemas.py#L84>)|规则中的人数、维度权重|校验匿名人数、关系人数及维度权重范围，不参与正式计分公式。|UC09|

### `backend/app/main.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`scheduler` L22](<../../backend/app/main.py#L22>)|停止事件|定时在线程中执行一轮投递，记录错误并继续下一轮。|UC07|
|[`lifespan` L34](<../../backend/app/main.py#L34>)|应用启动和退出事件|启动时创建缺少的表，按配置加载演示数据并启动投递调度，退出时停止。|UC16|
|[`conflict` L62](<../../backend/app/main.py#L62>)|写入冲突或唯一性异常|统一返回 409，提示刷新重试。|UC16|

### `backend/app/auth.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`current_user` L23](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/auth.py#L23>)|请求会话与来源|核对登录、有效期、账号状态和写请求来源，返回当前用户。|UC15、UC16|
|[`staff` L36](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/auth.py#L36>)|当前用户|只允许 hr 或 admin 进入管理接口。主线没有逐项目的 HR 授权表。|UC15、UC16|

### `backend/app/integrations.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`deliver` L24](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/integrations.py#L24>)|事件、收件人、载荷和幂等键|通过已配置的 OA 适配器投递，演示环境可模拟成功，失败由队列记录。|UC07|
|[`link_to` L50](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/integrations.py#L50>)|页面、资源号、可选项目号|生成待办深链，复核使用 scores 页与任务、项目定位参数。|UC07|
|[`write_report` L56](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/integrations.py#L56>)|可展示的分数|用可用维度和综合分构造模板。满足环境条件时才调用已配置的文字服务。本次走本地模板。|UC14|

### `backend/app/common.py`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`get_or_404` L7](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/common.py#L7>)|会话、模型、主键|按键读取记录，缺失时返回 404。|UC16|
|[`audit` L13](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/common.py#L13>)|操作者、动作、对象、说明|将审计条目加入同一会话，等业务一起提交。|UC05、UC11、UC15|
|[`locked_project` L35](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/backend/app/common.py#L35>)|主管项目编号|发出带 FOR UPDATE 的查询并确认项目存在。SQLite 测试不能证明 PostgreSQL 行锁行为。|UC06、UC14、UC16|

### `frontend/src/api.ts`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`operationKey` L13](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/api.ts#L13>)|一次新操作|用浏览器随机字节生成 32 位十六进制请求键，在普通内网 HTTP 环境也不依赖 randomUUID。|UC03、UC06|
|[`request` L17](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/api.ts#L17>)|相对地址、方法、请求体、可选请求配置|加 /api 和同源凭据，带可选幂等头。解析 JSON，失败抛出带状态的 RequestError。|UC03、UC06、UC16|

### `frontend/src/assessment.js`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`survey` L30](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/assessment.js#L30>)|任务页上下文|读取本轮表单，必要时开始计时再重取修订，渲染整卷或补填页。单题移动页不显示翻题栏。|UC03|
|[`step` L53](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/assessment.js#L53>)|当前页码与题目数|生成移动页当前题序。|UC03|
|[`action.step` L59](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/assessment.js#L59>)|翻题方向|限制题序边界并切换可见题目，不修改答案。|UC03|
|[`survey.input` L70](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/assessment.js#L70>)|作答输入事件|标记未保存，清空旧提交键，重排 800 毫秒后的自动保存。|UC03|
|[`survey.save` L78](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/assessment.js#L78>)|自动、草稿或提交操作|收集所见题目，显式保留 null，附轮次和修订。提交重试复用请求键，成功跳回任务列表。|UC01、UC03|

### `frontend/src/scoring.js`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`reviewForm` L7](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L7>)|规则、题本文字题和可编辑状态|显示用时、同分、无法评价比例与空白送审题目。发布后只读。|UC09|
|[`percent` L10](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L10>)|小数比例|将比例换成可编辑的百分数。|UC09|
|[`rulePayload` L27](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L27>)|表单、当前版本|把百分数转回比例，整理选中题号和两种时间口径。|UC09|
|[`weightForm` L37](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L37>)|项目规则|渲染四项百分数，标明重算和旧报告保留行为。|UC13|
|[`readWeights` L47](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L47>)|权重表单|返回四组数字和合计，供即时提示与最终校验。|UC13|
|[`reviewRow` L53](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L53>)|复核记录、行下标、回收期和状态字典|展示轮次、真实证据和转义后的答卷。无异常重交只提供确认或判无效。|UC05|
|[`historyTable` L78](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L78>)|批次数组、表格组件|呈现当前与历史批次、样本数、受保护题数、权重及版本。|UC13|
|[`scoring` L91](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L91>)|项目号、深链任务号、事件与视图上下文|加载项目、队列、成绩和规则，优先展示待办，注册处置、调权、历史和生成报告操作。|UC05|
|[`priority` L104](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L104>)|队列行|深链命中的待审卷排最前，其余待审卷在已处理记录之前。|UC05|
|[`scoring.save` L108](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L108>)|路径、方法、请求体、可选幂等键|调用公共请求。成功刷新，409 提示后重新读取，不自动重放决定。|UC05、UC06|
|[`action.decide` L117](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L117>)|按钮绑定的行和决定|从原列表取轮次，退回或排除时要求 HR 填理由，复用同次操作键，不传退回方式和题号。|UC01、UC02、UC05、UC06|
|[`action.process` L130](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L130>)|计分或关卷按钮|确认项目和操作，再请求 /score 或 /close。|UC08、UC11|
|[`action.generate` L133](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L133>)|被评人号|发起生成报告，成功后按报告编号跳转到详情。|UC14|
|[`action.saveReviewRules` L137](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L137>)|规则表单|通过浏览器有效性检查后附上所见规则版本，提交整份规则。|UC09|
|[`weights.input` L141](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L141>)|权重输入事件|实时计算并展示合计，非 100% 标红。|UC13|
|[`action.saveWeights` L148](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L148>)|权重表单|检查每项和合计，确认重算后保存。|UC13|
|[`action.history` L155](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/scoring.js#L155>)|被评人号|请求该人在当前项目的批次并显示历史面板。|UC13|

### `frontend/src/platform.js`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`action` L13](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/platform.js#L13>)|事件名和处理器|注册点击委托，执行期间禁用按钮，处理登录过期或错误提示。|UC06|

### `frontend/src/reports.js`

|函数或事件|输入或入口|职责与数据去向|相关用例|
|---|---|---|---|
|[`reports` L5](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/src/reports.js#L5>)|报告页上下文|用报告编号读取详情，展示该版综合分和他评均分。授权和发布仍由 D 负责。|UC14|

## 新增类型和表

|类型|用途|
|---|---|
|`ReviewRules / ReviewRuleUpdate`|用时、同分、缺评和文字题范围。草稿更新携带 expected_version。|
|`DecisionInput`|可选的 attempt 和 reason，拒绝客户端指定题号或退回方式。|
|`Correction`|配对归档与允许补填的范围，仅在事务内使用。|
|`ScoreInputs`|一次读取的个人输入版本、有效任务集合与纳入排除清单。|
|`SubmissionReview`|按 task_id + attempt 保存逐轮规则、标记、证据、处理决定及来源轮次。|
|`ReturnScope / ReplacedAttempt`|分别约束补填范围、标记最近一次换人边界。换人操作本身仍由 B 实现。|
|`RuleChange`|保存修改人、改动前后配置、版本和时间。|
|`ScoreRun`|按项目、被评人、输入版本唯一，附算法、题本、规则、样本引用、受保护题目和匿名结果。|
|`ReportSource`|把报告 ID 绑定到生成时的批次 ID。只在有批次依据时写入。|
|`Receipt`|保存操作指纹和短回执，防止网络重试产生第二次业务写入。|

## 新增测试与辅助函数

下表包含 21 个后端测试、4 个浏览器测试和测试准备、模拟、断言函数。

|文件和行号|函数或用例|行为|
|---|---|---|
|[test_c_contracts.py L21](<../../backend/tests/test_c_contracts.py#L21>)|setUp|每个 C 接口测试新建内存 SQLite，初始化演示项目并替换会话工厂。|
|[test_c_contracts.py L34](<../../backend/tests/test_c_contracts.py#L34>)|api|向应用发请求，核对 HTTP 状态并解析 JSON。|
|[test_c_contracts.py L39](<../../backend/tests/test_c_contracts.py#L39>)|login|切换本地演示身份。|
|[test_c_contracts.py L44](<../../backend/tests/test_c_contracts.py#L44>)|test_six_staff_routes_and_report_handoff|六个主线入口、员工拒绝、计分示例、报告对象及 CSV 格式。|
|[test_c_review.py L20](<../../backend/tests/test_c_review.py#L20>)|test_thresholds_and_combined_flags|验证用时、同分和文字题的八种组合以及只补文字时跳过用时。|
|[test_c_review.py L37](<../../backend/tests/test_c_review.py#L37>)|test_na_is_not_a_rating|无法评价不算作相同评分。|
|[test_c_review.py L45](<../../backend/tests/test_c_review.py#L45>)|configure|在隔离库中调整项目检测参数。|
|[test_c_review.py L50](<../../backend/tests/test_c_review.py#L50>)|answer|以评价人身份读取最新轮次和修订后保存或提交。|
|[test_c_review.py L57](<../../backend/tests/test_c_review.py#L57>)|decide|以 HR 身份携轮次、理由及可选请求键处置。|
|[test_c_review.py L63](<../../backend/tests/test_c_review.py#L63>)|test_repeated_return_clean_resubmission_and_stale_hr|三轮提交、重试、重复退回、无异常重交、复核前阻断、只算最新卷。|
|[test_c_review.py L115](<../../backend/tests/test_c_review.py#L115>)|test_text_only_preserves_ratings_and_other_text_even_on_draft_and_retry|补填草稿和重放保持原评分及已有文字，拒绝夹带评分。|
|[test_c_review.py L145](<../../backend/tests/test_c_review.py#L145>)|test_missing_scope_cannot_unlock_scores|删除补填范围后不能打开或提交整卷。|
|[test_c_review.py L155](<../../backend/tests/test_c_review.py#L155>)|test_required_text_only_bypasses_validation_when_selected|原必答文字仅显式配置后可空白送审，仍空白可再退回。|
|[test_c_review.py L166](<../../backend/tests/test_c_review.py#L166>)|test_replacement_and_extension_do_not_import_someone_elses_answers|延期跨轮找到原范围，换人后不泄露旧答案。|
|[test_c_review.py L188](<../../backend/tests/test_c_review.py#L188>)|test_failed_reopen_rolls_back_and_closed_project_can_only_adjudicate|发卷函数失败时复核结论、归档和轮次同时回滚，关卷后禁止退回。|
|[test_c_review.py L202](<../../backend/tests/test_c_review.py#L202>)|test_draft_rules_reject_invalid_scope_stale_writes_and_cross_project_actions|验证题号、比例、版本、草稿锁定、越权与跨项目拒绝。|
|[test_c_review.py L222](<../../backend/tests/test_c_review.py#L222>)|test_old_query_and_missing_attempt_cannot_decide_second_round|旧查询轮次、缺失轮次和请求字段冲突均不误审，核对曾交与待重填统计。|
|[test_c_review.py L241](<../../backend/tests/test_c_review.py#L241>)|test_submission_receipt_and_queued_notice_are_attempt_scoped|同键重放、同键异参、过期提醒跳过与本轮投递字段白名单。|
|[test_c_review.py L264](<../../backend/tests/test_c_review.py#L264>)|test_delivery_failure_preserves_review_and_task|投递接口失败后仍保留退回决定与新任务。|
|[test_c_scoring.py L23](<../../backend/tests/test_c_scoring.py#L23>)|test_eight_raters_reference_dimension|复算八人维度样例，核对加权、他评和差值。|
|[test_c_scoring.py L33](<../../backend/tests/test_c_scoring.py#L33>)|test_privacy_applies_per_item_and_to_dependent_aggregates|改变被保护组分值，验证题目、维度与综合对外字段不可反推。|
|[test_c_scoring.py L50](<../../backend/tests/test_c_scoring.py#L50>)|setUp|复用演示环境并关闭回收。|
|[test_c_scoring.py L54](<../../backend/tests/test_c_scoring.py#L54>)|calculate|调用计分并取被评人数。|
|[test_c_scoring.py L57](<../../backend/tests/test_c_scoring.py#L57>)|test_reuse_and_report_source_survive_reweighting|同输入复用，调权新增批次，报告仍绑定原批次。|
|[test_c_scoring.py L80](<../../backend/tests/test_c_scoring.py#L80>)|test_excluded_unapproved_and_stale_results|排除无效卷和未批准成员，识别过期成绩，重算移除失效当前行。|
|[test_c_scoring.py L97](<../../backend/tests/test_c_scoring.py#L97>)|test_anonymous_values_reach_list_report_and_template_only|检查列表、模板输入、明细结构与受保护题数。|
|[test_c_scoring.py L115](<../../backend/tests/test_c_scoring.py#L115>)|test_changed_input_during_scoring_rolls_back|在两次读之间模拟输入变化，整次计分回滚。|
|[test_c_scoring.py L119](<../../backend/tests/test_c_scoring.py#L119>)|change_after_read|在首次读取后修改任务轮次，制造计算中的变化。|
|[test_c_scoring.py L131](<../../backend/tests/test_c_scoring.py#L131>)|test_report_rechecks_source_after_text_generation|模拟报告生成期间重算，旧内容不得写入新报告。|
|[test_c_scoring.py L134](<../../backend/tests/test_c_scoring.py#L134>)|reweight|在模板回调内以独立请求调权，模拟并发。|
|[test_c_scoring.py L144](<../../backend/tests/test_c_scoring.py#L144>)|test_reweighting_cannot_skip_review_or_persist_on_failure|调权不能绕过待审检查，失败不留下规则改动。|
|[scoring.spec.ts L9](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L9>)|serve|为界面测试提供隔离的接口样例和确认对话框处理。|
|[scoring.spec.ts L29](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L29>)|无标记的重交卷进入待审，操作绑定轮次且不能再次退回|无异常重交显示待审，提交决定带轮次和幂等键，内容转义。|
|[scoring.spec.ts L43](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L43>)|主观题退回只传轮次和理由|补填退回只传轮次和理由。|
|[scoring.spec.ts L50](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L50>)|草稿规则按题号保存，换算百分数并携带版本|保存规则时携带原版本，按题号选择主观题并换算百分数。|
|[scoring.spec.ts L62](<https://github.com/Xuan00111/FanWei_Web/blob/b66df957738106dd000c1069ac72242c2dfbd436/frontend/tests/e2e/scoring.spec.ts#L62>)|显示空值与批次，保存前提示四组权重合计|显示空值和批次，实时提示权重合计并提交四项。|

## 复测

在 backend 目录使用项目 Python 环境，在 frontend 目录使用锁文件中的依赖。以下命令适用于本次 Windows 环境。

```powershell
# backend
python -m unittest discover -s tests

# frontend
npm run typecheck
npm test
$env:PLAYWRIGHT_CHANNEL = "msedge"
npm run test:e2e
```

手工复测 UC01 时，在独立演示库中为演示项目设置 `blank_subjective_ids=["q4"]`，保留演示用时阈值 0。也可新建草稿，在“异常与计分”勾选要检查的文字题，再发布发卷。以评价人提交前三题 3、4、5 分，HR 执行“退回 · 补填主观题”。重新进入原任务应只有文字题。补填后先查看 HR 待审记录，再确认有效、关卷、计分、查批次、生成报告。只有原演示项目含预置的其他三份答卷，才能直接对照 4.02 与 3.89。
