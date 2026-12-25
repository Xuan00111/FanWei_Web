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

记录脚本打印的 backup- 前缀目录名。脚本短暂停服，切换 api/app、api/VERSION 和 web，启动后检查本机健康接口。普通切换错误或健康检查失败会尝试恢复原文件并重新启动。脚本不替换 service.env、Nginx、虚拟环境及数据库。应用启动会创建缺失的表，包含 JWT 去重表 oa_used_tickets 和一次性票据表 oa_login_tickets。预检和升级均不调用 OA。若服务已配置外部渠道，服务重启后会继续执行现有队列，请在升级前核查。

确认原站点电脑端和 /mobile.html 均能打开。现有试用站点升级后仍为试用模式。

## 3. 单独启用 OA 联调

- 最新实达配置尚未现场验证。建议保留原试用数据库，在独立业务数据库联调。严禁将含演示人员的数据库切换为真实 OA。保留原服务配置备份。首次业务启动用经授权的管理员工号作为 BOOTSTRAP_ADMIN_ID，按文本保留前导零。仅在空库初始化，已有管理员时不会自动改绑。初始化核对后移除该启动项。
- 按 oa.env.example 将已确认字段逐项写入仅限维护人员可读的 /etc/sendex360/service.env。设置独立 DATABASE_URL、DEMO_MODE=false、COOKIE_SECURE=true、PUBLIC_URL 为正式 HTTPS 根地址，关闭 OA_DAILY_SYNC，保留邮件模拟开关。确保旧的 OA_DELIVERY_URL 不会投递到其他系统。切勿把模板直接覆盖到配置文件。
- 原试用站点含 Nginx Basic Auth。保留试用环境隔离。正式入口要由运维确认使用 OA 访问策略，避免再弹试用密码。保留 HTTPS、/api/ 反代、关闭接口访问日志和请求体记录，确认演示接口禁用后再开放业务站点。使用顶层浏览器导航，避免跨站 iframe。变更 Nginx 前先备份并运行 nginx -t。
- 按下文选择 Token 换票或原 JWT 登录，两个登录开关不能同时开启。收到 E9 注册材料并确认目标环境后再设 OA_E9_ENABLED=true。配置生效需重启 sendex360。错误配置会阻止服务启动。开关启用后请核实 /api/auth/capabilities 返回 demo=false、sso=true。模拟端点及本地测试服务器不在升级包内。

### 推荐联调方式，OA 后台按工号换票

1. 设置 OA_TOKEN_ENABLED=true、OA_JWT_ENABLED=false。OA_ENTRY_URL 填 OA 已登录用户访问的 HTTPS 发起页地址。该页负责取当前会话工号、调用换票接口并输出自动提交表单。若电脑和手机使用不同域名，请先协调到同一个发起页。禁止放开任意来源。
2. 由维护人员使用密钥管理工具生成独立 32 字节随机值，按无填充 Base64URL 编码为 43 字符。仅写入测评后台 OA_TOKEN_SECRET 和 OA 后台密钥存储，通过安全渠道交接。不要使用 JWT、消息应用、员工或服务器的密码。双方同步轮换，切换前停发并等已有票据过期。
3. 原试用版反代会清空 Authorization，且 Basic Auth 占用该请求头。请保留试用环境原配置，在独立业务站点上为换票路径单独转发认证头，仅允许 OA 后台出口访问换票接口。以下示例放入业务 HTTPS server，结合实际代理地址、出口限制和限速规则审核。只对服务器换票入口限制 OA 出口，浏览器登录入口沿用业务站点 /api/ 转发。不得将试用环境直接解除保护。

```nginx
location = /api/auth/sso/token {
    # 在此添加经核对的 OA 出口 allow 规则，保留最后的 deny all
    deny all;
    access_log off;
    client_max_body_size 4k;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization $http_authorization;
    proxy_pass http://127.0.0.1:8000;
}
```

