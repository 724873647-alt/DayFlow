import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ZodError } from "zod";
const mocks=vi.hoisted(()=>({query:vi.fn(),connect:vi.fn(),clientQuery:vi.fn(),release:vi.fn()}));
vi.mock("./db.js",()=>({pool:{query:mocks.query,connect:mocks.connect}}));
import { router } from "./routes.js";
const realFetch=globalThis.fetch;
const provider=vi.fn();
let server:Server;
let base:string;
const draft={title:"练习英语",dueDate:"2026-12-01",priority:"high",category:"学习",estimatedMinutes:45};
const input={message:"练习英语",today:"2026-11-29"};
const task=(i:number)=>({...draft,id:"00000000-0000-4000-8000-"+String(i).padStart(12,"0"),completed:false});
function reply(value:unknown){provider.mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})});}
async function post(path:string,body:unknown){const r=await realFetch(base+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
beforeEach(async()=>{
 vi.resetAllMocks();
 vi.stubEnv("AI_API_KEY","test-only");vi.stubEnv("AI_MODEL","mock-model");vi.stubEnv("AI_BASE_URL","https://example.invalid/v1");
 vi.stubGlobal("fetch",provider);
 mocks.connect.mockResolvedValue({query:mocks.clientQuery,release:mocks.release});
 mocks.clientQuery.mockResolvedValue({rows:[]});mocks.query.mockResolvedValue({rows:[]});
 const app=express();app.use(express.json());app.use("/api",router);
 app.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{res.status(err instanceof ZodError?400:500).json({error:"test error"});});
 await new Promise<void>((resolve,reject)=>{server=app.listen(0,"127.0.0.1",(error?:Error)=>{if(error)reject(error);else resolve();});});
 base="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api";
});
afterEach(async()=>{try{if(server)await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}finally{vi.unstubAllGlobals();vi.unstubAllEnvs();}});
describe("AI drafts",()=>{
 it("parses a single task without database writes",async()=>{reply(draft);expect(await post("/ai/task-draft",input)).toEqual({status:200,body:{draft}});expect(provider).toHaveBeenCalledTimes(1);expect(mocks.query).not.toHaveBeenCalled();expect(mocks.connect).not.toHaveBeenCalled();});
 it.each(["low","medium","high"])("accepts priority %s",async priority=>{reply({...draft,priority});expect((await post("/ai/task-draft",input)).status).toBe(200);});
 it.each([null,1,10080,undefined])("accepts duration %s",async estimatedMinutes=>{reply({...draft,estimatedMinutes});expect((await post("/ai/task-draft",input)).status).toBe(200);});
 it.each([-1,0,1.5,10081,"45"])("rejects duration %s",async estimatedMinutes=>{reply({...draft,estimatedMinutes});expect((await post("/ai/task-draft",input)).status).toBe(422);});
 it.each(["2026-02-30","2026-13-01","tomorrow"])("rejects date %s",async dueDate=>{reply({...draft,dueDate});expect((await post("/ai/task-draft",input)).status).toBe(422);});
 it("accepts null date",async()=>{reply({...draft,dueDate:null});expect((await post("/ai/task-draft",input)).status).toBe(200);});
 it.each([{priority:"urgent"},{title:" "},{category:" "}])("rejects invalid fields %j",async patch=>{reply({...draft,...patch});expect((await post("/ai/task-draft",input)).status).toBe(422);});
 it("rejects empty input without calling provider",async()=>{expect((await post("/ai/task-draft",{...input,message:" "})).status).toBe(400);expect(provider).not.toHaveBeenCalled();});
 it("rejects malformed JSON",async()=>{provider.mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:"not JSON"}}]})});expect((await post("/ai/task-draft",input)).status).toBe(502);});
 it("rejects missing configuration",async()=>{vi.stubEnv("AI_API_KEY","");expect((await post("/ai/task-draft",input)).status).toBe(503);expect(provider).not.toHaveBeenCalled();});
 it("handles provider quota error",async()=>{provider.mockResolvedValue({ok:false,status:429});expect((await post("/ai/task-draft",input)).status).toBe(502);});
 it("handles simulated timeout",async()=>{provider.mockRejectedValue(new DOMException("timeout","TimeoutError"));expect((await post("/ai/task-draft",input)).status).toBe(502);});
 it("handles network failure",async()=>{provider.mockRejectedValue(new Error("offline"));expect((await post("/ai/task-breakdown",input)).status).toBe(502);});
 it("parses multiple tasks without writes",async()=>{reply([draft,{...draft,title:"复盘"}]);const r=await post("/ai/task-breakdown",input);expect(r.status).toBe(200);expect(r.body.drafts).toHaveLength(2);expect(mocks.connect).not.toHaveBeenCalled();expect(mocks.query).not.toHaveBeenCalled();});
 it.each([0,11])("rejects breakdown count %s",async count=>{reply(Array.from({length:count},()=>draft));expect((await post("/ai/task-breakdown",input)).status).toBe(422);});
 it("rejects a batch with an invalid draft",async()=>{reply([draft,{...draft,estimatedMinutes:-1}]);expect((await post("/ai/task-breakdown",input)).status).toBe(422);});
});
describe("task persistence with mocked database",()=>{
 it("commits valid batch and passes durations",async()=>{expect((await post("/tasks/batch",{tasks:[task(1),{...task(2),estimatedMinutes:null}]})).status).toBe(201);expect(mocks.clientQuery.mock.calls.map(c=>c[0].split(" ")[0])).toEqual(["BEGIN","INSERT","SELECT","INSERT","SELECT","COMMIT"]);expect(mocks.clientQuery.mock.calls[1][1][7]).toBe(45);expect(mocks.clientQuery.mock.calls[3][1][7]).toBeNull();expect(mocks.release).toHaveBeenCalledTimes(1);});
 it("rolls back when second insert fails",async()=>{mocks.clientQuery.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({rows:[task(1)]}).mockRejectedValueOnce(new Error("insert failed"));expect((await post("/tasks/batch",{tasks:[task(1),task(2)]})).status).toBe(500);expect(mocks.clientQuery.mock.calls.map(c=>c[0].split(" ")[0])).toEqual(["BEGIN","INSERT","SELECT","INSERT","ROLLBACK"]);expect(mocks.release).toHaveBeenCalledTimes(1);});
 it("rejects invalid batch before connecting",async()=>{expect((await post("/tasks/batch",{tasks:[task(1),{...task(2),estimatedMinutes:0}]})).status).toBe(400);expect(mocks.connect).not.toHaveBeenCalled();});
 it("accepts legacy task without duration",async()=>{const {estimatedMinutes,...old}=task(1);expect((await post("/tasks",old)).status).toBe(201);expect(mocks.clientQuery.mock.calls[1][1][7]).toBeNull();});
});
