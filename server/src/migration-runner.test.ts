import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations.js";
import { activateCredentials, postgresSessionStore } from "./session-store.js";
import { installSessionAuth } from "./session-auth.js";

const connectionString = process.env.DAYFLOW_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !/^\/dayflow_v2_test(?:_[a-z0-9_]+)?$/.test(url.pathname) || url.search) {
    throw new Error("Use a dedicated local dayflow_v2_test database without URL query parameters");
  }
}

describe.skipIf(!connectionString)("PostgreSQL migrations", () => {
  let admin: Pool;
  let pool: Pool;
  let schema: string;

  beforeEach(async () => {
    schema = "migration_test_" + randomUUID().replaceAll("-", "");
    admin = new Pool({ connectionString, connectionTimeoutMillis: 3000 });
    pool = new Pool({ connectionString, options: "-c search_path=" + schema, connectionTimeoutMillis: 3000 });
    await admin.query(`CREATE SCHEMA ${schema}`);
  });

  afterEach(async () => {
    await pool.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  });

  it("installs all eleven original tables and records each version only once", async () => {
    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4, 5]);
    const { rows } = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename",
    );
    expect(rows.map(row => row.tablename)).toEqual([
      "auth_credential_state", "auth_sessions", "capacity_preferences", "daily_schedules",
      "dayflow_schema_migrations", "flexible_goal_progress", "flexible_goals", "personal_projects",
      "plans", "reflections", "tasks", "time_preferences",
    ]);
    const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
    const first = (await pool.query(history)).rows;
    expect(first.map(row => row.version)).toEqual([1, 2, 3, 4, 5]);
    for (const row of first) {
      expect(row.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(row.applied_at).toBeInstanceOf(Date);
    }
    expect(await runMigrations(pool, migrations)).toEqual([]);
    expect((await pool.query(history)).rows).toEqual(first);
  });

  it("adopts an untracked legacy schema while preserving tasks and active sessions", async () => {
    await pool.query(migrations.slice(0, 4).map(migration => migration.sql).join("\n"));
    const taskId = randomUUID();
    await pool.query("INSERT INTO tasks (id, title, estimated_minutes) VALUES ($1, 'legacy', 30)", [taskId]);
    const generation = await activateCredentials(pool, "legacy-fingerprint");
    const sessions = postgresSessionStore(pool);
    await sessions.create("legacy-token-hash", generation, new Date(Date.now() + 60_000), "");

    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4, 5]);
    expect((await pool.query("SELECT title, estimated_minutes FROM tasks WHERE id = $1", [taskId])).rows)
      .toEqual([{ title: "legacy", estimated_minutes: 30 }]);
    expect(await activateCredentials(pool, "legacy-fingerprint")).toBe(generation);
    expect(await sessions.valid("legacy-token-hash", generation)).toBe(true);
  });

  it("rolls back pending DDL and history together and can retry from the last committed version", async () => {
    await runMigrations(pool, migrations.slice(0, 1));
    const invalid = [...migrations.slice(0, 2), { version: 3, name: "broken", sql: "SELECT 1 / 0" }];
    await expect(runMigrations(pool, invalid)).rejects.toThrow("Migration 3 (broken) failed");
    expect((await pool.query("SELECT to_regclass('tasks') AS tasks")).rows[0].tasks).toBeNull();
    expect((await pool.query("SELECT version FROM dayflow_schema_migrations")).rows).toEqual([{ version: 1 }]);
    expect(await runMigrations(pool, migrations)).toEqual([2, 3, 4, 5]);
  });

  it("serializes two migrators on separate connections", async () => {
    const blocker = await pool.connect();
    let runners: Promise<number[]>[] = [];
    let settled: Promise<PromiseSettledResult<number[]>[]> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(1145133382, 1)");
      runners = [runMigrations(pool, migrations), runMigrations(pool, migrations)];
      settled = Promise.allSettled(runners);
      await expect.poll(async () => {
        const { rows } = await admin.query(
          "SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database()) AND classid = 1145133382 AND objid = 1 AND objsubid = 2 AND NOT granted",
        );
        return rows[0].waiting;
      }).toBe(2);
    } finally {
      try {
        await blocker.query("ROLLBACK");
      } finally {
        blocker.release();
        await settled;
      }
    }
    expect(await Promise.all(runners)).toEqual(expect.arrayContaining([[1, 2, 3, 4, 5], []]));
  });

  it("rejects a changed checksum or a database ahead of the current manifest", async () => {
    await runMigrations(pool, migrations);
    const changed = [{ ...migrations[0], sql: migrations[0].sql + "\nSELECT 1;" }, ...migrations.slice(1)];
    await expect(runMigrations(pool, changed)).rejects.toThrow("manifest at version 1");
    await expect(runMigrations(pool, migrations.slice(0, 3))).rejects.toThrow("manifest at version 4");
  });

  describe("authenticated task lifecycle routes", () => {
    const origin = "https://dayflow.test";
    const password = "isolated-test-password";
    const date = "2099-12-31";
    let server: Server | undefined;
    let base: string;
    let cookie: string;

    const task = <T extends object>(fields?: T) => ({
      id: randomUUID(), title: "Task", dueDate: date, priority: "high", category: "Test",
      estimatedMinutes: 25, ...fields,
    });

    async function request(path: string, method = "GET", body?: unknown, session = cookie, site = origin) {
      const response = await fetch(base + "/api" + path, {
        method, headers: { origin: site, cookie: session, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        data: response.status === 204 ? undefined : await response.json(),
        cookie: response.headers.get("set-cookie"),
      };
    }

    beforeEach(async () => {
      await runMigrations(pool, migrations.slice(0, 4));
      vi.resetModules();
      vi.doMock("./db.js", () => ({ pool }));
      const { router } = await import("./routes.js");
      const app = express();
      app.use(express.json());
      const generation = await activateCredentials(pool, "test-fingerprint");
      installSessionAuth(app, "tester", password, origin, postgresSessionStore(pool), generation);
      app.use("/api", router);
      app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        if (typeof error === "object" && error && "issues" in error) return res.status(400).json({ error: "invalid" });
        if (typeof error === "object" && error && "code" in error && error.code === "23505") {
          return res.status(500).json({ error: "duplicate" });
        }
        throw error;
      });
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
      base = "http://127.0.0.1:" + address.port;
      const login = await request("/auth/login", "POST", { username: "tester", password }, "");
      expect(login.status).toBe(200);
      cookie = login.cookie!.split(";")[0];
    });

    afterEach(async () => {
      if (server) await new Promise<void>((resolve, reject) => server!.close(e => e ? reject(e) : resolve()));
      server = undefined;
      vi.doUnmock("./db.js");
    });

    it("upgrades live V4 history and leaves legacy completion time unknown until a new completion", async () => {
      const old = task();
      await pool.query("INSERT INTO tasks(id,title,completed) VALUES($1,$2,true)", [old.id, old.title]);
      const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
      const previous = (await pool.query(history)).rows;
      expect(await runMigrations(pool, migrations)).toEqual([5]);
      expect((await pool.query(history)).rows.slice(0, 4)).toEqual(previous);
      expect((await pool.query("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='tasks' AND column_name IN ('completed_at','deleted_at') ORDER BY column_name")).rows)
        .toEqual(["completed_at", "deleted_at"].map(column_name => ({
          column_name, data_type: "timestamp with time zone", is_nullable: "YES",
        })));
      expect((await request("/tasks")).data.tasks[0]).toMatchObject({ completed: true, completedAt: null, deletedAt: null });
      const light = "/lightweight-tasks/" + old.id;
      expect((await request(light, "PATCH", { status: "done" })).data.task.completedAt).toBeNull();
      expect((await request(light, "PATCH", { status: "active" })).data.task)
        .toMatchObject({ completed: false, completedAt: null, inProgress: true });
      expect((await request(light, "PATCH", { status: "done" })).data.task)
        .toMatchObject({ completed: true, completedAt: expect.any(String), inProgress: false });
    });

    it("guards deleted tasks and sync with authentication and request origin validation", async () => {
      await runMigrations(pool, migrations);
      const t = task();
      const path = "/tasks/" + t.id;
      expect((await request("/tasks/deleted", "GET", undefined, "")).status).toBe(401);
      expect((await request(path, "DELETE", undefined, "")).status).toBe(401);
      expect((await request(path + "/restore", "POST", {}, "")).status).toBe(401);
      expect((await request(path + "/restore", "POST", {}, cookie, "https://other.test")).status).toBe(403);
      expect((await request("/tasks", "POST", t)).status).toBe(201);
      for (const tasks of [[], [task()]]) {
        expect((await request("/tasks/sync", "PUT", { tasks })).status).toBe(410);
      }
      expect((await request("/tasks")).data.tasks.map((row: { id: string }) => row.id)).toEqual([t.id]);
    });

    it("serializes concurrent completion, preserves independent edits and distinguishes omitted fields from null", async () => {
      await runMigrations(pool, migrations);
      const t = task({ plannedDate: date });
      await request("/tasks", "POST", t);
      const path = "/tasks/" + t.id;
      const light = "/lightweight-tasks/" + t.id;
      const writes = await Promise.all([
        request(path, "PATCH", { completed: true, title: "New title", dueDate: null }),
        request(light, "PATCH", { status: "done", plannedDate: null, estimatedMinutes: null }),
      ]);
      expect(writes.map(w => w.status)).toEqual([200, 200]);
      const saved = (await request("/tasks")).data.tasks[0];
      expect(saved).toMatchObject({ title: "New title", dueDate: null, plannedDate: null,
        estimatedMinutes: null, priority: "high", category: "Test", completed: true, completedAt: expect.any(String) });
      expect(writes[1].data.task.completedAt).toBe(saved.completedAt);
      expect((await request(light, "PATCH", { status: "done" })).data.task.completedAt).toBe(saved.completedAt);
      expect((await request(path, "PATCH", { completed: false })).status).toBe(200);
      expect((await request("/tasks")).data.tasks[0].completedAt).toBeNull();
      const again = (await request(light, "PATCH", { status: "done" })).data.task.completedAt;
      expect(Date.parse(again)).toBeGreaterThan(Date.parse(saved.completedAt));
      expect((await request(path, "PATCH", { title: "Title only" })).status).toBe(200);
      expect((await request("/tasks")).data.tasks[0]).toMatchObject({ completed: true, completedAt: again });
    });

    it("records completion at creation and rolls back a batch that conflicts with a deleted ID", async () => {
      await runMigrations(pool, migrations);
      const single = { ...task(), completed: true, createdAt: "2001-01-01T00:00:00Z" };
      const one = await request("/tasks", "POST", single);
      expect(one.status).toBe(201);
      expect(Date.parse(one.data.task.completedAt)).toBeGreaterThan(Date.parse(single.createdAt));
      const done = task({ completed: true });
      const pending = task();
      const batch = await request("/tasks/batch", "POST", { tasks: [done, pending] });
      expect(batch.status).toBe(201);
      expect(batch.data.tasks).toMatchObject([{ completedAt: expect.any(String) }, { completedAt: null }]);
      await request("/tasks/" + done.id, "DELETE");
      const rollback = task();
      expect((await request("/tasks/batch", "POST", { tasks: [rollback, done] })).status).toBe(500);
      expect((await pool.query("SELECT id FROM tasks WHERE id=$1", [rollback.id])).rowCount).toBe(0);
      expect((await request("/tasks/deleted")).data.tasks[0].completedAt).toBe(batch.data.tasks[0].completedAt);
    });

    it("excludes deleted tasks from planning and AI inputs while restoring project relationships and state", async () => {
      await runMigrations(pool, migrations);
      const parent = task(), child = task({ dependsOn: [parent.id], waitDays: 2 });
      const project = randomUUID();
      expect((await request("/projects", "POST", { id: project, title: "Project", goal: "Goal",
        targetDate: date, conversation: [], sources: [], tasks: [parent, child] })).status).toBe(201);
      const childPath = "/tasks/" + child.id;
      const projectPath = "/projects/" + project;
      const createdPlan = await request("/ai/daily-plan", "POST", { date, useAI: false });
      expect(createdPlan.status).toBe(200);
      const plan = { ...createdPlan.data, unscheduled: [{ id: child.id, title: child.title, minutes: 25, reason: "test" }] };
      const savedPlanPath = "/daily-schedules/" + date;
      expect((await request(savedPlanPath, "PUT", plan)).status).toBe(200);
      const done = await request("/lightweight-tasks/" + child.id, "PATCH", { status: "done" });
      expect(done.status).toBe(200);
      const deletes = await Promise.all([request(childPath, "DELETE"), request(childPath, "DELETE")]);
      expect(deletes.map(d => d.status).sort()).toEqual([204, 404]);
      expect((await request(childPath, "PATCH", { completed: false })).status).toBe(404);
      expect((await request("/lightweight-tasks/" + child.id, "PATCH", { status: "pending" })).status).toBe(404);
      expect((await request("/tasks")).data.tasks.map((row: { id: string }) => row.id)).toEqual([parent.id]);
      expect((await request("/projects")).data.projects[0]).toMatchObject({ total: 1, completed: 0 });
      expect((await request(projectPath)).data.tasks.map((row: { id: string }) => row.id)).toEqual([parent.id]);
      const filtered = (await request(savedPlanPath)).data.plan;
      expect(filtered.unscheduled).toEqual([]);
      expect(filtered.blocks.map((b: { taskId?: string }) => b.taskId)).not.toContain(child.id);
      expect((await request(savedPlanPath, "PUT", plan)).status).toBe(400);
      const fresh = (await request("/ai/daily-plan", "POST", { date, useAI: false })).data;
      expect(fresh.blocks.map((b: { taskId?: string }) => b.taskId)).not.toContain(child.id);
      expect(fresh.unscheduled.map((t: { id: string }) => t.id)).not.toContain(child.id);
      const moves = { moves: [{ id: parent.id, from: null, to: date }, { id: child.id, from: null, to: date }] };
      expect((await request("/planning/apply", "POST", moves)).status).toBe(409);
      expect((await request(projectPath + "/plan/apply", "POST", moves)).status).toBe(409);
      expect((await request(projectPath)).data.tasks[0].plannedDate).toBeNull();
      const restored = await request(childPath + "/restore", "POST", {});
      expect(restored.data.task).toMatchObject({ completed: true, completedAt: done.data.task.completedAt, deletedAt: null });
      expect((await request(childPath + "/restore", "POST", {})).status).toBe(404);
      expect((await request("/projects")).data.projects[0]).toMatchObject({ total: 2, completed: 1 });
      expect((await pool.query("SELECT project_id,depends_on,wait_days FROM tasks WHERE id=$1", [child.id])).rows[0])
        .toEqual({ project_id: project, depends_on: [parent.id], wait_days: 2 });
      expect((await request(savedPlanPath)).data.plan.unscheduled[0].id).toBe(child.id);
      const parentPath = "/tasks/" + parent.id;
      expect((await request(parentPath, "DELETE")).status).toBe(204);
      const candidateIds = (p: typeof fresh) => [...p.blocks.map((b: { taskId?: string }) => b.taskId),
        ...p.unscheduled.map((t: { id: string }) => t.id)];
      expect(candidateIds(createdPlan.data)).toContain(parent.id);
      expect(candidateIds((await request("/ai/daily-plan", "POST", { date, useAI: false })).data)).not.toContain(parent.id);
      expect((await request(projectPath + "/plan", "POST", {})).status).toBe(409);
      expect((await request(parentPath + "/restore", "POST", {})).data.task).toMatchObject({ completed: false, completedAt: null });
    });
  });
});
