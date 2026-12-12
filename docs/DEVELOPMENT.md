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
