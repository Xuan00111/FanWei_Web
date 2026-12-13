# 360° 人才测评平台

本仓库包含 360° 人才测评平台的前后端源码、部署配置和技术文档。前端沿用 360 交互原型的配色、布局、角色菜单及工作流。参见[功能对照](docs/功能与验收/功能对照.md)了解当前实现范围。

## 本地启动（Windows PowerShell）

已安装前后端依赖后，在仓库根目录用后端虚拟环境的 Python 运行 `python tools/run_demo.py`，可同时启动网页、独立临时数据库和本机模拟 OA。演示结束按 Ctrl+C，重启会重置数据。详见 [A 组 OA 联调与验收](docs/功能与验收/A组OA联调与验收.md)。

打开两个终端，从本目录分别执行：

后端终端：
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

前端终端：
```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

打开 [网页](http://127.0.0.1:5173/) 或 [API 文档](http://127.0.0.1:5173/api/docs)。默认使用 SQLite，演示记录保存在后端工作目录的 `assessment.sqlite3`。从登录页可切换演示角色。以演示评价人王佳提交周明的待办，以 HR 角色关闭回收、计分、生成报告、提交审核、记录客户确认并发送。演示环境用模拟投递记录展示 OA 处理结果。

## 工程结构

| 目录或文件 | 用途 |
| --- | --- |
| `frontend/src/App.vue` | 登录、角色菜单、工作台和深链接 |
| `frontend/src/views/` | 测评组织、作答、报告与对比、配置与审计 |
| `frontend/src/api.ts` | API 请求及共享的数据类型 |
| `frontend/src/styles/` | 原型样式基线及响应式平台补充 |
| `backend/app/assessment.py` | 项目、题本、评价关系、问卷、回收与进度 |
| `backend/app/results.py` | 异常答卷、计分、报告、审核与发送 |
| `backend/app/delivery.py` | 自动开放调度、OA 投递队列、幂等与失败处理 |
| `backend/app/auth.py`、`organization.py` | 登录、权限、组织同步、审计 |
| `backend/app/integrations.py` | 泛微适配边界、模型 API 及模板降级 |
| `backend/app/models.py`、`schemas.py` | 持久化模型、输入验证与外部数据结构 |
| `compose.yaml`、`.env.example` | PostgreSQL、API、Nginx 整体部署 |
| [功能对照](docs/功能与验收/功能对照.md)、[B组测评流程与验看](docs/功能与验收/B组测评流程与验看.md) | 功能与验收 |
| [四人优化分工与接口约定](docs/开发与交付/四人优化分工与接口约定.md)、[接口与部署](docs/开发与交付/接口与部署.md) | 开发与交付 |
| [项目资料](docs/项目资料/README.md) | 需求评审、会议纪要、排期与分工、产品原型和泛微对接资料 |

## Docker Compose

```powershell
Copy-Item .env.example .env
# 编辑 .env，设置 PostgreSQL 密码与访问地址
docker compose up -d --build
```

Compose 默认绑定服务器本地的 `8080`，A 在公网上线时使用经批准的 HTTPS 反代转发到该端口。正式环境使用独立数据库、关闭演示身份、设置安全 Cookie，并配置真实 SSO、组织与通知适配器。数据库首次启动创建表，后续升级须先补数据库迁移。

## 验证

前端使用 `npm.cmd exec vue-tsc -- --noEmit` 及 `npm.cmd run build`。后端从 `backend` 运行 `python -m unittest discover -s tests`，回归脚本使用临时 SQLite 库。
