import { get } from "node:https";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { privateConfig } from "./private-access.js";

export function modelConfigured(env:NodeJS.ProcessEnv){
  return Boolean(env.AI_API_KEY?.trim() && env.AI_MODEL?.trim());
}

export function modelReadiness(env:NodeJS.ProcessEnv){
  return modelConfigured(env)
    ? "未测 · 已填写模型与密钥，未调用真实服务"
    : "未测 · 模型或密钥未配置，仍可使用本地示例";
}

// Connect directly to a local interface, keeping the configured hostname for
// certificate validation. Never follow redirects, forward credentials or call AI.
export async function inspectPrivateService(env:NodeJS.ProcessEnv,ca?:Buffer){
  if(![env.DAYFLOW_PRIVATE_IP,env.DAYFLOW_PRIVATE_ORIGIN,env.DAYFLOW_TLS_CERT,env.DAYFLOW_TLS_KEY].every(Boolean))
    return "missing";
  let config:ReturnType<typeof privateConfig>;
  try{config=privateConfig(env);}
  catch{throw Object.assign(Error("私网地址或证书配置异常"),{code:"TLS_CONFIG"});}
  if(!config.host.startsWith("127.")&&!Object.values(networkInterfaces()).flat().some(item=>item?.address===config.host))
    throw Object.assign(Error("指定的私网地址未连接到本机"),{code:"ADDRESS_INACTIVE"});
  const name=new URL(config.origin).hostname;
  const read=(path:string)=>new Promise<{status:number;body:string}>((resolve,reject)=>{
    const req=get({
      hostname:config.host, port:config.port, path, ca, agent:false,
      servername:isIP(name)?"":name, headers:{host:config.authority},
      rejectUnauthorized:true, signal:AbortSignal.timeout(4500)
    },res=>{
      let body="";
      res.setEncoding("utf8");
      res.on("error",reject);
      res.on("data",chunk=>{
        if(body.length+chunk.length>2048){res.destroy(Error("响应过长"));return;}
        body+=chunk;
      });
      res.on("end",()=>resolve({status:res.statusCode||0,body}));
    });
    req.on("error",reject);
  });
  const session=await read("/api/auth/session");
  const data=JSON.parse(session.body);
  if(session.status!==200||data.mode!=="private"||data.authenticated!==false)
    throw Error("私网登录状态异常");
  for(const path of ["/api/tasks","/api/reminders?summary=1"]){
    if((await read(path)).status!==401)throw Error("接口登录保护异常");
  }
  return "local";
}

export async function checkPrivateService(env:NodeJS.ProcessEnv,ca?:Buffer){
  return await inspectPrivateService(env,ca)==="local"
    ? "电脑端通过 · 已校验证书和登录保护，手机私网连通性未测"
    : "未测 · 私网配置尚未齐备，USB 验收不受影响";
}