4. 换票使用 HTTPS POST /api/auth/sso/token，Authorization 为 Bearer 加空格和专用凭据。OA 后台只从已认证会话获取 employee_no，按字符串保留前导零。JSON 示例为 `{"employee_no":"0007","device":"mobile"}`。由消息入口进入时将 device、page、id、project 原样传入，缺省进入电脑首页。200 响应包含 token、expires_in（60 秒）和固定 login_url。禁止缓存和记录请求头、表单、返回体。接口不接受浏览器 Origin 或查询参数。
5. 按 2026-12-22 甲方确认的地址栏联调方式，OA 发起页可顶层跳转至返回的 login_url 加 `?token=<本次一次性票据>`（GET）。只能传 token 一个字段，无额外参数；必须使用 HTTPS。直接粘贴地址时无需 Origin；一旦有 Origin 或 Referer，必须来自配置的 OA 发起页所在源。浏览器预取、预渲染与非导航请求不核销。成功为 303，立即跳转到数据库保存的干净业务地址，签发 8 小时站内会话；仍可使用原同源表单 POST 方案。两种方式共用同一 60 秒、单次核销机制。失败时重新从 OA 换票，不复制或重用旧地址。数据库只保存票据摘要。
6. GET 的票据可能短暂出现在浏览器历史及中间代理。只在已授权的独立联调入口开放回调，禁用该路径的代理访问日志、查询记录和缓存，核对上游代理不保留票据，业务页面继续校验会话与权限。不允许为联调直接取消演示站全站密码。换票与回调及登录后的业务页面必须指向同一测试实例；只有开放回调还不代表页面可访问。
7. 本地在 backend 运行 python -m unittest discover -s tests -p test_oa_token.py。frontend 构建后用 node tests/oa/smoke.mjs --token-get 模拟地址栏登录；--token 验证旧 POST 换票，不加参数验证原 JWT 方式。仅使用合成数据，SENDEX_PYTHON 应为已安装后端依赖的 Python，PLAYWRIGHT_CHANNEL 可指定 msedge。上线前另需在真实 OA 电脑和手机端核对跳转与消息回执。

### 备选方式，原 JWT 单点登录

选择原方案时设置 OA_JWT_ENABLED=true、OA_TOKEN_ENABLED=false。

测评系统入口为正式域名下的 /api/auth/sso/jwt。当前按 OA 页面从 OA_ENTRY_URL 同源、以浏览器表单 POST 提交 application/x-www-form-urlencoded 实现，须有匹配的 Origin。签名票据仅放在表单 JWT_OBJ 中。不要把票据拼入 URL。OA_ENTRY_URL 指向 OA 端签发并跳转的页面，不能填测评站点回调地址。

约定 HS256，使用测评应用独立密钥（UTF-8 原文至少 32 字节）。签名字段 OP_CODE、OP_COCODE 分别与 OA_OP_CODE、OA_OP_COCODE 匹配。VERI_TYPE 为 5，USER_ID 为文本工号。STARTTIME 为北京时间 YYYY-MM-DD HH:mm:ss，EXPIRETIMEBYMINUTES 为 1 至 5。建议每次生成唯一 jti。仅接受一次，数据库按在职工号匹配，不会按姓名登录或自动提权。若实际传参、时间格式或签名字段不同，先调整适配器再联调。

请 OA 入口将链接中的 device、page、id、project 字段原样带回表单。device=mobile 或 SOURCEAPPTYPE 为 2、3、4 时进入移动端，否则进入电脑端。支持直接从 OA 菜单登录和从提醒进入指定问卷等站内页面。每个页面独立校验权限。

### 消息提醒约定（2026-12-22）

