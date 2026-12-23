import { createServer } from "node:https";
import { privateConfig,onlyPrivate } from "./private-access.js";
import { scryptSync } from "node:crypto";
import "dotenv/config";
import express from "express";
import cors from "cors";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { installSessionAuth } from "./session-auth.js";
import { pool } from "./db.js";
import { postgresSessionStore, activateCredentials } from "./session-store.js";
import { router } from "./routes.js";
const app=express();
const access=process.argv.includes("--private")?privateConfig(process.env):null;
const production=!!access||process.env.NODE_ENV==="production";
const user=process.env.DAYFLOW_USER||"";
const password=process.env.DAYFLOW_PASSWORD||"";
const origin=access?.origin||process.env.WEB_ORIGIN||(process.env.RENDER_EXTERNAL_URL||"http://localhost:5173");
const dist=resolve("dist");
if(production&&(!process.env.DATABASE_URL||!user||user.includes(":")||password.length<20||!/^https:\/\/[^/]+$/.test(origin)||!existsSync(resolve(dist,"index.html"))))throw Error("Production requires DAYFLOW_USER, DAYFLOW_PASSWORD (20+ characters), HTTPS WEB_ORIGIN and built frontend");
app.disable("x-powered-by");
if(access){
 app.locals.dayflowMode="private";
 app.use(onlyPrivate(access.authority));
 const state=await pool.query("SELECT max(version) AS version FROM dayflow_schema_migrations");
 if(state.rows[0].version!==13)throw Error("私网服务需要 V13，请先备份并升级。");
}
app.use(express.json({limit:"1mb"}));
if(production){
 if(!access&&process.env.RENDER==="true")app.set("trust proxy",1);
 const fingerprint=scryptSync(JSON.stringify([user,password]),"dayflow-credential-state-v1",32).toString("hex");
 const generation=await activateCredentials(pool,fingerprint);
 installSessionAuth(app,user,password,origin,postgresSessionStore(pool),generation);
}
else app.use(cors({origin}));
app.use("/api",router);
app.use("/api",(_req,res)=>{res.status(404).json({error:"Not found"});});
if(production){app.use(express.static(dist));app.get("*",(_req,res)=>{res.sendFile(resolve(dist,"index.html"));});}
app.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{if(err&&typeof err==="object"&&"issues" in err){res.status(400).json({error:"Invalid request"});return;}console.error("Unhandled API error");res.status(500).json({error:"Internal server error"});});
if(access){
 createServer(access.tls,app).listen(access.port,access.host,()=>console.log("DayFlow 私网访问 "+access.origin));
}else{
 const port=Number(process.env.PORT||3001);
 app.listen(port,production?"0.0.0.0":"127.0.0.1",()=>console.log("DayFlow listening on :"+port));
}
