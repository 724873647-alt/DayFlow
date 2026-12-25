import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { installMigrations } from "./migration-runner.js";
import { migrations } from "./migrations.js";

export type Region = "cn" | "global";
export type CloudConfig = { region: Region; origin: string; database: string };
export function cloudListener(env: NodeJS.ProcessEnv) {
  const render=env.RENDER==="true";
  const raw=render ? env.PORT??"10000" : "3001";
  if(!/^[1-9]\d{0,4}$/.test(raw) || Number(raw)>65535)throw Error("云服务端口不合法。");
  return {port:Number(raw),host:render||env.DAYFLOW_CONTAINER==="1"?"0.0.0.0":"127.0.0.1"};
}
export function cloudConfig(env: NodeJS.ProcessEnv): CloudConfig {
  const region = env.DAYFLOW_CLOUD_REGION;
  const render=env.RENDER==="true";
  const assigned=env.RENDER_EXTERNAL_URL||"";
  if(render && (region!=="global" || env.IS_PULL_REQUEST==="true" ||
      !/^https:\/\/[a-z0-9][a-z0-9-]*\.onrender\.com$/.test(assigned) ||
      (env.DAYFLOW_CLOUD_ORIGIN && env.DAYFLOW_CLOUD_ORIGIN!==assigned)))
    throw Error("Render 内测只接受海外正式服务的默认 HTTPS 地址。");
  const origin=render?assigned:(env.DAYFLOW_CLOUD_ORIGIN||"");
  const database = env.DAYFLOW_CLOUD_DATABASE_URL || "";
  const url = URL.parse(database);
  if ((region !== "cn" && region !== "global") ||
      !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(origin) ||
      URL.parse(origin)?.origin !== origin ||
      !url || !["postgres:","postgresql:"].includes(url.protocol) || !url.hostname ||
      url.pathname !== "/dayflow_cloud_"+region || url.searchParams.has("options") || url.hash ||
      env.DATABASE_URL === database || env.DATABASE_DIRECT_URL === database)
    throw Error("请配置区域、独立 HTTPS 域名和该区域的专用内测库。");
  return { region, origin, database };
}
export const token = () => randomBytes(32).toString("hex");
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function schema(id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw Error("Invalid account");
  return "df_user_"+id.replaceAll("-","");
}

export class CloudError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const expired = () => new CloudError(401,"登录已失效，请重新登录。");
let busy=0;
async function derive(secret: string, salt: string) {
  if (busy>=4) throw new CloudError(429,"请稍后再试。");
  busy++;
  try {
    return await new Promise<Buffer>((resolve,reject) => scrypt(secret,salt,64,
      {N:32768,r:8,p:3,maxmem:64*1024*1024},(error,value)=>error?reject(error):resolve(value)));
  } finally {busy--;}
}
async function encode(secret: string) {
  const salt=randomBytes(16).toString("hex");
  return salt+":"+(await derive(secret,salt)).toString("hex");
}
async function checkPassword(secret:string, encoded?: string) {
  const [salt,value]=(encoded || "00000000000000000000000000000000:").split(":");
  const actual=await derive(secret,salt);
  return !!value && timingSafeEqual(actual,Buffer.from(value,"hex"));
}

