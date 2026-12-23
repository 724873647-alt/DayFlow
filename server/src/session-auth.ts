import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { SessionStore } from "./session-store.js";
import type { Express, Request } from "express";

export function installSessionAuth(app:Express,user:string,password:string,origin:string,store:SessionStore,version:string){
 const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
 const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
 const name="__Host-dayflow";
 const options={httpOnly:true,secure:true,sameSite:"strict" as const,path:"/"};
 const token=(req:Request)=> (req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(name+"="))?.slice(name.length+1)||"";
 const authenticated=async(req:Request)=>{const value=token(req);return /^[a-f0-9]{64}$/.test(value)&&await store.valid(digest(value),version);};
 const attempts=new Map<string,number>();
 let windowStart=Date.now();
 app.use((req,res,next)=>{
  res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"});
  if(!["GET","HEAD","OPTIONS"].includes(req.method)&&(req.get("origin")!==origin||(req.method!=="DELETE"&&!req.is("application/json")))){res.status(403).json({error:"Invalid request origin or content type"});return;}
  next();
 });
 app.get("/healthz",(_req,res)=>{res.status(200).send("ok");});
 app.get("/api/auth/session",async(req,res,next)=>{try{res.json({authenticated:await authenticated(req),mode:app.locals.dayflowMode});}catch(e){next(e);}});
 app.post("/api/auth/login",async(req,res,next)=>{
  const now=Date.now();if(now-windowStart>=60000){windowStart=now;attempts.clear();}
  const source=req.ip||req.socket.remoteAddress||"unknown";
  const failures=attempts.get(source)||0;
  if(failures>=10){res.set("Retry-After","60");res.status(429).json({error:"尝试次数过多，请一分钟后重试"});return;}
  const {username,password:secret,remember}=req.body||{};
  if(typeof username!=="string"||typeof secret!=="string"||username.length>512||secret.length>1024||!equal(username,user)||!equal(secret,password)){if(attempts.size>=4096&&!attempts.has(source)){res.set("Retry-After","60");res.status(429).json({error:"请求过多，请稍后重试"});return;}attempts.set(source,failures+1);res.status(401).json({error:"账号或密码错误"});return;}
  const value=randomBytes(32).toString("hex"),ttl=remember===true?30*86400000:12*3600000;
  try{await store.create(digest(value),version,new Date(now+ttl),digest(token(req)));}catch(e){next(e);return;}
  res.cookie(name,value,{...options,...(remember===true?{maxAge:ttl}:{})});res.json({authenticated:true});
 });
 app.post("/api/auth/logout",async(req,res,next)=>{try{await store.revoke(digest(token(req)));res.clearCookie(name,options);res.json({authenticated:false});}catch(e){next(e);}});
 app.use("/api",async(req,res,next)=>{try{if(!await authenticated(req)){res.status(401).json({error:"请先登录"});return;}next();}catch(e){next(e);}});
}
