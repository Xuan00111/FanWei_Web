# Sendex 360 乙方内部版部署与回退

内部版供乙方员工使用。每个站点单独运行应用和 PostgreSQL。首次部署使用空库，管理员按本企业名册邀请员工。该版本不提供演示选人、泛微登录或泛微组织同步。

## Ubuntu 单机部署

资源有限或无法拉取容器镜像时，可用 Ubuntu 的 PostgreSQL 16、Nginx、Python 3.12 虚拟环境和 systemd 运行同一份程序。单机方式与下文 Compose 方式任选其一。单机部署使用独立的无登录系统用户和同名数据库角色，通过 Unix 套接字与 peer 身份验证连接，数据库不开放公网端口。

后端环境设置 `SENDEX_INTERNAL=true`、`DEMO_MODE=false`、`COOKIE_SECURE=true`、`PUBLIC_URL=https://站点地址`，另设专用 `DATABASE_URL`。在 backend 目录以服务用户执行 `python -m app.internal_setup --init - --init-only`，从标准输入读取私有名册。由 systemd 运行 `uvicorn app.main:app --host 127.0.0.1 --port 18762 --workers 1 --proxy-headers --forwarded-allow-ips=127.0.0.1 --no-access-log`。

Nginx 仅通过 HTTPS 提供 `frontend/dist-internal` 的内容，并把 `/api/` 请求代理至本机后端。覆盖客户端转发地址头，关闭凭证请求的访问日志。首次激活由运维在相同环境下以服务用户交互执行 `python -m app.internal_setup`。备份采用 `pg_dump -Fc`，恢复到隔离库后核对。回退时切回先前发布目录并重启专用服务，保留当前库和备份。

## Compose 目录和端口

- 用单独的发布目录存放程序，每次更新保留上一个版本。程序压缩包只带后端源码、已构建的内部版网页、模板和部署文件。
- 独立保管数据库密码、私有名册、发件配置和备份。它们不进入代码、网页目录或发布包。名册只在首次建库时通过标准输入传给初始化程序。
- Compose 项目名固定为 `sendex-internal`，使用专用卷 `sendex-internal_internal_data`。首次安装前核对这个项目名、卷名和端口均未被占用。数据库和 API 不发布主机端口。网页只监听 `127.0.0.1:18761`，由已有 HTTPS 反向代理转发。
- 将 `deploy/internal.env.example` 复制到仅运维可读的目录，例如 `/srv/sendex-internal/private/site.env`。将 `PUBLIC_URL` 设置为真实 HTTPS 源地址，不带路径和结尾斜杠。`POSTGRES_PASSWORD` 使用本次部署单独生成的随机值。邮件目录为空时只提供线下码。

## 首次部署

在 Linux 服务器使用 Docker Compose v2。以下命令在本次发布目录执行，`ROSTER` 指向服务器临时受控文件。也可在本机通过 SSH 标准输入传送内容，省去服务器名册文件。不要把密钥、名册内容或激活码放进命令参数。

```sh
set -eu
umask 077
SITE_ENV=/srv/sendex-internal/private/site.env
ROSTER=/srv/sendex-internal/private/roster.json
internal_compose() {
    docker compose --env-file "$SITE_ENV" -p sendex-internal -f compose.internal.yaml "$@"
}
internal_compose config --quiet
internal_compose build backend
internal_compose up -d --wait database
internal_compose run --rm -T backend python -m app.internal_setup --init - --init-only < "$ROSTER"
internal_compose up -d --wait backend web
curl -fsS http://127.0.0.1:18761/api/health
curl -fsS http://127.0.0.1:18761/api/auth/capabilities
```

初始化会校验工号、主管关系、姓名、部门、邮箱格式和唯一的首位在职超级管理员。初始化失败时回滚事务，已有业务库会拒绝再次初始化。管理员初次授权取自受控名册。后续网页导入不会按职务或外部角色提权。

用现有 HTTPS 站点为内部版配置独立的域名。外层代理须覆盖客户端传入的真实地址头，保留原始主机名。只修改这个独立站点。示例中的端口需与 `INTERNAL_WEB_PORT` 一致。