实达使用泛微 [Token 认证 V3](https://www.showdoc.com.cn/p/1b3374375d38acb1b9f808daa36906ae) 和 [E9 消息推送接口](https://e-cloudstore.com/doc.html?appId=792351d34181448daf1f79357b845696)。应用标识 `OA_E9_APPID` 用于认证。消息来源 `OA_E9_MESSAGE_CODE` 取自泛微后台创建消息来源时生成的编码，请单独填写，并核对相应消息类型是否已关联该来源、接收人是否已启用接收。新环境默认关闭推送，核对配置和白名单后再启用。更新程序时保留已有配置，无需重新注册。

注册、申请令牌和发送消息的 POST 请求统一声明 `Content-Type: application/x-www-form-urlencoded; charset=utf-8`。注册和申请令牌只传请求头，消息表单由 HTTP 客户端编码一次。发送消息时按泛微白名单接口示例传 `appid`、`token` 和 `skipsession=1`。接收人通过表单 `workCodeList` 指定，保留工号前导零。

在有明确联调授权的 OA HTTPS 根地址上，由维护人员使用独立应用注册流程：生成 RSA 客户端公钥（Base64 DER），POST `/api/ec/dev/auth/regist`，请求头为 `appid: OA` 和 `cpk`。成功响应必须同时满足 `status=true` 和 `code=0`，读取 `secrit`（文档中的拼写）及 `spk`，若兼容返回 `secret` 字段，两个值必须一致。现有适配器要求服务端 RSA 公钥至少 2048 位，若现场仍是旧公钥，请让 OA 管理员确认升级方式，不自动降级。

本项目提供显式注册工具 `python -m app.platform.e9_registration --url <经核验的OA-HTTPS根地址> --appid OA --output <私有目录内的新env文件> --confirm-registration`（在 backend 目录运行，Linux/Ubuntu）。该操作可能影响同名应用的现有认证，提前确认后只执行一次；不在普通启动、调度或本轮测试中调用。工具仅将公钥及凭据保存到权限为 0600 的新文件，不覆盖已有文件/配置，不打印返回体，也不申请发送消息。请按安全渠道交接并由维护人员手动配置 `OA_E9_SPK`、`OA_E9_SECRET`。不要使用单点登录换票密钥作为消息应用凭据。

服务端向 `/api/ec/dev/auth/applytoken` 申请 1800 秒令牌。认证要求 `status=true`、`code=0` 且令牌有效。随后向 `/api/ec/dev/message/sendCustomMessageSingle` 提交表单，用 `workCodeList` 指定单个工号，`linkUrl` 和 `linkMobileUrl` 分别指向电脑和手机入口。只发提醒，不创建工作流或发送办结请求。

程序兼容布尔值 `true`、实测的 `{"status":true}` 和 V3 示例格式 `{"status":true,"code":0,"msg":"ok","msgShowType":"none"}`。这些回执只表示接口受理，测试工号未绑定泛微用户时也可能收到相同回执。请核对泛微推送日志和客户端收件情况。仅有 HTTP 200、字符串 "true"、重复字段、相互矛盾或无法解析的回执都不足以确认受理。

旧记录提示「OA 未确认受理」时，先在泛微核对发送时间和收件工号，避免重复通知。升级不会改写或补发历史记录。可安全重试的网络故障最多尝试 3 次。诊断日志仅记录接口名、HTTP 状态和回执类别，不记录请求头、令牌、工号或消息正文。

## 4. 验收与回退

1. 先用授权测试人员和工号验证登录，核对身份、角色及退出。管理员在组织管理预检花名册，确认最高负责人、在职范围及差异后再决定是否写入。原始表中的工号同时用于新账号 ID 与工号，已有其他 ID 的账号需用标准模板保留原 ID。不得按姓名合并。
2. 测试项目仅选授权测试账号。验证发卷和催办、PC 和手机消息链接、正确问卷、未匹配及已停用工号拒绝、过期及重复票据拒绝。用 OA 日志和收件人界面双重核对。不得以健康接口成功代替业务验收。
3. 如需代码回退，在同一升级包目录执行 sudo python3 update.py --rollback backup-实际目录名。脚本会核对版本并保存切换前代码。手工修改过配置时，先恢复本次变更前的配套配置。若服务无法正常启动，请先检查并恢复配置使原服务健康，再使用回退命令。代码回退不回滚业务数据。断电等异常中断时请保留备份目录、原站点和日志，逐项核对三个切换路径后再恢复。
