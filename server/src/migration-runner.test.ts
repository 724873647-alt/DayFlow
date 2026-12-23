import { makeBackup, restoreBackup, verifyBackup, rehearseBackup } from "./backup.js";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import express from "express";
import { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMigrations } from "./migration-runner.js";
import { migrations } from "./migrations.js";
import { activateCredentials, postgresSessionStore } from "./session-store.js";
import { installSessionAuth } from "./session-auth.js";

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

  it("10-01 rehearses V12 and V13 with a rollback-only copy and no cross-schema writes", async()=>{
    const list=async()=> (await pool.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'dayflow_check_%' ORDER BY 1")).rows;
    const before=await list();
    await runMigrations(pool,migrations.slice(0,12));
    await pool.query("INSERT INTO tasks(id,title,completed,completed_at) VALUES($1,'演练任务',true,now())",[randomUUID()]);
    for(const version of [12,13]){
      if(version===13)await runMigrations(pool,migrations);
      const file=await makeBackup(pool);
      expect(await rehearseBackup(pool,file)).toEqual({version,tasks:1,projects:0,tables:version===12?19:20});
      await expect(rehearseBackup(pool,file.replace("演练任务","修改任务"))).rejects.toThrow();
      expect(await list()).toEqual(before);
      expect((await pool.query("SELECT title FROM tasks")).rows).toEqual([{title:"演练任务"}]);
      expect((await pool.query("SELECT * FROM task_completion_history")).rowCount).toBe(1);
      expect((await pool.query("SELECT max(version) AS v FROM dayflow_schema_migrations")).rows[0].v).toBe(version);
    }
  });

  it("08-01 restores a verified V12 or V13 snapshot in a fresh schema without credentials or trigger duplicates",async()=>{
    await runMigrations(pool,migrations.slice(0,12));
    await activateCredentials(pool,"excluded-credentials");
    const id=randomUUID();
    await pool.query("INSERT INTO tasks(id,title,completed,completed_at) VALUES($1,'已完成',true,now())",[id]);
    await pool.query("INSERT INTO personal_projects(id,title,status,completed_at,goal,category_id) SELECT $1,'已完成项目','completed',now(),'',id FROM categories WHERE is_inbox",[randomUUID()]);
    const original=(await pool.query("SELECT completed_at::text FROM personal_projects")).rows;
    for(const version of [12,13]){
      if(version===13){
        await runMigrations(pool,migrations);
        await pool.query("INSERT INTO task_series(id,definition) VALUES ($1,'{}')",[randomUUID()]);
      }
      const file=await makeBackup(pool);
      expect(file).not.toContain("excluded-credentials");
      expect(verifyBackup(file).version).toBe(version);
      expect(()=>verifyBackup(file.replace("已完成","改动"))).toThrow();
      await expect(restoreBackup(pool,file)).rejects.toThrow("恢复目标必须为空");
      const copy=schema+"_copy"+version;
      const target=new Pool({connectionString,options:"-c search_path="+copy});
      await admin.query("CREATE SCHEMA "+copy);
      try{
        await restoreBackup(target,file);
        expect((await target.query("SELECT completed_at::text FROM personal_projects")).rows).toEqual(original);
        expect((await target.query("SELECT * FROM task_series")).rowCount).toBe(version===13?1:0);
        expect((await target.query("SELECT * FROM auth_credential_state")).rowCount).toBe(0);
        expect((await target.query("SELECT * FROM task_completion_history")).rowCount).toBe(1);
        await target.query("INSERT INTO tasks(id,title,completed,completed_at) VALUES($1,'新任务',true,now())",[randomUUID()]);
        expect((await target.query("SELECT * FROM task_completion_history")).rowCount).toBe(2);
        expect(await runMigrations(target,migrations)).toEqual([]);
      }finally{await target.end();await admin.query("DROP SCHEMA "+copy+" CASCADE");}
    }
  });

  it("installs the original tables and taxonomy tables and records each version only once", async () => {
    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const { rows } = await pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename",
    );
    expect(rows.map(row => row.tablename)).toEqual([
      "auth_credential_state", "auth_sessions", "capacity_preferences", "categories", "daily_schedules",
      "dayflow_schema_migrations", "flexible_goal_events", "flexible_goal_progress", "flexible_goal_tags",
      "flexible_goal_versions", "flexible_goals", "notification_settings", "personal_projects",
      "plans", "project_action_requests", "project_tags", "reflections", "tags", "task_completion_history", "task_series", "task_tags", "tasks", "time_preferences",
    ]);
    const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
    const first = (await pool.query(history)).rows;
    expect(first.map(row => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    for (const row of first) {
      expect(row.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(row.applied_at).toBeInstanceOf(Date);
    }
    expect(await runMigrations(pool, migrations)).toEqual([]);
    expect((await pool.query(history)).rows).toEqual(first);
  });

  it("adopts an untracked legacy schema while preserving tasks and active sessions", async () => {
    await pool.query(migrations.slice(0, 4).map(migration => migration.sql).join("\n"));
    const taskId = randomUUID();
    await pool.query("INSERT INTO tasks (id, title, estimated_minutes) VALUES ($1, 'legacy', 30)", [taskId]);
    const generation = await activateCredentials(pool, "legacy-fingerprint");
    const sessions = postgresSessionStore(pool);
    await sessions.create("legacy-token-hash", generation, new Date(Date.now() + 60_000), "");

    expect(await runMigrations(pool, migrations)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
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
    expect(await runMigrations(pool, migrations)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it("upgrades version 5 and preserves legacy names, IDs and history while seeding the complete taxonomy", async () => {
    await runMigrations(pool, migrations.slice(0, 5));
    const historySql = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
    const history = (await pool.query(historySql)).rows;
    const rows = ["收件箱", "工作", "主业", "旧分类", "Legacy", "legacy", ""].map(category => ({ id: randomUUID(), category }));
    for (const row of rows) {
      await pool.query(`INSERT INTO tasks(id,title,category,completed,completed_at,deleted_at,updated_at)
        VALUES($1,'历史任务',$2,true,'2025-01-01','2025-01-02','2025-01-03')`, [row.id, row.category]);
    }
    const taskSql = "SELECT id,title,category,completed,completed_at,deleted_at,created_at,updated_at FROM tasks ORDER BY id";
    const originalTasks = (await pool.query(taskSql)).rows;
    expect(await runMigrations(pool, migrations.slice(0, 6))).toEqual([6]);
    expect((await pool.query(taskSql)).rows).toEqual(originalTasks);
    expect((await pool.query(historySql)).rows.slice(0, 5)).toEqual(history);
    expect(await runMigrations(pool, migrations.slice(0, 6))).toEqual([]);
    expect((await pool.query("SELECT c.name FROM tasks t JOIN categories c ON c.id=t.category_id")).rows
      .map(row => row.name).sort()).toEqual(rows.map(row => row.category).sort());
    const hierarchy = (await pool.query(`SELECT p.name AS parent,c.name FROM categories c JOIN categories p ON p.id=c.parent_id`)).rows;
    expect(hierarchy.filter(row => row.parent === "工作").map(row => row.name).sort()).toEqual(
      ["主业", "兼职", "创业与商业", "职业发展", "财务管理"].sort(),
    );
    expect(hierarchy.filter(row => row.parent === "生活").map(row => row.name).sort()).toEqual(
      ["家庭事务", "个人成长", "个人健康", "个人护理", "学习与阅读", "社交关系", "家务管理", "休闲与旅行"].sort(),
    );
    expect((await pool.query("SELECT name FROM tags")).rows.map(row => row.name).sort()).toEqual([
      "自我成长", "知识学习", "技能提升", "阅读", "长期投资自己", "主动收入", "时间换收入", "被动收入建设",
      "职业发展", "个人健康", "运动健身", "身体健康", "心理健康", "休息恢复", "个人护理", "皮肤护理",
      "个人形象", "生活习惯", "家庭责任", "亲友关系", "社交关系", "旅行体验", "休闲娱乐", "兴趣爱好",
    ].sort());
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
    expect(await Promise.all(runners)).toEqual(expect.arrayContaining([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], []]));
  });

  it("upgrades V6 projects and tags without changing IDs, associations or migration checksums", async () => {
    await runMigrations(pool, migrations.slice(0, 6));
    const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
    const before = (await pool.query(history)).rows;
    const project = randomUUID(), task = randomUUID();
    await pool.query("INSERT INTO personal_projects(id,title,goal,created_at) VALUES($1,'旧项目','旧目标','2025-01-01')",[project]);
    await pool.query("INSERT INTO tasks(id,title,project_id) VALUES($1,'旧任务',$2)",[task,project]);
    const oldTag = (await pool.query("UPDATE tags SET archived_at=now() WHERE name='阅读' RETURNING id,archived_at")).rows[0];
    await pool.query("INSERT INTO task_tags(task_id,tag_id) VALUES($1,$2)",[task,oldTag.id]);
    expect(await runMigrations(pool,migrations.slice(0, 7))).toEqual([7]);
    expect(await runMigrations(pool,migrations.slice(0, 7))).toEqual([]);
    expect((await pool.query(history)).rows.slice(0,6)).toEqual(before);
    expect((await pool.query(`SELECT p.status,p.updated_at=p.created_at AS same_date,c.is_inbox FROM personal_projects p
      JOIN categories c ON c.id=p.category_id WHERE p.id=$1`,[project])).rows[0])
      .toEqual({ status:"active",same_date:true,is_inbox:true });
    expect((await pool.query("SELECT project_id FROM tasks WHERE id=$1",[task])).rows[0].project_id).toBe(project);
    expect((await pool.query("SELECT tags.id,archived_at FROM tags JOIN task_tags ON tags.id=tag_id WHERE task_id=$1",[task])).rows[0]).toEqual(oldTag);
    expect((await pool.query("SELECT name FROM tags WHERE recommended")).rows.map(row=>row.name).sort())
      .toEqual(["知识输入","知识输出","出卖时间赚钱","技能提升","兴趣","副业"].sort());
  });

  it("migrates V7 taxonomy and goals while keeping legacy references and counts", async () => {
    await runMigrations(pool,migrations.slice(0,7));
    const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
    const before = (await pool.query(history)).rows;
    const child=(await pool.query("SELECT id,parent_id FROM categories WHERE legacy_name='主业'")).rows[0];
    const custom=(await pool.query("INSERT INTO categories(name,parent_id) VALUES('我的分类',$1) RETURNING id",[child.parent_id])).rows[0];
    const tag=(await pool.query("SELECT id FROM tags WHERE name='阅读'")).rows[0];
    const task=randomUUID(), project=randomUUID(), goal=randomUUID();
    await pool.query("INSERT INTO tasks(id,title,category_id) VALUES($1,'旧任务',$2)",[task,child.id]);
    await pool.query("INSERT INTO task_tags(task_id,tag_id) VALUES($1,$2)",[task,tag.id]);
    await pool.query("INSERT INTO personal_projects(id,title,goal,category_id,archived_at) VALUES($1,'旧项目','',$2,now())",[project,child.id]);
    await pool.query("INSERT INTO flexible_goals(id,title,cycle,target_count,start_date) VALUES($1,'旧目标','week',3,'2025-01-08')",[goal]);
    await pool.query("INSERT INTO flexible_goal_progress VALUES($1,'2025-01-06',4)",[goal]);
    expect(await runMigrations(pool,migrations)).toEqual([8, 9, 10, 11, 12, 13]);
    expect(await runMigrations(pool,migrations)).toEqual([]);
    expect((await pool.query(history)).rows.slice(0,7)).toEqual(before);
    expect((await pool.query("SELECT category_id,previous_category_id FROM tasks WHERE id=$1",[task])).rows[0])
      .toEqual({category_id:child.parent_id,previous_category_id:child.id});
    expect((await pool.query("SELECT category_id,previous_category_id,status FROM personal_projects WHERE id=$1",[project])).rows[0])
      .toEqual({category_id:child.parent_id,previous_category_id:child.id,status:"paused"});
    expect((await pool.query("SELECT parent_id,hidden FROM categories WHERE id=$1",[custom.id])).rows[0]).toEqual({parent_id:null,hidden:false});
    expect((await pool.query("SELECT tags.hidden FROM task_tags JOIN tags ON tag_id=tags.id WHERE task_id=$1",[task])).rows[0].hidden).toBe(true);
    expect((await pool.query("SELECT completed_count,version_date FROM flexible_goal_progress WHERE goal_id=$1",[goal])).rows[0])
      .toEqual({completed_count:"4",version_date:null});
    expect((await pool.query("SELECT count(*)::int AS count FROM flexible_goal_events WHERE goal_id=$1",[goal])).rows[0].count).toBe(0);
  });

  it("rejects a changed checksum or a database ahead of the current manifest", async () => {
    await runMigrations(pool, migrations);
    const changed = [{ ...migrations[0], sql: migrations[0].sql + "\nSELECT 1;" }, ...migrations.slice(1)];
    await expect(runMigrations(pool, changed)).rejects.toThrow("manifest at version 1");
    await expect(runMigrations(pool, migrations.slice(0, 3))).rejects.toThrow("manifest at version 4");
  });

  describe("authenticated task lifecycle routes", () => {
    const origin = "https://dayflow.test";
    const password = "isolated-test-password";
    const date = "2099-12-31";
    let server: Server | undefined;
    let base: string;
    let cookie: string;

    const task = <T extends object>(fields?: T) => ({
      id: randomUUID(), title: "Task", dueDate: date, priority: "high", category: "Test",
      estimatedMinutes: 25, ...fields,
    });

    async function request(path: string, method = "GET", body?: unknown, session = cookie, site = origin) {
      const response = await fetch(base + "/api" + path, {
        method, headers: { origin: site, cookie: session, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return {
        status: response.status,
        data: response.status === 204 ? undefined : await response.json(),
        cookie: response.headers.get("set-cookie"),
      };
    }

    beforeEach(async () => {
      await runMigrations(pool, migrations.slice(0, 4));
      vi.resetModules();
      vi.doMock("./db.js", () => ({ pool }));
      const { router } = await import("./routes.js");
      const app = express();
      app.use(express.json());
      const generation = await activateCredentials(pool, "test-fingerprint");
      installSessionAuth(app, "tester", password, origin, postgresSessionStore(pool), generation);
      app.use("/api", router);
      app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        if (typeof error === "object" && error && "issues" in error) return res.status(400).json({ error: "invalid" });
        if (typeof error === "object" && error && "code" in error && error.code === "23505") {
          return res.status(500).json({ error: "duplicate" });
        }
        throw error;
      });
      server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
      base = "http://127.0.0.1:" + address.port;
      const login = await request("/auth/login", "POST", { username: "tester", password }, "");
      expect(login.status).toBe(200);
      cookie = login.cookie!.split(";")[0];
    });

    afterEach(async () => {
      if (server) await new Promise<void>((resolve, reject) => server!.close(e => e ? reject(e) : resolve()));
      server = undefined;
      vi.doUnmock("./db.js");
    });

    it("upgrades live V4 history and leaves legacy completion time unknown until a new completion", async () => {
      const old = task();
      await pool.query("INSERT INTO tasks(id,title,completed) VALUES($1,$2,true)", [old.id, old.title]);
      const history = "SELECT * FROM dayflow_schema_migrations ORDER BY version";
      const previous = (await pool.query(history)).rows;
      expect(await runMigrations(pool, migrations)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13]);
      expect((await pool.query(history)).rows.slice(0, 4)).toEqual(previous);
      expect((await pool.query("SELECT column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='tasks' AND column_name IN ('completed_at','deleted_at') ORDER BY column_name")).rows)
        .toEqual(["completed_at", "deleted_at"].map(column_name => ({
          column_name, data_type: "timestamp with time zone", is_nullable: "YES",
        })));
      expect((await request("/tasks")).data.tasks[0]).toMatchObject({ completed: true, completedAt: null, deletedAt: null });
      const light = "/lightweight-tasks/" + old.id;
      expect((await request(light, "PATCH", { status: "done" })).data.task.completedAt).toBeNull();
      expect((await request(light, "PATCH", { status: "active" })).data.task)
        .toMatchObject({ completed: false, completedAt: null, inProgress: true });
      expect((await request(light, "PATCH", { status: "done" })).data.task)
        .toMatchObject({ completed: true, completedAt: expect.any(String), inProgress: false });
    });

    it("upgrades V8 without inventing actual duration and preserves duration through task lifecycle", async () => {
      await runMigrations(pool, migrations.slice(0,8));
      const t=task();
      await pool.query("INSERT INTO tasks(id,title,completed,completed_at,estimated_minutes) VALUES($1,$2,true,clock_timestamp(),25)",[t.id,t.title]);
      const before=(await pool.query("SELECT completed_at,estimated_minutes FROM tasks WHERE id=$1",[t.id])).rows[0];
      expect(await runMigrations(pool,migrations)).toEqual([9, 10, 11, 12, 13]);
      expect(await runMigrations(pool,migrations)).toEqual([]);
      const path="/tasks/"+t.id, light="/lightweight-tasks/"+t.id;
      const read=async()=> (await request("/tasks")).data.tasks.find((row:{id:string})=>row.id===t.id);
      expect(await read()).toMatchObject({actualMinutes:null,estimatedMinutes:25,completedAt:before.completed_at.toISOString()});
      expect((await request(path,"PATCH",{actualMinutes:35})).status).toBe(200);
      expect((await request(light,"PATCH",{plannedDate:date})).data.task).toMatchObject({actualMinutes:35,estimatedMinutes:25,completedAt:before.completed_at.toISOString()});
      for(const actualMinutes of [-1,1.5,10081,"35"]){
        expect((await request(path,"PATCH",{actualMinutes})).status).toBe(400);
        expect((await request(light,"PATCH",{actualMinutes})).status).toBe(400);
      }
      expect((await request(light,"PATCH",{status:"pending"})).data.task).toMatchObject({actualMinutes:35,completedAt:null,completed:false});
      expect((await request(light,"PATCH",{status:"done"})).data.task).toMatchObject({actualMinutes:35,completedAt:expect.any(String),completed:true});
      expect((await request(path,"DELETE")).status).toBe(204);
      expect((await request(path+"/restore","POST",{})).data.task).toMatchObject({actualMinutes:35,estimatedMinutes:25});
      expect((await request(light,"PATCH",{actualMinutes:0})).data.task.actualMinutes).toBe(0);
      expect((await request(light,"PATCH",{actualMinutes:null})).data.task.actualMinutes).toBeNull();
    });

    it("preserves V9 completion history across undo, repeat, edits and soft deletion", async () => {
      await runMigrations(pool,migrations.slice(0,9));
      const t=task(), unknown=task();
      await pool.query("INSERT INTO tasks(id,title,completed,completed_at,actual_minutes) VALUES($1,$2,true,clock_timestamp(),NULL),($3,$4,true,NULL,NULL)",[t.id,t.title,unknown.id,unknown.title]);
      expect(await runMigrations(pool,migrations)).toEqual([10, 11, 12, 13]);
      expect(await runMigrations(pool,migrations)).toEqual([]);
      const history=async()=> (await pool.query("SELECT completed_at,revoked_at,actual_minutes FROM task_completion_history WHERE task_id=$1 ORDER BY id",[t.id])).rows;
      expect(await history()).toMatchObject([{revoked_at:null,actual_minutes:null}]);
      expect((await pool.query("SELECT id FROM task_completion_history WHERE task_id=$1",[unknown.id])).rowCount).toBe(0);
      const path="/tasks/"+t.id, light="/lightweight-tasks/"+t.id;
      expect((await request(path,"PATCH",{actualMinutes:30})).status).toBe(200);
      expect((await request(light,"PATCH",{status:"done"})).status).toBe(200);
      expect(await history()).toMatchObject([{revoked_at:null,actual_minutes:30}]);
      expect((await request(light,"PATCH",{status:"pending"})).status).toBe(200);
      expect(await history()).toMatchObject([{revoked_at:expect.any(Date),actual_minutes:30}]);
      expect((await request(light,"PATCH",{status:"done"})).status).toBe(200);
      expect((await request(path,"PATCH",{actualMinutes:45})).status).toBe(200);
      expect((await request(light,"PATCH",{plannedDate:date})).status).toBe(200);
      const before=await history();
      expect(before).toMatchObject([{revoked_at:expect.any(Date),actual_minutes:30},{revoked_at:null,actual_minutes:45}]);
      expect((await request(path,"DELETE")).status).toBe(204);
      expect((await request(path+"/restore","POST",{})).status).toBe(200);
      expect(await history()).toEqual(before);
    });

    it("05 syncs live reminders across devices without completing items or leaking names to notifications",async()=>{
      await runMigrations(pool,migrations);
      const path="/reminders";
      const other=(await request("/auth/login","POST",{username:"tester",password},"")).cookie!.split(";")[0];
      expect((await request(path,"GET",undefined,"")).status).toBe(401);
      expect((await request(path)).data).toMatchObject({count:0,ready:false,enabled:false});
      const settings={tasks:true,projects:true,goals:true,remindAt:"00:00",start:"22:00",end:"07:00",quiet:false,timeZone:"UTC"};
      expect((await request("/notification-settings","PUT",{...settings,remindAt:"25:30"})).status).toBe(400);
      expect((await request("/notification-settings","PUT",settings)).status).toBe(200);
      const item=task({dueDate:"2001-01-01",title:"私人事项"});
      const project=randomUUID(),goal=randomUUID();
      expect((await request("/tasks","POST",item)).status).toBe(201);
      expect((await request("/projects","POST",{id:project,title:"项目",goal:"",targetDate:"2001-01-01"})).status).toBe(201);
      expect((await request("/flexible-goals","POST",{id:goal,title:"目标",cycle:"week",targetCount:1,estimatedMinutes:null})).status).toBe(201);
      await pool.query("UPDATE tasks SET planned_date='2000-12-25' WHERE id=$1",[item.id]);
      const first=(await request(path)).data;
      expect(first.items[0]).toMatchObject({detail:"已逾期",date:"2001-01-01"});
      expect(first.items.map((row:{kind:string})=>row.kind)).toEqual(["task","project","goal"]);
      expect(first.ready).toBe(true);
      const summary=(await request(path+"?summary=1")).data;
      expect(summary.count).toBe(3);
      expect(JSON.stringify(summary)).not.toContain("私人事项");
      expect(summary.items).toBeUndefined();
      const skip={day:first.day,kind:"task",id:item.id,dismissed:true};
      expect((await request(path,"PUT",{...skip,day:"2000-01-01"})).status).toBe(409);
      const changes=await Promise.all([request(path,"PUT",skip),request(path,"PUT",{...skip,kind:"goal",id:goal},other)]);
      expect(changes.map(r=>r.status)).toEqual([200,200]);
      await request("/notification-settings","PUT",settings);
      expect((await request("/notification-settings")).data.settings).toEqual(settings);
      expect((await request(path,"GET",undefined,other)).data.count).toBe(1);
      expect((await request(path,"PUT",{...skip,dismissed:false},other)).status).toBe(200);
      expect((await request(path)).data.count).toBe(2);
      await pool.query("UPDATE tasks SET completed=true,completed_at=now() WHERE id=$1",[item.id]);
      await pool.query("UPDATE personal_projects SET status='paused' WHERE id=$1",[project]);
      await pool.query("UPDATE flexible_goals SET paused=true WHERE id=$1",[goal]);
      expect((await request(path)).data).toMatchObject({count:0,items:[],ready:false});
    });

    it("saves notification preferences for the account and rejects invalid quiet hours", async () => {
      await runMigrations(pool, migrations);
      const path = "/notification-settings";
      const settings = { tasks: true, goals: false, projects: true, quiet: true,
        start: "22:30", end: "07:00", timeZone: "Europe/Berlin" };
      expect((await request(path, "GET", undefined, "")).status).toBe(401);
      expect((await request(path)).data.settings).toBeNull();
      expect((await request(path, "PUT", settings, cookie, "https://other.test")).status).toBe(403);
      expect((await request(path, "PUT", settings)).data.settings).toEqual(settings);
      for (const patch of [{ end: "22:30" }, { start: "24:00" }, { timeZone: "invalid" }, { extra: true }]) {
        expect((await request(path, "PUT", { ...settings, ...patch })).status).toBe(400);
      }
      const second = await request("/auth/login", "POST", { username: "tester", password }, "");
      expect((await request(path, "GET", undefined, second.cookie!.split(";")[0])).data.settings).toEqual(settings);
      expect((await request(path, "PUT", { ...settings, tasks: false })).status).toBe(200);
      expect((await request(path)).data.settings.tasks).toBe(false);
    });

    it("reads real task, project and goal footprints, including undo and legacy project dates", async () => {
      await runMigrations(pool, migrations.slice(0, 11));
      const legacy = randomUUID();
      await pool.query("INSERT INTO personal_projects(id,title,goal,status,category_id) SELECT $1,'旧项目','','completed',id FROM categories WHERE is_inbox", [legacy]);
      expect(await runMigrations(pool, migrations)).toEqual([12, 13]);
      const t = task(), project = randomUUID(), goal = randomUUID();
      const entries = async () => (await request("/growth-footprints")).data.entries;
      expect((await request("/growth-footprints", "GET", undefined, "")).status).toBe(401);
      expect(await entries()).toMatchObject([{ kind: "project", id: legacy, recordedAt: null }]);
      expect((await request("/tasks", "POST", t)).status).toBe(201);
      const taskPath = "/lightweight-tasks/" + t.id;
      await request(taskPath, "PATCH", { status: "done", actualMinutes: 20 });
      await pool.query("INSERT INTO personal_projects(id,title,goal,status,category_id) SELECT $1,'新项目','','active',id FROM categories WHERE is_inbox", [project]);
      const projectPath = "/projects/" + project;
      expect((await request(projectPath, "PATCH", { status: "completed" })).data.celebrate).toBe(true);
      expect((await request("/flexible-goals", "POST", { id: goal, title: "阅读", cycle: "day", targetCount: 1 })).status).toBe(201);
      const { periodStart } = (await request("/flexible-goals")).data.goals[0];
      const goalPath = "/flexible-goals/" + goal + "/progress";
      for (const delta of [1, 1]) expect((await request(goalPath, "POST", { requestId: randomUUID(), delta, periodStart })).status).toBe(200);
      expect(await entries()).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "task", title: t.title, actualMinutes: 20, recordedAt: expect.any(String) }),
        expect.objectContaining({ kind: "project", id: project, recordedAt: expect.any(String) }),
        expect.objectContaining({ kind: "goal", count: "2", target: 1, cycle: "day", periodStart, recordedAt: expect.any(String) }),
      ]));
      await request(taskPath, "PATCH", { status: "pending" });
      await request(projectPath, "PATCH", { status: "active" });
      for (const delta of [-1, -1]) await request(goalPath, "POST", { requestId: randomUUID(), delta, periodStart });
      expect(await entries()).toMatchObject([{ kind: "project", id: legacy }]);
      expect((await request(projectPath, "PATCH", { status: "completed" })).data.celebrate).toBe(false);
      expect((await entries())[0]).toMatchObject({ kind: "project", id: project, recordedAt: expect.any(String) });
    });

    it("guards deleted tasks and sync with authentication and request origin validation", async () => {
      await runMigrations(pool, migrations);
      const t = task();
      const path = "/tasks/" + t.id;
      expect((await request("/tasks/deleted", "GET", undefined, "")).status).toBe(401);
      expect((await request(path, "DELETE", undefined, "")).status).toBe(401);
      expect((await request(path + "/restore", "POST", {}, "")).status).toBe(401);
      expect((await request(path + "/restore", "POST", {}, cookie, "https://other.test")).status).toBe(403);
      expect((await request("/tasks", "POST", t)).status).toBe(201);
      for (const tasks of [[], [task()]]) {
        expect((await request("/tasks/sync", "PUT", { tasks })).status).toBe(410);
      }
      expect((await request("/tasks")).data.tasks.map((row: { id: string }) => row.id)).toEqual([t.id]);
    });

    it("authenticates taxonomy routes and enforces hierarchy, name and inbox rules", async () => {
      await runMigrations(pool, migrations);
      expect((await request("/taxonomy", "GET", undefined, "")).status).toBe(401);
      expect((await request("/categories", "POST", { name: "自定义" }, cookie, "https://other.test")).status).toBe(403);
      expect((await request("/tags", "POST", { name: "自定义" }, "")).status).toBe(401);
      const { inbox, work } = (await request("/taxonomy")).data.categories.reduce(
        (items: Record<string, { id: string }>, category: { id: string; name: string; isInbox: boolean }) =>
          ({ ...items, ...(category.isInbox ? { inbox: category } : category.name === "工作" ? { work: category } : {}) }), {},
      );
      expect((await request("/categories/" + inbox.id, "PATCH", { name: "替换收件箱" })).status).toBe(409);
      expect((await request("/categories/" + work.id, "PATCH", { name: "工作改名" })).status).toBe(200);
      const root = (await request("/categories", "POST", { name: "试验" })).data.category;
      const child = (await request("/categories", "POST", { name: "自定义分类" })).data.category;
      expect(child.parentId).toBeNull();
      expect((await request("/categories", "POST", { name: " 试验 " })).status).toBe(409);
      expect((await request("/categories", "POST", { name: "二级", parentId: child.id })).status).toBe(400);
      expect((await request("/categories/" + child.id, "PATCH", { archived: true })).status).toBe(200);
      expect((await request("/categories/" + root.id, "PATCH", { name: "重命名", archived: true })).data.category.name).toBe("重命名");
      expect((await request("/categories/" + child.id, "PATCH", { archived: false })).status).toBe(200);
      expect((await request("/categories/" + root.id, "PATCH", { archived: false })).status).toBe(200);
      expect((await request("/categories/" + child.id, "PATCH", { archived: false })).data.category.archivedAt).toBeNull();
      expect((await request("/tags", "POST", { name: " " })).status).toBe(400);
      expect((await request("/tags", "POST", { name: "副业" })).status).toBe(409);
    });

    it("assigns and filters by stable IDs and retains archived links through task restoration", async () => {
      await runMigrations(pool, migrations);
      const root = (await request("/categories", "POST", { name: "自定义" })).data.category;
      const child = (await request("/categories", "POST", { name: "自定义分类" })).data.category;
      const tag = (await request("/tags", "POST", { name: "试验标签" })).data.tag;
      const extra = (await request("/tags", "POST", { name: "额外标签" })).data.tag;
      const first = task({ categoryId: child.id, tagIds: [tag.id, extra.id, tag.id.toUpperCase()], completed: true });
      const created = (await request("/tasks", "POST", first)).data.task;
      expect(created).toMatchObject({ id: first.id, categoryId: child.id, category: "自定义分类", completedAt: expect.any(String) });
      expect(created.tagIds).toEqual([tag.id, extra.id].sort());
      const filter = "/tasks?categoryId=" + child.id + "&tagId=" + tag.id;
      expect((await request(filter)).data.tasks.map((row: { id: string }) => row.id)).toEqual([first.id]);
      expect((await request("/tasks?tagId=not-a-uuid")).status).toBe(400);
      await request("/categories/" + child.id, "PATCH", { name: "改名分类", archived: true });
      await request("/tags/" + tag.id, "PATCH", { name: "改名标签", archived: true });
      expect((await request("/tasks", "POST", task({ categoryId: child.id }))).status).toBe(409);
      expect((await request("/tasks", "POST", task({ tagIds: [tag.id] }))).status).toBe(409);
      const light = "/lightweight-tasks/" + first.id;
      const edit = await request(light, "PATCH", { title: "编辑", categoryId: child.id, tagIds: [tag.id] });
      expect(edit.data.task).toMatchObject({ title: "编辑", category: "改名分类", tagIds: [tag.id], completedAt: created.completedAt });
      expect((await request("/tasks/" + first.id, "DELETE")).status).toBe(204);
      expect((await request(filter)).data.tasks).toEqual([]);
      const restored = (await request("/tasks/" + first.id + "/restore", "POST", {})).data.task;
      expect(restored).toMatchObject({ id: first.id, categoryId: child.id, tagIds: [tag.id], completedAt: created.completedAt });
      expect((await request(filter)).data.tasks).toHaveLength(1);
      const moved = await request(light, "PATCH", { categoryId: root.id, tagIds: [] });
      expect(moved.data.task).toMatchObject({ categoryId: root.id, tagIds: [] });
    });

    it("rolls back task and batch writes on invalid taxonomy references", async () => {
      await runMigrations(pool, migrations);
      const original = task();
      expect((await request("/tasks", "POST", original)).status).toBe(201);
      const invalidTag = randomUUID();
      expect((await request("/tasks/" + original.id, "PATCH", { title: "invalid", tagIds: [invalidTag] })).status).toBe(409);
      expect((await request("/lightweight-tasks/" + original.id, "PATCH", { status: "done", categoryId: randomUUID() })).status).toBe(409);
      expect((await request("/tasks/batch", "POST", { tasks: [task(), task({ tagIds: [invalidTag] })] })).status).toBe(409);
      const tasks = (await request("/tasks")).data.tasks;
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({ id: original.id, title: original.title, completed: false, tagIds: [] });
    });

    it("distinguishes first use from archived projects and previously created goals", async () => {
      await runMigrations(pool, migrations);
      const projectId = randomUUID(), goalId = randomUUID();
      const projects = () => request("/projects?view=active");
      const goals = () => request("/flexible-goals?checkHistory=true");
      expect((await projects()).data).toMatchObject({ projects: [], hasPastProjects: false });
      expect((await goals()).data).toMatchObject({ goals: [], hasPastGoals: false });
      expect((await request("/projects", "POST", { id: projectId, title: "归档测试" })).status).toBe(201);
      expect((await request("/projects/" + projectId, "PATCH", { archived: true })).status).toBe(200);
      expect((await projects()).data).toMatchObject({ projects: [], hasPastProjects: true });
      expect((await request("/flexible-goals", "POST", { id: goalId, title: "曾创建", cycle: "day", targetCount: 1 })).status).toBe(201);
      expect((await request("/flexible-goals/" + goalId, "DELETE")).status).toBe(200);
      expect((await goals()).data).toMatchObject({ goals: [], hasPastGoals: true });
      expect((await request("/flexible-goals")).data).toEqual({ goals: [] });
    });

    it("06-05 rolls back dated batches and projects on conflicts and checks committed receipts",async()=>{
      await runMigrations(pool,migrations);
      const first=task({dueDate:null});
      const bad=task({plannedDate:date,estimatedMinutes:10080});
      const path="/assistant-saves/task/"+first.id;
      const batch={planningTimeZone:"UTC",tasks:[first,bad]};
      expect((await request("/tasks/batch","POST",batch)).status).toBe(409);
      expect((await request(path)).data.saved).toBe(false);
      bad.estimatedMinutes=5;
      const project={...batch,id:randomUUID(),title:"测试项目",targetDate:"2099-12-30"};
      expect((await request("/projects","POST",project)).status).toBe(409);
      expect((await request("/assistant-saves/project/"+project.id)).data.saved).toBe(false);
      expect((await request("/tasks/batch","POST",batch)).status).toBe(201);
      expect((await request(path)).data.saved).toBe(true);
    });

    it("07-02 creates one series under concurrent retries and only stops untouched future plans",async()=>{
      await runMigrations(pool,migrations);
      const input={id:randomUUID(),title:"系列",start:"2032-01-05",frequency:"daily",count:4,estimatedMinutes:10,planningTimeZone:"UTC"};
      expect((await request("/series","POST",{...input,estimatedMinutes:10000})).status).toBe(409);
      expect((await request("/series")).data.series).toEqual([]);
      const both=await Promise.all([request("/series","POST",input),request("/series","POST",input)]);
      expect(both.map(r=>r.status).sort()).toEqual([200,201]);
      expect((await request("/series","POST",{...input,title:"另一组"})).status).toBe(409);
      await pool.query("UPDATE tasks SET completed=true,completed_at=now() WHERE series_date='2032-01-05'");
      await pool.query("UPDATE tasks SET planned_date=NULL WHERE series_date='2032-01-06'");
      await pool.query("UPDATE tasks SET in_progress=true WHERE series_date='2032-01-07'");
      const stop="/series/"+input.id+"/stop";
      expect((await request(stop,"POST",{})).data.removed).toBe(1);
      expect((await request(stop,"POST",{})).data.removed).toBe(0);
      expect((await request("/series")).data.series[0]).toMatchObject({total:3,done:1});
    });

    it("preserves child history and inheritance through the complete project lifecycle", async () => {
      await runMigrations(pool,migrations);
      const taxonomy=(await request("/taxonomy")).data;
      const category=taxonomy.categories.find((row:{name:string})=>row.name==="生活");
      const tag=taxonomy.tags.find((row:{name:string})=>row.name==="副业");
      const id=randomUUID(), path="/projects/"+id, child=randomUUID(), another=randomUUID();
      expect((await request("/projects","POST",{id,title:"项目",categoryId:category.id,tagIds:[tag.id]}, "")).status).toBe(401);
      expect((await request("/projects","POST",{id,title:"项目",categoryId:category.id,tagIds:[tag.id]})).status).toBe(201);
      expect((await request(path+"/tasks","POST",{id:child,title:"子任务"})).data.task)
        .toMatchObject({id:child,categoryId:category.id,tagIds:[tag.id]});
      expect((await request(path,"PATCH",{title:"改名项目",status:"paused",tagIds:[],targetDate:"2099-12-30"})).status).toBe(200);
      expect((await request(path+"/tasks","POST",{id:another,title:"新子任务"})).data.task.tagIds).toEqual([]);
      const completed=await request("/lightweight-tasks/"+child,"PATCH",{status:"done"});
      expect((await request("/projects")).data.projects[0]).toMatchObject({title:"改名项目",status:"paused",total:2,completed:1});
      expect((await request("/tasks/"+another,"DELETE")).status).toBe(204);
      expect((await request(path)).data.deletedTasks).toMatchObject([{id:another}]);
      expect((await request(path,"PATCH",{archived:true})).status).toBe(200);
      expect((await request("/projects")).data.projects).toEqual([]);
      expect((await request("/projects?view=archived")).data.projects[0]).toMatchObject({id,status:"paused",completed:1});
      expect((await request(path,"PATCH",{status:"active"})).status).toBe(409);
      expect((await request(path,"PATCH",{archived:false})).status).toBe(200);
      const requestId=randomUUID();
      expect((await request(path,"DELETE",{deleteTasks:true,requestId})).status).toBe(204);
      expect((await request(path+"/tasks","POST",{id:randomUUID(),title:"拒绝添加"})).status).toBe(409);
      expect((await request(path+"/plan","POST")).status).toBe(404);
      expect((await request("/projects?view=deleted")).data.projects[0].id).toBe(id);
      expect((await request("/tasks")).data.tasks).toEqual([]);
      expect((await request("/tasks/"+child+"/restore","POST",{})).status).toBe(404);
      expect((await request(path+"/restore","POST",{})).status).toBe(200);
      expect((await request(path,"DELETE",{deleteTasks:true,requestId})).status).toBe(204);
      expect((await request("/tasks")).data.tasks[0]).toMatchObject({id:child,completedAt:completed.data.task.completedAt,tagIds:[tag.id]});
      expect((await request(path)).data.deletedTasks).toMatchObject([{id:another}]);
      expect((await request("/tasks/"+another+"/restore","POST",{})).status).toBe(200);
      expect((await request("/projects")).data.projects[0]).toMatchObject({id,total:2,completed:1,status:"paused"});
    });

    it("rolls back invalid project taxonomy and preserves legacy project task creation", async () => {
      await runMigrations(pool,migrations);
      const id=randomUUID(), child=task({category:"历史文本分类"});
      expect((await request("/projects","POST",{id,title:"失败",tasks:[child],tagIds:[randomUUID()]})).status).toBe(409);
      expect((await request("/projects")).data.projects).toEqual([]);
      expect((await request("/tasks")).data.tasks).toEqual([]);
      expect((await request("/projects","POST",{id,title:"旧项目",goal:"目标",tasks:[child]})).status).toBe(201);
      expect((await request("/projects/"+id)).data.tasks[0]).toMatchObject({id:child.id,category:child.category});
      expect((await request("/projects/"+id,"PATCH",{title:"不应保存",categoryId:randomUUID()})).status).toBe(409);
      expect((await request("/projects/"+id)).data.project.title).toBe("旧项目");
    });

    it("completes project tasks exactly once and transfers only independent tasks", async () => {
      await runMigrations(pool,migrations);
      const source=randomUUID(), dest=randomUUID(), first=task(), second=task({dependsOn:[first.id]}), loose=task();
      expect((await request("/projects","POST",{id:source,title:"源",tasks:[first,second]})).status).toBe(201);
      expect((await request("/projects","POST",{id:dest,title:"目标"})).status).toBe(201);
      expect((await request("/tasks","POST",loose)).status).toBe(201);
      const move=(id:string,projectId:string|null)=>request("/tasks/"+id+"/project","PATCH",{projectId});
      expect((await move(first.id,dest)).status).toBe(409);
      expect((await move(second.id,null)).status).toBe(409);
      expect((await move(loose.id,source)).status).toBe(200);
      expect((await move(loose.id,dest)).status).toBe(200);
      expect((await move(loose.id,null)).status).toBe(200);
      const old=(await request("/lightweight-tasks/"+first.id,"PATCH",{status:"done"})).data.task.completedAt;
      const body={status:"completed",completeTasks:true,requestId:randomUUID()};
      expect((await request("/projects/"+source,"PATCH",body)).data).toMatchObject({completed:true,celebrate:true});
      const completed=(await request("/projects/"+source)).data.tasks;
      expect(completed.find((row:{id:string})=>row.id===first.id).completedAt).toBe(old);
      expect(completed.find((row:{id:string})=>row.id===second.id).completedAt).toEqual(expect.any(String));
      expect((await move(loose.id,source)).status).toBe(200);
      expect((await request("/projects/"+source,"PATCH",body)).data).toMatchObject({completed:false,celebrate:false});
      expect((await request("/projects/"+source)).data.tasks.find((row:{id:string})=>row.id===loose.id).completed).toBe(false);
      expect((await request("/projects/"+source,"PATCH",{status:"active"})).status).toBe(200);
      expect((await request("/projects/"+source,"PATCH",{status:"completed",requestId:randomUUID()})).data)
        .toMatchObject({completed:true,celebrate:false});
      expect((await request("/projects/"+source,"DELETE",{deleteTasks:false})).status).toBe(204);
      expect((await request("/tasks")).data.tasks).toHaveLength(3);
    });

    it("rejects stale planning moves for inactive projects and retains their tasks", async () => {
      await runMigrations(pool,migrations);
      const project=randomUUID(), child=task({plannedDate:null,dueDate:date});
      const path="/projects/"+project;
      expect((await request("/projects","POST",{id:project,title:"Planning guard",goal:"Goal",targetDate:date,conversation:[],sources:[],tasks:[child]})).status).toBe(201);
      const moves={moves:[{id:child.id,from:null,to:date}]};
      expect((await request(path+"/plan","POST",{})).status).toBe(200);
      for(const status of ["paused","completed"]){
        expect((await request(path,"PATCH",{status})).status).toBe(200);
        expect((await request(path+"/plan","POST",{})).status).toBe(409);
        expect((await request(path+"/plan/apply","POST",moves)).status).toBe(409);
        expect((await request("/planning/apply","POST",moves)).status).toBe(409);
        const plan=await request("/planning/balance","POST",{start:date,end:date});
        expect(plan.status).toBe(200);
        expect(plan.data.moves.map((m:{id:string})=>m.id)).not.toContain(child.id);
        expect((await request(path)).data.tasks[0]).toMatchObject({id:child.id,plannedDate:null,completed:false});
      }
      expect((await request(path,"PATCH",{status:"active"})).status).toBe(200);
      expect((await request(path+"/plan","POST",{})).status).toBe(200);
      expect((await request(path,"DELETE",{deleteTasks:false})).status).toBe(204);
      expect((await request("/planning/apply","POST",moves)).status).toBe(200);
    });

    it("versions local goal cycles, deduplicates progress and preserves history after deletion", async () => {
      await runMigrations(pool,migrations);
      const id=randomUUID(), path="/flexible-goals/"+id;
      const timeZone="Europe/Berlin";
      const {today,tomorrow}=(await pool.query(`SELECT (now() AT TIME ZONE $1)::date::text AS today,
        ((now() AT TIME ZONE $1)::date+1)::text AS tomorrow`,[timeZone])).rows[0];
      const taxonomy=(await request("/taxonomy")).data;
      expect(taxonomy.tags.map((tag:{name:string})=>tag.name).sort()).toEqual(["知识输入","知识输出","出卖时间赚钱","技能提升","兴趣","副业"].sort());
      expect(taxonomy.categories.filter((c:{isInbox:boolean})=>!c.isInbox).map((c:{name:string})=>c.name).sort()).toEqual(["工作","生活"].sort());
      const tagIds=[taxonomy.tags[0].id], categoryId=taxonomy.categories.find((c:{name:string})=>c.name==="生活").id;
      expect((await request("/flexible-goals","POST",{id,title:"训练",cycle:"week",targetCount:1,repeat:true,timeZone,tagIds,categoryId})).status).toBe(201);
      const goal=(await request("/flexible-goals?date="+today)).data.goals[0];
      expect(goal).toMatchObject({canRecord:true,tagIds,categoryId});
      const first={requestId:randomUUID(),periodStart:goal.periodStart,delta:1};
      const attempts=await Promise.all([request(path+"/progress","POST",first),request(path+"/progress","POST",first)]);
      expect(attempts.map(result=>result.data.completedCount)).toEqual([1,1]);
      expect(attempts.filter(result=>result.data.achieved)).toHaveLength(1);
      expect((await request(path+"/progress","POST",{...first,delta:-1})).status).toBe(409);
      expect((await request(path+"/progress","POST",{...first,requestId:randomUUID()})).data.completedCount).toBe(2);
      expect((await request(path+"/progress","POST",{...first,requestId:randomUUID(),delta:-1})).data.completedCount).toBe(1);
      expect((await request(path,"PATCH",{cycle:"month",targetCount:5,estimatedMinutes:20})).data.effectiveDate).toBe(tomorrow);
      expect((await request("/flexible-goals?date="+tomorrow)).data.goals[0])
        .toMatchObject({cycle:"month",targetCount:5,completedCount:0,canRecord:false});
      expect((await request(path+"/history")).data.history[0]).toMatchObject({cycle:"week",targetCount:1,completedCount:1});
      expect((await request(path,"PATCH",{paused:true})).status).toBe(200);
      expect((await request(path+"/progress","POST",{...first,requestId:randomUUID()})).status).toBe(409);
      expect((await request(path,"PATCH",{paused:false})).status).toBe(200);
      const planner=await request("/planning/balance","POST",{start:today,end:tomorrow});
      expect(planner.status).toBe(200);
      expect(planner.data.reservations).toEqual(expect.arrayContaining([expect.objectContaining({remaining:5,minutes:100})]));
      expect((await request(path,"DELETE")).status).toBe(200);
      expect((await request("/flexible-goals?date="+today)).data.goals).toEqual([]);
      expect((await request("/flexible-goals/past")).data.goals).toEqual([{id,title:"训练"}]);
      expect((await request(path+"/history")).data.history[0].completedCount).toBe(1);
      expect((await pool.query("SELECT count(*)::int AS n FROM flexible_goal_events WHERE goal_id=$1",[id])).rows[0].n).toBe(3);
    });

    it("keeps goal history accurate beyond the old quota and celebrates a threshold only once", async () => {
      await runMigrations(pool,migrations);
      const id=randomUUID(), path="/flexible-goals/"+id;
      expect((await request("/flexible-goals","POST",{id,title:"日常目标",cycle:"day",targetCount:1,repeat:true})).status).toBe(201);
      const {periodStart}=(await request("/flexible-goals")).data.goals[0];
      const record=(delta:1|-1)=>request(path+"/progress","POST",{requestId:randomUUID(),periodStart,delta});
      expect((await record(1)).data).toEqual({completedCount:1,achieved:true});
      expect((await record(-1)).data.completedCount).toBe(0);
      expect((await record(1)).data).toEqual({completedCount:1,achieved:false});
      await pool.query("UPDATE flexible_goal_progress SET completed_count=100000 WHERE goal_id=$1",[id]);
      expect((await record(1)).data).toEqual({completedCount:100001,achieved:false});
      expect((await request(path+"/history")).data.history[0])
        .toMatchObject({periodStart,cycle:"day",targetCount:1,completedCount:100001});
      expect((await record(-1)).data.completedCount).toBe(100000);
    });

    it("resets repeating daily and monthly periods and keeps one-time goals in their first period", async () => {
      await runMigrations(pool,migrations);
      const timeZone="Pacific/Auckland";
      const dates=(await pool.query(`WITH d AS (SELECT (now() AT TIME ZONE $1)::date AS today)
        SELECT today::text,(today+1)::text AS tomorrow,
        (date_trunc('month',today::timestamp)+interval '1 month')::date::text AS next_month FROM d`,[timeZone])).rows[0];
      const daily=randomUUID(), monthly=randomUUID(), single=randomUUID();
      for (const [id,cycle,repeat] of [[daily,"day",true],[monthly,"month",true],[single,"day",false]]) {
        expect((await request("/flexible-goals","POST",{id,title:String(id),cycle,repeat,targetCount:2,timeZone})).status).toBe(201);
      }
      const current=(await request("/flexible-goals?date="+dates.today)).data.goals;
      for (const id of [daily,monthly,single]) {
        const goal=current.find((item:{id:string})=>item.id===id);
        expect(goal.canRecord).toBe(true);
        expect((await request("/flexible-goals/"+id+"/progress","POST",{
          requestId:randomUUID(),periodStart:goal.periodStart,delta:1,
        })).status).toBe(200);
      }
      const next=(await request("/flexible-goals?date="+dates.tomorrow)).data.goals;
      expect(next.find((item:{id:string})=>item.id===daily)).toMatchObject({periodStart:dates.tomorrow,completedCount:0,canRecord:false});
      expect(next.some((item:{id:string})=>item.id===single)).toBe(false);
      const nextMonth=(await request("/flexible-goals?date="+dates.next_month)).data.goals;
      expect(nextMonth.find((item:{id:string})=>item.id===monthly)).toMatchObject({periodStart:dates.next_month,completedCount:0,canRecord:false});
    });

    it("enforces capacity on preview and rolls back stale automatic moves without restricting manual scheduling", async () => {
      await runMigrations(pool,migrations);
      expect((await request("/capacity-preferences","PUT",{minutes:Array(7).fill(100),buffer:30,unknown:30})).status).toBe(200);
      const fixed=task({plannedDate:date,estimatedMinutes:40}), candidate=task({plannedDate:null,estimatedMinutes:30,dueDate:date});
      for(const t of [fixed,candidate])expect((await request("/tasks","POST",t)).status).toBe(201);
      const range={start:date,end:date,timeZone:"UTC"};
      const before=await request("/planning/capacity","POST",range);
      expect(before.status).toBe(200);
      expect(before.data.days[0]).toMatchObject({date,available:100,budget:70,load:40});
      const extra=task({plannedDate:date,estimatedMinutes:1});
      expect((await request("/tasks","POST",extra)).status).toBe(201);
      expect((await request("/planning/apply","POST",{timeZone:"UTC",moves:[{id:candidate.id,from:null,to:date}]})).status).toBe(409);
      expect((await pool.query("SELECT planned_date FROM tasks WHERE id=$1",[candidate.id])).rows[0].planned_date).toBeNull();
      expect((await request("/tasks/"+extra.id,"DELETE")).status).toBe(204);
      expect((await request("/planning/apply","POST",{timeZone:"UTC",moves:[{id:candidate.id,from:null,to:date}]})).status).toBe(200);
      expect((await request("/planning/capacity","POST",range)).data.days[0].load).toBe(70);
      expect((await request("/planning/capacity","POST",{...range,timeZone:"Invalid/Zone"})).status).toBe(400);
    });

    it("validates calendar moves atomically and returns the changed task", async () => {
      await runMigrations(pool,migrations);
      await request("/capacity-preferences","PUT",{minutes:Array(7).fill(100),buffer:30,unknown:30});
      const fixed=task({plannedDate:date,estimatedMinutes:50});
      const candidate=task({plannedDate:null,estimatedMinutes:30,dueDate:date});
      for(const t of [fixed,candidate])expect((await request("/tasks","POST",t)).status).toBe(201);
      const move=(from:string|null,to:string|null)=>request("/planning/apply","POST",{
        timeZone:"UTC",manualMove:{id:candidate.id,from,to},
      });
      expect((await move(null,date)).status).toBe(409);
      expect((await request("/tasks/"+fixed.id,"DELETE")).status).toBe(204);
      const scheduled=await move(null,date);
      expect(scheduled.status).toBe(200);
      expect(scheduled.data.task).toMatchObject({id:candidate.id,plannedDate:date,dueDate:date,completedAt:null});
      expect((await move(null,date)).status).toBe(409);
      expect((await move(date,null)).data.task).toMatchObject({plannedDate:null,dueDate:date,completedAt:null});
      expect((await request("/daily-schedules?start="+date+"&end="+date)).data).toEqual({days:[]});
      const generated=await request("/ai/daily-plan","POST",{date,useAI:false});
      const block={kind:"task",taskId:candidate.id,title:candidate.title,start:"09:00",end:"09:30",status:"done"};
      const plan={...generated.data,blocks:[block],unscheduled:[]};
      expect((await request("/daily-schedules/"+date,"PUT",plan)).status).toBe(200);
      expect((await request("/daily-schedules?start="+date+"&end="+date)).data).toEqual({days:[{date,blocks:[block]}]});
      const protectedMove=await move(null,date);
      expect(protectedMove.status).toBe(409);
      expect(protectedMove.data.error).toContain("确认的计划时段");
      const prior=task({plannedDate:"2099-12-30",estimatedMinutes:10,waitDays:2});
      const child=task({plannedDate:null,estimatedMinutes:10,dependsOn:[prior.id]});
      const project={id:randomUUID(),title:"Calendar dependency",targetDate:date,tasks:[prior,child]};
      expect((await request("/projects","POST",project)).status).toBe(201);
      const conflicting=await request("/planning/apply","POST",{
        timeZone:"UTC",manualMove:{id:child.id,from:null,to:date},
      });
      expect(conflicting.status).toBe(409);
      expect(conflicting.data.error).toContain("前置任务");
    });

    it("counts completed effort on the actual local date and preserves goal effort after pause", async () => {
      await runMigrations(pool,migrations);
      const timeZone="UTC";
      const today=(await pool.query("SELECT (now() AT TIME ZONE 'UTC')::date::text AS today")).rows[0].today;
      const range={start:today,end:today,timeZone};
      expect((await request("/capacity-preferences","PUT",{minutes:Array(7).fill(200),buffer:30,unknown:30})).status).toBe(200);
      const t=task({plannedDate:null,estimatedMinutes:60,completed:true});
      expect((await request("/tasks","POST",t)).status).toBe(201);
      expect((await request("/tasks/"+t.id,"PATCH",{actualMinutes:25})).status).toBe(200);
      expect((await request("/tasks")).data.tasks.find((item:{id:string})=>item.id===t.id)?.actualMinutes).toBe(25);
      const load=async()=>{const r=await request("/planning/capacity","POST",range);expect(r.status).toBe(200);return r.data.days[0].load;};
      expect(await load()).toBe(25);
      const id=randomUUID(),path="/flexible-goals/"+id;
      expect((await request("/flexible-goals","POST",{id,title:"Capacity goal",cycle:"day",repeat:true,targetCount:2,estimatedMinutes:20,timeZone})).status).toBe(201);
      expect(await load()).toBe(65);
      const goal=(await request("/flexible-goals?date="+today)).data.goals.find((g:{id:string})=>g.id===id);
      expect((await request(path+"/progress","POST",{requestId:randomUUID(),periodStart:goal.periodStart,delta:1})).status).toBe(200);
      expect(await load()).toBe(65);
      expect((await request(path,"PATCH",{paused:true})).status).toBe(200);
      expect(await load()).toBe(45);
      expect((await request("/tasks/"+t.id,"PATCH",{completed:false})).status).toBe(200);
      expect(await load()).toBe(20);
    });

    it("revokes a previous-day completion without changing the planned date", async () => {
      await runMigrations(pool,migrations);
      const t=task({plannedDate:date,estimatedMinutes:60});
      expect((await request("/tasks","POST",t)).status).toBe(201);
      await pool.query("UPDATE tasks SET completed=true,completed_at=clock_timestamp()-interval '2 days',actual_minutes=25 WHERE id=$1",[t.id]);
      const path="/lightweight-tasks/"+t.id;
      const undo=await request(path,"PATCH",{status:"pending"});
      expect(undo.status).toBe(200);
      expect(undo.data.task).toMatchObject({completed:false,completedAt:null,plannedDate:date});
      const again=await request(path,"PATCH",{status:"done"});
      expect(again.status).toBe(200);
      expect(again.data.task).toMatchObject({completed:true,plannedDate:date});
      const history=(await pool.query("SELECT completed_at,revoked_at FROM task_completion_history WHERE task_id=$1 ORDER BY id",[t.id])).rows;
      expect(history).toHaveLength(2);
      expect(history[0].revoked_at).toBeInstanceOf(Date);
      expect(history[1].revoked_at).toBeNull();
      expect(history[1].completed_at.getTime()-history[0].completed_at.getTime()).toBeGreaterThan(86400000);
    });

    it("creates a quick task with a validated plan date or rolls back the entire creation", async () => {
      await runMigrations(pool,migrations);
      expect((await request("/capacity-preferences","PUT",{minutes:Array(7).fill(100),buffer:30,unknown:30})).status).toBe(200);
      const first=task({plannedDate:date,dueDate:date,estimatedMinutes:40,planningTimeZone:"UTC"});
      const second=task({plannedDate:date,dueDate:date,estimatedMinutes:40,planningTimeZone:"UTC"});
      const late=task({plannedDate:date,dueDate:"2099-12-30",estimatedMinutes:10,planningTimeZone:"UTC"});
      const accepted=await request("/tasks","POST",first);
      expect(accepted.status).toBe(201);
      expect(accepted.data.task).toMatchObject({id:first.id,plannedDate:date,completedAt:null});
      const overCapacity=await request("/tasks","POST",second);
      expect(overCapacity.status).toBe(409);
      expect(overCapacity.data.error).toContain("安排容量已不足");
      const afterDeadline=await request("/tasks","POST",late);
      expect(afterDeadline.status).toBe(409);
      expect(afterDeadline.data.error).toContain("晚于截止日期");
      expect((await request("/tasks")).data.tasks.map((row:{id:string})=>row.id)).toEqual([first.id]);
    });

    it("rolls back project scheduling when shared capacity is exceeded", async () => {
      await runMigrations(pool,migrations);
      expect((await request("/capacity-preferences","PUT",{minutes:Array(7).fill(100),buffer:30,unknown:30})).status).toBe(200);
      const fixed=task({plannedDate:date,estimatedMinutes:50}), child=task({plannedDate:null,estimatedMinutes:30,dueDate:date});
      expect((await request("/tasks","POST",fixed)).status).toBe(201);
      const id=randomUUID(), path="/projects/"+id;
      expect((await request("/projects","POST",{id,title:"Capacity conflict",targetDate:date,tasks:[child]})).status).toBe(201);
      const moves={timeZone:"UTC",moves:[{id:child.id,from:null,to:date}]};
      expect((await request(path+"/plan/apply","POST",moves)).status).toBe(409);
      expect((await request(path)).data.tasks[0].plannedDate).toBeNull();
      expect((await request("/tasks/"+fixed.id,"DELETE")).status).toBe(204);
      expect((await request(path+"/plan/apply","POST",moves)).status).toBe(200);
      expect((await request(path)).data.tasks[0].plannedDate).toBe(date);
    });

    it("serializes competing automatic moves against shared capacity", async () => {
      await runMigrations(pool,migrations);
      expect((await request("/capacity-preferences","PUT",{minutes:Array(7).fill(100),buffer:30,unknown:30})).status).toBe(200);
      const a=task({plannedDate:null,estimatedMinutes:40,dueDate:date}), b=task({plannedDate:null,estimatedMinutes:40,dueDate:date});
      for(const t of [a,b])expect((await request("/tasks","POST",t)).status).toBe(201);
      const results=await Promise.all([a,b].map(t=>request("/planning/apply","POST",{timeZone:"UTC",moves:[{id:t.id,from:null,to:date}]})));
      expect(results.map(r=>r.status).sort()).toEqual([200,409]);
      const capacity=await request("/planning/capacity","POST",{start:date,end:date,timeZone:"UTC"});
      expect(capacity.status).toBe(200);
      expect(capacity.data.days[0].load).toBe(40);
    });

    it("attributes the same completion instant to the correct local capacity date across time zones", async () => {
      await runMigrations(pool,migrations);
      const {day,next_day,instant}=(await pool.query(`WITH d AS (SELECT (now() AT TIME ZONE 'UTC')::date+2 AS day)
        SELECT day::text,(day+1)::text AS next_day,(day+time '23:30') AT TIME ZONE 'UTC' AS instant FROM d`)).rows[0];
      const t=task({plannedDate:day,estimatedMinutes:60});
      expect((await request("/tasks","POST",t)).status).toBe(201);
      await pool.query("UPDATE tasks SET completed=true,completed_at=$2,actual_minutes=25 WHERE id=$1",[t.id,instant]);
      for(const [timeZone,expected] of [["UTC",[25,0]],["Europe/Amsterdam",[0,25]],["Asia/Shanghai",[0,25]]] as const){
        const result=await request("/planning/capacity","POST",{start:day,end:next_day,timeZone});
        expect(result.status).toBe(200);
        expect(result.data.days.map((d:{date:string})=>d.date)).toEqual([day,next_day]);
        expect(result.data.days.map((d:{load:number})=>d.load)).toEqual(expected);
      }
      const saved=(await request("/tasks")).data.tasks.find((item:{id:string})=>item.id===t.id);
      expect(saved.plannedDate).toBe(day);
      expect(Date.parse(saved.completedAt)).toBe(instant.getTime());
    });

    it("measures a bounded burst of concurrent task writes without losing updates", async () => {
      await runMigrations(pool,migrations);
      const tasks=Array.from({length:20},()=>task({plannedDate:date,estimatedMinutes:30}));
      for(const t of tasks)expect((await request("/tasks","POST",t)).status).toBe(201);
      const started=performance.now();
      const results=await Promise.all(tasks.map(t=>request("/tasks/"+t.id,"PATCH",{completed:true,actualMinutes:25})));
      const elapsed=performance.now()-started;
      expect(results.map(r=>r.status)).toEqual(tasks.map(()=>200));
      const saved=(await request("/tasks")).data.tasks;
      expect(saved).toHaveLength(tasks.length);
      for(const t of tasks)expect(saved.find((row:{id:string})=>row.id===t.id)).toMatchObject({completed:true,actualMinutes:25});
      const history=(await pool.query("SELECT task_id,count(*)::int AS count FROM task_completion_history GROUP BY task_id")).rows;
      expect(history).toHaveLength(tasks.length);
      expect(history.every(row=>row.count===1)).toBe(true);
      console.info("Concurrent task write sample:",JSON.stringify({requests:tasks.length,elapsedMs:Math.round(elapsed),writesPerSecond:Math.round(tasks.length*1000/elapsed)}));
    },30000);

    it("serializes concurrent completion, preserves independent edits and distinguishes omitted fields from null", async () => {
      await runMigrations(pool, migrations);
      const t = task({ plannedDate: date });
      await request("/tasks", "POST", t);
      const path = "/tasks/" + t.id;
      const light = "/lightweight-tasks/" + t.id;
      const writes = await Promise.all([
        request(path, "PATCH", { completed: true, title: "New title", dueDate: null }),
        request(light, "PATCH", { status: "done", plannedDate: null, estimatedMinutes: null }),
      ]);
      expect(writes.map(w => w.status)).toEqual([200, 200]);
      const saved = (await request("/tasks")).data.tasks[0];
      expect(saved).toMatchObject({ title: "New title", dueDate: null, plannedDate: null,
        estimatedMinutes: null, priority: "high", category: "Test", completed: true, completedAt: expect.any(String) });
      expect(writes[1].data.task.completedAt).toBe(saved.completedAt);
      expect((await request(light, "PATCH", { status: "done" })).data.task.completedAt).toBe(saved.completedAt);
      expect((await request(path, "PATCH", { completed: false })).status).toBe(200);
      expect((await request("/tasks")).data.tasks[0].completedAt).toBeNull();
      const again = (await request(light, "PATCH", { status: "done" })).data.task.completedAt;
      expect(Date.parse(again)).toBeGreaterThan(Date.parse(saved.completedAt));
      expect((await request(path, "PATCH", { title: "Title only" })).status).toBe(200);
      expect((await request("/tasks")).data.tasks[0]).toMatchObject({ completed: true, completedAt: again });
    });

    it("records completion at creation and rolls back a batch that conflicts with a deleted ID", async () => {
      await runMigrations(pool, migrations);
      const single = { ...task(), completed: true, createdAt: "2001-01-01T00:00:00Z" };
      const one = await request("/tasks", "POST", single);
      expect(one.status).toBe(201);
      expect(Date.parse(one.data.task.completedAt)).toBeGreaterThan(Date.parse(single.createdAt));
      const done = task({ completed: true });
      const pending = task();
      const batch = await request("/tasks/batch", "POST", { tasks: [done, pending] });
      expect(batch.status).toBe(201);
      expect(batch.data.tasks).toMatchObject([{ completedAt: expect.any(String) }, { completedAt: null }]);
      await request("/tasks/" + done.id, "DELETE");
      const rollback = task();
      expect((await request("/tasks/batch", "POST", { tasks: [rollback, done] })).status).toBe(500);
      expect((await pool.query("SELECT id FROM tasks WHERE id=$1", [rollback.id])).rowCount).toBe(0);
      expect((await request("/tasks/deleted")).data.tasks[0].completedAt).toBe(batch.data.tasks[0].completedAt);
    });

    it("excludes deleted tasks from planning and AI inputs while restoring project relationships and state", async () => {
      await runMigrations(pool, migrations);
      const parent = task(), child = task({ dependsOn: [parent.id], waitDays: 2 });
      const project = randomUUID();
      expect((await request("/projects", "POST", { id: project, title: "Project", goal: "Goal",
        targetDate: date, conversation: [], sources: [], tasks: [parent, child] })).status).toBe(201);
      const childPath = "/tasks/" + child.id;
      const projectPath = "/projects/" + project;
      const createdPlan = await request("/ai/daily-plan", "POST", { date, useAI: false });
      expect(createdPlan.status).toBe(200);
      const plan = { ...createdPlan.data, unscheduled: [{ id: child.id, title: child.title, minutes: 25, reason: "test" }] };
      const savedPlanPath = "/daily-schedules/" + date;
      expect((await request(savedPlanPath, "PUT", plan)).status).toBe(200);
      const done = await request("/lightweight-tasks/" + child.id, "PATCH", { status: "done" });
      expect(done.status).toBe(200);
      const deletes = await Promise.all([request(childPath, "DELETE"), request(childPath, "DELETE")]);
      expect(deletes.map(d => d.status).sort()).toEqual([204, 404]);
      expect((await request(childPath, "PATCH", { completed: false })).status).toBe(404);
      expect((await request("/lightweight-tasks/" + child.id, "PATCH", { status: "pending" })).status).toBe(404);
      expect((await request("/tasks")).data.tasks.map((row: { id: string }) => row.id)).toEqual([parent.id]);
      expect((await request("/projects")).data.projects[0]).toMatchObject({ total: 1, completed: 0 });
      expect((await request(projectPath)).data.tasks.map((row: { id: string }) => row.id)).toEqual([parent.id]);
      const filtered = (await request(savedPlanPath)).data.plan;
      expect(filtered.unscheduled).toEqual([]);
      expect(filtered.blocks.map((b: { taskId?: string }) => b.taskId)).not.toContain(child.id);
      expect((await request(savedPlanPath, "PUT", plan)).status).toBe(400);
      const fresh = (await request("/ai/daily-plan", "POST", { date, useAI: false })).data;
      expect(fresh.blocks.map((b: { taskId?: string }) => b.taskId)).not.toContain(child.id);
      expect(fresh.unscheduled.map((t: { id: string }) => t.id)).not.toContain(child.id);
      const moves = { moves: [{ id: parent.id, from: null, to: date }, { id: child.id, from: null, to: date }] };
      expect((await request("/planning/apply", "POST", moves)).status).toBe(409);
      expect((await request(projectPath + "/plan/apply", "POST", moves)).status).toBe(409);
      expect((await request(projectPath)).data.tasks[0].plannedDate).toBeNull();
      const restored = await request(childPath + "/restore", "POST", {});
      expect(restored.data.task).toMatchObject({ completed: true, completedAt: done.data.task.completedAt, deletedAt: null });
      expect((await request(childPath + "/restore", "POST", {})).status).toBe(404);
      expect((await request("/projects")).data.projects[0]).toMatchObject({ total: 2, completed: 1 });
      expect((await pool.query("SELECT project_id,depends_on,wait_days FROM tasks WHERE id=$1", [child.id])).rows[0])
        .toEqual({ project_id: project, depends_on: [parent.id], wait_days: 2 });
      expect((await request(savedPlanPath)).data.plan.unscheduled[0].id).toBe(child.id);
      const parentPath = "/tasks/" + parent.id;
      expect((await request(parentPath, "DELETE")).status).toBe(204);
      const candidateIds = (p: typeof fresh) => [...p.blocks.map((b: { taskId?: string }) => b.taskId),
        ...p.unscheduled.map((t: { id: string }) => t.id)];
      expect(candidateIds(createdPlan.data)).toContain(parent.id);
      expect(candidateIds((await request("/ai/daily-plan", "POST", { date, useAI: false })).data)).not.toContain(parent.id);
      expect((await request(projectPath + "/plan", "POST", {})).status).toBe(409);
      expect((await request(parentPath + "/restore", "POST", {})).data.task).toMatchObject({ completed: false, completedAt: null });
    });
  });
});
