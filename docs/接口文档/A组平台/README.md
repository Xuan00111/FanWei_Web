# A 组公共接口 0.2.0

2026-12-16 · 四组本地整合版。完整路由以生成的 OpenAPI 为准。[OpenAPI](openapi-0.2.0.json) · [四种模拟身份](模拟身份.json) · [总览](../README.md)

运行 `python tools/run_demo.py`。预览模式不写入数据库。以下路径均省略 `/api`，由 `frontend/src/shared/api.ts` 统一添加。正式环境关闭演示和在线 OpenAPI。静态清单来自演示配置，未开放真实 OA 或外部模型。

## B 组接入

- `GET /auth/me` 保留旧字段，新增 `user_id, roles, permissions, scope, department_id, position, org_snapshot_id, synced_at`。模拟身份中的评价人和被评人属于业务身份，基础角色均可为 employee。
- 管理员导入花名册时可传 `department_id, parent_department_id, position`。每个父部门须有人员记录。旧花名册只传部门名时按名称生成平面部门 ID，同名部门需要乙方提供唯一编码。导入会更新组织版本，导入人员没有模拟跨部门权限。
- HR 或平台管理员用 `GET /departments` 查询根节点，传 `parent_id` 查下一级。`GET /people` 与 `GET /assignable` 支持 `keyword, department_id, include_children`。旧调用返回数组，带 `cursor=0&limit=50` 返回 `items, total, next_cursor`。
- `GET /projects/{p}/relations/{s}/candidates?relation=peer&keyword=周` 返回分页结果。主管只能为自己的直接下属选人。除同部门同事外，直属上级相同的两人也可以跨部门互评。系统按两人的 `manager_id` 判断，两个空值不算相同。
- `GET /auth/me` 在 `scope` 中新增 `cross_department_peers`，值为 `same_manager`。原有 `cross_department` 字段保留。仅因直属上级相同而入选的跨部门同事，候选接口返回 `can_peer=true`、`can_down=false`。内部版的跨部门直属上级和本地预置模拟人员仍按原规则处理。
- 项目发布时冻结组织信息。选人、保存草稿、提交、审批、统一发卷和换人时，所选评价关系须同时符合发布时和当前的名册。HR 可用 `GET /projects/{p}/organization-changes` 核对调岗和停用情况。历史项目没有快照时，该查询返回 404。
- 保存答案带 `attempt`、最新 `revision` 和完整 `answers`。冲突返回 409。交卷返回 `receipt_id`，它是办结事件标识，实际投递结果单独查询。`status` 为作答状态，`disposition` 为计分有效性。题本 `bank_version_id` 仍指向项目锁定的 `bank_id`。

## C 组复核提醒与交接

2026-12-16 本地增量，对应 [C 组 v0.5](../C组计分/README.md) 的提交 `354761b`。复核接口、计分规则和复核页面归 C 组。本次新增的投递查询参数可在本地演示后端 `/api/openapi.json` 核对。旧版静态 OpenAPI 未包含这些增量。

### A 组已接通的部分

1. B、C 在交卷事务内先确定 Task 的状态与轮次，再沿用 `enqueue(db, f"complete:{task.id}:{task.attempt}", "task_complete", task.rater_id, {"task_id": task.id, "attempt": task.attempt})`。A 在该事件首次入队时检查是否为当前作答人、当前轮次、`status=submitted` 且 `disposition=pending`。符合条件时为每个在职 HR 排队一条 `anomaly_review`，不依赖 flags，亦不因轮次大于 1 自动判待审。
2. 去重键沿用 `anomaly:{task_id}:{attempt}:{hr_id}`。已有异常提醒沿用原记录，C 无需再发一套。办结和提醒随答卷事务一起回滚。若 C 在办结入队后才变更状态，已入队的办结事件不会重新触发检查，请保持调用顺序。
3. 复核提醒只向 OA 传递 project_id、task_id、attempt 和登录入口 url。发送前重新核对项目、任务、轮次、待审状态和 HR 身份。旧提醒、已处置提醒或失效接收人会被跳过。手动重试失效通知返回 409。已经送达的消息本轮没有新增外部撤回协议，点击旧链接仍需业务端校验。
4. 作答邀请按当前作答人和轮次核对，过期的催办从聚合消息中剔除。旧轮次的办结、撤销仍按原收件人、任务和轮次发送，适配器须按这三项匹配，不能按任务号关闭全部轮次。
5. 管理端「消息投递」可按任务 ID、作答轮次查询。例如 `GET /api/deliveries?project=demo-project&task_id=t1&attempt=2`。结果仍为数组，增加 task_id。attempt 表示作答轮次，attempts 表示投递尝试次数。查聚合催办时请带 task_id 以匹配其中一项。旧办结载荷未含项目 ID 时由服务端关联任务查询。HR、平台管理员可查询，普通员工返回 403。

### C 组待接入和验收

