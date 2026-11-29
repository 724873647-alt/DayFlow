import "dotenv/config";
import express from "express";
import cors from "cors";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { router } from "./routes.js";
const app=express();
const production=process.env.NODE_ENV==="production";
const user=process.env.DAYFLOW_USER||"";
const password=process.env.DAYFLOW_PASSWORD||"";
const origin=process.env.WEB_ORIGIN||(process.env.RENDER_EXTERNAL_URL||"http://localhost:5173");
const dist=resolve("dist");
if(production&&(!process.env.DATABASE_URL||!user||user.includes(":")||password.length<20||!/^https:\/\/[^/]+$/.test(origin)||!existsSync(resolve(dist,"index.html"))))throw Error("Production requires DAYFLOW_USER, DAYFLOW_PASSWORD (20+ characters), HTTPS WEB_ORIGIN and built frontend");
app.disable("x-powered-by");
if(production){
 const hash=(s:string)=>createHash("sha256").update(s).digest();
 const expected=hash(user+":"+password);
 let failures=0,windowStart=Date.now();
 app.use((req,res,next)=>{
  res.set("Cache-Control","no-store");
  res.set("X-Content-Type-Options","nosniff");
  res.set("X-Frame-Options","DENY");
  res.set("Referrer-Policy","no-referrer");
  if(req.path==="/healthz"&&req.method==="GET"){res.status(200).send("ok");return;}
  const auth=req.get("authorization")||"";
  if(!auth.startsWith("Basic ")||!timingSafeEqual(hash(Buffer.from(auth.slice(6),"base64").toString("utf8")),expected)){if(Date.now()-windowStart>=60000){windowStart=Date.now();failures=0;} if(++failures>30){res.set("Retry-After","60");res.status(429).send("Too many authentication attempts");return;} res.set("WWW-Authenticate",'Basic realm="DayFlow", charset="UTF-8"');res.status(401).send("Authentication required");return;}
  if(!["GET","HEAD","OPTIONS"].includes(req.method)&&(req.get("origin")!==origin||(req.method!=="DELETE"&&!req.is("application/json")))){res.status(403).json({error:"Invalid request origin or content type"});return;}
  next();
 });
}else app.use(cors({origin}));
app.use(express.json({limit:"1mb"}));
app.use("/api",router);
app.use("/api",(_req,res)=>{res.status(404).json({error:"Not found"});});
if(production){app.use(express.static(dist));app.get("*",(_req,res)=>{res.sendFile(resolve(dist,"index.html"));});}
app.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{if(err&&typeof err==="object"&&"issues" in err){res.status(400).json({error:"Invalid request"});return;}console.error("Unhandled API error");res.status(500).json({error:"Internal server error"});});
const port=Number(process.env.PORT||3001);app.listen(port,production?"0.0.0.0":"127.0.0.1",()=>console.log("DayFlow listening on :"+port));
