Sendex 360　12 月 17 日双端原型　七类操作验收版

打开演示

请先完整解压 ZIP，并保留目录结构。双击 review.html，选择 PC 端或移动端。也可以双击本包的 start.cmd（Windows）或 start.command（macOS）。如果系统不允许运行脚本，直接用浏览器打开 review.html 即可，无需更改系统设置。

index.html 是 PC 端，mobile.html 是移动端。两个文件均已包含样式、代码和演示数据。移动端是在浏览器中预览的手机版界面。

试用

建议用同一 Chrome 浏览器的两个标签页打开两端。以周明的身份在电脑端暂存评分，再到移动端查看同一任务。另一页保存后，刷新当前页再继续。若浏览器隔离本地文件存储，可使用下方同一开发站点的两个页面复测。

“本地模拟”可切换已发布的项目、检索 B001 至 B560、查看待确认记录。新项目以开始日作为模拟日期。角色配置为本地方案，申请不改变原卷、原分或阅读权限。个人报告打印和下载保持关闭。不要输入真实人员、答卷或敏感材料。请勿把模拟版用于正式测评。

双击验收页不需要安装依赖，不启动后台服务，也不连接真实 OA、邮件、模型或业务接口。不同设备不会自动同步数据。

开发与重新打包

source/frontend 包含原型、模拟版源码、锁文件和模拟版测试，source/tools 包含双平台打包代码。这里没有旧系统后端、运行库、数据库或用户数据。源码中的原型目录供开发参考，试用时请打开包顶层的 HTML。

开发采用 Node.js 22.18 或更高版本及 npm。确认已安装后，双击本包的 package.cmd 或 package.command 可从源码重新打包，结果在 build 目录。首次执行若缺少依赖会使用 npm ci 按锁文件安装，需要可访问 npm 源或有本机依赖缓存。启动演示用 start 文件即可。

命令行打出两个平台的包，在解压后的根目录运行
node source/tools/package_mock.mjs --prepare --platform all --out build

只生成一个平台时把 all 换成 windows 或 macos。已有的试用页面不受重新打包影响。SHA256SUMS.txt 记录本包内容的校验值。

在 source/frontend 目录运行 npm run dev:mock，开发页面位于 http://127.0.0.1:5175/ 和 http://127.0.0.1:5175/mobile.html。运行 npm run test:mock 可以做类型检查、单元测试和浏览器测试。已安装 Chrome 时将 PLAYWRIGHT_CHANNEL 设为 chrome。Windows PowerShell 下可以使用 npm.cmd。
