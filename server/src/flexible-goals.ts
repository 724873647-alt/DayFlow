import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { workspace } from "./workspace-pool.js";
import { inTransaction, replaceGoalTags, taskTaxonomyFields, TaxonomyError } from "./task-taxonomy.js";

export const goalRouter = Router();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
const uuid = z.string().uuid();
const timeZone = z.string().max(80).regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/).refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
  catch { return false; }
}).transform(value => new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone);
const fields = z.object({
  title: z.string().trim().min(1).max(240), cycle: z.enum(["day", "week", "month"]),
  targetCount: z.number().int().min(1).max(1000), repeat: z.boolean(),
  estimatedMinutes: z.number().int().min(1).max(10080).nullable(),
  priority: z.enum(["low", "medium", "high"]), ...taskTaxonomyFields,
});
const create = fields.extend({
  id: uuid, timeZone: timeZone.default("UTC"), repeat: z.boolean().default(false),
  estimatedMinutes: fields.shape.estimatedMinutes.default(null), priority: fields.shape.priority.default("medium"),
});
const edit = fields.partial().extend({ paused: z.boolean().optional() }).strict();
export const localToday = "(statement_timestamp() AT TIME ZONE g.time_zone)::date";
export const period = (day: string) => `CASE WHEN v.effective_date=g.start_date THEN goal_period_start(${day},v.cycle)
  ELSE GREATEST(v.effective_date,goal_period_start(${day},v.cycle)) END`;
export const activeVersion = (day: string) => `JOIN LATERAL (SELECT * FROM flexible_goal_versions
  WHERE goal_id=g.id AND effective_date<=${day} ORDER BY effective_date DESC LIMIT 1) v ON true`;
export const activePeriod = (day: string) => `(v.repeat_goal OR goal_period_start(${day},v.cycle)=goal_period_start(v.effective_date,v.cycle))`;

goalRouter.get("/flexible-goals", async (req, res, next) => {
  try {
    const selected = date.optional().parse(req.query.date);
    const day = `COALESCE($1::date,${localToday})`;
    const { rows } = await workspace().query(`SELECT g.id,g.title,v.cycle,v.target_count AS "targetCount",v.repeat_goal AS repeat,
      g.priority,g.paused,g.category_id AS "categoryId",v.estimated_minutes AS "estimatedMinutes",
      ARRAY(SELECT tag_id FROM flexible_goal_tags WHERE goal_id=g.id ORDER BY tag_id) AS "tagIds",
      ${period(day)}::text AS "periodStart",COALESCE(p.completed_count,0) AS "completedCount",
      (NOT g.paused AND goal_period_start(${day},v.cycle)=goal_period_start(${localToday},v.cycle)
        AND v.effective_date=(SELECT max(effective_date) FROM flexible_goal_versions
          WHERE goal_id=g.id AND effective_date<=${localToday})) AS "canRecord"
      FROM flexible_goals g ${activeVersion(day)}
      LEFT JOIN flexible_goal_progress p ON p.goal_id=g.id AND p.period_start=${period(day)}
      WHERE NOT g.archived AND ${activePeriod(day)} ORDER BY g.created_at DESC,g.id`, [selected ?? null]);
    // Only the goals workspace needs this distinction. Today and calendar keep their usual query.
    const hasPastGoals = req.query.checkHistory === "true" && !rows.length
      ? (await workspace().query("SELECT EXISTS (SELECT 1 FROM flexible_goals) AS found")).rows[0].found
      : undefined;
    res.json({ goals: rows.map(row => ({ ...row, completedCount: Number(row.completedCount) })), hasPastGoals });
  } catch (error) { next(error); }
});

goalRouter.get("/flexible-goals/:id/config", async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const q = await workspace().query(`SELECT g.id,g.title,g.priority,g.paused,g.category_id AS "categoryId",
      v.cycle,v.target_count AS "targetCount",v.repeat_goal AS repeat,v.estimated_minutes AS "estimatedMinutes",
      ARRAY(SELECT tag_id FROM flexible_goal_tags WHERE goal_id=g.id ORDER BY tag_id) AS "tagIds"
      FROM flexible_goals g ${activeVersion("'infinity'::date")} WHERE g.id=$1 AND NOT g.archived`, [id]);
    if (!q.rowCount) throw new TaxonomyError(404, "目标不存在");
    res.json({ goal: q.rows[0] });
  } catch (error) { next(error); }
});

