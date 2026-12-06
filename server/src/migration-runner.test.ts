import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations.js";
import { activateCredentials, postgresSessionStore } from "./session-store.js";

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
    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4]);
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
    expect(first.map(row => row.version)).toEqual([1, 2, 3, 4]);
    for (const row of first) {
      expect(row.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(row.applied_at).toBeInstanceOf(Date);
    }
    expect(await runMigrations(pool, migrations)).toEqual([]);
    expect((await pool.query(history)).rows).toEqual(first);
  });

  it("adopts an untracked legacy schema while preserving tasks and active sessions", async () => {
    await pool.query(migrations.map(migration => migration.sql).join("\n"));
    const taskId = randomUUID();
    await pool.query("INSERT INTO tasks (id, title, estimated_minutes) VALUES ($1, 'legacy', 30)", [taskId]);
    const generation = await activateCredentials(pool, "legacy-fingerprint");
    const sessions = postgresSessionStore(pool);
    await sessions.create("legacy-token-hash", generation, new Date(Date.now() + 60_000), "");

    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4]);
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
    expect(await runMigrations(pool, migrations)).toEqual([2, 3, 4]);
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
    expect(await Promise.all(runners)).toEqual(expect.arrayContaining([[1, 2, 3, 4], []]));
  });

  it("rejects a changed checksum or a database ahead of the current manifest", async () => {
    await runMigrations(pool, migrations);
    const changed = [{ ...migrations[0], sql: migrations[0].sql + "\nSELECT 1;" }, ...migrations.slice(1)];
    await expect(runMigrations(pool, changed)).rejects.toThrow("manifest at version 1");
    await expect(runMigrations(pool, migrations.slice(0, 3))).rejects.toThrow("manifest at version 4");
  });
});
