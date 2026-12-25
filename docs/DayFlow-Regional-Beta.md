# DayFlow 双区域邀请内测 · 17～20

本阶段交付中国大陆区和海外区两种内测配置。首批受邀用户分布在两区，两边分别准备，逐区签收后开放。首批服务中文用户。没有已开放的真实下载地址。个人版、预览版和两区内测版可分别保留。

海外区已完成 [Render 法兰克福部署](DayFlow-Render-Frankfurt.md) 及两账号网页联测。进入 [20.9 快照与恢复核对](DayFlow-Cloud-Recovery.md)，跳过自建服务器的 Caddy 和 Compose 步骤。大陆区单独准备，不能复用海外服务地址。

## 受邀人怎么用

1. 等组织者提供本区的下载地址、签名核对信息和单独发送的一次性邀请码。不要使用开发仓库里的临时预览包加入内测。
2. 安装相应区域的 APK。打开时核对右上方区域，点「受邀注册」。无需安装数据库、填写服务器地址、保持电脑开机或开启 USB 调试。
3. 填写账号、邀请码和至少 12 个字符的独立密码。账号为 3～32 位汉字、英文字母、数字或下划线，英文不区分大小写。邀请码 7 天内有效，成功注册后作废。
4. 将一次性恢复码存到自己的密码管理器中。它等同于重置密码的凭据，不要发给其他人。保存后登录。新空间没有个人版任务，也不会显示另一区域的记录。
5. 「更多 → 数据与同步」显示当前账号，支持改密和退出。登录页「忘记密码」使用账号和恢复码重置。改密和重置都会结束所有设备的会话并替换恢复码。当前没有邮件、短信找回或客服代重置。丢失恢复码但还知道密码时可改密获取新码。
6. 邀请内测先验证任务、日历、项目、目标及同步。两个 AI 入口暂不接通外部模型，手机系统推送和离线录入另行安排。内测先使用示例任务，避免放入敏感信息。

## 运营方准备

按用户所在区域分配首批 2～3 名受邀人，各区至少一名。两个区域分别准备独立主机、域名、PostgreSQL 数据库与凭据、备份、日志和签名目录。CI 使用 PostgreSQL 16，海外区实际数据库为 Neon PostgreSQL 18。不得复用个人库或验收库。上线前根据目标市场单独核对隐私告知、服务资质、应用分发、数据处理及删除流程。没有明确发布授权前不要购买资源、公开服务或发出邀请。

| 项目 | 中国大陆区 | 海外区 |
|---|---|---|
| 区域标识 | cn | global |
| 数据库名 | dayflow_cloud_cn | dayflow_cloud_global |
| Android 应用标识 | app.dayflow.beta.cn | app.dayflow.beta.global |
| Windows 密钥与历史目录 | %LOCALAPPDATA%\\DayFlow\\Beta-cn | %LOCALAPPDATA%\\DayFlow\\Beta-global |

## 首批准备清单

| 核对项 | 中国大陆区 | 海外区 |
|---|---|---|
| 运营方模板 | [cn.env.example](../deploy/beta/cn.env.example) | [global.env.example](../deploy/beta/global.env.example) |
| 服务器独立配置文件 | /etc/dayflow/cn.env | /etc/dayflow/global.env |
| 专用域名、云主机、数据库和备份 | 资源待定 | Render HTTPS、Neon 专用库可用，实际备份与恢复待验 |
| 长期签名与可分发 APK | 未生成 | 未生成 |
| 外部用户邀请与实机验收 | 未开始 | 未开始 |

运营方在各自服务器上使用对应模板，以下指令中的 /etc/dayflow/beta.env 是占位文件名，分别换成上表对应路径。两个区域不能使用同一主机名、数据库或签名备份。模板里的空白项会阻止意外启动。每个用户只领自己所在区的安装包和邀请码。两个区域允许同名账号，登录、邀请码、恢复码和任务互相独立。

## 获批后部署一个区域

