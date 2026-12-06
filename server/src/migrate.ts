import "dotenv/config";
import { Pool } from "pg";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations.js";

const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
if (process.env.NODE_ENV === "production" && !process.env.DATABASE_DIRECT_URL) {
  throw new Error("DATABASE_DIRECT_URL required for production migration");
}
if (!url) throw new Error("DATABASE_DIRECT_URL or DATABASE_URL required for migration");

const pool = new Pool({ connectionString: url });
try {
  const applied = await runMigrations(pool, migrations);
  console.log(applied.length ? `Applied database migrations: ${applied.join(", ")}` : "Database migrations already up to date.");
} finally {
  await pool.end();
}
