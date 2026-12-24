# DayFlow

**Android 邀请内测开发分支** · 面向中国大陆和海外两区。先看 [当前路线图](docs/ROADMAP.md)、[区域内测说明](docs/DayFlow-Regional-Beta.md) 或 [原个人版说明](docs/DayFlow-Android-Personal.md)。当前没有面向公众的正式下载地址。下方保留早期开发环境说明。


A personal intelligent workspace, built mobile-first. DayFlow brings planning, tasks, curated information, daily reflection and an AI assistant into one calm workspace.

## Product principles
- Durable PostgreSQL persistence; no production reliance on browser-only storage.
- Real AI calls through a server-side provider adapter; no fabricated assistant responses.
- Responsive web first, with an API designed for a future Android client.
- Small, testable increments with transparent implementation status.

## Current status
This repository is the initial application foundation. The first milestone delivers a responsive workspace shell, persistent task/plan APIs, database schema, and setup documentation. AI, news ingestion, authentication, notifications, and Android integration are staged for subsequent milestones and are not represented as complete.

## Stack
- Web: React, TypeScript, Vite
- API: Node.js, TypeScript, Express, Zod
- Data: PostgreSQL, Drizzle ORM
- Tests: Vitest, Supertest

## Quick start
Requirements: Node.js 20+, Docker Compose.

```bash
cp .env.example .env
docker compose up -d db
npm install
npm run db:migrate
npm run dev
```

Web: http://localhost:5173 · API: http://localhost:3001/api/health

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for configuration and implementation notes.
