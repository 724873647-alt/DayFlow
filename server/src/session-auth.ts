import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request } from "express";

export function installSessionAuth(app:Express,user:string,password:string,origin:string){
 const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
 const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
 const sessions=new Map<string,number>();
 const name="__Host-dayflow";
 const options={httpOnly:true,secure:true,sameSite:"strict" as const,path:"/"};
 const token=(req:Request)=> (req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(name+"="))?.slice(name.length+1)||"";
 const authenticated=(req:Request)=>{const key=digest(token(req)),expiry=sessions.get(key);if(!expiry)return false;if(expiry<=Date.now()){sessions.delete(key);return false;}return true;};
 let failures=0,windowStart=Date.now();
 app.use((req,res,next)=>{
  res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"});
  if(!["GET","HEAD","OPTIONS"].includes(req.method)&&(req.get("origin")!==origin||(req.method!=="DELETE"&&!req.is("application/json")))){res.status(403).json({error:"Invalid request origin or content type"});return;}
  next();
 });
 app.get("/healthz",(_req,res)=>{res.status(200).send("ok");});
 app.get("/api/auth/session",(req,res)=>{res.json({authenticated:authenticated(req)});});
 app.post("/api/auth/login",(req,res)=>{
  const now=Date.now();if(now-windowStart>=60000){windowStart=now;failures=0;}
  if(failures>=30){res.set("Retry-After","60");res.status(429).json({error:"尝试次数过多，请一分钟后重试"});return;}
  const {username,password:secret,remember}=req.body||{};
  if(typeof username!=="string"||typeof secret!=="string"||username.length>512||secret.length>1024||!equal(username,user)||!equal(secret,password)){failures++;res.status(401).json({error:"账号或密码错误"});return;}
  for(const [key,expiry] of sessions)if(expiry<=now)sessions.delete(key);
  sessions.delete(digest(token(req)));
  if(sessions.size>=1000){res.status(503).json({error:"会话数量已达上限，请稍后重试"});return;}
  const value=randomBytes(32).toString("hex"),ttl=remember===true?30*86400000:12*3600000;
  sessions.set(digest(value),now+ttl);
  res.cookie(name,value,{...options,...(remember===true?{maxAge:ttl}:{})});res.json({authenticated:true});
 });
 app.post("/api/auth/logout",(req,res)=>{sessions.delete(digest(token(req)));res.clearCookie(name,options);res.json({authenticated:false});});
 app.use("/api",(req,res,next)=>{if(!authenticated(req)){res.status(401).json({error:"请先登录"});return;}next();});
}
