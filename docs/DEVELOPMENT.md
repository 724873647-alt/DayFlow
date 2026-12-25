# DayFlow 开发说明

## 设计与实现同步验收

每一步界面修复先在对应版本的 Markdown 与 HTML 设计规范记录反馈、缺陷编号、范围及预期行为，再实施修改。实现发生取舍时同步修订两份归档，保留历史版本。提交前逐项对照实际界面、测试和构建结果，区分自动验证、人工验收与待验项。

## 本次基础版本
- React + TypeScript + Vite 响应式 Web 工作台，手机端固定四 Tab：计划、资讯、任务、总结，右下角 AI 入口。
- 任务清单支持新增、完成/撤销、删除、搜索、优先级；API 可连接 PostgreSQL 持久化。
- API 包含健康检查、任务读取、创建、批量创建、更新、软删除、恢复及真实模型聊天代理。
- PostgreSQL schema 包含 tasks、plans、reflections；迁移脚本可重复执行。

## 启动
1. 安装 Node.js 20+ 与 Docker。
2. `cp .env.example .env`
3. `docker compose up -d db`
4. `npm install`
5. `npm run db:migrate`
6. `npm run dev`

## 环境变量
- DATABASE_URL：PostgreSQL 连接串。
- PORT：API 端口，默认 3001。
- WEB_ORIGIN：开发前端地址。
- AI_API_KEY、AI_MODEL、AI_BASE_URL：可选的 OpenAI-compatible 模型服务配置。未配置时 AI 明确返回未启用，不伪造回复。

## 当前边界 / 下一阶段
此提交是可运行的工程起点，不是 V2.0 全量完成。尚未实现用户注册/登录与多租户隔离、资讯源抓取/订阅/摘要、周期任务与子任务、提醒/推送、语音识别、AI 任务逐条确认与长周期拆解、周/月总结、成就、安卓端、云端部署。

## 安全注意
不要提交真实密钥。正式部署前必须实现身份认证、授权与用户数据隔离，启用 HTTPS、限流、审计日志和生产数据库备份。AI API Key 仅保存在服务端环境变量。

## V2.0 阶段 00 审计

- 基线的 `PUT /api/tasks/sync` 由 Express 在 `/api` 下注册。前端的任务读取、创建、修改、删除及 AI 批量创建分别使用任务列表、单条任务和批量创建接口。仓库内的启动脚本、测试及 CI 未发现调用全量同步接口。外部客户端调用情况无法从源码确认。该接口会删除请求列表中缺失的任务，传入空数组会清空任务表。
- `npm run db:migrate` 是显式迁移入口。API 启动会初始化生产认证状态，依赖迁移已创建认证表。旧迁移依靠 `IF NOT EXISTS` 重跑整段 SQL，缺少版本记录及并发协调。Drizzle 定义仅覆盖部分表，迁移 SQL 和路由查询是本次审计的依据。
- 仓库 CI 配置使用 Node 20，当前 `package.json` 要求 Node 22.12+、24 或 ≥26。验收使用符合引擎约束的 Node 版本。

## V2.0 阶段 01-01 迁移

原有 11 张表的 DDL 按原顺序分为四个版本。首次运行会在已有库上执行原有的幂等 DDL 并登记版本，已有列与约束的定义沿用数据库现状。历史表 `dayflow_schema_migrations` 记录版本、名称、SHA-256 和应用时间。待执行的版本及其历史记录在同一个事务中提交，事务级 advisory lock 串行化同库迁移。后续改动追加版本，已发布版本保持原样。旧版迁移入口没有这把锁，验收期间应统一使用 V2.0 入口。

### Windows 独立验收

在 `feature/dayflow-v2` 的 PowerShell 中操作，使用 Node 22.12+ 的 22 系列、Node 24 或 Node 26+。启动 Docker Desktop 并等待引擎就绪。这些命令使用独立容器和回环端口 `55432`。容器就绪后再执行迁移。若名称或端口已占用，换用空闲名称或端口并同步修改连接串。

```powershell
git branch --show-current
node --version
npm.cmd ci
docker run --name dayflow-v2-test -e POSTGRES_USER=dayflow -e POSTGRES_PASSWORD=dayflow-test -e POSTGRES_DB=dayflow_v2_test -p 127.0.0.1:55432:5432 -d postgres:16-alpine
docker exec dayflow-v2-test pg_isready -h 127.0.0.1 -U dayflow -d dayflow_v2_test

$env:DAYFLOW_TEST_DATABASE_URL = 'postgresql://dayflow:dayflow-test@127.0.0.1:55432/dayflow_v2_test'
$env:DATABASE_URL = $env:DAYFLOW_TEST_DATABASE_URL
$env:DATABASE_DIRECT_URL = $env:DAYFLOW_TEST_DATABASE_URL
$env:DOTENV_CONFIG_PATH = Join-Path $env:TEMP ('dayflow-test-' + [guid]::NewGuid() + '.env')
npm.cmd run db:migrate
npm.cmd run db:migrate
docker exec dayflow-v2-test psql -U dayflow -d dayflow_v2_test -c 'SELECT version, name, length(checksum), applied_at FROM dayflow_schema_migrations ORDER BY version;'
docker exec dayflow-v2-test psql -U dayflow -d dayflow_v2_test -c 'SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename;'
npm.cmd test
npm.cmd run build
npm.cmd audit
npm.cmd audit --omit=dev
```

阶段 01-01 基线首次迁移应用版本 1–4。阶段 01-02 在空库上应用版本 1–5，在已有四个历史版本的库上仅应用版本 5。第二次应报告已是最新。当前查询应返回五条历史记录、11 张原有表和一张历史表。配置测试连接串后，集成测试会用临时 schema 验证升级、认证与任务操作。缺少该变量时，PostgreSQL 集成测试会跳过。验收结束可运行 `docker stop dayflow-v2-test`，然后关闭该 PowerShell 会话。

