# 四组整合接手用 Codex 提示词

把同目录的 `FanWei-360.bundle` 和 `SHA256.txt` 放在接手同学可读取的位置。在已有 FanWei_Web 仓库中打开 Codex，附上解压目录路径，复制以下整段。若已经拿到完整整合分支，可以跳过导入。

```text
你接手的是 Xuan00111/FanWei_Web 的 Sandex 360 四组本地整合工作。先读取当前仓库适用的 AGENTS.md 和交接包中的《四组整合进度.md》，按本机权限规则执行。目标是复现已验证的整合版本，检查此后的新增提交，在独立本地分支继续修复、回归并更新交接记录。未获另行明确授权，禁止推送、合入 main、改他人分支、部署、发送外部消息或使用真实 OA、真实员工数据。不要输出密钥、连接串或账号密码。

一、先保护现场并确定版本
1. 检查 git status -sb、分支、远端仓库身份和未完成合并。保留他人的未提交修改及备份，不用 reset --hard、clean 或强制覆盖。工作区有无关改动时在独立干净副本完成整合。
2. 已验证的代码提交为 3a950b8f5ab94e966c05e5cc56bb1a3454e78215，后面还有交接文档提交。若已有包含上述提交和文档的整合分支，从该分支另建本地分支即可。不能假设 GitHub 已有这个分支。
3. 收到增量包时，先把下文的 <包路径> 替换成实际 FanWei-360.bundle 的完整路径。校对文件 SHA256 与包内 SHA256.txt。确认 git cat-file -e "25d99c72d00a8d65909698bc54604773371408fc^{commit}" 成功。若缺少该基线，在权限允许时从已核实的 origin 获取 main 的完整历史。然后按顺序执行，任一步失败先诊断，不要继续切换。
   git bundle verify "<包路径>"
   git bundle list-heads "<包路径>"
   git fetch "<包路径>" refs/heads/codex/abcd-integration-20261216
   git rev-parse FETCH_HEAD
   git merge-base --is-ancestor 3a950b8f5ab94e966c05e5cc56bb1a3454e78215 FETCH_HEAD
   git switch -c codex/abcd-followup-你的组别和日期 FETCH_HEAD
   核对 FETCH_HEAD 与清单中的整合提交一致，分支名请使用未占用的实际名称。没有包或整合分支时，只做现状盘点，明确指出缺少本地冲突修复，不能把远端 main 当作本次整合成果。
4. 阅读 docs/开发与交付/四组整合进度.md、docs/接口文档/README.md、A组平台/openapi-0.2.0.json、B组测评/1216-B组收尾交接.md、C组计分/README.md、D组报告/README.md 和相关测试。检查 origin/main 及 A 1949457、B f332b56、C 0483123、D c6eb649 和 3b78b81 之后的更新。用 git merge-base --is-ancestor 和 git log HEAD..对应远端分支 检查差异。B 的 24b60e2 只有已归档的同内容文档。不要整包重复合并，也不要用 ours 或 theirs 覆盖整个冲突文件。

二、复现后再改
在本机已有虚拟环境中使用 Python 3.12、Node 22.18 以上及项目锁定依赖。以下命令按 PowerShell、仓库根目录、已激活虚拟环境编写。确保使用临时 SQLite、模拟组织，不读取生产配置。每步检查退出码，失败先留存最短复现和对应错误。Chrome 不可用时按本机已装浏览器选择 msedge 或仓库配置的 Chromium。
   $env:OA_DAILY_SYNC='false'
   $env:OA_ROSTER_URL=''
   $env:OA_DELIVERY_URL=''
   $env:AI_ENABLED='false'
   $env:PLAYWRIGHT_CHANNEL='chrome'
   Push-Location backend
   python -X utf8 -m unittest discover -s tests
   Pop-Location
   Push-Location frontend
   npm.cmd run typecheck
   npm.cmd test
   npm.cmd run test:e2e -- --workers=2 --reporter=list
   Pop-Location
   python -X utf8 backend/check_grants.py
   python -X utf8 backend/drill.py --parallel 100
   git diff --check
原始基准为后端 85、前端 15、浏览器 22 项通过，另有本地真实浏览器连 FastAPI 的授权测试和 100 人交卷恢复演练。test:e2e 会先构建前端。通过数只能作为对照，必须确认没有跳过或删减原有断言。

三、增量整合时逐项核验
A 组检查组织快照、模拟跨部门边界、当前在职状态、操作回执和消息去重。B 组检查题本暂存发布、名单补正、HR 统一发卷、换人隔离、活跃计时和单份延期。C 组检查整卷空白重答、仅补指定主观题、旧轮次拒绝、重交必审、缺组个人权重进入计分批次。D 组核对报告分数快照、客户确认、逐人授权、双修订号、撤权旧链接失效及禁止下载。HR 与平台管理员保留确认权限和操作记录。本人及在职管理链上级必须逐人授权，历史报告由 HR 补授权。
重点复跑 backend/tests/test_b_pilot.py 中从名单到撤权、统一发卷与延期的用例。变更后全量复测，接口改变时同步生成 OpenAPI 并核对路由和操作 ID。仅处理和新增提交相关的问题，业务规则有冲突时列出证据交负责人决定。
最后以中文输出整合分支及提交号、纳入和未纳入的版本、修改文件、通过/失败/未运行的测试、剩余风险、各组下一步。区分本地验收、生产迁移和真实 OA 联调，外部需求只由乙方对接。只在本地保存成果。
```
