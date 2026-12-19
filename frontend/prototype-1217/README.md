# 12 月 17 日双端原型

双击本目录的 [index.html](index.html) 或 [mobile.html](mobile.html) 即可试用。保留同目录的 `js/` 和 `css/` 文件夹。只需要单个 HTML 文件时，按下文打包。

PC 端登录页有七个演示账号。选「周明」可以指定评价人和填写问卷，选「郑HR」可以建项目、审核异常答卷和设置报告授权。移动端默认以周明进入任务页，在「我的」中可以切换账号。

所有操作使用原型内置的虚构数据。登录、发布、消息和保存都在浏览器中模拟，刷新后重置。下载的 Excel 模板会保留在本机。移动端沿用原型的手机外框和演示说明，在 390 像素宽的视口下，原版和复刻版页面都宽 395 像素。

## 开发与打包

在仓库的 `frontend` 目录下运行，依赖与原工程相同。首次安装使用 `npm.cmd ci`。

| 命令 | 用途 |
| --- | --- |
| `npm.cmd run dev:prototype` | 启动 [PC 端](http://127.0.0.1:5174/)和[移动端](http://127.0.0.1:5174/mobile.html)。不需要 FastAPI。 |
| `npm.cmd run build:prototype` | 输出 `prototype-1217/dist/index.html` 和 `prototype-1217/dist/mobile.html`。可分别复制、离线打开。 |
| `npm.cmd run test:prototype` | 重新打包，使用 Playwright 对照原文件，截图保存在 `playwright-report/prototype-1217/`。使用本机 Chrome 时先执行 `$env:PLAYWRIGHT_CHANNEL='chrome'`。 |

原系统仍使用 `npm.cmd run dev` 和 `npm.cmd run build`。原系统的 `frontend/dist/`、Docker 发布包及现有试跑包均不包含这套独立原型。

## 版本与核对方式

页面、样式和原生脚本来自[12 月 17 日源码包（已更新企业标识）](../../docs/项目资料/04-产品原型/360系统原型-源码包.zip)，SHA-256 为 `64d3006594b40f9dff3a46222dbb0d90dc6daf9a7f491a2328ec52808f47e5dd`。本目录保留两份入口及原始脚本顺序。Vite 构建时内嵌样式和脚本，无需从资料目录读取源码。

[回归测试](../tests/prototype-1217/parity.spec.ts)以归档的[电脑单文件版](../../docs/项目资料/04-产品原型/360人才测评系统原型-单文件版.html)和[移动单文件版](../../docs/项目资料/04-产品原型/360移动端原型-单文件版.html)作为对照。统一换行符后比较全文，再用相同浏览器、时间和视口执行相同操作，比较页面结构和完整 PNG 文件。测试会拦截并报告 HTTP 和 HTTPS 请求。

核对范围包括 PC 端 43 个注册页面、七个账号的首页、七步建项、导入校验、异常审核、报告授权，以及手机选人、作答、暂存和切换账号等场景。结果仅反映原型还原情况，真实登录、保存、权限和投递仍以联调系统为准。
