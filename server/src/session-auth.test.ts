import express from "express";
import { describe,it,expect,beforeAll,afterAll } from "vitest";
import type { Server } from "node:http";
import type { SessionStore } from "./session-store.js";
import { installSessionAuth } from "./session-auth.js";
describe("production session authentication",()=>{
 const origin="https://dayflow.example",password="test-password-only-123456789";
 let server:Server,base:string,cookie:string;
 const rows=new Map<string,{version:string,expiry:Date}>();
 const store:SessionStore={async valid(hash,version){const row=rows.get(hash);return !!row&&row.version===version&&row.expiry.getTime()>Date.now();},async create(hash,version,expiry,previous){rows.delete(previous);rows.set(hash,{version,expiry});},async revoke(hash){rows.delete(hash);}};
 beforeAll(async()=>{const app=express();app.use(express.json());installSessionAuth(app,"tester",password,origin,store,"test-generation");app.get("/api/tasks",(_req,res)=>{res.json({tasks:[]});});await new Promise<void>(resolve=>{server=app.listen(0,"127.0.0.1",()=>resolve());});const addr=server.address();if(!addr||typeof addr==="string")throw Error("No port");base="http://127.0.0.1:"+addr.port;});
 afterAll(async()=>{await new Promise<void>(resolve=>server.close(()=>resolve()));});
 const post=(path:string,body:object,site=origin,session="")=>fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",Origin:site,Cookie:session},body:JSON.stringify(body)});
 it("only allows the USB cookie on the dedicated acceptance origin",()=>{
  for(const [site,version] of [[origin,"acceptance"],["http://127.0.0.1:5189","acceptance"],
   ["http://127.0.0.1:5188","production"],["http://192.168.1.1:5188","acceptance"]]){
    expect(()=>installSessionAuth(express(),"tester",password,site,store,version,"usb-preview")).toThrow("fixed acceptance origin");
  }
 });
 it("keeps health public",async()=>{expect((await fetch(base+"/healthz")).status).toBe(200);});
 it("blocks anonymous API without Basic challenge",async()=>{const r=await fetch(base+"/api/tasks");expect(r.status).toBe(401);expect(r.headers.get("www-authenticate")).toBeNull();});
 it("rejects incorrect password",async()=>{expect((await post("/api/auth/login",{username:"tester",password:"wrong"})).status).toBe(401);});
 it("rejects cross-origin login",async()=>{expect((await post("/api/auth/login",{username:"tester",password},"https://other.example")).status).toBe(403);});
 it("issues secure remembered session and authorizes API",async()=>{const r=await post("/api/auth/login",{username:"tester",password,remember:true});expect(r.status).toBe(200);const h=r.headers.get("set-cookie")||"";expect(h).toMatch(/^__Host-dayflow=/);expect(h).toContain("HttpOnly");expect(h).toContain("Secure");expect(h).toContain("SameSite=Strict");expect(h).toContain("Max-Age=2592000");cookie=h.split(";")[0];expect((await fetch(base+"/api/tasks",{headers:{Cookie:cookie}})).status).toBe(200);});
 it("revokes session on logout",async()=>{expect((await post("/api/auth/logout",{},origin,cookie)).status).toBe(200);expect((await fetch(base+"/api/tasks",{headers:{Cookie:cookie}})).status).toBe(401);});
 it("rejects forged session",async()=>{expect((await fetch(base+"/api/tasks",{headers:{Cookie:"__Host-dayflow=forged"}})).status).toBe(401);});
 it("does not persist cookie without remember",async()=>{const r=await post("/api/auth/login",{username:"tester",password,remember:false});expect(r.status).toBe(200);expect(r.headers.get("set-cookie")).not.toContain("Max-Age");});
 it("rejects expired sessions",async()=>{const r=await post("/api/auth/login",{username:"tester",password});const old=(r.headers.get("set-cookie")||"").split(";")[0];for(const row of rows.values())row.expiry=new Date(0);expect((await fetch(base+"/api/tasks",{headers:{Cookie:old}})).status).toBe(401);});
 it("logout leaves another device authenticated",async()=>{const a=await post("/api/auth/login",{username:"tester",password});const b=await post("/api/auth/login",{username:"tester",password});const ca=(a.headers.get("set-cookie")||"").split(";")[0],cb=(b.headers.get("set-cookie")||"").split(";")[0];await post("/api/auth/logout",{},origin,ca);expect((await fetch(base+"/api/tasks",{headers:{Cookie:ca}})).status).toBe(401);expect((await fetch(base+"/api/tasks",{headers:{Cookie:cb}})).status).toBe(200);});
 it("limits repeated failures and ignores spoofed forwarding headers on direct connections",async()=>{for(let i=0;i<9;i++)expect((await post("/api/auth/login",{username:"tester",password:"wrong"})).status).toBe(401);const r=await fetch(base+"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json",Origin:origin,"X-Forwarded-For":"192.0.2.5"},body:JSON.stringify({username:"tester",password})});expect(r.status).toBe(429);});
});
