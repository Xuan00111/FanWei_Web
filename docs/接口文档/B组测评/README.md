# B 组测评接口核对表

> 以下资料保留原核对时的结果。最新人员范围、版本参数及交接规则见 [A 组 0.2.0](../A组平台/README.md)。

2026-12-14 · 对照 B 组评审稿 v0.1 和 FanWei_Web 主分支 `c24180c` · 供 A、B 联调使用

清单引用旧版 `197f5e0`。按第 2 节拆分请求方法与路径，46 项中 30 项已登记，16 项缺失。路径参数名已统一比较。已登记仅表示同方法、同路径存在，字段与权限仍需看下表。第 4、5 节的事件与跨组约定未计入此数量。

[接口总览](../README.md) · [B 组原始评审稿](接口需求评审稿.md) · [换版前流程与验收](换版前流程与验收.md) · [C 组计分](../C组计分/README.md) · [分工与共享字段](../../开发与交付/四人优化分工与接口约定.md)

## 建议先核对的行为

| 本地模拟验证 | 实际结果 |
| --- | --- |
| 主管提交未含本人自评的名单 | 400，当前请求必须显式包含自评 |
| 默认全审模式，未发布项目提交名单，再由 HR 批准 | 提交和批准均为 200，项目转为 active。与 B 组要求的发布顺序冲突 |
| 被评人读取逐人进度明细及本人工作台 | 明细 403，工作台 200。个人页面取工作台汇总 |
| 评价人暂存、旧版本重复保存、缺必答题交卷 | 暂存返回 pending 和新 revision，旧版本 409，缺答 400 |

使用临时 SQLite 和虚构人员。其余项目依照 OpenAPI 与代码核对。未连接正式 OA，未复核原始 Excel 与会议录音。

## 接口逐项核对

下表均省略 `/api` 前缀。p 为项目，s 为被评人，t 为作答任务，v 为拟议题本版本。


### A 组公共接口

| 页面动作 | 现有路由 | 缺少的路由 | 当前接法和差异 |
| --- | --- | --- | --- |
| 登录和返回目标页 | `GET /auth/sso/start`<br>`GET /auth/sso/callback` | — | 已有 todo、rel-hr、survey、my-report 的受控回跳。选人、审核传 page、id、project。真实 OA 协议待乙方确认。 |
| 加载角色菜单 | `GET /auth/me` | — | 当前取 id、name、department、role、manager_id、active。没有 roles[]、permissions[]、scope 和组织快照。角色是单值，评价人和被评人按任务判断。 |
| 按部门找人 | `GET /people` | `GET /departments` | 人员查询仅 HR 和平台管理员使用。当前按平面部门名展示，暂无部门树、服务端关键词和游标分页。 |
| HR 选被评人 | `GET /assignable` | — | HR 和平台管理员可查在职人员。部门筛选、下级范围和上级缺失提示未按清单提供。 |
| 管理者选评价人 | — | `GET /projects/{p}/relations/{s}/candidates` | 现有关系详情附带全部在职候选人，能管理该被评人不等于可看全员。接真实名册前，A、B 需确认查询与提交的范围校验，不能只靠前端隐藏。 |
| 查投递结果 | `GET /deliveries`<br>`POST /deliveries/{key}/retry` | — | 可查最近 200 条记录，失败项可重试。无项目或批次筛选，投递成功与业务办结分开看。 |

### 题本、项目和评价关系

| 页面动作 | 现有路由 | 缺少的路由 | 当前接法和差异 |
| --- | --- | --- | --- |
| 能力模型配置 | — | `GET /competency-models`<br>`POST /competency-models`<br>`GET /competency-models/{id}` | 已有题目维度字段，尚无单独的能力模型树和版本接口。 |
| 上传预检、确认入库 | — | `POST /banks/imports/preview`<br>`POST /banks/imports/{import_id}/confirm` | 题本可用 JSON 创建。绩效 Excel 导入不处理题本。预检、警告确认和入库是新增工作。 |
| 创建、查阅和发布题本 | `GET /banks`<br>`POST /banks` | `GET /banks/versions/{v}`<br>`POST /banks/versions/{v}/publish` | 按名称递增版本。项目 bank_id 关联具体题本记录，不能按名称取最新版。没有独立发布接口。 |
| 编辑草稿、复制旧版 | — | `PATCH /banks/versions/{v}`<br>`POST /banks/versions/{v}/copy` | 当前可通过新建同名题本生成新版本。没有草稿修改或复制接口。 |
| 发起、查询项目 | `GET /projects`<br>`POST /projects`<br>`GET /projects/{p}` | — | 使用 bank_id、participants、rules 等已有字段。没有清单中的快照和允许操作列表。automatic_relationships 默认 false。 |
| 修改、发布前检查 | — | `PATCH /projects/{p}`<br>`POST /projects/{p}/precheck` | 发布时有部分检查，缺少独立预检结果和项目修改入口。 |
| 发布与结束 | `POST /projects/{p}/publish`<br>`POST /projects/{p}/close` | — | 发布返回 queued、needs_hr，结束返回 status。无清单中的版本参数和完整统计。当前全审模式能由草稿直接审核激活。 |
| 关系看板、查看名单 | `GET /projects/{p}/relationship-status`<br>`GET /projects/{p}/relations/{s}` | — | 详情含 assignments、candidates、rule、review、exemption。缺口读取 rule.shortages。直属主管和管理人员的授权范围待对齐。 |
| 提交指定名单 | `PUT /projects/{p}/relations/{s}` | — | 当前 assignments 必须含本人自评，总数上限 25。保存草稿用 submit=false 查询参数。关系请求不校验 revision。数据库任务行数量不等于已发卷数。 |
| HR 处理豁免 | `POST /projects/{p}/relations/{s}/{decision}` | — | approve 或 reject。仅 HR 和平台管理员可操作。不接收审核原因、版本，当前通过可直接激活草稿项目。 |
| 更换评价人 | — | `POST /projects/{p}/relations/{s}/replacements` | 通用 decision 路由只处理审核，不支持替换人员。换人和已答卷保留规则待业务确认。 |