## V2.0 阶段 01-02 任务数据安全

- 版本 5 新增可空的 `tasks.completed_at` 和 `tasks.deleted_at`。迁移前已完成的任务保留完成状态，完成时间仍为空。重复完成保留原时间，撤销后再次完成时写入新时间。
- `DELETE /api/tasks/:id` 将任务移入「已删除任务」。`GET /api/tasks/deleted` 读取该列表，`POST /api/tasks/:id/restore` 使用 JSON 请求体 `{}` 恢复任务，保留原状态、项目和依赖。项目计划遇到已删除的前置任务时会提示依赖缺失，恢复前置任务后可重新生成。
- `PUT /api/tasks/sync` 固定返回 HTTP 410，仓库内无调用方。新增任务使用 `POST /api/tasks` 或 `POST /api/tasks/batch`。浏览器可在任务页展开「已删除任务」并恢复。

手机系统推送延期至 V2.1。

## 04-11 · 跨设备 API 与任务保存

基线 1b1608dd。设计规范 [1.3 Markdown](DayFlow-Design-System-1.3.md) 与 [HTML](DayFlow-Design-System-1.3.html) 增补 1.2。未增加迁移。开发仍使用当前环境的 DATABASE_URL。启动前应查询 current_database() 和 dayflow_schema_migrations，确认验收库与 V12。使用原有 .env，避免覆盖连接信息。

旧版把任务列表读取失败解释为数据库断开，随后显示示例数据；普通创建走内存分支，编辑受 online 禁用。局域网 HTTP 上创建在 try 之前调用 randomUUID 也可能直接中止。偏好读取的 AbortController 清理与任务写入独立。历史 Windows 请求缺少请求状态和服务端对应日志，根因仍待现场复验。

开发默认回环监听，手机通过 USB 调试授权后执行 adb reverse tcp:5173 tcp:5173，访问手机上的 http://127.0.0.1:5173。完成后执行 adb reverse --remove tcp:5173。开发 API 没有生产会话保护。请勿将开发代理暴露到公共接口。

验证使用全新独立 PostgreSQL 19 集群。生产前端与服务端认证中间件在同源回环 HTTP 测试夹具中运行，浏览器关闭 randomUUID 能力，覆盖登录、创建请求中断后重试、日期冲突、编辑和双会话同步。Windows 用户已确认 a9696d3 最简创建、编辑保存与刷新持久化通过。5173 同源任务、容量偏好、灵活目标接口均返回 200 JSON。用户通过电脑私人热点上的临时 HTTPS 入口完成 OPPO 真机验收，确认普通任务创建、编辑及与 Windows 电脑同步均正常。验收后已关闭临时入口并核实专用防火墙规则已移除。

### Windows PowerShell 验收启动

在已有验收检出目录中执行。先用原 DayFlow 窗口的 Ctrl+C 或配套停止程序结束旧进程。以下检查仅打印数据库名与版本。已有连接来自当前 PowerShell 环境或原 .env；请保留当前配置。此修复无需迁移。

```powershell
if ((git branch --show-current) -ne 'feature/dayflow-v2') { throw '请进入开发分支验收目录' }
if (git status --porcelain) { throw '请先保存本地改动，再同步' }
git pull --ff-only origin feature/dayflow-v2
if ($LASTEXITCODE) { throw '同步未完成' }
if (!(Test-Path node_modules/pg)) {
  npm.cmd ci
  if ($LASTEXITCODE) { throw '依赖安装未完成' }
}
@'
import 'dotenv/config';
import pg from 'pg';
const url = process.env.DATABASE_URL;
if (!url || decodeURIComponent(new URL(url).pathname) !== '/dayflow_v2_acceptance')
  throw Error('当前 DATABASE_URL 未指向验收库，请恢复原有验收配置');
const pool = new pg.Pool({connectionString:url});
try {
  const {rows:[r]} = await pool.query('select current_database() as db, max(version) as version from dayflow_schema_migrations');
  if (r.db !== 'dayflow_v2_acceptance' || r.version !== 12) throw Error('验收库或版本不符');
  console.log(r.db, 'V'+r.version);
} finally { await pool.end(); }
'@ | node --input-type=module -
if ($LASTEXITCODE) { throw '数据库核验失败，停止启动' }
npm.cmd run dev
```

另开 PowerShell 查询 `Invoke-RestMethod http://127.0.0.1:5173/api/health`，应返回 status=ok 和 database=connected。在浏览器 Network 核对同源任务读取 200、创建 201、编辑 200。无法确认写入时先刷新核对唯一标题，再重试。收集方法、路径、时间、状态与对应后端错误即可，避免导出 Cookie、令牌、连接串或任务正文。

归档版 Chrome 对照测试主动中断旧 localhost API 的读取，观察到编辑禁用、普通创建仅增加页面任务且 POST 为零。再移除 randomUUID，点击创建产生页面异常，POST 同样为零。两者复现的是可触发的代码路径。原现场的首个失败请求仍待取证。当前独立 PostgreSQL 回归为 11 个测试文件、118 项。浏览器测试另行运行，不计入该数。

## 04-12 · 电脑与 OPPO 验收

基线 9ecbe53。见 [设计规范 1.4](DayFlow-Design-System-1.4.md) 和 [HTML](DayFlow-Design-System-1.4.html)。04-11 的 5173 开发入口继续用于日常开发。验收时电脑与手机均使用独立的 5188 服务，避免将开发服务器和未认证的 API 暴露给手机。使用已有 Node、npm 和项目依赖，首次缺依赖时先运行 npm.cmd ci。

