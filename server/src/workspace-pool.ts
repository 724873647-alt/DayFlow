import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool } from "pg";
import { pool } from "./db.js";

export const workspaceScope = new AsyncLocalStorage<Pool>();
let cloudOnly = false;
export function requireWorkspace() { cloudOnly = true; }
export function workspace(): Pool {
  const active = workspaceScope.getStore();
  if (active) return active;
  if (cloudOnly) throw Error("Account scope missing");
  return pool;
}
