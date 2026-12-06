import type { Migration } from "./migration-runner.js";

// Applied migrations are immutable. Append new versions for future changes.
export const migrations: readonly Migration[] = [
  { version: 1, name: 'auth-and-extensions', sql: `CREATE TABLE IF NOT EXISTS auth_sessions (token_hash text PRIMARY KEY, credential_version text NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS auth_credential_state (id integer PRIMARY KEY CHECK(id=1), fingerprint text NOT NULL, generation text NOT NULL);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);
CREATE EXTENSION IF NOT EXISTS pgcrypto;` },
  { version: 2, name: 'tasks-and-projects', sql: `CREATE TABLE IF NOT EXISTS tasks (id uuid PRIMARY KEY, title text NOT NULL, due_date text, priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')), completed boolean NOT NULL DEFAULT false, category text NOT NULL DEFAULT '收件箱', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 10080);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS planned_date text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS in_progress boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS capacity_preferences (id integer PRIMARY KEY CHECK (id=1), preferences jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS personal_projects (id uuid PRIMARY KEY, title text NOT NULL, goal text NOT NULL, target_date text, conversation jsonb NOT NULL DEFAULT '[]', sources jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES personal_projects(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS depends_on uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS wait_days integer NOT NULL DEFAULT 0 CHECK (wait_days BETWEEN 0 AND 365);` },
  { version: 3, name: 'flexible-goals', sql: `CREATE TABLE IF NOT EXISTS flexible_goals (
 id uuid PRIMARY KEY, title text NOT NULL, cycle text NOT NULL CHECK (cycle IN ('day','week','month')),
 target_count integer NOT NULL CHECK (target_count BETWEEN 1 AND 1000),
 repeat_goal boolean NOT NULL DEFAULT false, start_date date NOT NULL,
 priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
 estimated_minutes integer CHECK (estimated_minutes BETWEEN 1 AND 10080),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE flexible_goals ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;
ALTER TABLE flexible_goals ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS flexible_goal_progress (
 goal_id uuid NOT NULL REFERENCES flexible_goals(id) ON DELETE RESTRICT,
 period_start date NOT NULL, completed_count integer NOT NULL DEFAULT 0 CHECK (completed_count BETWEEN 0 AND 100000),
 PRIMARY KEY(goal_id,period_start)
);
CREATE INDEX IF NOT EXISTS tasks_project_id_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks(due_date);` },
  { version: 4, name: 'plans-and-preferences', sql: `CREATE TABLE IF NOT EXISTS plans (id uuid PRIMARY KEY, title text NOT NULL, date text NOT NULL, notes text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS reflections (id uuid PRIMARY KEY, period text NOT NULL, date text NOT NULL, content text NOT NULL, metrics jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS time_preferences (id integer PRIMARY KEY CHECK (id=1), preferences jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS daily_schedules (date text PRIMARY KEY, schedule jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());` },
  { version: 5, name: 'task-lifecycle', sql: `ALTER TABLE tasks
 ADD COLUMN completed_at timestamptz,
 ADD COLUMN deleted_at timestamptz;` },
];