**优先处理跨轮次误审。** 在隔离演示库让同一任务第一轮异常、HR 退回、第二轮再次异常。用未使用过的幂等键请求 `POST /api/projects/{project}/anomalies/{task}/valid?attempt=1`。本次实测得到 HTTP 200、`{"status":"valid","attempt":2}`，旧页面可以误审新答卷。当前接口未读取该参数。A 的消息过滤无法拦截已经发出的业务请求。

- 建议 C 组页面从异常列表保存当时的 attempt，处置时一并提交。服务端在项目锁内核对项目、任务、轮次和已交待审状态。旧轮次、已处置或轮次缺失且无法确定的重发请求应拒绝并提示刷新。旧客户端兼容策略需 C 组确认。同一操作重试复用原键和原响应，指纹须含轮次，换决定或轮次时换键。覆盖 valid、excluded、resend 三种决定。验收时旧请求应返回 409，第二轮继续待审且不触发新的通知。
- C 组按退回记录及 B 组换人边界识别重交，不能只用 attempt 判断。当前无异常重交仍自动有效，C 组接入后应令其在办结前进入待审，列表、按钮、复核接口、计分检查均按状态处理。A 组已模拟无标记待审状态验证消息，真实重交必审仍需 B、C 组联调。
- 对照演示分数数组和个人快照，校验有效卷数、匿名空值及报告快照。重算后旧快照保持原值。整卷重填、仅补主观题、匿名规则与项目级细分权限不在本次改动中。

复测入口在 `backend/tests/test_oa.py` 和 `backend/tests/test_platform.py`，模拟 OA 不调用外部服务。C 组样例位于 [计分结果](../C组计分/计分结果示例.json) 和 [报告快照](../C组计分/报告快照示例.json)。

## D 组接入

- `GET /reports/{id}` 读取 `revision`。编辑使用 `PUT /reports/{id}?revision=当前值`，正文保留原有四段必填文字和可选反馈。送审、通过、客户确认、退回使用 `POST /reports/{id}/{action}?revision=当前值`，每次成功后换用新版本。过期版本返回 409。正式环境要求状态操作提供版本，演示环境兼容旧请求。
- HR 或平台管理员在获得客户确认后登记 `confirm`。服务端记录操作者、时间、版本和动作。`POST /projects/{p}/send` 请求示例为 `{"report_ids":["r1"],"revisions":{"r1":3}}`。正式环境缺失版本或版本过期返回单项 `revision_conflict`。报告开放与通知送达分开处理。
- 管理人员用 `GET /integrations/status` 查看模型、登录、花名册和消息配置是否齐备，配置状态不等于联调成功。`GET /deliveries` 支持 `project, event, batch_id, report_id, status`。失败通知使用 `POST /deliveries/{key}/retry`，不重新发布报告。

## 重试与升级

发布、名单审核、交卷、异常处置、两类催办和报告批量开放支持请求头 `Idempotency-Key`。同一个人重试同一次操作时保持键和参数不变，参数变化返回 409。标准错误保留 `detail` 并增加 `code, message, request_id, details`。并发冲突先重新读取服务端状态。

新增表 `directory_entries`、`directory_version`、`project_publications`、`operation_receipts` 由现有启动流程建表，不修改原表。已有账号没有模拟标记，旧演示库需要用全新临时库测试跨部门场景。上线前须在测试库验证备份恢复、正式权限及回执保留周期。新增 OA 事件 `relation_assignment_complete`、`relation_exemption_review_complete`、`anomaly_review` 需通过乙方确认映射，真实模型和消息回执仍待联调。

## 第二轮本地增量 · 2026-12-15

以下为 PR #5 之后的本地改动。上方 0.2.0 静态 OpenAPI 保留原样。新接口以本地演示后端的 /api/openapi.json 为准，生产不开放在线文档。

### 组织与审计

- 通过乙方核对 OA 地址、身份和数据范围后才设置 OA_DAILY_SYNC=true。默认关闭。北京时间每日零点后一分钟内检查，启动时补当日一次。多进程用 roster_batches 的日期主键防重。主动同步及文件导入仍仅限平台管理员，两个 POST 仍返回 imported。站内通知调度与组织同步分别运行。
- 人员按唯一 ID 更新，缺席人员不视作离职。每行请提供完整部门、岗位和直属上级，省略 active 不会重新激活已停用人员。明确停用时清理已有会话。禁止停用操作人或最后一个在职平台管理员。未实现上游增量游标，真实协议待乙方提供。
- HR 和平台管理员在组织页面查看最近十批。GET /organization/batches?limit=10 返回批次时间、来源、状态、采纳人数、分类计数及错误。GET /organization/batches/{id}?cursor=0&limit=50 查看人员 ID、差异类别和字段名，不保存历史花名册副本。新增、变更、停用、恢复、未变互斥。新建即停用计入新增。
- 校验失败整批回滚，核对原因后手动重试。进程强制中断可能留下 running 批次，须先核实任务已停止和最后成功时间，再手动补同步。同日不自动重复拉取。启动时自动创建 roster_batches 表，已有表结构不变。
- GET /audit 可按 actor 和 reference 精确筛选、按 action 搜索，before 传上一页最后一条 ID，limit 默认 150。仍按现有 HR 和平台管理员范围开放，按经手项目划分和审计保留期限待确认。

