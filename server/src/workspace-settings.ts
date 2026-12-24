import type { PoolClient } from "pg";
import { inTransaction, TaxonomyError } from "./task-taxonomy.js";
import { activeVersion, activePeriod, period, localToday } from "./flexible-goals.js";
import { reminderClock } from "./reminder-clock.js";
import { Router } from "express";
import { z } from "zod";
import { workspace } from "./workspace-pool.js";

export const workspaceSettingsRouter = Router();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const notificationSettings = z.strictObject({
  tasks: z.boolean(),
  goals: z.boolean(),
  projects: z.boolean(),
  quiet: z.boolean(),
  remindAt: clock.optional(),
  start: clock,
  end: clock,
  timeZone: z.string().max(80).refine(value => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; }
    catch { return false; }
  }),
}).refine(value => !value.quiet || value.start !== value.end);

workspaceSettingsRouter.get("/notification-settings", async (_req, res, next) => {
  try {
    const { rows } = await workspace().query("SELECT preferences - 'dismissals' AS preferences FROM notification_settings WHERE singleton");
    res.set("Cache-Control", "no-store").json({ settings: rows[0]?.preferences ?? null });
  } catch (error) { next(error); }
});

workspaceSettingsRouter.put("/notification-settings", async (req, res, next) => {
  try {
    const settings = notificationSettings.parse(req.body);
    await workspace().query(`INSERT INTO notification_settings(singleton, preferences) VALUES(true, $1)
      ON CONFLICT(singleton) DO UPDATE SET preferences=EXCLUDED.preferences ||
        CASE WHEN notification_settings.preferences->>'timeZone'=EXCLUDED.preferences->>'timeZone'
          AND notification_settings.preferences ? 'dismissals'
        THEN jsonb_build_object('dismissals',notification_settings.preferences->'dismissals')
        ELSE '{}'::jsonb END`, [settings]);
    res.json({ settings });
  } catch (error) { next(error); }
});

workspaceSettingsRouter.get("/growth-footprints", async (req, res, next) => {
  try {
    const page = z.coerce.number().int().min(0).max(1000000).default(0).parse(req.query.page);
    const { rows } = await workspace().query(`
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

type Entry = {kind:"task"|"project"|"goal"; id:string; title:string; date:string|null; detail:string};
type Dismissals = {day:string;keys:string[]};
type Snapshot = {settings:z.infer<typeof notificationSettings>;clock:ReturnType<typeof reminderClock>;entries:Entry[];keys:Set<string>};

async function currentReminders(client:PoolClient,lock=false):Promise<Snapshot|null>{
  const row=await client.query("SELECT preferences FROM notification_settings WHERE singleton"+(lock?" FOR UPDATE":""));
  if(!row.rowCount)return null;
  const {dismissals,...raw}=row.rows[0].preferences as {dismissals?:Dismissals};
  const settings=notificationSettings.parse(raw);
  const clock=reminderClock(settings,new Date());
  const keys=new Set<string>(dismissals?.day===clock.day?dismissals.keys:[]);
  const entries:Entry[]=[];
  if(settings.tasks){
    const tasks=await client.query<Entry>(`SELECT 'task' AS kind,t.id,t.title,
        CASE WHEN t.due_date<=$1 THEN t.due_date ELSE t.planned_date END AS date,
        CASE WHEN t.due_date < $1 THEN '已逾期' WHEN t.due_date=$1 THEN '今天截止'
          WHEN t.planned_date=$1 THEN '今天计划' ELSE '计划未完成' END AS detail
      FROM tasks t LEFT JOIN personal_projects p ON p.id=t.project_id
      WHERE NOT t.completed AND t.deleted_at IS NULL
        AND (t.planned_date<=$1 OR t.due_date<=$1)
        AND (t.project_id IS NULL OR (p.status='active' AND p.archived_at IS NULL AND p.deleted_at IS NULL))
      ORDER BY date,t.id`,[clock.day]);
    entries.push(...tasks.rows);
  }
  if(settings.projects){
    const projects=await client.query<Entry>(`SELECT 'project' AS kind,id,title,target_date AS date,
        CASE WHEN target_date<$1 THEN '已过目标日期' ELSE '今天到期' END AS detail
      FROM personal_projects WHERE status='active' AND archived_at IS NULL AND deleted_at IS NULL
      AND target_date<=$1 ORDER BY target_date,id`,[clock.day]);
    entries.push(...projects.rows);
  }
  if(settings.goals){
    const goals=await client.query<Entry>(`SELECT 'goal' AS kind,g.id,g.title,NULL AS date,
        '本期 '||COALESCE(p.completed_count,0)||' / '||v.target_count AS detail
      FROM flexible_goals g ${activeVersion(localToday)}
      LEFT JOIN flexible_goal_progress p ON p.goal_id=g.id AND p.period_start=${period(localToday)}
      WHERE NOT g.archived AND NOT g.paused AND ${activePeriod(localToday)}
        AND COALESCE(p.completed_count,0)<v.target_count ORDER BY g.created_at,g.id`);
    entries.push(...goals.rows);
  }
  return {settings,clock,entries,keys};
}

const keyOf=(entry:Pick<Entry,"kind"|"id">)=>entry.kind+":"+entry.id;
workspaceSettingsRouter.get("/reminders",async(req,res,next)=>{
  try{
    const summary=req.query.summary==="1";
    const snapshot=await inTransaction(async client=>{
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return currentReminders(client);
    });
    res.set("Cache-Control","no-store");
    if(!snapshot)return res.json({enabled:false,ready:false,count:0,...(summary?{}:{items:[]})});
    const {entries,settings,keys,clock}=snapshot;
    const count=entries.filter(item=>!keys.has(keyOf(item))).length;
    const enabled=settings.tasks||settings.projects||settings.goals;
    const status={...clock,enabled,count,ready:clock.ready&&count>0};
    // Background requests never receive task titles, identifiers or conversation data.
    if(summary)return res.json(status);
    res.json({...status,timeZone:settings.timeZone,
      items:entries.map(item=>({...item,dismissed:keys.has(keyOf(item))}))});
  }catch(error){next(error);}
});

const action=z.strictObject({day:z.iso.date(),kind:z.enum(["task","project","goal"]),id:z.string().uuid(),dismissed:z.boolean()});
workspaceSettingsRouter.put("/reminders",async(req,res,next)=>{
  try{
    const input=action.parse(req.body);
    await inTransaction(async client=>{
      const snapshot=await currentReminders(client,true);
      if(!snapshot||snapshot.clock.day!==input.day||
          !snapshot.entries.some(item=>keyOf(item)===keyOf(input))){
        throw new TaxonomyError(409,"日期或事项已变化，请刷新通知中心");
      }
      const {keys}=snapshot;
      if(input.dismissed)keys.add(keyOf(input));
      else keys.delete(keyOf(input));
      await client.query(`UPDATE notification_settings
        SET preferences=jsonb_set(preferences,'{dismissals}',$1::jsonb) WHERE singleton`,
        [{day:input.day,keys:[...keys]}]);
    });
    res.json({ok:true});
  }catch(error){next(error);}
});
