import { describe,it,expect } from "vitest";
import type { Pool } from "pg";
import { activateCredentials,postgresSessionStore } from "./session-store.js";
describe("credential generation",()=>{
 it("preserves generation on restart and permanently revokes sessions on observed A-B-A changes",async()=>{
  let state:{fingerprint:string,generation:string}|undefined;
  const sessions=new Set<string>();
  const client={async query(sql:string,args:string[]=[]){
   if(sql.startsWith("SELECT fingerprint"))return {rows:state?[state]:[]};
   if(sql==="DELETE FROM auth_sessions"){sessions.clear();return {rows:[]};}
   if(sql.startsWith("INSERT INTO auth_credential_state"))state={fingerprint:args[0],generation:args[1]};
   return {rows:[]};
  },release(){}};
  const pool={async connect(){return client;}} as unknown as Pool;
  const a=await activateCredentials(pool,"A");sessions.add("old");
  expect(await activateCredentials(pool,"A")).toBe(a);expect(sessions.has("old")).toBe(true);
  const b=await activateCredentials(pool,"B");expect(b).not.toBe(a);expect(sessions.size).toBe(0);
  sessions.add("new");const a2=await activateCredentials(pool,"A");expect(a2).not.toBe(a);expect(a2).not.toBe(b);expect(sessions.size).toBe(0);
 });
 it("rejects session creation by a stale server generation",async()=>{
  const statements:string[]=[];
  const client={async query(sql:string){statements.push(sql);return {rows:sql.startsWith("SELECT generation")?[{generation:"current"}]:[]};},release(){}};
  const pool={async connect(){return client;}} as unknown as Pool;
  await expect(postgresSessionStore(pool).create("hash","old",new Date(),"previous")).rejects.toThrow("Credentials changed");
  expect(statements).toContain("ROLLBACK");expect(statements.some(s=>s.startsWith("INSERT INTO auth_sessions"))).toBe(false);
 });
});