### A 与 D 的报告授权联调 · 2026-12-16

已在本地整合 [D 组清单](../D组报告/D组第二轮报告授权接口需求与A组对接清单.md)、D 组 #4 页面和 A 组 #5 版本保护。下表覆盖前文只传 revisions 的旧发送样例。新前后端应一起升级。生产配置、数据和真实 OA 未接入。

| 清单 | 本地约定 |
| --- | --- |
| A01、A06 | 启动创建 report_audiences 和 report_grants。具体 report_id 对应一个业务版本 version。内容及状态使用 revision，名单使用 grant_revision，初始为 0。写入用服务端刚返回的值，禁止自行推算。 |
| A02、A10 | 本人和在职管理链中的上级可选，遇缺失或停用节点停止查找。候选不自动获权。组织导入时清除失效关系对应的许可，调回也不自动恢复。 |
| A03、A04 | HR 和平台管理员可以管理及复核，普通用户每次访问列表、详情、旧链接均核对该份报告已开放且授权有效。未授权详情返回 404。 |
| A05 | 客户确认后保存拟授权。手动或自动开放都要求有效名单。自动策略达到时间条件后可能立即发送，manual_only 仍须手动。退回草稿或改正文清除拟授权。 |
| A07 | 每次生效为每位读者独立生成一条通知，重试沿用原键。撤权跳过排队或失败的通知，发送前复核权限。恢复时建立新事件。已送达或传输中的通知无法收回，旧链接仍校验权限。 |
| A08、A12 | 旧报告不回填。HR 从历史版本详情补授权。更正另建新版，不继承读者，旧版维持已有许可直到撤销。下载关闭，打开文件与下载登记均拒绝。旧版保留窗口、下载政策和计分批次标识待业务确认。 |
| A09、A11 | 详情展示各读者投递状态，批量只发送勾选项。管理端按报告 ID 查询 /audit?reference=报告ID，追踪授权、阅读、下载拒绝和开放。暂沿用 HR、平台管理员范围，项目级细分权限待定。 |

**联调举例**　以下路径省略 /api，报告编号及修订号采用示例值。

1. HR 在测评报告详情审核并登记客户确认。GET /reports/r1/grants 返回 candidates、grants、org_snapshot_id、revision 和 grant_revision。旧页面若版本不一致请刷新。
2. PATCH /reports/r1/grants，带本次操作的 Idempotency-Key。示例请求为 `{"revision":5,"grant_revision":0,"changes":[{"recipient_id":"u1","can_view":true,"can_download":false}]}`。未列出的人保持不变。非法对象整份拒绝。重复请求保持同键同参。报告未开放时返回 pending，已开放时立即 active。
3. POST /projects/p1/send 传 `{"report_ids":["r1"],"revisions":{"r1":5},"grant_revisions":{"r1":1}}`。按项检查结果。queued 带 authorized_count、notification_count，仅表示入队。report_grant_required 表示无名单。revision_conflict、grant_revision_conflict 或 invalid_report_recipient 须重读核对，重新确认时更换幂等键。
4. 撤权时重新 GET，再 PATCH 最新两个修订号和对应人员的 can_view=false。下次请求失效。授权不改变报告内容，重试失败通知也不重复开放报告。

**验证与回退**　在 frontend 构建并安装浏览器后，使用 Node 和后端 Python 环境运行 `python backend/check_grants.py`。脚本临时启动仅监听本机的隔离演示服务，Chrome 操作 HR 和上级两个会话。上线前还须验证 PostgreSQL 并发、旧数据和外部回执。如需回退，先限制报告入口并停止投递，备份新增表和事件，禁止直接恢复旧版按管理链放行的访问逻辑。

### 本地恢复和并发演练

在仓库根目录执行 `python backend/drill.py --users 100 --parallel 100`。仅生成临时 SQLite 数据，用进程内 HTTP 请求模拟登录、加载、暂存、交卷和相同请求重试。核对 100 份 85 题答卷与唯一办结事件，再独立备份、恢复，核对完整性、外键和全库逻辑内容。首次运行连接池耗尽，改为每个事件循环最多 12 个使用数据库的请求同时进入，预留后台连接。调整连接池和进程数时需复核该值。

复测两次通过。最后一轮加载、暂存、交卷 p95 分别为 508、1019、605 毫秒。仅为本机短时模拟，不含真实网络、持续十分钟压力、同步生成报告或外部投递。

生产 PostgreSQL 16 交接建议由乙方指定保管人，试点前后和每日用 pg_dump 自定义格式备份，独立加密存储并校验摘要。恢复到隔离空库，禁用消息、同步及外部调用，使用 pg_restore --exit-on-error。核对项目、任务、答案、报告版本、权限、审计行数和抽样内容，记录备份时点、恢复用时与可接受回退窗口。未经核准不覆盖线上库。实际恢复演练和时限仍待乙方确认。
