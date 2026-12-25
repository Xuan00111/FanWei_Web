# Sendex 360 人才测评平台

[新版架构报告](docs/开发与交付/新版架构报告.md) · [API 与交接样例](docs/接口文档/README.md) · [分工与共享字段](docs/开发与交付/四人优化分工与接口约定.md) · [接口与部署](docs/开发与交付/接口与部署.md)

电脑端 `/` 和手机端 `/mobile.html` 使用同一份业务代码和后端会话。开发、Docker、本机试跑和离线包都使用 `frontend` 下的双入口。只有服务端开启演示时，`?preview=1` 才会切换到 12 月 17 日的对照原型。预览使用虚构数据，刷新即重置。

## 本机试跑

已拿到运行包时，完整解压后按包内说明启动。Windows x64 用 `start.cmd`，Apple 芯片 Mac 用 `start.command`。`compare` 每次使用新库，`check` 验证依赖和演示数据。常规启动的数据库按版本保存在 `~/.sendex360/<版本号>/demo.sqlite3`。旧版进度保留在原目录。

从源码启动可用 Python 3.13 与 Node.js 22.18 以上版本。在仓库根目录执行以下 PowerShell 命令。

```powershell
python -m venv backend/.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
Set-Location frontend
npm.cmd ci
npm.cmd run build
Set-Location ..
.\backend\.venv\Scripts\python.exe tools/run_connected.py --temporary --open
```

本机启动程序默认打开[电脑端](http://127.0.0.1:18019/app/)，也可以在同一浏览器中查看[手机端](http://127.0.0.1:18019/app/mobile.html)。如果默认端口已被占用，以终端打印的地址为准。去掉 `--temporary` 可保留进度。

Windows 和 Mac 的 `start`、`compare` 都会通过 `--open` 打开[刷新缓存入口](http://127.0.0.1:18019/app/refresh-cache)。这个入口只请求浏览器刷新本站缓存，随后跳转到 `/app/`。普通菜单跳转不会重复清理缓存。换包后请使用新打开的页面，已打开的标签页不会自动重载。其他浏览器可使用终端打印的 `Refresh cache` 地址。

需要前端热更新和模拟 OA 时，执行 `.\backend\.venv\Scripts\python.exe tools/run_demo.py`。网页、API 和模拟 OA 分别使用 5173、8000、8765 端口，见 [OA 联调步骤](docs/功能与验收/A组OA联调与验收.md)。

### 超级管理员修改问卷与评分

电脑端进入“测评项目管理 → 问卷与评分”，手机端进入“我的 → 问卷与评分”。选择项目和被评人后，可按评价人更正问卷，也可直接核定个人分数。保存时同步最新已发布报告及当前工作版本。详见[操作、接口和升级说明](docs/功能与验收/超级管理员更正问卷与评分.md)。

### 项目总览的排序

项目经办人读取 `GET /api/projects` 和 `GET /api/projects/{id}` 时，返回值包含 `published_at`，例如 `"2026-12-20T12:00:00+00:00"`。该字段取自发布时保存的组织快照，未发布或缺少快照时为 `null`。无需迁移数据库。项目总览按发布时间从新到旧排列，同一时间的项目保留原顺序，没有发布时间的项目排在后面。调整作答周期不会改变发布时间，其他页面的默认项目不受影响。

### 导出原始评价数据

在“数据导出”里选择一个或多个测评项目。可以按部门、被评价者缩小范围。预览只列出提交量和复核状态，点击“导出原始评价数据（Excel）”后才读取当时已提交的答卷。项目经办人无需等待关卷、计分或报告开放。待复核和无效答卷单独标明状态，人工计分时可筛选“有效”。未提交、已退回且尚未重交的答卷不在文件中。

Excel 按项目分表，每份答卷占一行。评分题保留数值，开放题保留原文。题目对照表列出各评价关系的题干。答卷序号只在本次导出的项目表内使用。文件包含被评价者信息、评价关系和导出水印，不提供评价人姓名、工号或账号。开放题可能包含填写者主动写入的个人信息，请按授权范围保管。

客户端向 `POST /api/exports/evaluations` 提交范围，例如 `{"projects":["P2026","P2026-T"],"department":"","people":[]}`。默认仅预览，正式导出加 `?preview=false`。两次请求均校验账号导出限制和全部项目经办权限。后端直接读取当前提交记录，无需迁移数据库。原有单项目 `answers.csv` 接口不变。

“报告状态汇总”仍按整个项目导出 CSV。“对比分析”的匿名统计仍只使用已开放的授权报告，并执行最小样本量规则。

### 测试数据范围

- `P2026` 使用通用领导力模型和 V1.0 题本。按明细导入 29 人、10 组评价关系、24 人的当期成绩。原型看板上的 86 人和 602 份答卷只有汇总数字，联调页按实际记录统计。
- 孙伟已为王建国答了 12 题，但王建国的名单仍为草稿。此类已发问卷和 4 份异常记录放在 `P2026-T`（作答与异常复核），可单独续答、退回和计分。其余已生效的名单按原型进度生成任务，同一人同一份问卷以个人任务卡为准。只有进度、没有逐题答案的记录按固定规则补齐，已导入的汇总成绩保留原值。
- 往期数据来自原型的 2023 至 2025 年历史快照。2023 年题本 V0.8 没有独立题目表，借用停用的 V0.9 题本，成绩只保留当年的 7 项能力。原型只提供附件名称，未生成附件文件。若首次启动时已不在原型作答期内，新演示库会调整开放时段以便测试。
- 在仓库根目录运行 `node tools/export_prototype.mjs --check` 可比对原型与后端快照。原型更新后，运行 `node tools/export_prototype.mjs` 重新提取数据。已有数据库不自动重置。

## Docker Compose

```powershell
Copy-Item .env.example .env
# 编辑 .env，设置 PostgreSQL 密码与访问地址
docker compose up -d --build
```

Compose 默认绑定服务器本地的 `8080`，A 在公网上线时使用经批准的 HTTPS 反代转发到该端口。正式环境使用独立数据库、关闭演示身份、设置安全 Cookie，并配置真实 SSO、组织与通知适配器。数据库首次启动创建表，后续升级须先补数据库迁移。

## 验证与打包

在 `backend` 用项目虚拟环境执行 `python -m unittest discover -s tests`。在 `frontend` 执行 `npm run typecheck`、`npm test`、`npm run test:e2e`。最后一条命令构建页面，先跑模拟接口测试，再启动临时 FastAPI 服务做端到端验证。浏览器默认用 Playwright Chromium，也可设置 `PLAYWRIGHT_CHANNEL=chrome`。`SENDEX_PYTHON` 可指定后端解释器，`SENDEX_SHOTS` 可指定布局截图目录。原型对照单独执行 `npm run test:reference`。

发布版号以 [VERSION](VERSION) 为准。Git 工作区干净且依赖装好后，在 Windows x64 的 Python 3.13 虚拟环境中运行以下命令。将示例路径换为已校验的 Mac 修复版依赖包。

```powershell
.\backend\.venv\Scripts\python.exe tools/package_connected.py ..\releases --mac-kit "D:\kits\Sandex360-Mac.zip"
```

新建的 `v<版本号>` 目录含三个 ZIP、`manifest.json`、`SHA256.txt` 和 `files.csv`。同一目录拒绝覆盖。脚本可以用 `--target windows`、`--target mac` 或 `--target source` 单独打包。重新发布时递增版号并先提交代码。源码包可用于开发和测试，重新制作发行包要在对应的 Git 工作树中执行。
