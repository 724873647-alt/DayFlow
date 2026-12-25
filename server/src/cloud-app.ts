import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { CloudError, CloudStore, expired } from "./cloud-store.js";
import { requireWorkspace, workspaceScope } from "./workspace-pool.js";
import { router } from "./routes.js";

const username=z.string().max(80).transform(s=>s.trim().normalize("NFKC").toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9_\p{Script=Han}]{3,32}$/u));
const password=z.string().min(12).max(128).refine(v=>v.trim().length>=12);
const code=z.string().trim().regex(/^[0-9a-f]{64}$/);
const base=z.object({username,password});
const cookie="__Host-dayflow";
const flags={httpOnly:true,secure:true,sameSite:"strict" as const,path:"/"};
const credential=(req:Request)=>req.headers.cookie?.split(";").map(s=>s.trim())
  .find(s=>s.startsWith(cookie+"="))?.slice(cookie.length+1) || "";
const handler=(fn:(req:Request,res:Response,next:NextFunction)=>Promise<void>):express.RequestHandler=>
  (req,res,next)=>{fn(req,res,next).catch(next);};

export function cloudApp(store:CloudStore,dist:string) {
  requireWorkspace();
  const app=express();
  const {origin,region}=store.config;
  const host=new URL(origin).host;
  app.disable("x-powered-by");
  // Only the TLS terminator may reach the cloud process. It overwrites forwarded headers.
  app.set("trust proxy",1);
  app.use((req,res,next)=>{
    res.set({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY",
      "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
    // The hosting platform can probe the service over the internal network.
    // Only the liveness endpoint accepts a plain GET. The exact host is still required.
    const probe=req.method==="GET" && req.path==="/healthz";
    if((!req.secure && !probe) || req.get("host")!==host || (!["GET","HEAD"].includes(req.method) &&
      (req.get("origin")!==origin || (req.method!=="DELETE"&&!req.is("application/json"))))){
      res.status(403).json({error:"请求来源无效。"});return;
    }
    next();
  });
  app.use(express.json({limit:"1mb"}));
  const attempts=new Map<string,number>();
  let windowStart=Date.now();
  app.use("/api/auth",(req,res,next)=>{
    if(req.method!=="POST"||req.path==="/logout"){next();return;}
    if(Date.now()-windowStart>60000){windowStart=Date.now();attempts.clear();}
    const ip=req.ip||"local";
    const count=attempts.get(ip)||0;
    if(count>=25 || (!count && attempts.size>=4096)){
      res.set("Retry-After","60").status(429).json({error:"请求较多，请一分钟后重试。"});return;
    }
    attempts.set(ip,count+1);next();
  });
  app.get("/healthz",handler(async(_req,res)=>{
    await store.control.query("SELECT 1 FROM df_cloud.site");
    res.send("ok");
  }));
  app.get("/api/auth/session",handler(async(req,res)=>{
    const account=await store.session(credential(req));
    res.json({authenticated:!!account,mode:"cloud",region,account});
  }));
  app.post("/api/auth/register",handler(async(req,res)=>{
    const data=base.extend({invite:code}).strict().parse(req.body);
    const recovery=await store.register(data.username,data.password,data.invite);
    res.status(201).json({recovery});
  }));
  app.post("/api/auth/login",handler(async(req,res)=>{
    const data=base.extend({remember:z.boolean().default(false)}).strict().parse(req.body);
    const session=await store.login(data.username,data.password,data.remember,credential(req));
    res.cookie(cookie,session.value,{...flags,...data.remember?{maxAge:session.ttl}:{}});
    res.json({authenticated:true});
  }));
  app.post("/api/auth/reset",handler(async(req,res)=>{
    const data=base.extend({recovery:code}).strict().parse(req.body);
    res.json({recovery:await store.replace(data.username,data.password,{code:data.recovery})});
  }));
  app.use("/api",handler(async(req,res,next)=>{
    const value=credential(req);
    const account=await store.session(value);
    if(!account)throw expired();
    // Never use the tab's header to select a workspace. Reject stale tabs after a cookie change.
    if(req.get("X-DayFlow-Account")!==account.id)throw new CloudError(409,"账号已切换，请刷新页面。");
    res.locals.account=account;
    next();
  }));
  app.post("/api/auth/logout",handler(async(req,res)=>{
    await store.logout(credential(req));
    res.clearCookie(cookie,flags).json({ok:true});
  }));
  app.post("/api/auth/change",handler(async(req,res)=>{
    const data=z.object({current:password,password}).strict().parse(req.body);
    const recovery=await store.replace(res.locals.account.username,data.password,{current:data.current,session:credential(req)});
    res.clearCookie(cookie,flags).json({recovery});
  }));
  app.use("/api/ai",(_req,res)=>{res.status(503).json({error:"内测暂未开放 AI 服务。"});});
  app.use("/api",(req,res,next)=>workspaceScope.run(store.workspace(res.locals.account.id),()=>router(req,res,next)));
  app.use("/api",(_req,res)=>{res.sendStatus(404);});
  app.use(express.static(dist));
  app.get("*",(_req,res)=>{res.sendFile("index.html",{root:dist});});
  app.use(((error,req,res,_next)=>{
    if(error instanceof CloudError){res.status(error.status).json({error:error.message});return;}
    if(error instanceof z.ZodError || error?.type==="entity.parse.failed"||error?.type==="entity.too.large"){
      res.status(400).json({error:req.path.startsWith("/api/auth/")?"请检查用户名、密码长度和代码格式。":"输入格式无效。"});return;
    }
    console.error("Cloud request failed",error?.code||"unknown");
    res.status(500).json({error:"服务暂时不可用，请稍后重试。"});
  }) as express.ErrorRequestHandler);
  return app;
}
