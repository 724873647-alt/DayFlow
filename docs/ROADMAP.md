# DayFlow V2.0 Roadmap

## 当前安排 · 中国大陆区与海外区分阶段开放

- 17～20 以 [双区域内测指南](DayFlow-Regional-Beta.md) 和 [规范 1.15](DayFlow-Design-System-1.15.md) 为准。先验证邀请注册、账号隔离、云端服务和固定区域的 Android 客户端，保留原个人版。首批用户使用中文界面，两区分别建立独立服务。首批人员覆盖两区，两区均准备，逐区核对域名、预算、分发渠道和开通条件。
- 海外区优先核对 [Render 法兰克福资源](DayFlow-Render-Frankfurt.md)，可用平台地址做首轮联测。大陆区单独核对域名、接入和备案条件。
- 第一个对外里程碑是两个受邀用户在开发电脑关机、无 USB 时各自注册，完成任务、跨设备登录和恢复，并核实相互隔离。先完成基础设施、隐私与分发准备、备份恢复和真机验收。工程测试通过不代表已对外开放。
- 21～25 处理弱网和同步恢复、正式消息、云端备份、AI 额度与使用成本、反馈与更新。26～30 再推进运营后台、账号注销、自助数据管理、安全和性能复核、正式分发。适用的发布前要求应在实际开放前完成。

### 海外区内测交接 · 2026-12-26

- 20.6 已完成首次邀请注册、登录、改密和保存新恢复码。20.7 用户验收 12/12，手机移动网络下独立运行、持久化和双向同步通过。流畅度 5/5，首次打开耗时未记录。20.8 用户确认两账号隔离 8/8 通过。范围为海外区网页，不代替安装包、其他地区或外部用户验收。
- 20.9 [备份与恢复核对](DayFlow-Cloud-Recovery.md) 先在独立测试库验证，再由发布者在 Neon 对快照副本核对。实际云快照、独立备份、恢复和上线前安全检查分别记录。
- 20.10～20.12 依次准备海外区长期签名 APK、OPPO 安装与覆盖更新、首批小范围邀请。发布者确认隐私、备份、服务和分发条件后再邀请。大陆区单独签收。
- 用户已同意将管理员后台和注册模式管理列入后续计划。近期继续每人一个一次性邀请码。扩展内测时由管理员生成、管理和撤销邀请，查看用量并可暂停注册。正式开放前规划邮箱验证自助注册及可选邀请模式，权限控制、操作记录、限流、数据管理与成本审核一并验收。此次未开放自主注册。

## 个人版历史安排

- 用户已确认 04-16、06 录入、06 秘书、07 周期、09 同步通过，已通过的五项无需重测。08 人工备份还原、手机私网与真实模型尚未验证。
- 05 的正式投递验收继续暂缓。现有 Android 包提供默认关闭的本机测试与私网摘要预览。通知中心可单独使用。待 OPPO 验证权限、锁屏、后台与网络恢复后再决定正式开放。
- 06 个人秘书与智能录入沿用两个入口，07 周期任务按次数预览生成，08 本地业务备份支持校验与独立恢复，09 增加可选私网 HTTPS 入口。编号按照原路线图中 06 后的建议顺序衔接。
- [设计规范 1.10](DayFlow-Design-System-1.10.md) 与 [联合回归指南](DayFlow-06-09-Acceptance.md) 为本轮依据。保留分项签收记录。
- 10 发布准备补齐验收库自动演练、私网本机自检和 AI 配置状态。Android 首版走 USB 预览，见 [规范 1.11](DayFlow-Design-System-1.11.md) 和 [预览说明](DayFlow-Android-Preview.md)。后续核实 OPPO 安装与导航、真实私网连接及独立签名，再评估正式发布。

- 11 至 13 在同一个开发包中处理 Android 返回、断线恢复、USB 与私网 HTTPS 切换、触觉反馈、通知权限及后台检查。手机仍依赖电脑端服务，未增加公网或离线数据库。
- 14 合并工程验证和设备验收，见 [规范 1.12](DayFlow-Design-System-1.12.md) 与 [一轮操作指南](DayFlow-Android-Preview.md)。开发包使用一次性测试签名。下一步先补真机和真实服务证据，再决定正式签名、更新与发布策略。

- 15 已收到 OPPO 安装与返回、设备通知、通知中心三项通过反馈。使用 [规范 1.13](DayFlow-Design-System-1.13.md) 与 [预览说明](DayFlow-Android-Preview.md) 简化剩余操作。电脑端一键自检、USB 只读报告和摘要条件检查使用原有安装包。自检与真实私网摘要仍缺用户设备证据，工程自动化分列。
- 16 增加 [个人版安装与覆盖更新](DayFlow-Android-Personal.md) 与 [规范 1.14](DayFlow-Design-System-1.14.md)。个人版使用独立应用标识和用户本机签名。CI 只上传原有临时签名预览包。旧版手机可继续使用，待新一轮真机联测合并验证。
- 后续优先降低个人版安装、私网连接与使用门槛，收集真实设备升级、摘要与恢复证据。正式投递、正式密钥托管、发布渠道、主分支和部署另行决定。

以下 P0 至 P3 是早期清单，保留用于追溯。当前状态以开发分支实现、最新设计规范及验收记录为准。

## P0 — Engineering foundation
- [x] Create repository structure and mobile-first React application shell.
- [x] Define PostgreSQL tables and repeatable base migration.
- [x] Implement task CRUD, validation, health check and batch synchronization API.
- [x] Add configurable OpenAI-compatible server-side model adapter; return an explicit unavailable response without credentials.
- [ ] Authentication, account recovery, authorization and per-user data isolation.
- [ ] Execute CI against a real Node 20 environment and verify production build/database migration.

## P1 — Core daily workspace
- [x] Initial four-tab shell: Plan, News, Tasks, Summary.
- [x] Task creation, completion, deletion, search and priority.
- [ ] Calendar/day/week planning and recurring task rules.
- [ ] Subtasks, reminders and notification preferences.
- [ ] News channels, feed ingestion, source attribution and real AI summaries.
- [ ] Daily, weekly and monthly reflection persistence.

## P2 — AI and long-horizon planning
- [ ] AI task proposal cards with explicit item-by-item user confirmation before writes.
- [ ] Long-term goal decomposition, milestones and progress tracking.
- [ ] Speech-to-text capture and task creation review.
- [ ] Configurable AI provider/model management and usage/error observability.

## P3 — Continuity and polish
- [ ] Achievement rules backed by real user activity.
- [ ] Android client using the same authenticated API.
- [ ] Import/export, backup and restore.
- [ ] Accessibility, performance, security review and production deployment.

## Delivery rule
A checked item means implementation exists in the repository, not necessarily that it has passed production testing. See the latest commit notes and CI checks for verification state.