export type Account = {id:string; username:string};
export class CloudStore {
  readonly control:Pool;
  private readonly spaces = new Map<string,Pool>();
  constructor(readonly config:CloudConfig) {
    this.control = new Pool({connectionString:config.database,max:6,connectionTimeoutMillis:8000});
    this.control.on("error",()=>console.error("Cloud control connection closed"));
  }
  async close() {
    await Promise.all([this.control,...this.spaces.values()].map(pool=>pool.end()));
  }
  private async transaction<T>(work:(client:PoolClient)=>Promise<T>) {
    const client=await this.control.connect();
    try {
      await client.query("BEGIN");
      const result=await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {client.release();}
  }
  async initialize(batch?:string) {
    await this.transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(1145133382,2)");
      const check=await c.query("SELECT to_regclass('public.tasks') AS tasks,to_regclass('public.dayflow_schema_migrations') AS personal");
      if(check.rows[0].tasks || check.rows[0].personal) throw Error("拒绝接管个人数据库。");
      await c.query(`
        CREATE SCHEMA IF NOT EXISTS df_cloud;
        REVOKE ALL ON SCHEMA df_cloud FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS df_cloud.site (
          singleton boolean PRIMARY KEY CHECK(singleton),region text NOT NULL,origin text NOT NULL);
        CREATE TABLE IF NOT EXISTS df_cloud.accounts (
          id uuid PRIMARY KEY, username text UNIQUE NOT NULL, secret text NOT NULL, recovery text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now());
        CREATE TABLE IF NOT EXISTS df_cloud.invites (hash text PRIMARY KEY,expires timestamptz NOT NULL);
        ALTER TABLE df_cloud.invites ADD COLUMN IF NOT EXISTS used_at timestamptz;
        CREATE TABLE IF NOT EXISTS df_cloud.sessions (
          hash text PRIMARY KEY, account uuid NOT NULL REFERENCES df_cloud.accounts ON DELETE CASCADE,
          expires timestamptz NOT NULL);
        CREATE INDEX IF NOT EXISTS sessions_by_owner ON df_cloud.sessions(account);
      `);
      const {region,origin}=this.config;
      await c.query("INSERT INTO df_cloud.site VALUES(true,$1,$2) ON CONFLICT DO NOTHING",[region,origin]);
      const site=(await c.query("SELECT * FROM df_cloud.site")).rows[0];
      if(site.region!==region || site.origin!==origin)throw Error("数据库与区域或域名不匹配。");
      if(batch){
        const [version,area,siteOrigin,expiry,...codes]=batch.split("|");
        if(version!=="v1"||area!==region||siteOrigin!==origin||!/^\d{13}$/.test(expiry)||
          Number(expiry)>Date.now()+8*86400000||!codes.length||codes.length>10||
          !codes.every(value=>/^[a-f0-9]{64}$/.test(value)))
          throw Error("邀请摘要的区域、地址、有效期或格式不匹配。");
        await c.query(`INSERT INTO df_cloud.invites(hash,expires)
          SELECT digest,$2::timestamptz FROM unnest($1::text[]) AS digest
          WHERE $2::timestamptz>now() ON CONFLICT(hash) DO NOTHING`,[codes,new Date(Number(expiry))]);
      }
      await c.query("DELETE FROM df_cloud.invites WHERE expires<=now()");
      await c.query("DELETE FROM df_cloud.sessions WHERE expires<=now()");
    });
    // Preserve each account's migration journal when the business schema evolves.
    const existing=await this.control.query("SELECT id FROM df_cloud.accounts");
    for(const {id} of existing.rows)await this.transaction(async c=>{
      const name=schema(id);
      if(!(await c.query("SELECT to_regclass($1) AS journal",[name+".dayflow_schema_migrations"])).rows[0].journal)
        throw Error("账户空间缺失，停止启动。");
      await c.query("SET LOCAL search_path TO "+name);
      await installMigrations(c,migrations);
    });
  }
  async invite() {
    const code=token();
    await this.control.query("INSERT INTO df_cloud.invites(hash,expires) VALUES($1,now()+interval '7 days')",[hash(code)]);
    return code;
  }
  async register(username:string,password:string,invite:string) {
    const id=randomUUID(), name=schema(id), recovery=token();
    const secret=await encode(password);
    return this.transaction(async c=>{
      const used=await c.query("UPDATE df_cloud.invites SET used_at=now() WHERE hash=$1 AND used_at IS NULL AND expires>now()",[hash(invite)]);
      if(!used.rowCount)throw new CloudError(400,"邀请码无效、已使用或已过期。");
      const added=await c.query("INSERT INTO df_cloud.accounts(id,username,secret,recovery) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [id,username,secret,hash(recovery)]);
      if(!added.rowCount)throw new CloudError(409,"用户名不可用，请换一个。邀请码仍可使用。");
      await c.query("CREATE SCHEMA "+name);
      await c.query("REVOKE ALL ON SCHEMA "+name+" FROM PUBLIC");
      await c.query("SET LOCAL search_path TO "+name);
      await installMigrations(c,migrations);
      return recovery;
    });
  }
  async login(username:string,password:string,remember:boolean,previous:string) {
    const account=(await this.control.query("SELECT id,secret FROM df_cloud.accounts WHERE username=$1",[username])).rows[0];
    if(!await checkPassword(password,account?.secret))throw new CloudError(401,"账号或密码错误。");
    const value=token(), ttl=remember?30*86400000:12*3600000;
    await this.transaction(async c=>{
      const active=await c.query("SELECT id FROM df_cloud.accounts WHERE id=$1 AND secret=$2 FOR UPDATE",[account.id,account.secret]);
      if(!active.rowCount)throw expired();
      await c.query("DELETE FROM df_cloud.sessions WHERE hash=$1 OR expires<=now()",[hash(previous)]);
      await c.query("INSERT INTO df_cloud.sessions VALUES($1,$2,now()+$3 * interval '1 millisecond')",
        [hash(value),account.id,ttl]);
    });
    return {value,ttl};
  }
  async session(value:string):Promise<Account|undefined> {
    if(!/^[a-f0-9]{64}$/.test(value))return;
    return (await this.control.query<Account>(`SELECT id,username FROM df_cloud.accounts a
      JOIN df_cloud.sessions s ON a.id=s.account WHERE s.hash=$1 AND s.expires>now()`,[hash(value)])).rows[0];
  }
  async logout(value:string) {
    await this.control.query("DELETE FROM df_cloud.sessions WHERE hash=$1",[hash(value)]);
  }
  async replace(username:string, password:string, proof:{current:string;session:string}|{code:string}) {
    const account=(await this.control.query("SELECT id,secret,recovery FROM df_cloud.accounts WHERE username=$1",[username])).rows[0];
    const valid="code" in proof ? account?.recovery===hash(proof.code) : await checkPassword(proof.current,account?.secret);
    if(!valid)throw new CloudError(400,"code" in proof?"账号或恢复码无效。":"当前密码不正确。");
    const recovery=token(), secret=await encode(password);
    return this.transaction(async c=>{
      const result=await c.query(`UPDATE df_cloud.accounts SET secret=$1,recovery=$2
        WHERE id=$3 AND secret=$4 AND recovery=$5 RETURNING id`,
        [secret,hash(recovery),account.id,account.secret,account.recovery]);
      if(!result.rowCount)throw expired();
      if("session" in proof && !(await c.query(
        "SELECT 1 FROM df_cloud.sessions WHERE account=$1 AND hash=$2 AND expires>now() FOR UPDATE",
        [account.id,hash(proof.session)])).rowCount)throw expired();
      await c.query("DELETE FROM df_cloud.sessions WHERE account=$1",[account.id]);
      return recovery;
    });
  }
  // An authenticated account gets a pool with one immutable search_path. No public fallback.
  workspace(id:string) {
    const name=schema(id);
    const cached=this.spaces.get(name);
    if(cached)return cached;
    // A matched route may finish before querying (for example a validation failure).
    // Empty pools then have no connection removal event to retire them.
    if(this.spaces.size>=30){
      for(const [key,entry] of this.spaces){
        if(!entry.totalCount && !entry.waitingCount)this.spaces.delete(key);
      }
    }
    if(this.spaces.size>=30)throw new CloudError(503,"当前使用人数较多，请稍后重试。");
    const url=new URL(this.config.database);
    url.searchParams.set("options","-c search_path="+name);
    const pool=new Pool({connectionString:url.href,max:2,idleTimeoutMillis:10000,connectionTimeoutMillis:8000});
    pool.on("error",()=>console.error("Cloud workspace connection closed"));
    pool.on("remove",()=>{
      if(!pool.totalCount && !pool.waitingCount && this.spaces.get(name)===pool)this.spaces.delete(name);
    });
    this.spaces.set(name,pool);
    return pool;
  }
}
