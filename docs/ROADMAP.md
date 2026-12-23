# DayFlow V2.0 Roadmap

## 当前安排 · 发布准备与 Android 预览

- 用户已确认 04-16、06 录入、06 秘书、07 周期、09 同步通过，已通过的五项无需重测。08 人工备份还原、手机私网与真实模型尚未验证。
- 05 提醒与通知中心整体暂缓。保留已有通知偏好与安静时段。等 Android 客户端可以在 OPPO 真机验证系统权限、锁屏、后台和网络恢复后，再重排提醒工作。保留 05 编号。
- 06 个人秘书与智能录入沿用两个入口，07 周期任务按次数预览生成，08 本地业务备份支持校验与独立恢复，09 增加可选私网 HTTPS 入口。编号按照原路线图中 06 后的建议顺序衔接。
- [设计规范 1.10](DayFlow-Design-System-1.10.md) 与 [联合回归指南](DayFlow-06-09-Acceptance.md) 为本轮依据。保留分项签收记录。
- 10 发布准备补齐验收库自动演练、私网本机自检和 AI 配置状态。Android 首版走 USB 预览，见 [规范 1.11](DayFlow-Design-System-1.11.md) 和 [预览说明](DayFlow-Android-Preview.md)。后续核实 OPPO 安装与导航、真实私网连接及独立签名，再评估正式发布。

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