async function validateGoalCategory(client: PoolClient, id: string) {
  await client.query("SELECT pg_advisory_xact_lock(628031,6)");
  const q = await client.query("SELECT 1 FROM categories WHERE id=$1 AND archived_at IS NULL AND (NOT hidden OR is_inbox)", [id]);
  if (!q.rowCount) throw new TaxonomyError(409, "分类不存在或已归档");
}

goalRouter.post("/flexible-goals", async (req, res, next) => {
  try {
    const input = create.parse(req.body);
    await inTransaction(async client => {
      if (input.categoryId) await validateGoalCategory(client, input.categoryId);
      await client.query(`WITH inserted AS (
        INSERT INTO flexible_goals(id,title,cycle,target_count,repeat_goal,start_date,priority,estimated_minutes,time_zone,category_id)
        VALUES($1,$2,$3,$4,$5,(clock_timestamp() AT TIME ZONE $8)::date,$6,$7,$8,$9) RETURNING *
      ) INSERT INTO flexible_goal_versions(goal_id,effective_date,cycle,target_count,repeat_goal,estimated_minutes)
        SELECT id,start_date,cycle,target_count,repeat_goal,estimated_minutes FROM inserted`,
      [input.id,input.title,input.cycle,input.targetCount,input.repeat,input.priority,input.estimatedMinutes,input.timeZone,input.categoryId ?? null]);
      if (input.tagIds) await replaceGoalTags(client, input.id, input.tagIds);
    });
    res.status(201).json({ id: input.id });
  } catch (error) { next(error); }
});

goalRouter.patch("/flexible-goals/:id", async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id), input = edit.parse(req.body);
    const effectiveDate = await inTransaction(async client => {
      const locked = await client.query(`SELECT g.category_id,(${localToday}+1)::text AS tomorrow
        FROM flexible_goals g WHERE g.id=$1 AND NOT g.archived FOR UPDATE`, [id]);
      if (!locked.rowCount) throw new TaxonomyError(404, "目标不存在");
      const goal = locked.rows[0];
      const { rows: [version] } = await client.query(`SELECT cycle,target_count,repeat_goal,estimated_minutes
        FROM flexible_goal_versions WHERE goal_id=$1 ORDER BY effective_date DESC LIMIT 1`, [id]);
      if (input.categoryId && input.categoryId.toLowerCase() !== goal.category_id) await validateGoalCategory(client, input.categoryId);
      await client.query(`UPDATE flexible_goals SET title=COALESCE($2,title),priority=COALESCE($3,priority),
        paused=COALESCE($4,paused),category_id=COALESCE($5,category_id) WHERE id=$1`,
      [id,input.title??null,input.priority??null,input.paused??null,input.categoryId??null]);
      if (input.tagIds) await replaceGoalTags(client,id,input.tagIds);
      const cycle=input.cycle??version.cycle, target=input.targetCount??version.target_count, repeat=input.repeat??version.repeat_goal;
      const minutes=input.estimatedMinutes===undefined?version.estimated_minutes:input.estimatedMinutes;
      if (cycle===version.cycle && target===version.target_count && repeat===version.repeat_goal && minutes===version.estimated_minutes) return null;
      await client.query(`INSERT INTO flexible_goal_versions(goal_id,effective_date,cycle,target_count,repeat_goal,estimated_minutes)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(goal_id,effective_date) DO UPDATE SET cycle=EXCLUDED.cycle,
        target_count=EXCLUDED.target_count,repeat_goal=EXCLUDED.repeat_goal,estimated_minutes=EXCLUDED.estimated_minutes`,
      [id,goal.tomorrow,cycle,target,repeat,minutes]);
      return goal.tomorrow;
    });
    res.json({ ok: true, effectiveDate });
  } catch (error) { next(error); }
});