使用支持 Docker Compose 的独立服务器。将域名指向对应服务器，仅由 Caddy 对外提供网页和 API，应用的 3001 端口不直接发布。此模板按直接接入 Caddy 编写，额外 CDN 或多级代理需重新评估转发头和限流。数据库使用该区域专用直连地址，账号需在专用空库内创建 schema、表、函数和 pgcrypto 扩展。使用支持验证服务器身份的 TLS 连接，配置可信 CA。禁止使用覆盖 search_path 的连接参数或事务级连接池。

将以下三项写入服务器项目目录以外、仅管理员可读的配置文件，例如 /etc/dayflow/beta.env。下方域名属于示例，必须换成实际已获批的域名。凭据使用正确 URL 编码，不要把配置文件传到仓库或聊天。

~~~dotenv
DAYFLOW_CLOUD_REGION=global
DAYFLOW_CLOUD_HOST=beta.example.org
DAYFLOW_CLOUD_DATABASE_URL=postgresql://ROLE:PASSWORD@DATABASE_HOST:5432/dayflow_cloud_global?sslmode=verify-full
~~~

先在隔离环境配置全库快照，完成备份恢复演练。服务首次启动会创建 df_cloud 及站点区域绑定。以后启动会核对区域、域名，逐户验证和应用数据库迁移。不要把本机 .env 传给容器。下面的启动命令会实际开放服务，只在获准后执行。

~~~sh
docker compose --env-file /etc/dayflow/beta.env -f deploy/beta/compose.yaml config --quiet
docker compose --env-file /etc/dayflow/beta.env -f deploy/beta/compose.yaml up --build -d
~~~

用真实 HTTPS 域名核对 /healthz、/api/auth/session 的 mode 和 region。未登录请求 /api/tasks 应返回 401。先确认恢复能力再在服务器私密交互终端运行以下命令，每次只生成一个邀请码。不要在录屏或公开日志中执行。

~~~sh
docker compose --env-file /etc/dayflow/beta.env -f deploy/beta/compose.yaml exec app node dist-server/cloud.js --invite
~~~

如需停止开放，使用同一配置文件与 compose 路径执行 stop。保留数据库、签名文件、证书卷和备份。暂不使用个人版 backup 命令处理内测库。发生迁移异常时停止写入，先在独立副本中验证恢复，再决定回退版本或恢复数据。

## 发布者生成安装包

仅发布者准备本机 Node 22、JDK 17+、Android SDK Platform 35 和 Build-Tools 35.0.0。参见 [Windows 准备说明](DayFlow-Android-Personal.md)。在 PowerShell 进入项目后只设置区域和对外 HTTPS 源，不能带路径。下方是示例，不要用示例域名初始化真实密钥。

~~~powershell
$env:DAYFLOW_CLOUD_REGION = 'global'
$env:DAYFLOW_CLOUD_ORIGIN = 'https://beta.example.org'
npm.cmd run android:beta -- --check
~~~

首次签名和域名经核准后，仅在从未为该区域生成过密钥时运行 npm.cmd run android:beta -- --init。每个区域分别备份 signing 目录和独立密码，严禁分发签名文件。每次生成和验证分别运行 npm.cmd run android:beta -- --build 与 npm.cmd run android:beta -- --verify。与先前记录核对签名指纹、域名和版本，输出目录只向受邀人提供已核验的 APK 与校验信息。更换电脑先恢复对应区域完整 signing，域名变更需要迁移方案。CI 只使用临时签名测试，**不会提供可长期更新的内测包**。

## 一轮真机验收

准备 A、B 两个测试账号与两台手机。先断开 USB，关掉开发电脑，只保留区域服务运行。一台用 Wi-Fi，一台用移动数据。A 创建任务，B 应只看到自己的空间。另一台登录 A 后应同步同一任务。修改密码后旧会话应退出。用恢复码找回后旧码应失效。断网重新打开应用应可重试。恢复网络后核对任务。已通过的个人版专项无需重复。真实域名、真机、异地网络和长期备份均需另行签收。
