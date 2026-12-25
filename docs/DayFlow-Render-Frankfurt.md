# DayFlow 海外区 · Render 法兰克福准备指南

海外区现已使用 Render 法兰克福独立 Docker Web Service 与同区 Neon 项目的专用数据库。首次部署版本为 9a3fa0d。20.6～20.8 已通过，下一步见 [云端快照与独立恢复核对](DayFlow-Cloud-Recovery.md)。保持原有服务和 Render 设置不变。下方首次部署示例里的 Render Postgres 内部地址仅适用于该备选方案。当前 Neon 实例使用启用 TLS 的直连地址。

## 新环境首次盘点（现有海外区跳过）

1. 登录 [Render 控制台](https://dashboard.render.com/)，选择工作区并查看服务列表。
2. 查看每一项的类型、区域、套餐和用途。Web Service 可以运行后端，Static Site 只提供前端页面，Postgres 用于存储数据。已有服务不一定同时包含这三项。
3. 只记录类型、Frankfurt、Free 或付费档位、是否已有业务。不要发数据库连接串、密码、API Key、邀请码或恢复码。不要改已有服务的环境变量和部署分支。没有确认前，不需要开新服务。

## 备选方案的准备目标（仅适用于另建 Render Postgres）

海外测试使用下列独立资源。不要把当前个人版的数据库、密钥或模型环境变量复制过来。

| 资源 | 目标 |
|---|---|
| Web Service | Frankfurt，Docker，独立内测服务。运行一个容器，同时提供网页和 API |
| 服务地址 | 使用该服务自动分配的 HTTPS 地址，形如 https://服务名称.onrender.com。实际地址以控制台为准 |
| 数据库 | 同一工作区与区域内独立的 Render Postgres，数据库名须为 dayflow_cloud_global。通过内部直连地址使用 |
| 安卓 | app.dayflow.beta.global。固定使用同一 HTTPS 地址，由发布者在 Windows 本机签名 |

独立服务开始使用后不要随意改名或切换域名。系统会检查站点与数据库绑定，原安装包也固定访问该地址。此配置供海外区使用。中国大陆区使用自己的服务器、域名、数据库和签名，另行核对接入和备案条件。

## 备选方案的首次部署（现有海外区跳过）

[配置模板](../deploy/beta/render.frankfurt.yaml) 仅声明独立的免费测试 Web Service，不会替你创建数据库。模板未联网提交给 Render。模板中的名称只用于新服务。如发现同名已有服务、待替换资源、预计扣费或目标区域不符，先暂停。不要将模板绑定到运行中业务。初次创建会触发部署。模板关闭后续按提交自动部署，仍需检查控制台中的 Blueprint 同步设置。正式外测前应审查服务可用性、数据库备份与恢复、隐私和分发条件。

1. 先为海外区准备专用数据库。检查实际数据库名而非显示名称。只在 Render 后台使用 Internal Database URL。避免直接把个人数据迁进空白内测库。免费数据库有到期限制，不能作为长期存储方案。
2. 对新服务选择仓库 724873647-alt/DayFlow 的 feature/dayflow-v2 分支。使用 Blueprint 路径 deploy/beta/render.frankfurt.yaml，或按模板手动设置新的 Docker Web Service。仓库根为上下文，Dockerfile 为 deploy/beta/Dockerfile。无需在 Render 配置 Caddy。健康检查路径为 /healthz。
3. 内测服务只需设置 DAYFLOW_CLOUD_REGION 为 global 和 DAYFLOW_CLOUD_DATABASE_URL 为专用数据库内部直连地址。模板不保存真实连接串。不要填个人版 DATABASE_URL 或 AI 配置。程序读取 Render 自动注入的 RENDER_EXTERNAL_URL 和 PORT。PR 预览环境、错误区域、其他域名和不匹配的数据库会被拒绝。
4. 服务显示运行后，先在电脑和手机网页验证默认地址。以下 PowerShell 仅检查状态，第一行粘贴控制台显示的真实 HTTPS 地址，不带路径。没有成功部署前不执行。

~~~powershell
$site = (Read-Host '粘贴海外内测服务 HTTPS 地址').TrimEnd('/')
if ($site -notmatch '^https://[a-z0-9-]+\.onrender\.com$') { throw '请核对海外内测服务地址' }
Invoke-RestMethod -Uri "$site/healthz"
Invoke-RestMethod -Uri "$site/api/auth/session" | Select-Object mode,region,authenticated
~~~

预期分别为 ok 以及 cloud、global、False。确认没有携带登录信息时业务接口拒绝读取，登录页显示海外区。

## 不用服务器终端生成邀请

先确认电脑已同步开发分支，使用项目支持的 Node.js 版本。以下示例仅生成一个海外邀请码，在 PowerShell 中按提示输入已验证的 Render HTTPS 地址。操作时不要录屏或共享终端。

~~~powershell
Set-Location -LiteralPath 'D:\Projects\DayFlow'
$site = (Read-Host '粘贴海外内测服务 HTTPS 地址').TrimEnd('/')
if ($site -notmatch '^https://[a-z0-9-]+\.onrender\.com$') { throw '请核对海外内测服务地址' }
npm.cmd run cloud:prepare-invites -- global $site 1
~~~

- 第一部分是邀请码，私下保存，每人一条。不要发到群里。每批可生成 1～10 条。
- 只把最后一整行以 v1|global| 开头的摘要配置粘贴到内测服务的 DAYFLOW_CLOUD_INVITES，保存并按控制台提示使新配置生效。请勿把邀请码本身放进配置。新批次不会注销仍有效的旧邀请码。
- 有效期从本机生成起算 7 天。重启不会恢复已用码。服务器端仍支持在有交互终端时逐条发码。先自行验证注册和恢复，再按授权邀请他人。

## 浏览器通过后再生成 Android 包

~~~powershell
$env:DAYFLOW_CLOUD_REGION = 'global'
$env:DAYFLOW_CLOUD_ORIGIN = $site
npm.cmd run android:beta -- --check
~~~

核对环境与域名后，按照[区域内测说明](DayFlow-Regional-Beta.md)生成和备份签名。不要用临时域名初始化将长期使用的密钥。最后关掉开发电脑，手机断开 USB，分别在移动数据和 Wi-Fi 下验证。先验收海外区不会代替大陆区验证。

## 费用和服务限制

Render 默认地址有托管 HTTPS。免费 Web Service 空闲一段时间会休眠，唤醒可能比手机等待时间长。可先在浏览器等待服务恢复，再打开应用点重新连接。免费 Render Postgres 有 30 天有效期。开始保存长期数据前应安排可持续的数据库资源和已验证的备份。以上信息以控制台和最新官方文档为准。

[Web Services](https://render.com/docs/web-services) · [默认环境变量](https://render.com/docs/environment-variables) · [托管 TLS](https://render.com/docs/tls) · [数据库连接](https://render.com/docs/postgresql-creating-connecting) · [免费限制](https://render.com/docs/free) · [Blueprint 配置](https://render.com/docs/blueprint-spec)