goalRouter.delete("/flexible-goals/:id", async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const q = await workspace().query("UPDATE flexible_goals SET archived=true WHERE id=$1", [id]);
    if (!q.rowCount) throw new TaxonomyError(404, "目标不存在");
    res.json({ ok: true });
  } catch (error) { next(error); }
});

goalRouter.post("/flexible-goals/:id/progress", async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const input = z.object({ requestId: uuid, delta: z.union([z.literal(1),z.literal(-1)]), periodStart: date }).strict().parse(req.body);
    const progress = await inTransaction(async client => {
      const locked = await client.query(`SELECT g.paused,g.archived,${localToday}::text AS today
        FROM flexible_goals g WHERE id=$1 FOR UPDATE`, [id]);
      if (!locked.rowCount) throw new TaxonomyError(404,"目标不存在");
      const goal = locked.rows[0];
      const previous = await client.query(`SELECT period_start::text,delta FROM flexible_goal_events WHERE goal_id=$1 AND request_id=$2`, [id,input.requestId]);
      const count = await client.query<{completed_count:string; achieved:boolean}>(
        "SELECT completed_count,achieved FROM flexible_goal_progress WHERE goal_id=$1 AND period_start=$2", [id,input.periodStart],
      );
      const current = BigInt(count.rows[0]?.completed_count ?? 0);
      if (previous.rowCount) {
        if (previous.rows[0].period_start!==input.periodStart || previous.rows[0].delta!==input.delta)
          throw new TaxonomyError(409,"重复请求内容不一致");
        return { completedCount: Number(current), achieved: false };
      }
      const version = await client.query(`SELECT ${period("$2::date")}::text AS period,v.effective_date::text AS version_date,v.target_count
        FROM flexible_goals g ${activeVersion("$2::date")} WHERE g.id=$1 AND ${activePeriod("$2::date")}`, [id,goal.today]);
      if (goal.paused || goal.archived || version.rows[0]?.period!==input.periodStart)
        throw new TaxonomyError(409,"目标已暂停、删除或周期已变化，请刷新");
      const updated = current + BigInt(input.delta);
      if (updated<0n) throw new TaxonomyError(409,"暂无可撤销的记录");
      const target = BigInt(version.rows[0].target_count);
      const achieved = !count.rows[0]?.achieved && current < target && updated === target;
      await client.query(`INSERT INTO flexible_goal_progress(goal_id,period_start,completed_count,version_date,achieved) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(goal_id,period_start) DO UPDATE SET completed_count=EXCLUDED.completed_count,
        achieved=flexible_goal_progress.achieved OR EXCLUDED.achieved`,
      [id,input.periodStart,updated.toString(),version.rows[0].version_date,achieved]);
      await client.query("INSERT INTO flexible_goal_events(goal_id,request_id,period_start,delta) VALUES($1,$2,$3,$4)",
        [id,input.requestId,input.periodStart,input.delta]);
      return { completedCount: Number(updated), achieved };
    });
    res.json(progress);
  } catch (error) { next(error); }
});

goalRouter.get("/flexible-goals/:id/history", async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const { rows } = await workspace().query(`SELECT p.period_start::text AS "periodStart",p.completed_count AS "completedCount",
      v.cycle,v.target_count AS "targetCount",v.estimated_minutes AS "estimatedMinutes"
      FROM flexible_goal_progress p LEFT JOIN flexible_goal_versions v
      ON v.goal_id=p.goal_id AND v.effective_date=p.version_date
      WHERE p.goal_id=$1 ORDER BY p.period_start DESC`, [id]);
    res.json({ history: rows.map(row => ({ ...row, completedCount: Number(row.completedCount) })) });
  } catch (error) { next(error); }
});

goalRouter.get("/flexible-goals/past", async (_req, res, next) => {
  try {
    const { rows } = await workspace().query(`SELECT g.id,g.title FROM flexible_goals g ${activeVersion(localToday)}
      WHERE (g.archived OR NOT ${activePeriod(localToday)})
      AND EXISTS (SELECT 1 FROM flexible_goal_progress WHERE goal_id=g.id)
      ORDER BY g.created_at DESC,g.id`);
    res.json({ goals: rows });
  } catch (error) { next(error); }
});
