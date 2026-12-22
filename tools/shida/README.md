# 360 测评系统 · 实达 OA 联调版升级说明

供服务器维护人员使用。此包只升级 Ubuntu 上的应用代码，适用于此前交付的 Sendex360-Ubuntu-1bbdc2f（2026.12.21.1）标准安装。实际服务器版本以预检为准。未包含员工数据、生产配置或接口凭据。保留现有试用站点的访问保护，不自动开启真实 OA。

## 1. 在维护窗口前核对

- 适用环境为 Ubuntu 24.04、原 Python 3.12 虚拟环境、PostgreSQL、Nginx 和 sendex360.service。无新增依赖。请先备份数据库并确认可恢复，另存 /etc/sendex360 和现有 Nginx 配置。不要运行首次安装器。
- 将压缩包及同名 .sha256 放在站点目录外的私有目录，核对交付的校验值。用实际文件名替换下方的 PACKAGE。解压后进入同名目录。仅运行经过核验的脚本。
- 确认服务运行目录是 /www/wwwroot/assess/api，前端目录为 /www/wwwroot/assess/web，服务用户为 sendex360。请核实目标目录没有被其他进程改写，/opt/sendex360 与站点位于同一文件系统。

```sh
sha256sum -c PACKAGE.tar.gz.sha256
tar -xzf PACKAGE.tar.gz
cd PACKAGE
sha256sum -c SHA256SUMS
sudo python3 update.py
```

预检检查服务状态、健康接口、运行依赖和新旧文件指纹。如不匹配，先核对线上差异，保留已有定制文件，勿强制覆盖。

## 2. 仅更新代码

确认备份可用且已获维护授权后，在解压目录运行。

```sh
sudo python3 update.py --apply
curl -fsS http://127.0.0.1:8000/api/health
```

记录脚本打印的 backup- 前缀目录名。脚本短暂停服，切换 api/app、api/VERSION 和 web，启动后检查本机健康接口。普通切换错误或健康检查失败会尝试恢复原文件并重新启动。脚本不替换 service.env、Nginx、虚拟环境及数据库。应用启动会创建缺失的表，包含登录票据去重表 oa_used_tickets。预检和升级均不调用 OA。若服务已配置外部渠道，服务重启后会继续执行现有队列，请在升级前核查。

确认原站点电脑端和 /mobile.html 均能打开。现有试用站点升级后仍为试用模式。

## 3. 单独启用 OA 联调

- 最新实达配置尚未现场验证。建议保留原试用数据库，在独立业务数据库联调。严禁将含演示人员的数据库切换为真实 OA。保留原服务配置备份。首次业务启动用经授权的管理员工号作为 BOOTSTRAP_ADMIN_ID，按文本保留前导零。仅在空库初始化，已有管理员时不会自动改绑。初始化核对后移除该启动项。
- 按 oa.env.example 将已确认字段逐项写入仅限维护人员可读的 /etc/sendex360/service.env。设置独立 DATABASE_URL、DEMO_MODE=false、COOKIE_SECURE=true、PUBLIC_URL 为正式 HTTPS 根地址，关闭 OA_DAILY_SYNC，保留邮件模拟开关。确保旧的 OA_DELIVERY_URL 不会投递到其他系统。切勿把模板直接覆盖到配置文件。
- 原试用站点含 Nginx Basic Auth。保留试用环境隔离。正式入口要由运维确认使用 OA 访问策略，避免再弹试用密码。保留 HTTPS、/api/ 反代、关闭接口访问日志和请求体记录，确认演示接口禁用后再开放业务站点。使用顶层浏览器导航，避免跨站 iframe。变更 Nginx 前先备份并运行 nginx -t。
- 先配置 OA_JWT_ENABLED=true 及对应字段。收到 E9 注册材料并确认目标环境后再设 OA_E9_ENABLED=true。配置生效需重启 sendex360。错误配置会阻止服务启动。开关启用后请核实 /api/auth/capabilities 返回 demo=false、sso=true。模拟端点及本地测试服务器不在升级包内。

### 单点登录约定，待实达确认

测评系统入口为正式域名下的 /api/auth/sso/jwt。当前按 OA 页面从 OA_ENTRY_URL 同源、以浏览器表单 POST 提交 application/x-www-form-urlencoded 实现，须有匹配的 Origin。签名票据仅放在表单 JWT_OBJ 中。不要把票据拼入 URL。OA_ENTRY_URL 指向 OA 端签发并跳转的页面，不能填测评站点回调地址。

约定 HS256，使用测评应用独立密钥（UTF-8 原文至少 32 字节）。签名字段 OP_CODE、OP_COCODE 分别与 OA_OP_CODE、OA_OP_COCODE 匹配。VERI_TYPE 为 5，USER_ID 为文本工号。STARTTIME 为北京时间 YYYY-MM-DD HH:mm:ss，EXPIRETIMEBYMINUTES 为 1 至 5。建议每次生成唯一 jti。仅接受一次，数据库按在职工号匹配，不会按姓名登录或自动提权。若实际传参、时间格式或签名字段不同，先调整适配器再联调。

请 OA 入口将链接中的 device、page、id、project 字段原样带回表单。device=mobile 或 SOURCEAPPTYPE 为 2、3、4 时进入移动端，否则进入电脑端。支持直接从 OA 菜单登录和从提醒进入指定问卷等站内页面。每个页面独立校验权限。

### 消息提醒约定，待实达确认

使用已注册的泛微 E9 应用，OA_E9_URL 为可达的 HTTPS OA 根地址。配置已分配的应用标识、消息来源编码、应用注册返回的系统公钥和应用凭据。当前按 Base64 DER 格式 RSA 公钥（至少 2048 位）、PKCS#1 v1.5 加密和注册返回的 secrit 原文适配。密钥走安全渠道，勿发到群聊。确认出口 IP 白名单、实际密钥格式及接口回执。程序不主动注册或覆盖原应用。

服务端向 /api/ec/dev/auth/applytoken 申请令牌，再向 /api/ec/dev/message/sendCustomMessageSingle 发送表单。使用 workCodeList 按单个工号投递，并设置 linkUrl 和 linkMobileUrl。只发提醒，不创建工作流或发送办结请求。返回 true 表示 OA 已受理，请核对 OA 日志和测试人员实际收件情况。可安全重试的网络故障最多尝试 3 次，结果未知时先查 OA 日志再决定是否手工重试。

## 4. 验收与回退

1. 先用授权测试人员和工号验证登录，核对身份、角色及退出。管理员在组织管理预检花名册，确认最高负责人、在职范围及差异后再决定是否写入。原始表中的工号同时用于新账号 ID 与工号，已有其他 ID 的账号需用标准模板保留原 ID。不得按姓名合并。
2. 测试项目仅选授权测试账号。验证发卷和催办、PC 和手机消息链接、正确问卷、未匹配及已停用工号拒绝、过期及重复票据拒绝。用 OA 日志和收件人界面双重核对。不得以健康接口成功代替业务验收。
3. 如需代码回退，在同一升级包目录执行 sudo python3 update.py --rollback backup-实际目录名。脚本会核对版本并保存切换前代码。手工修改过配置时，先恢复本次变更前的配套配置。若服务无法正常启动，请先检查并恢复配置使原服务健康，再使用回退命令。代码回退不回滚业务数据。断电等异常中断时请保留备份目录、原站点和日志，逐项核对三个切换路径后再恢复。