```nginx
location / {
    proxy_pass http://127.0.0.1:18761;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    client_max_body_size 5m;
}
```

证书和外部地址就绪前，不要开放公网登录。核对 `/api/auth/capabilities` 返回 `internal=true`、`demo=false`、`sso=false`。未登录访问 `/api/accounts` 返回 401。演示账号列表、演示登录和泛微入口均返回 404。

## 首位管理员和日常维护

运维核实首位管理员身份后在交互式终端执行下列命令。首次注册输入工号和当次显示的激活码，由本人设置密码。激活码 15 分钟有效，重签后旧码失效。请勿将终端内容转入日志。

```sh
internal_compose run --rm backend python -m app.internal_setup
```

如唯一的超级管理员无法通过个人邮箱找回密码，运维核实其身份后，可在上面的命令末尾加 `--recover-admin 工号`，由本人在“忘记密码”中使用线下重置码。所有已登录设备在重置成功后退出。普通员工由超级管理员核准并签发单人线下码或邮件邀请。

可选发件配置放在 `INTERNAL_MAIL_DIR` 下，目录仅供后端容器只读挂载。账号通知读取 `accounts.json` 的 `enabled` 与 `accounts`，测评邮件读取 `notifications.json` 的 `enabled` 和 `company`、`hr`。发件账号字段为 `address`、`host`、`port`、`security`、`username` 和 `password`，加密方式为 `ssl` 或 `starttls`。仅在核准发件箱和测试收件范围后打开 `enabled`。首次注册邮件有效期 24 小时，验证和重置链接为 15 分钟。共享邮箱无法接收账号凭证或测评邮件。站内消息不依赖外部服务。

## 发布、备份和回退

1. 记录当前程序包校验值、站点配置和数据库卷。暂停新邀请与答题写入。用 `internal_compose exec -T database pg_dump -U sendex_internal -d sendex_internal -Fc > "$BACKUP"` 备份到受控的新文件。单独备份环境和邮件配置。
2. 在独立的空库中用 `pg_restore --exit-on-error --no-owner` 演练恢复，核对人员、授权、项目、答卷和审计记录。恢复环境始终关闭邮件并隔离外部访问。不要把恢复库接回当前站点。
3. 切换到新发布目录，继续使用同一个项目名和同一份受控配置。执行 `internal_compose up -d --build --wait`。更新时跳过 `--init`，核对登录、登录限制和业务数据。
4. 回退时先停止本次的网页和 API。数据结构兼容时从上一个发布目录重建服务。需要恢复数据时先把备份恢复到新卷，核对切换后新增的业务记录。保留旧卷，禁止使用 `down -v`。

## 本版接口及验证

新增五张专用表，分别记录站点初始化、任职资料、账号凭据、一次性凭证与限流计数。继续使用平台的人员、工号、会话和审计表。凭证关联人员 ID，管理员可查看操作记录，无法读取密码。普通员工和测评管理员不能管理企业账号。

- 员工使用 `POST /api/auth/login`、`/api/auth/redeem`、`/api/auth/forgot`、`/api/auth/password` 和 `/api/auth/logout`。
- 超级管理员使用 `GET /api/accounts`、`GET /api/accounts/history?user_id=...` 及 `POST /api/accounts/actions`，角色调整沿用 `PUT /api/people/{person}/role`。
- 组织导入支持原模板，内部版另识别地区、组、职务、英文名。新增人员须填写唯一工号。表格中的空邮箱保留现值，在账号管理中可明确清空。示例人员可用 `{"id":"test-01","name":"测试员工","employee_no":"T001","department":"测试组","job_title":"部员","region":"总部","team_name":"测试组","active":true}`。
- 源码验证分别在 backend 运行 `python -m unittest discover -s tests`，在 frontend 运行 `npm run typecheck`、`npm test`、`npm run test:e2e` 和 `npm run test:internal`。测试使用临时虚构组织和模拟发件渠道。
