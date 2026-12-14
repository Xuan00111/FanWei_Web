# A 组公共接口 0.2.0

2026-12-14 · 本地联调版本。[OpenAPI](openapi-0.2.0.json) · [四种模拟身份](模拟身份.json) · [总览](../README.md)

运行 `python tools/run_demo.py`。预览模式不写入数据库。以下路径均省略 `/api`，由 `frontend/src/api.ts` 统一添加。正式环境关闭演示和在线 OpenAPI。静态清单来自演示配置，未开放真实 OA 或外部模型。

## B 组接入

- `GET /auth/me` 保留旧字段，新增 `user_id, roles, permissions, scope, department_id, position, org_snapshot_id, synced_at`。模拟身份中的评价人和被评人属于业务身份，基础角色均可为 employee。
- 管理员导入花名册时可传 `department_id, parent_department_id, position`。每个父部门须有人员记录。旧花名册只传部门名时按名称生成平面部门 ID，同名部门需要乙方提供唯一编码。导入会更新组织版本，导入人员没有模拟跨部门权限。
- HR 或平台管理员用 `GET /departments` 查询根节点，传 `parent_id` 查下一级。`GET /people` 与 `GET /assignable` 支持 `keyword, department_id, include_children`。旧调用返回数组，带 `cursor=0&limit=50` 返回 `items, total, next_cursor`。
- `GET /projects/{p}/relations/{s}/candidates?relation=peer&keyword=周` 返回分页结果。主管仅可为直属下属选人。跨部门仅允许本地预置模拟人员，正式环境等待乙方确认。旧关系详情、提交、批准共用范围检查。草稿项目须先发布。发布时冻结组织信息，HR 用 `GET /projects/{p}/organization-changes` 查调岗和停用差异。历史项目缺少快照时返回 404，不伪造历史。
- 保存答案带 `attempt`、最新 `revision` 和完整 `answers`。冲突返回 409。交卷返回 `receipt_id`，它是办结事件标识，实际投递结果单独查询。`status` 为作答状态，`disposition` 为计分有效性。题本 `bank_version_id` 仍指向项目锁定的 `bank_id`。

## D 组接入

- `GET /reports/{id}` 读取 `revision`。编辑使用 `PUT /reports/{id}?revision=当前值`，正文保留原有四段必填文字和可选反馈。送审、通过、客户确认、退回使用 `POST /reports/{id}/{action}?revision=当前值`，每次成功后换用新版本。过期版本返回 409。正式环境要求状态操作提供版本，演示环境兼容旧请求。
- HR 或平台管理员在获得客户确认后登记 `confirm`。服务端记录操作者、时间、版本和动作。`POST /projects/{p}/send` 请求示例为 `{"report_ids":["r1"],"revisions":{"r1":3}}`。正式环境缺失版本或版本过期返回单项 `revision_conflict`。报告开放与通知送达分开处理。
- 管理人员用 `GET /integrations/status` 查看模型、登录、花名册和消息配置是否齐备，配置状态不等于联调成功。`GET /deliveries` 支持 `project, event, batch_id, report_id, status`。失败通知使用 `POST /deliveries/{key}/retry`，不重新发布报告。

## 重试与升级

发布、名单审核、交卷、异常处置、两类催办和报告批量开放支持请求头 `Idempotency-Key`。同一个人重试同一次操作时保持键和参数不变，参数变化返回 409。标准错误保留 `detail` 并增加 `code, message, request_id, details`。并发冲突先重新读取服务端状态。

新增表 `directory_entries`、`directory_version`、`project_publications`、`operation_receipts` 由现有启动流程建表，不修改原表。已有账号没有模拟标记，旧演示库需要用全新临时库测试跨部门场景。上线前须在测试库验证备份恢复、正式权限及回执保留周期。新增 OA 事件 `relation_assignment_complete`、`relation_exemption_review_complete`、`anomaly_review` 需通过乙方确认映射，真实模型和消息回执仍待联调。
