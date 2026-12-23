import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { migrations } from "./migrations.js";
import { installMigrations } from "./migration-runner.js";

// Foreign-key order. Do not copy authentication state, even to a local recovery database.
const tables = ["categories","tags","task_series","personal_projects","tasks","task_tags","project_tags",
  "task_completion_history","project_action_requests","flexible_goals","flexible_goal_tags","flexible_goal_versions",
  "flexible_goal_progress","flexible_goal_events","capacity_preferences","notification_settings","time_preferences",
  "daily_schedules","plans","reflections"];
const names = (version:number) => tables.filter(name=>version>=13 || name!=="task_series");
const checksum = (value:string) => createHash("sha256").update(value).digest("hex");
const format=z.object({
  format:z.literal("DayFlow/1"), version:z.union([z.literal(12),z.literal(13)]), created:z.iso.datetime(),
  tables:z.record(z.string(),z.object({count:z.number().int().nonnegative(),rows:z.string()}).strict())
}).strict();
type Archive=z.infer<typeof format>;

export function verifyBackup(file:string):Archive {
  const {payload,digest}=z.object({payload:z.string(),digest:z.string()}).strict().parse(JSON.parse(file));
  if(checksum(payload)!==digest)throw Error("文件校验失败");
  const data=format.parse(JSON.parse(payload));
  if(Object.keys(data.tables).length!==names(data.version).length)throw Error("表清单不完整");
  for(const name of names(data.version)){
    const entry=data.tables[name];
    const rows=entry && JSON.parse(entry.rows);
    if(!Array.isArray(rows)||rows.length!==entry.count)throw Error("记录数量不符");
  }
  return data;
}

async function transaction<T>(pool:Pool,readOnly:boolean,perform:(client:PoolClient)=>Promise<T>){
  const c=await pool.connect();
  try{
    await c.query(readOnly?"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY":"BEGIN");
    await c.query("SET LOCAL TIME ZONE 'UTC'");
    const result=await perform(c);
    await c.query("COMMIT");
    return result;
  }catch(e){await c.query("ROLLBACK");throw e;}
  finally{c.release();}
}

export function makeBackup(pool:Pool){
  return transaction(pool,true,async client=>{
    const history=await client.query("SELECT version,name,checksum FROM dayflow_schema_migrations ORDER BY version");
    const version=history.rows.length;
    if((version!==12&&version!==13)||history.rows.some((r,i)=>r.version!==i+1||r.name!==migrations[i].name||
      r.checksum!==checksum(migrations[i].sql.replace(/\r\n/g,"\n"))))throw Error("不支持的迁移版本");
    const data:Archive={format:"DayFlow/1",version,created:new Date().toISOString(),tables:{}};
    for(const table of names(version)) {
      // Keep JSON as text to preserve bigint and microsecond timestamps.
      const {rows:[row]}=await client.query("SELECT count(*)::int AS count,COALESCE(json_agg(t),'[]')::text AS rows FROM "+table+" t");
      data.tables[table]=row;
    }
    const payload=JSON.stringify(data);
    return JSON.stringify({payload,digest:checksum(payload)});
  });
}

async function populateEmptySchema(client:PoolClient,data:Archive){
  await client.query("SELECT pg_advisory_xact_lock(1145133382,1)");
  const existing=await client.query("SELECT 1 FROM pg_class WHERE relnamespace=current_schema()::regnamespace LIMIT 1");
  if(existing.rowCount)throw Error("恢复目标必须为空");
  await installMigrations(client,migrations);
  // Seed data and user triggers exist only in this newly created transaction.
  await client.query("TRUNCATE "+tables.join(","));
  for(const table of ["tasks","personal_projects"])await client.query("ALTER TABLE "+table+" DISABLE TRIGGER USER");
  for(const table of names(data.version)){
    const entry=data.tables[table];
    const result=await client.query("INSERT INTO "+table+" OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::"+table+", $1::json)",[entry.rows]);
    if(result.rowCount!==entry.count)throw Error("恢复记录数不符");
  }
  await client.query("SELECT setval(pg_get_serial_sequence('task_completion_history','id'),coalesce(max(id),1),count(*)>0) FROM task_completion_history");
  for(const table of ["tasks","personal_projects"])await client.query("ALTER TABLE "+table+" ENABLE TRIGGER USER");
  const inbox=await client.query("SELECT 1 FROM categories WHERE is_inbox");
  if(inbox.rowCount!==1)throw Error("缺少收件箱");
}

export async function restoreBackup(pool:Pool,file:string){
  const data=verifyBackup(file);
  await transaction(pool,false,client=>populateEmptySchema(client,data));
}

// Isolate all DDL and data in one uncommitted schema. No database creation or DROP.
export async function rehearseBackup(pool:Pool,file:string){
  const data=verifyBackup(file);
  const schema="dayflow_check_"+randomUUID().replaceAll("-","");
  const client=await pool.connect();
  let discard=false;
  try{
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='60s'");
    await client.query("CREATE SCHEMA "+schema);
    await client.query("SET LOCAL search_path TO "+schema+",pg_temp");
    if((await client.query("SELECT current_schema() AS name")).rows[0].name!==schema)
      throw Error("演练隔离失败");
    await populateEmptySchema(client,data);
    // Compare each row including duplicates. Deserialize into the V13 layout so a V12
    // task with no series columns is compared with null series fields.
    for(const table of names(data.version)){
      const result=await client.query(`WITH expected AS (
        SELECT to_jsonb(r) AS value FROM json_populate_recordset(NULL::${table},$1::json) r
      ), actual AS (SELECT to_jsonb(r) AS value FROM ${table} r)
      SELECT 1 FROM ((TABLE expected EXCEPT ALL TABLE actual)
       UNION ALL (TABLE actual EXCEPT ALL TABLE expected)) changes LIMIT 1`,[data.tables[table].rows]);
      if(result.rowCount)throw Error("演练数据不一致");
    }
    const credentials=await client.query("SELECT 1 FROM auth_sessions UNION ALL SELECT 1 FROM auth_credential_state LIMIT 1");
    if(credentials.rowCount)throw Error("演练出现登录状态");
    return {version:data.version,tables:names(data.version).length,tasks:data.tables.tasks.count,projects:data.tables.personal_projects.count};
  }finally{
    try{await client.query("ROLLBACK");}
    catch(error){discard=true;throw error;}
    finally{client.release(discard);}
  }
}
