import { Router } from "express";
import { z } from "zod";
import { pool } from "./db.js";

export const workspaceSettingsRouter = Router();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const notificationSettings = z.strictObject({
  tasks: z.boolean(),
  goals: z.boolean(),
  projects: z.boolean(),
  quiet: z.boolean(),
  start: clock,
  end: clock,
  timeZone: z.string().max(80).refine(value => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
    catch { return false; }
  }),
}).refine(value => !value.quiet || value.start !== value.end);

workspaceSettingsRouter.get("/notification-settings", async (_req, res, next) => {
  try {
    const { rows } = await pool.query("SELECT preferences FROM notification_settings WHERE singleton");
    res.set("Cache-Control", "no-store").json({ settings: rows[0]?.preferences ?? null });
  } catch (error) { next(error); }
});

workspaceSettingsRouter.put("/notification-settings", async (req, res, next) => {
  try {
    const settings = notificationSettings.parse(req.body);
    await pool.query(`INSERT INTO notification_settings(singleton, preferences) VALUES(true, $1)
      ON CONFLICT(singleton) DO UPDATE SET preferences=EXCLUDED.preferences`, [settings]);
    res.json({ settings });
  } catch (error) { next(error); }
});

workspaceSettingsRouter.get("/growth-footprints", async (req, res, next) => {
  try {
    const page = z.coerce.number().int().min(0).max(1000000).default(0).parse(req.query.page);
    const { rows } = await pool.query(`
      WITH footprints AS (
        SELECT 'task' AS kind,h.id::text AS id,t.title,h.completed_at AS "recordedAt",
          NULL::text AS "periodStart",NULL::text AS cycle,h.actual_minutes AS "actualMinutes",
          NULL::text AS count,NULL::integer AS target
        FROM task_completion_history h JOIN tasks t ON t.id=h.task_id WHERE h.revoked_at IS NULL
        UNION ALL
        SELECT 'project',id::text,title,completed_at,NULL,NULL,NULL,NULL,NULL
        FROM personal_projects WHERE status='completed'
        UNION ALL
        SELECT 'goal',g.id::text || ':' || p.period_start,g.title,(
          SELECT max(e.recorded_at) FROM flexible_goal_events e
          WHERE e.goal_id=p.goal_id AND e.period_start=p.period_start
        ),p.period_start::text,v.cycle,NULL,p.completed_count::text,v.target_count
        FROM flexible_goal_progress p JOIN flexible_goals g ON g.id=p.goal_id
        LEFT JOIN flexible_goal_versions v ON v.goal_id=p.goal_id AND v.effective_date=p.version_date
        WHERE p.completed_count>0
      )
      SELECT * FROM footprints
      ORDER BY COALESCE("recordedAt", "periodStart"::date::timestamptz) DESC NULLS LAST,kind,id
      LIMIT 31 OFFSET $1`, [page * 30]);
    res.set("Cache-Control", "no-store").json({ entries: rows.slice(0, 30), more: rows.length > 30 });
  } catch (error) { next(error); }
});