### 答卷、进度和催办

| 页面动作 | 现有路由 | 缺少的路由 | 当前接法和差异 |
| --- | --- | --- | --- |
| 我的工作 | `GET /tasks/workspace`<br>`GET /tasks` | — | workspace 返回 assignments、progress。任务列表另读 tasks。尚无清单中的完整分组。 |
| 进入问卷 | `GET /tasks/{t}`<br>`POST /tasks/{t}/start` | — | 已有版本、轮次、writable 等。首次 start 后使用新 revision，重复开始不重置计时。没有完整禁用原因。 |
| 暂存与交卷 | `PUT /tasks/{t}/answers` | — | 全量提交 answers、revision、submit。响应 status、revision。暂存仍为 pending，过期版本 409，缺必答项 400。无独立回执或强制轮次校验。 |
| HR 看回收 | `GET /projects/{p}/progress` | — | 已有 assigned、submitted、in_progress、groups。提交数不代表计分有效数。暂无完整筛选和待审、重填等汇总。 |
| 员工看本人进度 | `GET /projects/{p}/progress/{s}` | — | 此明细限 HR 和平台管理员，包含评价人姓名和任务 ID。本人进度改读 GET /api/tasks/workspace 的 progress，保持明细权限。 |
| 通知及计划 | `PUT /projects/{p}/templates`<br>`GET /projects/{p}/reminder-schedule`<br>`PUT /projects/{p}/reminder-schedule` | — | 模板和 days_before 已有。时区、发送窗口和逾期规则没有按清单配置。 |
| 催指定、催答卷 | `POST /projects/{p}/relations/{s}/reminders/queue`<br>`POST /projects/{p}/remind` | — | 已有催指定与催答卷。催答卷返回 queued、skipped。没有完整批次、原因及失败明细。 |
| 延期 | — | `PATCH /projects/{p}/deadline`<br>`PATCH /tasks/{t}/deadline` | 项目和单任务延期均待业务确认。异常重发不代表已获延期。 |

## 跨组事项

- **A、B** 可先沿用现有字段。人员权限、审核与代选能否兼任、未发布能否发卷需要对齐。当前错误主体多为 `detail`。没有统一的 `Idempotency-Key` 约定，不能假定写请求可任意重试。
- **B、C** 名单最低人数、计分有效人数和匿名展示人数分开确认。保留 `task_id` 与 `attempt` 的组合，避免退回一份答卷影响同一人的其他任务。
- **B、D** 历史项目按绑定的题本版本取题。报告审核、开放和消息投递分开判断。提交问卷和关闭项目不等于开放报告。
- **OA 事件** 当前代码已有选人、豁免审核、任务创建、提醒、办结和关闭项目时的任务撤销。新提的异常审核通知、选人和豁免待办办结、换人撤销及完整回执仍需逐项对齐。业务事件经后端处理，前端不直连 OA。
- **待乙方确认** 题本标题 110 与清单统计 108 的差异、是否分卷、总人数上限、谁能选人、跨部门范围、换人与延期。以上均为待确认事项。

## 核对依据

- [当前代码](https://github.com/Xuan00111/FanWei_Web/tree/c24180c/backend/app) 中的 `auth.py`、`organization.py`、`assessment.py`、`assessment_workflow.py`、`schemas.py`、`delivery.py`。
- [当前分工](https://github.com/Xuan00111/FanWei_Web/blob/c24180c/docs/开发与交付/四人优化分工与接口约定.md) 和 [接口与部署](https://github.com/Xuan00111/FanWei_Web/blob/c24180c/docs/开发与交付/接口与部署.md)。
- 本地演示启动后可查看 [接口文档](http://127.0.0.1:5173/api/docs) 和 [OpenAPI JSON](http://127.0.0.1:5173/api/openapi.json)。
