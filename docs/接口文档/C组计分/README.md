# C 组答卷复核与计分接口

2026-12-16 · C 开发分支实现说明 · 源码 `e86ced1`

[开发计划](../../开发与交付/C组开发计划.md) · [函数索引与用例数据流](../../开发与交付/C组开发报告.md) · [C 组 v0.5 评审稿](https://github.com/Xuan00111/FanWei_Web/blob/354761b4f736d5a576c736ab584e77aa55080d08/docs/接口文档/C组计分/README.md) · [计分结果数组](计分结果示例.json) · [单人报告快照](报告快照示例.json)

以下为本地 C 组分支的实现，尚未合入主线。管理端统一使用现有登录会话和 `staff` 权限。项目路径前缀为 `/api/projects/{project}`，作答路径前缀为 `/api/tasks/{task}`。

## 1　接口与调用顺序

| 入口 | 用途和结果 |
| --- | --- |
| GET /review-rules | 新增。返回本项目 `version、editable、rules、text_items`，供 HR 查看检测参数和文字题范围 |
| PUT /review-rules | 新增。仅草稿可写，提交完整规则与 `expected_version`。成功返回新配置 |
| GET /anomalies | 按当前轮列出异常卷、已交待审卷和退回后重交的卷，包括已处置记录。原字段保留，增加 `rework_mode、evidence、resubmitted`。待审只看 `disposition=pending` |
| POST /anomalies/{task}/{decision} | `valid` 确认、`excluded` 排除、`resend` 退回。响应仍为 `status、attempt`，推荐携带轮次和幂等头，第二轮起必须明确轮次 |
| POST /close | B 的关卷接口。仅 active 项目可关卷，撤回未交邀请。需要重填的卷须先在回收期内退回、重新提交并复核 |
| POST /score | 关卷且没有已交待审卷才能执行。返回 `calculated`，代表本次处理的被评人数 |
| PUT /weights | 四组百分数均须提交，每项 0 至 100，合计 100。已有成绩时同事务重算，并执行关卷、待审检查。返回 `weights、calculated` |
| GET /scores | 按被评人返回成绩数组。保留 `subject_id、subject、overall、other_overall、items、dimensions、valid_count、weights` 等原有字段 |
| GET /score-runs?subject_id=subject-one | 新增。HR 查看个人批次摘要、是否当前、版本、权重、纳入排除份数及受保护题数。没有收集批次的旧成绩返回空数组 |
| GET /answers.csv | 导出当前已交的全部答卷，含待审和无效卷。UTF-8 BOM，列依次为答卷编号、被评人、关系、题目、答案、有效状态。禁止将 CSV 当作 D 的报告输入 |

### 草稿规则示例

先读 GET /review-rules，将当前的 `version` 放到 `expected_version`。以下配置只用于演示。

```json
{
  "expected_version": "替换为读取的版本",
  "min_seconds": 20,
  "min_seconds_per_item": null,
  "uniform_ratio": 0.9,
  "missing_ratio": 0.5,
  "blank_subjective_ids": ["q4"]
}
```

每题秒数非空时以量表题总数换算最低用时，覆盖整卷阈值。用时取本轮从开始到提交的自然秒数，尚未扣除离开页面的时间。同分检测至少需要 5 个有效整数评分。“无法评价较多”保留主线对无评分量表项的比例检查，缺失和显式 null 均不计分。普通选填题留空不触发。选入检测范围的文字题允许留空后交 HR 复核，未选中的必答文字题仍须完成。

## 2　作答、归档和处置

评价人读 GET /api/tasks/{task}，必要时 POST /start，取最新修订号后调用 PUT /answers。新页面发送轮次、修订号及正式交卷的 `Idempotency-Key`。重填时必须传最新修订号。

```json
{"answers":{"q1":3,"q2":4,"q3":5},"submit":true,"revision":2,"attempt":1}
```

提交响应保留 `status、revision`，并按 A、B 对接格式加上 `task_id、attempt、submitted_at、answered_count、receipt_id`。暂存不建复核记录，正式提交在同一事务里计算有效性、入队当轮办结、写审计与回执。复核提醒由 A 的 `enqueue` 在首次办结入队时检查待审状态，键为 `anomaly:{task}:{attempt}:{hr_id}`。投递前再次核对轮次和权限。OA 只收项目编号、任务编号、轮次和入口 URL。

### HR 退回

```http
POST /api/projects/demo-project/anomalies/task-01/resend
Content-Type: application/json
Idempotency-Key: demo-return-1

{"attempt":1,"reason":"请补充具体的行为事例"}
```

成功返回 `{"status":"pending","attempt":2}`。HR 的理由仅用于内部复核，答卷页显示固定提示。接口也接受 `?attempt=1`。首轮仍兼容无请求体调用。**第二轮起的处置若不传轮次，或使用过期轮次，返回 409。** 已提交成功的同键同参数请求仍可取回原回执，换决定、理由或轮次须换键。JSON 同时传入矛盾轮次、指定题号或重填方式会返回 422。旧客户端需要在重交复核前升级。

| 命中情况 | 退回行为 |
| --- | --- |
| 只有“主观题空白” | `SUBJECTIVE_ONLY`。后台从证据选择题号，补填页只发送这些题目的文字。服务器从归档合并原评分和其他文字。夹带评分返回 400。缺少原归档或范围不一致时阻断 |
| 作答过快、重复分值、多项异常或主线的其他异常 | `FULL_RETAKE`。归档后重新计时，不回填旧数据。本轮保存过的草稿仍可读取 |
| 重交后没有异常 | `flags=[]`，仍须等待人工确认或排除，不能无依据再次退回。仍有异常时可以再次退回，不预设次数上限 |

B 的换人、延期都可能使轮次递增。复核识别使用归档和最近换人边界。已交进度看 `status`，有效性看 `disposition`。按个人统计的进度增加 `ever_submitted、refill、under_review、valid`。同一任务只采当前轮，已退回卷不补回样本。

## 3　计分、匿名与 D 的快照

```json
{"weights":{"up":30,"self":25,"peer":20,"down":25}}
```

沿用按题加权。先按关系组计算量表题均分，无数据组不分摊权重，在可用组中按原比例归一。开放题不计分。他评仅取可用他评组的等权均值。单题加权分保留两位小数，再按题汇总维度和综合分。维度名仍为对象键。创建项目时可兼容旧三组权重，调整接口必须提供四组。

`min_other_raters` 约束每题他评总人数，`group_min` 约束各他评组。只要某组有评分但不达展示门槛，受影响题目的加权分、相关维度受限组及其加权和他评、全卷加权与他评都返回 null。没有受影响的维度及自评保留。旧报告不会被当前门槛覆盖。

HR 从 /scores 选 `subject_id`，D 继续调用 POST /api/projects/{project}/reports/{subject}。服务器读当前匿名快照，写入前再核验一次。报告对外字段不变，批次号只保存在内部关联表。演示项目按 3、4、5 交卷时，subject-one 的 4 份有效答卷应得 4.02 和 3.89。

## 4　版本与迁移

[开发报告](../../开发与交付/C组开发报告.md)列明本分支的七张新增表、旧卷处理方式、用例和验证结果。启动时按现有方式创建缺失表，不对历史卷补造检测证据。分支采用了 A 的消息过滤和幂等回执、B 的归档边界与补填范围。合并其他分支时要保留这些实现的单一来源，并复核平台的报告授权、登录、投递和实际数据库迁移。客户 OA 与生产环境尚未验收。
