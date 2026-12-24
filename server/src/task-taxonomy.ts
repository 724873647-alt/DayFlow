import { Router, type ErrorRequestHandler } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { workspace } from "./workspace-pool.js";

export const taskTaxonomyFields = {
  categoryId: z.string().uuid().optional(),
  tagIds: z.array(z.string().uuid()).max(100).transform(ids => [...new Set(ids.map(id => id.toLowerCase()))]).optional(),
};

const categoryColumns = 'id,name,parent_id AS "parentId",is_inbox AS "isInbox",archived_at AS "archivedAt"';
const tagColumns = 'id,name,archived_at AS "archivedAt",recommended';
const name = z.string().trim().min(1).max(80);
const id = z.string().uuid().transform(value => value.toLowerCase());
const edit = z.object({ name: name.optional(), archived: z.boolean().optional() }).strict()
  .refine(value => Object.keys(value).length > 0);

export class TaxonomyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const taxonomyErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof TaxonomyError) {
    res.status(error.status).json({ error: error.message });
  } else if (error?.code === "DF001") {
    res.status(409).json({ error: "分类不存在或已归档" });
  } else if (error?.code === "23505" && ["categories_root_name_idx", "categories_child_name_idx", "tags_name_idx"].includes(error.constraint)) {
    res.status(409).json({ error: "名称已被使用，请恢复同名归档项或使用其他名称" });
  } else {
    next(error);
  }
};

export async function inTransaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await workspace().connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function replaceTaskTags(client: PoolClient, taskId: string, tagIds: string[]) {
  await replaceTags(client, "task_tags", "task_id", taskId, tagIds);
}

export async function replaceProjectTags(client: PoolClient, projectId: string, tagIds: string[]) {
  await replaceTags(client, "project_tags", "project_id", projectId, tagIds);
}

export async function replaceGoalTags(client: PoolClient, goalId: string, tagIds: string[]) {
  await replaceTags(client, "flexible_goal_tags", "goal_id", goalId, tagIds);
}

async function replaceTags(client: PoolClient, table: "task_tags" | "project_tags" | "flexible_goal_tags", key: "task_id" | "project_id" | "goal_id", ownerId: string, tagIds: string[]) {
  // Only new associations require an active tag. Existing archived links remain editable.
  const additions = await client.query<{ id: string }>(`
    SELECT id FROM tags WHERE id=ANY($2::uuid[]) AND archived_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM ${table} WHERE ${key}=$1 AND tag_id=tags.id)
    ORDER BY id FOR SHARE
  `, [ownerId, tagIds]);
  const existing = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${table} WHERE ${key}=$1 AND tag_id=ANY($2::uuid[])`, [ownerId, tagIds],
  );
  if (existing.rows[0].count + additions.rows.length !== tagIds.length) {
    throw new TaxonomyError(409, "标签不存在或已归档");
  }
  await client.query(`DELETE FROM ${table} WHERE ${key}=$1 AND NOT (tag_id=ANY($2::uuid[]))`, [ownerId, tagIds]);
  await client.query(`INSERT INTO ${table}(${key},tag_id) SELECT $1,unnest($2::uuid[])`, [ownerId, additions.rows.map(tag => tag.id)]);
}

export const taxonomyRouter = Router();

taxonomyRouter.get("/taxonomy", async (_req, res, next) => {
  try {
    const [categories, tags] = await Promise.all([
      workspace().query(`SELECT ${categoryColumns} FROM categories WHERE NOT hidden OR is_inbox ORDER BY is_inbox DESC,name,id`),
      workspace().query(`SELECT ${tagColumns} FROM tags WHERE NOT hidden ORDER BY name,id`),
    ]);
    res.json({ categories: categories.rows, tags: tags.rows });
  } catch (error) { next(error); }
});

taxonomyRouter.post("/categories", async (req, res, next) => {
  try {
    const input = z.object({ name, parentId: z.null().optional() }).strict().parse(req.body);
    const category = await inTransaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(628031,6)");
      const result = await client.query(
        `INSERT INTO categories(name,parent_id) VALUES($1,$2) RETURNING ${categoryColumns}`,
        [input.name, input.parentId ?? null],
      );
      return result.rows[0];
    });
    res.status(201).json({ category });
  } catch (error) { next(error); }
});

taxonomyRouter.patch("/categories/:id", async (req, res, next) => {
  try {
    const categoryId = id.parse(req.params.id);
    const input = edit.parse(req.body);
    const category = await inTransaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(628031,6)");
      const result = await client.query(
        `SELECT c.is_inbox, p.archived_at AS parent_archived,
         EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.archived_at IS NULL AND NOT child.hidden) AS active_children
         FROM categories c LEFT JOIN categories p ON p.id=c.parent_id WHERE c.id=$1 AND (NOT c.hidden OR c.is_inbox)`, [categoryId],
      );
      const current = result.rows[0];
      if (!current) throw new TaxonomyError(404, "分类不存在");
      if (current.is_inbox) throw new TaxonomyError(409, "收件箱是固定分类");
      if (input.archived === true && current.active_children) throw new TaxonomyError(409, "请先归档此分类下的子分类");
      if (input.archived === false && current.parent_archived) throw new TaxonomyError(409, "请先恢复上级分类");
      const updated = await client.query(
        `UPDATE categories SET name=COALESCE($2,name), archived_at=${archiveTimestamp}
         WHERE id=$1 RETURNING ${categoryColumns}`, [categoryId,input.name ?? null,input.archived ?? null],
      );
      return updated.rows[0];
    });
    res.json({ category });
  } catch (error) { next(error); }
});

const archiveTimestamp = "CASE $3::boolean WHEN true THEN COALESCE(archived_at,now()) WHEN false THEN NULL ELSE archived_at END";

taxonomyRouter.post("/tags", async (req, res, next) => {
  try {
    const input = z.object({ name }).strict().parse(req.body);
    const result = await workspace().query(`INSERT INTO tags(name) VALUES($1) RETURNING ${tagColumns}`, [input.name]);
    res.status(201).json({ tag: result.rows[0] });
  } catch (error) { next(error); }
});

taxonomyRouter.patch("/tags/:id", async (req, res, next) => {
  try {
    const tagId = id.parse(req.params.id);
    const input = edit.parse(req.body);
    const result = await workspace().query(
      `UPDATE tags SET name=COALESCE($2,name), archived_at=${archiveTimestamp}
       WHERE id=$1 AND NOT hidden RETURNING ${tagColumns}`, [tagId,input.name ?? null,input.archived ?? null],
    );
    if (!result.rowCount) throw new TaxonomyError(404, "标签不存在");
    res.json({ tag: result.rows[0] });
  } catch (error) { next(error); }
});