### Windows 快速启动

在验收目录打开 PowerShell。以下命令二选一。默认模式只在电脑上运行。

```powershell
npm.cmd run acceptance
npm.cmd run acceptance -- --usb
```

USB 模式需要一台已授权的有线 Android 设备。只在信任此电脑时临时开启 USB 调试，手机确认电脑的 RSA 指纹。脚本查找 %LOCALAPPDATA%\DayFlowUsbCheck\platform-tools\adb.exe 或 PATH 中的 adb.exe；可在 --usb 后追加官方 adb.exe 完整路径。允许执行本地脚本时也可用 .\Start-Acceptance.ps1 -Usb -AdbPath 指定路径。脚本用 adb -d 确认唯一 USB 设备，按序列号建立 reverse --no-rebind tcp:5188 tcp:5188，避免覆盖已有映射。USB 授权允许调试、安装应用和运行设备命令，范围大于端口转发。脚本只查询连接和操作该端口。

终端显示验收库 V12 和连接状态后，两端 Chrome 打开 http://127.0.0.1:5188，以 oppo 和同一个临时随机口令登录。不要将口令、Cookie 或连接串写入验收记录。手机端若停留在登录页面，请确认使用 Chrome、地址完全一致且允许 Cookie。本机回环 HTTP 依赖浏览器对回环地址的安全 Cookie 支持。

输入 q 并回车正常关闭。服务每五秒核对 USB 映射，断开或一小时到期时关闭监听并清空内存会话。只移除本次建立且仍指向目标的映射。强制结束进程可能跳过清理，此时拔线并关闭 USB 调试，必要时撤销此次调试授权。再次运行会产生新口令。端口冲突时检查已有会话，避免强制覆盖或批量清除其他转发。

### 数据与安全取舍

启动脚本构建本地前后端。优先读取 DAYFLOW_ACCEPTANCE_DATABASE_URL，专用地址必须明确指向本机 dayflow_v2_acceptance。否则从 DATABASE_URL 复用本地主机、端口与凭据，只在验收进程内改用固定的验收库名。连接前拒绝远程地址与 URL 查询参数，连接后核对 current_database() 和最大迁移版本 12。缺库、版本错误时停止，无自动迁移或回退。服务复用认证、来源检查和业务路由，登录会话仅驻留内存，/api/ai 路径关闭。正常创建、编辑会实际写入验收库。

