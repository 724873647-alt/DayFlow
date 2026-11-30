import { randomBytes } from "node:crypto";
import type { Pool } from "pg";
export interface SessionStore {
 valid(hash:string,version:string):Promise<boolean>;
 create(hash:string,version:string,expiry:Date,previous:string):Promise<void>;
 revoke(hash:string):Promise<void>;
}
export async function activateCredentials(pool:Pool,fingerprint:string):Promise<string>{
 const client=await pool.connect();
 try{await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(74021931)");
 const r=await client.query("SELECT fingerprint,generation FROM auth_credential_state WHERE id=1");
 let generation:string;
 if(r.rows[0]?.fingerprint===fingerprint){generation=r.rows[0].generation;}
 else{generation=randomBytes(32).toString("hex");await client.query("DELETE FROM auth_sessions");await client.query("INSERT INTO auth_credential_state(id,fingerprint,generation) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,generation=EXCLUDED.generation",[fingerprint,generation]);}
 await client.query("COMMIT");return generation;
 }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}
export function postgresSessionStore(pool:Pool):SessionStore {
 return {
  async valid(hash,version){const r=await pool.query("SELECT 1 FROM auth_sessions WHERE token_hash=$1 AND credential_version=$2 AND expires_at>now() AND credential_version=(SELECT generation FROM auth_credential_state WHERE id=1)",[hash,version]);return (r.rowCount??0)>0;},
  async create(hash,version,expiry,previous){
   const client=await pool.connect();
   try{await client.query("BEGIN");await client.query("SELECT pg_advisory_xact_lock(74021931)");const active=await client.query("SELECT generation FROM auth_credential_state WHERE id=1");if(active.rows[0]?.generation!==version)throw Error("Credentials changed; restart required");await client.query("DELETE FROM auth_sessions WHERE expires_at<=now() OR credential_version<>$1 OR token_hash=$2",[version,previous]);const r=await client.query("SELECT count(*)::int AS count FROM auth_sessions");if(r.rows[0].count>=1000)throw Error("Session capacity reached");await client.query("INSERT INTO auth_sessions(token_hash,credential_version,expires_at) VALUES($1,$2,$3)",[hash,version,expiry]);await client.query("COMMIT");}catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
  },
  async revoke(hash){await pool.query("DELETE FROM auth_sessions WHERE token_hash=$1",[hash]);}
 };
}
