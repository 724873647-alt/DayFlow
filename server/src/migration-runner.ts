import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export async function runMigrations(pool: Pool, migrations: readonly Migration[]): Promise<number[]> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const appliedVersions = await installMigrations(client, migrations);
    await client.query("COMMIT");
    return appliedVersions;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

// Caller owns the transaction so a restore can install and populate atomically.
export async function installMigrations(client: PoolClient, migrations: readonly Migration[]) {
  const manifest = migrations.map((migration, index) => {
    if (migration.version !== index + 1 || !migration.name.trim() || !migration.sql.trim()) {
      throw new Error(`Invalid migration manifest at version ${index + 1}`);
    }
    const checksum = createHash("sha256").update(migration.sql.replace(/\r\n/g, "\n")).digest("hex");
    return { ...migration, checksum };
  });
  // All DayFlow migrators in this database use this transaction-scoped lock.
  await client.query("SELECT pg_advisory_xact_lock(1145133382, 1)");
  await client.query(`
    CREATE TABLE IF NOT EXISTS dayflow_schema_migrations (
      version integer PRIMARY KEY CHECK (version > 0),
      name text NOT NULL,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )
  `);
  const history = await client.query<Omit<Migration, "sql"> & { checksum: string }>(
    "SELECT version, name, checksum FROM dayflow_schema_migrations ORDER BY version",
  );
  for (const [index, applied] of history.rows.entries()) {
    const expected = manifest[index];
    if (!expected || applied.version !== expected.version ||
        applied.name !== expected.name || applied.checksum !== expected.checksum) {
      throw new Error(`Migration history does not match the manifest at version ${index + 1}`);
    }
  }

  const appliedVersions: number[] = [];
  for (const { version, name, checksum, sql } of manifest.slice(history.rows.length)) {
    try {
      await client.query(sql);
      await client.query(
        "INSERT INTO dayflow_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
        [version, name, checksum],
      );
    } catch (cause) {
      throw new Error(`Migration ${version} (${name}) failed`, { cause });
    }
    appliedVersions.push(version);
  }
  return appliedVersions;
}