有线方案使用回环 HTTP，经 USB 绕过公共 Wi-Fi 隔离，无需管理员权限、热点 IP 或防火墙修改。它没有 TLS 加密。04-11 的临时热点 HTTPS 需要证书核对和入站规则。需要无线加密时可评估两端加入受控私网并使用可信证书和访问控制，例如 Tailscale Serve。此方式需要设备注册、私网授权和独立的 HTTPS Origin 配置，当前启动器只接受固定回环来源。参考 [ADB](https://developer.android.com/tools/adb)、[reverse 参数](https://android.googlesource.com/platform/packages/modules/adb/+/HEAD/docs/user/adb.1.md) 和 [Tailscale Serve](https://tailscale.com/kb/1312/serve)。

### 验证与 M03 入口

运行 node --test scripts/acceptance-config.test.mjs 验证库名限定、拒绝错误连接、模拟 USB 连接、冲突及清理。独立 PostgreSQL 回归使用 DAYFLOW_TEST_DATABASE_URL 和 npm.cmd test。浏览器回归在临时集群的同名空验收库运行，验证 401、错误来源 403、手机尺寸创建、电脑编辑、手机同步及刷新持久化。OPPO 真机 USB 登录成功。M03 截图确认日、周、月视图，空日期、多任务详情、操作菜单与改期。手机显示 12 月 19 日 23:35 完成，验收库只读复核原计划仍为 12 月 20 日。完成后原计划行的勾选样式待真机复核。悬浮加号遮挡部分任务操作入口，优先修复。日期格式、顶部空间和完成记录排序待评估。

M03 待两端登录后进行。先核对日历周导航、跨月日期和返回今天，再打开有任务及无任务日期，核对详情日期、任务名称、计划与实际耗时。关闭详情后核对选中日期和滚动位置。用验收任务在电脑改期，手机切回前台后核对新旧日期详情和重复项。记录机型、浏览器、通过项与异常。

## 04-13 · M03 移动端日历复验

基线 ce9d068。参见 [规范 1.5](DayFlow-Design-System-1.5.md) 和 [HTML](DayFlow-Design-System-1.5.html)。底栏为快捷创建留出独立位置，任务菜单在底部空间不足时优先向上展开。中文日期只改变显示，底层仍提交 ISO 日期。日历标题与视图切换并排。实际完成默认最近在前，同一时刻稳定排序，计划沿用优先级排序。

本地 PostgreSQL 19 独立临时集群通过 120 项 Vitest 和 5 项连接测试。Chrome 使用构建产物与固定样本数据，宽度 320、360、390、430、768、1280px，检查日历、实际排序、计划优先级、日期冲突和菜单。移动宽度额外检查底栏间隔和快捷创建。OPPO 真机复验通过（3f8932b）。周视图标题与切换按钮同排，中文日期和跨月范围完整。12 月 6 日六条完成记录依次为 23:43、23:27、23:23、23:08、23:07、22:27。末行菜单向上展开，编辑与删除任务均在底栏上方，加号独占底栏右端。本轮截图未覆盖加号长按、改期选日和跨日完成后的计划行样式。

使用 04-12 的 USB 命令启动。OPPO 上先打开 12 月 6 日实际完成日视图，检查顺序及末行菜单。回到计划周视图核对 12 月 20 日的已完成标记、日期和标题区域。用未完成任务打开改期框，确认中文日期和系统选日，关闭即可。轻点、长按加号分别核对普通创建和智能录入入口。结束后输入 q 回车并关闭 USB 调试。

## 04-14 · M04 至 M09 联合验收

基线 650f909。参见 [规范 1.6](DayFlow-Design-System-1.6.md) 和 [联合验收表及规范 HTML](DayFlow-Design-System-1.6.html)。六个模块共用一次开发、回归和真机验收，不再要求用户逐项返回。1.5 中尚未覆盖的长按加号、改期选日和提前完成后的计划行已纳入前两项。04-13 通过的四项保持关闭。

### 一次真机验收

在 Windows 同步开发分支，连接一台已授权的 OPPO。只需在项目根目录执行一次以下命令。HTML 通过本地浏览器打开，GitHub 文件预览不会运行表单脚本。

```powershell
Start-Process '.\docs\DayFlow-Design-System-1.6.html'
npm.cmd run acceptance -- --usb
```

核对终端显示 dayflow_v2_acceptance V12 和 USB 已连接。两端 Chrome 使用 http://127.0.0.1:5188 和本次临时口令。操作会写入专用验收库，请使用本轮新增的任务、项目和目标。表单只在当前页面汇总，未测和受阻不会计为通过。结束后复制整份结果，若浏览器限制剪贴板写入，按 Ctrl+C 复制已选中的文本。启动终端输入 q 并回车，等服务关闭后拔线并关闭 USB 调试。无需改动开发服务、数据库结构、AI 配置或防火墙。

### 实现范围

- 任务卡取消未同步时只改本地的完成逻辑，写入失败提示核对。今日的快捷安排复用日历改期接口，在对应任务旁提示冲突。编辑任务只发送相对打开时有变化的字段，支持两端对不同字段的编辑。同一字段并发修改仍按服务端接受写入的顺序生效。
- 项目下一步在详情内聚焦子任务。目标页增加新建入口，普通任务和目标分开保存表单内存草稿。目标进度更新时保留编辑器与已展开历史。日历登记会更新今日目标。
- 切回前台、网络恢复、手动刷新及可见页面每 30 秒触发任务读取。任务读取设置 15 秒超时。写入期间或较早的读取结果不得回写。刷新成功后重新读取分类、已挂载目标和正在查看的通知偏好。通知草稿有未保存的修改时暂停覆盖，允许放弃修改后再读取。同步采用定时读取，终端验收模式禁用 AI 请求，通知投递仍在阶段 05。

### 开发回归

在已安装 Chrome、本机专用 PostgreSQL 测试库和项目依赖的开发环境中设置 DAYFLOW_TEST_DATABASE_URL。按下列顺序运行。仅做真机验收时无需执行这些命令。

```powershell
npm.cmd ci
node --test scripts/acceptance-config.test.mjs
npm.cmd test
npm.cmd run test:mobile
```

最后一条先生产构建，再运行 scripts/mobile-acceptance.test.mjs。脚本使用 playwright-core 和本机 Chrome，可通过 CHROME_PATH 指向兼容 Chromium。仅接受无查询参数的本机 dayflow_v2_test 或 dayflow_v2_test_ 前缀库。每轮新建并核对随机 schema，迁移后使用真实 API、临时登录和相互独立的浏览器上下文。测试结束移除该 schema。测试服务仅监听随机回环端口，拒绝 AI 请求。不会使用日常库和手工验收库。

本轮本地独立 PostgreSQL 19、Node 24、Chromium 158 验证通过 123 项 Vitest、5 项连接测试和 10 项浏览器测试，生产构建通过。浏览器回归包括 320、390、768、1440 CSS px 下五页的浅色常规动效和深色减少动效、模拟触摸、两端交叉写入、过期响应、失败恢复、手动与定时刷新。另在 320、390、1080 CSS px 检查本地验收表的结果统计、复制和回退。真实 Windows 与 OPPO 的本轮联合验收结果为 5/6。M04、M05、M07、M08、M09 通过，M06 单独跟进，详见 04-15。

## 04-15 · M06 项目详情精简与勾选修复

基线 f549cb8。反馈、实现取舍和复验路线见 [设计规范 1.7 Markdown](DayFlow-Design-System-1.7.md) 和 [设计规范 1.7 HTML](DayFlow-Design-System-1.7.html)。保留 1.0 至 1.6 的历史记录。

- M06-02 进入项目后，子任务输入与添加按钮紧跟进度。空输入时轻触按钮聚焦输入框。输入后点击或回车提交，失败保留原文。
- M06-03 将静态旅程和任务表合并。下一步标题聚焦原生复选框，点击圆框经任务页的写入逻辑保存，收到确认再更新进度。保留撤销、依赖和等待期规则。
- M06-04 项目管理集中到「项目操作」，任务管理收进每行菜单。进度完成后仍需确认完成项目。项目详情隐藏灵活目标，返回列表后恢复。

本地独立 PostgreSQL 19、Node 24、Chromium 158 完整回归通过 140/140 项，含 123 项 Vitest、5 项验收连接测试、12 项浏览器测试。生产构建通过。新增两项 M06 浏览器测试，实际点击圆心，覆盖长项目首屏、回车添加、进度及撤销、失败保留输入、慢响应和重试。将 M08 外观选择器限定到同名下拉框，避免匹配包含「主题」的任务名。浏览器专项另测四种宽度与两组主题及动效，8/8 通过。

OPPO 真机专项待验。同步开发分支，关闭旧验收进程，按 04-12 的 USB 方式执行 `npm.cmd run acceptance -- --usb`。仅需进入「目标」中的进行中验收项目，检查首屏、添加、点击圆框和撤销。结束后输入 q 并回车，拔线并关闭 USB 调试。无需重跑其余五项或进行数据库迁移。

## 04-16 · DF-UI-007 目标页双标签

基线 c587ad1。用户签收 04-15 的 M06 专项 7/7，视觉与操作评分各 4/5。M04 至 M09 联合验收全部通过。04-16 按用户确认的方案 A 独立实施，见 [设计规范 1.8 Markdown](DayFlow-Design-System-1.8.md) 和 [设计规范 1.8 HTML](DayFlow-Design-System-1.8.html)。保留此前的设计与验收版本。

- 目标列表使用两个并列标签。浏览器按站点保存 `dayflow.goals-tab`，有效值为 `projects` 和 `flexible`。首次无有效偏好时根据当前项目和当期灵活目标判断。手动选择与显式创建入口优先，后台刷新不切换标签。
- 两个列表共用已有读取流程。当前项目列表为空时，项目接口补充 `hasPastProjects`。目标页请求灵活目标时带 `checkHistory=true`，当期列表为空时补充 `hasPastGoals`。两处只判断是否存在旧记录，无需加载完整历史。今日和日历不请求此附加信息。无需数据库迁移。
- 新用户引导只在两类列表都确认从未有数据时显示。原有用户保留筛选和历史入口。M06 详情隐藏双标签，返回项目列表恢复。列表间切换仍保留展开的历史和项目筛选。

本地独立 PostgreSQL 19、Node 24、Chromium 158 完整回归通过 145/145 项，含 124 项 Vitest、5 项验收连接测试、16 项浏览器测试。生产构建通过。长项目列表另覆盖四种宽度、两组主题与动效、两个标签的 16 种组合。OPPO 专项待验，使用 04-12 的 USB 验收方式，按规范 1.8 的短流程复验即可。

## 04-16 后续安排 · 05 暂缓，06 先做设计

用户决定先跳过阶段 05。提醒规则、站内通知中心和实际投递均暂缓。保留现有账户通知偏好，不改变系统权限或投递开关。早期文档中的阶段 05 与 V2.1 时间安排以本次调整为准。Android 客户端可实测锁屏、后台、权限与网络恢复后再评估。

阶段 06 个人秘书进入设计讨论，见 [设计规范 1.9 草案](DayFlow-Design-System-1.9.md) 和 [离线交互样例](DayFlow-Design-System-1.9.html)。核对了单项解析、批量拆解、秘书对话、项目保存及每日计划入口。优先处理重新生成丢稿和保存结果不明时的重复提交风险。本次只调整文档。业务实现待设计确认，04-16 真机复验并入下一轮联合验收。

## 06 至 09 · 一次开发与联合回归

基线 1d256f4，阶段 05 暂缓。已采纳两个 AI 入口。07 至 09 按路线图后续建议顺序编号。参见 [规范 1.10 Markdown](DayFlow-Design-System-1.10.md)、[规范 1.10 HTML](DayFlow-Design-System-1.10.html) 和 [Windows 与 OPPO 联合回归](DayFlow-06-09-Acceptance.md)。历史规范与人工通过记录保留。

### 06 个人秘书和智能录入

- 两个入口各自保留本页内存草稿，关闭时中止生成，忽略迟到回复，替换前询问。桌面回车发送，Shift 加回车换行。长按打开的触摸释放不会触发面板内的保存。真机语音、模型质量和联网搜索仍需另验。
- 普通任务使用 /tasks/batch 原子提交，单项也走同一路径。项目沿用 /projects。计划日期与截止日期独立，写入时在规划锁内复核日期、项目依赖、等待期和容量，冲突回滚。保存项目明确列出对话和来源数量。未安排任务继续由用户另行确认安排。
- 保存结果不确定时用 GET /assistant-saves/{kind}/{id} 核对同一工作区内的首项或项目 UUID，包含软删除。未查到时复用原请求，主键防重复。网页刷新、关闭、会话失效都会结束本页草稿，先核对再刷新。会话轮询短时断网保留已打开的工作区。

### 07 周期任务和迁移 13

- 迁移 13 新增 task_series 以及 tasks.series_id、series_date 的外键和唯一约束。V12 历史任务不修改。POST /series/preview 预览，POST /series 按同一编号和定义幂等生成，GET /series 读取进度，POST /series/{id}/stop 停止未来未开始的原日期任务。采用创建时区的自然日，工作日仅周一到周五，不含节假日调整。
- 首版生成有限的 2 至 52 项，整批使用已有容量模型。单项通过原任务页管理。停止后保留当天、过去、已完成、进行中、改期和已确认时段，软删除项仍能手动恢复。没有后台无限生成或提醒。

### 08 业务备份

- npm run backup -- save 使用本机 DATABASE_DIRECT_URL，缺省使用 DATABASE_URL。acceptance 子命令限定 dayflow_v2_acceptance。verify 核对摘要、结构和条数，restore 自动创建独立数据库，空目标内建表与写入在一个事务中完成。支持 V12、V13，恢复结果为 V13。使用 PostgreSQL 一致性快照与 JSON 文本保留大整数和时间精度，恢复完成后启用业务触发器、对齐完成历史序列。测试数据备份与真实库备份分开保管。
- 仅适用于个人规模的本机工作区，完整快照在内存内构建。文件是未加密的业务数据，校验和不保证来源。会话、认证状态、设备偏好、服务配置和其他非业务对象均不复制。保留现有 pg_dump 运维流程。原业务库升级需单独备份、验证恢复、核对连接后再运行 npm run db:migrate。联合回归命令仅在本机独立验收库上执行 V12 到 V13 的备份和迁移。

### 09 私网入口

- npm run private 只绑定指定的私网 IPv4 或本机回环，要求 HTTPS、有效证书、匹配的地址、私钥和正式登录配置。私网地址段包括 RFC 1918 和 100.64.0.0/10。请求检查直接连接的来源地址、Host 和同源写入，沿用安全会话与限流。访问端应已信任证书。仅适合单个工作区，多设备使用同一账号。不要把它作为公网多租户服务。
- npm run acceptance:joint 在独立验收库使用临时登录、USB 转发和明确标注的固定示例，其余 AI 路由被拒绝。普通验收保持 AI 全禁用。完成后输入 q 清理临时服务和本次创建的 USB 映射。运行私网证书测试需要 OpenSSL 命令行，真实 App 推送不在本轮范围。

本地 Node 24、隔离 PostgreSQL 19、Chromium 158 验证了生产构建、130 项 Vitest、6 项连接与示例测试、20 项浏览器回归及新增超时用例在内的 5 项专项复跑。单独执行文件备份、校验和独立建库恢复，用回环地址与临时证书启动私网服务，验证未登录 API 受保护。联合验收服务使用本机模式检查四种宽度，未接用户 USB 设备、真实模型或私网。人工签收待记录。

## 10 · 发布准备与 Android USB 预览

用户已确认 04-16 双标签、06 智能录入和个人秘书、07 周期、09 同步。08 人工备份恢复、真实私网与真实模型待验。保留 [06 至 09 人工记录](DayFlow-06-09-Acceptance.md)，见 [规范 1.11 Markdown](DayFlow-Design-System-1.11.md)、[规范 1.11 HTML](DayFlow-Design-System-1.11.html) 与 [预览说明](DayFlow-Android-Preview.md)。

- npm run check:local 只读取本机 dayflow_v2_acceptance，在新随机 schema 的同一事务内建表、加载、以 EXCEPT ALL 双向逐行核对并回滚。临时文件夹在 finally 清理。该流程不会切换业务库、删除旧备份、自动提升权限或发起模型请求。私网只对已有本机接口执行 HTTPS 会话与匿名任务保护检查，不跟随重定向。
- npm run acceptance:preview 复用联合验收和 USB 生命周期，启动时一起给出自检结果。npm run acceptance:joint 原行为保留。预览客户端只请求固定回环端口，禁止访问本地文件、任意外部链接和第三方 Cookie，不注入原生 JavaScript 接口。
- android-preview/build.sh 使用 Linux、JDK、Android SDK Platform 35、Build Tools 35.0.0。验证导航规则、编译、对齐、生成一次性测试签名并检查 APK 入口及权限。签名材料仅在构建临时目录内。无发布密钥，不接入商店或部署流程。真机登录与返回手势仍需实际设备验证。

## 11 至 14 · Android 双连接与 05 提醒预览

基线 3e04c48。见 [规范 1.12 Markdown](DayFlow-Design-System-1.12.md)、[规范 1.12 HTML](DayFlow-Design-System-1.12.html) 和 [联合预览指南](DayFlow-Android-Preview.md)。留存规范 1.11 的 USB 首版记录。用户之前签收的五项无需重复，设备与外部服务结果单列。

- 11、12 共用 app.dayflow.preview 的第二个测试版本。保留 USB 固定来源。私网模式要求 HTTPS 和系统信任的证书，预检时验证支持的 IPv4 地址、来源格式及无重定向的 private 会话接口。WebView 按所选来源限制导航和资源访问，禁用文件访问、混合内容、第三方 Cookie，不加 JavaScript 原生接口。预检不提供 DNS 或证书固定。使用本人控制的可信私网与主机，不要在同一主机不同端口混用不可信服务，Cookie 不按端口隔离。
- 13 通过原生设备设置申请通知授权和控制触觉。两个通知渠道独立。本机测试安排一次延时任务，私网摘要使用有网络要求的持久 JobScheduler 周期任务，不保证准点。后台只读取指定服务的现有会话 Cookie，切换连接或关闭摘要取消检查。无有效登录时不读取业务数据，不在设备偏好另存令牌或明细。
- 05 新增 GET /api/reminders、GET /api/reminders?summary=1 与 PUT /api/reminders。沿用单一账户和 V13 notification_settings 的 JSONB，remindAt 缺省为 09:00，dismissals 只存最近一次操作日与被忽略的事项键。更新偏好时保留同一时区的忽略记录，修改时区后清除。忽略操作串行锁定偏好行，过期请求返回 409。只读事务提供一致视图。后台响应仅含日期、时间规则、开关、数量及投递条件。锁屏不提供名称。投递成功后在本机按服务和账户日期记录近期已提示的日期，不做跨手机唯一投递。卸载、清除应用数据或更换服务地址会丢失或改变去重范围。
- 14 本地测试使用隔离 PostgreSQL、Chromium 和脚本测试。CI 另行验证 Android 入口、四项声明权限、签名和对齐。开发分支提交标题包含 [android-smoke] 时，在同一临时 GitHub 托管环境使用 Android 35 模拟器检查安装、无效地址、USB 重连、会话 Cookie、返回、权限弹窗、后台测试通知和通知入口动作。模拟页面只实现相关交互，不接真实账号。测试脚本限制为 GitHub 托管模拟器。模拟器结论以该次 CI 步骤为准。未配置正式签名、应用商店、用户数据库或真实 AI，后台投递与厂商限制待 OPPO 统一验收。

004c4f3 在本地 PostgreSQL 19 与 CI #101 PostgreSQL 16 的应用验证均为 164 项通过，构建成功。回环 HTTPS 隔离演练验证了 401、登录、摘要、忽略、备份、20 表逐行核对、独立恢复及退出后的 401。首轮设备检查在模拟器启动前因 AVD 索引目录不同中断。后续只在临时 runner 目录生成并核对指向当前镜像的索引，安装前核对模拟器标记和 API 级别。

联合预览的 320 像素复查发现项目摘要日期出现单字换行。按规范 1.12 使用可换行的 flex 布局，日期用 time 元素独立排版。在带登录的浏览器用例中核对中文日期内容及文本实际占用行数。

CI #102 已成功启动 Android 35、安装预览应用、显示设备设置和拒绝空地址。原测试把页面首次请求与登录会话合为一个条件，未能确认 USB 重连。后续模拟真实流程，网页完成同源 POST 登录后才发放测试 Cookie，分别核对页面请求与登录状态。仅输出测试路径、固定界面文字及 USB 错误编号。不放宽 USB、私网服务的 Cookie 或证书要求。

### 14 · Android WebView 与临时 USB 登录

CI #103 已核对安装、无效地址、重连、返回、通知授权、后台测试和通知动作，但模拟 HTTP 登录后 Android 35 WebView 没有带回标记 Secure 的 Cookie。新增测试直接使用编译后的 DayFlow 会话中间件，依次断言登录、受保护接口、通知跳转与退出撤销。页面用简化的 HTML 交互，账户、口令与会话只存在于模拟器和临时测试进程中。

仅在 acceptance.mjs 收到 --usb、--joint、--preview 三项且目标为固定验收地址时，显式选用 usb-preview。服务校验版本标记、直连两端均为 127.0.0.1、Host 与写请求 Origin。临时 HTTP 会话使用独立名称 dayflow_usb_preview、HttpOnly、SameSite=Strict 与 /api 路径，不设置 Secure 或持久化时长。仅用临时验收口令和隔离库，限可信电脑及设备。Cookie 不按端口隔离，验收时避免访问其他不可信本地服务。临时进程最长 60 分钟，结束后清空全部会话。默认及真实 HTTPS 保留 __Host-dayflow、Secure、HttpOnly 与 SameSite=Strict，不读取 USB 测试会话。

## 15 · 自检报告、摘要诊断与私网验证

基线 b272671。2026 年 12 月 24 日用户确认 OPPO 安装与返回、设备通知、通知中心三项通过。私网与摘要、自检未实际操作。未单独核对用户安装包的哈希。见 [规范 1.13 Markdown](DayFlow-Design-System-1.13.md)、[规范 1.13 HTML](DayFlow-Design-System-1.13.html) 和 [预览说明](DayFlow-Android-Preview.md)。阶段 15 沿用 2.0-preview.2 应用，不必重新安装。

- Windows 双击 DayFlow-Check.cmd 或运行 npm.cmd run check:local 可单独检查。使用既有的本机验收库演练，临时文件与事务内副本按原流程清理。不启动服务、不升级库、不联系模型。电脑端 HTTPS 检查只请求本机已有接口，验证证书、私网会话模式及未登录时任务和摘要接口均被拒绝。
- 仅在 acceptance:preview 启动时保留一次脱敏检查快照。GET /api/preview/checks 位于登录保护之后，只返回时间和固定结果代码。其他服务不挂载此路由。没有远程触发备份、启动私网或调整电脑设置的接口。页面与命令行共用 shared/check-messages.json，复制时只渲染已知结果。遇到未知状态则提示重读，避免粘贴原始响应。
- 「检查每日摘要」使用既有登录态，只读 GET /api/reminders?summary=1，沿用服务端类别、未忽略条目、时区和安静时段判断。不申请设备权限、不调度作业、不更改投递去重状态。页面显示服务端条件与设备送达的差别。
- [android-smoke] 运行先生成并上传普通测试包，再从临时副本生成一个额外的模拟器专用包，只有该副本在模拟器宿主地址信任本次临时 CA。CI 对普通测试包先做证书拒绝检查。专用包只在临时模拟器中安装。真实 HTTPS、会话中间件、PostgreSQL 隔离 schema 和摘要接口配合简化测试页面，使用系统任务调度命令检查安静时段、允许投递、点按跳转和同日去重。此测试未覆盖真实半小时间隔、OPPO 后台限制、用户网络或用户证书。结果以对应 CI 的设备步骤为准。
- 本地使用隔离 V13 数据库、模拟 ADB 和 Chromium 检查预览服务。登录前与退出后读取报告均为 401，登录后为 200，写请求被拒绝。多次读取保留同一快照，20 表比对完成。320、390、768、1440 像素下检查页面宽度。未在 Windows 真机运行批处理入口。

15 联合验证。8dc4610 本地与 CI #105 通过 139 项 Vitest、6 项启动脚本及 25 项浏览器测试。Android 35 验证了普通测试包拒绝临时证书、专用副本登录、受保护的摘要读取、安静时段拦截、提醒到达、点击进入通知中心、重复检查不重复投递。首轮 CI 因测试进程的输入管道保持打开导致退出超时。在本地 Node 进程复现后将结束命令改为关闭标准输入，等待 HTTPS 监听关闭、连接池结束并查询临时 schema 已不存在。复跑要求收到清理标记和进程正常退出。未改变可下载 APK 或用户端服务配置。

## 16 · 个人版与可覆盖更新

基线 a989cdd。先记录 [设计规范 1.14 Markdown](DayFlow-Design-System-1.14.md) 与 [HTML](DayFlow-Design-System-1.14.html)，安装与恢复入口见 [个人版说明](DayFlow-Android-Personal.md)。阶段 15 已验收的用户不要求卸载旧包。

- shared/android-versions.json 定义渠道，个人版首次发布候选为 2.0.0（3）。预览包继续临时签名，标识 app.dayflow.preview。个人版构建在临时目录调整清单及资源引用，应用标识 app.dayflow.personal，Java 类仍属于原包。原生改动时同步递增两者内部版本号、更新版本名和预览清单。对照信息来自当前服务，WebView 的标记只能用于展示。
- DayFlow-Android.cmd 调用 Node.js 22+ 工具，无自动安装。--check 只读检查，--init 显式初始化，--build 构建或核验同版本，--verify 核对上次输出。签名由用户在本机 JDK 和 SDK 工具中输入密码。项目与 CI 不保管用户签名。更换电脑先恢复完整 signing 文件夹。记录本机密钥文件摘要、上次签名证书与版本、源文件摘要及 APK 摘要。记录与密钥需要独立备份，本地文件不能证明电脑未被篡改。
- [android-smoke] 使用 GitHub 托管 Windows 和临时 Android 35 模拟器检查签名。旧版为同一源码降低测试版本号的临时样本，不代表曾发布旧个人版。临时密钥、测试 CA 与私网样本包均不上传。验证范围包括同签覆盖、异签与降级拦截、普通包拒绝临时证书、原生偏好、通知权限、简化网页的本地记录和有效持久会话。模拟器不等同于 OPPO 签收，CI 不代替用户的交互密码输入与备份。

阶段 16 的首轮工程回归覆盖 141 项 Vitest、9 项 Node 测试、26 项 Chromium 测试与生产构建。CI #107 发现测试凭据判断结果误传入临时签名工具，改为仅向受限测试子进程提供随机值。#108 Windows 构建和异常路径通过。Android 临时证书保护先于交互检查触发，将无交互检查改为使用普通源码，单独断言含测试证书的副本不能用于普通签名。补验本地交互终端取消、密码隐藏和连续拒绝时的清理。最终状态以本次提交的三项 CI 结果为准。

## 17～20 · 中国大陆区和海外区邀请内测

基线 65d12fd。产品目标已转为其他人安装后可独立注册使用。见 [设计规范 1.15 Markdown](DayFlow-Design-System-1.15.md)、[HTML](DayFlow-Design-System-1.15.html) 及 [双区域内测说明](DayFlow-Regional-Beta.md)。本阶段不部署或开放真实用户注册。

- 17 每区独立数据库和服务，df_cloud 管理站点、邀请、账号及会话。账号 UUID 由服务器生成，按账号创建 schema，原业务迁移清单保持不变。认证后使用 AsyncLocalStorage 选择固定 search_path 的独立连接池。请求头仅核对标签页身份，不能用于选择账号。云端无上下文时拒绝访问，个人版仍用原连接。该方案面向小规模邀请测试，数据隔离还依赖应用正确选择连接。同区运行角色管理本区所有 schema，并非逐户数据库授权。扩容前复查数据库权限、连接数、分区、备份和迁移时长。
- 18 依靠独立一次性邀请码注册。密码以 Node scrypt、每次独立盐保存。会话、邀请码与恢复码仅保存摘要。重置和改密轮换恢复码并撤销会话。云服务仅在 HTTPS 入口后运行，限流按单实例处理。公开注册、短信、邮件和后台人工找回均未开放。
- 19 独立进程 cloud.js 和容器构建目录 deploy/beta。拒用个人模式环境配置。服务端禁用 AI 请求，内测包仅联网，不发送系统推送。真实云资源、凭据、域名、备份演练与运维仍需部署阶段验证。
- 20 独立 android-cloud 活动，按区域固定域名，按区域和签名资料独立生成 APK。更新原生代码应增加 shared/android-versions.json 中对应的内部版本号。验证码和恢复码不写入本地存储或日志。现有个人版、预览版保持版本不变。
- scripts/cloud-acceptance.test.mjs 仅连接专用回归服务，在独立临时库测试，需建库权限。临时库用后移除。Android 模拟器证书仅写入临时资源副本。带 [android-smoke] 的开发分支提交还验证 Windows 签名、区域容器、模拟器与旧版回归。测试证书、密钥和区域安装包不上传。真实用户测试、真实服务部署和 CI 分列。

首批内测确定同时准备中国大陆区和海外区。两个运营方模板均留空域名与凭据，不设默认公网地址。增加两个实体测试库之间的同名用户隔离回归。容器按区域分别启动，检查另一域名不被接受。模拟器分别安装两个独立标识的测试副本。每个区域都有自己的测试会话和临时数据库。运营方 CLI 已在隔离 PostgreSQL 环境分别启动、生成测试邀请并清理。未邀请外部人员。

4d184ea 的 CI #110 通过 141 项 Vitest、11 项入口检查及 32 项浏览器与服务测试，并在 Windows 验证两区签名。Android 35 用大陆区临时副本验证断线重试、登录和注册入口。容器验证使用海外配置。后续提交将这两项各自扩展到两个区域，并增加跨库同名账号测试，核验结果见对应 CI。模拟器与容器均在隔离环境运行，真实设备和公网另行签收。

19-R。用户已确认现有资源为 Render 法兰克福。19c8de0 的 CI #111 已通过 185 项测试、两区容器与 Windows 签名。Android 35 分别验证两区临时副本断线重试、登录、区域标识、注册入口、并存及临时库清理。新增加的 [Render 模板](../deploy/beta/render.frankfurt.yaml) 只为新海外内测服务准备，不接管旧项目。增加端口和地址自动识别、健康检查、可选的本地邀请摘要导入。会话及业务接口仍要求 HTTPS 和当前站点。用后保留已使用标记至过期，避免配置重放。容器测试模拟平台注入的地址、端口和反向代理头，不会调用 Render 或发布应用。见 [法兰克福准备指南](DayFlow-Render-Frankfurt.md)。
