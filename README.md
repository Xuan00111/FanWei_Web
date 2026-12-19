# 360° 人才测评平台

**12 月 17 日独立原型**可直接用浏览器打开[电脑端](frontend/prototype-1217/index.html)或[移动端](frontend/prototype-1217/mobile.html)。两个入口都使用演示数据，无需启动后端，刷新后恢复初始状态。开发、单文件打包和截图对照见[双端原型说明](frontend/prototype-1217/README.md)。

两套联调入口的 `?preview=1` 均使用 12 月 17 日原型。联调页从 FastAPI 读取数据，原型预览只在浏览器里运行。两边的初始数据可以对照，联调操作不会改动原型。

在 `frontend` 执行 `npm.cmd run build:connected` 后，回到仓库根目录运行 `python tools/run_connected.py --temporary`，打开[电脑端](http://127.0.0.1:18019/)或[移动端](http://127.0.0.1:18019/mobile.html)，点“对照原型”。每次启动都用新库。去掉 `--temporary` 可在本机保留进度，旧版试跑库不会被覆盖。具体账号和操作见[双端试跑说明](tools/connected-guide.txt)。

### 测试数据范围

- `P2026` 使用通用领导力模型和 V1.0 题本。按明细导入 29 人、10 组评价关系、24 人的当期成绩。原型看板上的 86 人和 602 份答卷只有汇总数字，联调页按实际记录统计。
- 孙伟已为王建国答了 12 题，但王建国的名单仍为草稿。此类已发问卷和 4 份异常记录放在 `P2026-T`（作答与异常复核），可单独续答、退回和计分。其余已生效的名单按原型进度生成任务，同一人同一份问卷以个人任务卡为准。只有进度、没有逐题答案的记录按固定规则补齐，已导入的汇总成绩保留原值。
- 往期数据来自原型的 2023 至 2025 年历史快照。2023 年题本 V0.8 没有独立题目表，借用停用的 V0.9 题本，成绩只保留当年的 7 项能力。原型只提供附件名称，未生成附件文件。若首次启动时已不在原型作答期内，新演示库会调整开放时段以便测试。
- 在仓库根目录运行 `node tools/export_prototype.mjs --check` 可比对原型与后端快照。原型更新后，运行 `node tools/export_prototype.mjs` 重新提取数据。已有数据库不自动重置。

| 模式 | 电脑 | 手机 | 数据去向 |
| --- | --- | --- | --- |
| 联调 | [工作台](http://127.0.0.1:5173/) | [移动端](http://127.0.0.1:5173/mobile.html) | 同源 `/api`，权限由后端判断 |
| 原型预览 | [电脑原型](http://127.0.0.1:5173/?preview=1) | [手机原型](http://127.0.0.1:5173/mobile.html?preview=1) | 仅 `DEMO_MODE=true` 可进入。使用乙方样例，操作不写入业务库 |

**[B、C、D 组接口总览](docs/接口文档/README.md)** · [B 组测评与交卷](docs/接口文档/B组测评/README.md) · [C 组异常与计分](docs/接口文档/C组计分/README.md) · [D 组报告与联调](docs/接口文档/D组报告/README.md)

[向乙方演示的操作步骤与进度汇报稿](docs/功能与验收/乙方演示方案-20261216.md)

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

打开 [网页](http://127.0.0.1:5173/) 或 [API 文档](http://127.0.0.1:5173/api/docs)。默认使用 SQLite，演示记录保存在后端工作目录的 `assessment.sqlite3`。从登录页可切换演示角色。用孙伟继续评价王建国，切换至郑HR查看名单、复核异常答卷或操作报告授权。演示环境用模拟投递记录展示 OA 处理结果。

## 工程结构

| 目录或文件 | 用途 |
| --- | --- |
| `frontend/index.html`、`frontend/mobile.html` | 双入口，由 `src/main.js` 根据后端配置引导 |
| `frontend/public/js/`、`frontend/public/css/` | 乙方原型源码与公共组件 |
| `frontend/src/platform.js`、`organization.js` | 登录、角色菜单、待办跳转、组织、审计 |
| `frontend/src/api.ts` | 统一请求、共享数据类型和状态名称 |
| `frontend/src/projects.js`、`assessment.js`、`scoring.js`、`reports.js`、`performance.js` | 项目、答卷、异常、计分、报告、绩效与九宫格 |
| `backend/app/assessment.py` | 项目、题本、评价关系、问卷、回收与进度 |
| `backend/app/results.py` | 异常答卷、计分、报告、审核与发送 |
| `backend/app/delivery.py` | 自动开放调度、OA 投递队列、幂等与失败处理 |
| `backend/app/auth.py`、`organization.py` | 登录、权限、组织同步、审计 |
| `backend/app/integrations.py` | 泛微适配边界、模型 API 及模板降级 |
| `backend/app/models.py`、`schemas.py` | 持久化模型、输入验证与外部数据结构 |
| `compose.yaml`、`.env.example` | PostgreSQL、API、Nginx 整体部署 |
| [功能对照](docs/功能与验收/功能对照.md)、[B组换版前流程与验收](docs/接口文档/B组测评/换版前流程与验收.md) | 功能与验收 |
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

前端使用 Node 22.18+，执行 `npm.cmd run typecheck`、`npm.cmd test` 和 `npm.cmd run test:e2e`（含构建，可设置 `$env:PLAYWRIGHT_CHANNEL="chrome"`）。后端从 `backend` 运行 `python -m unittest discover -s tests`，回归脚本使用临时 SQLite 库。
