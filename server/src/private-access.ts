import { isIPv4 } from "node:net";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";
import type { RequestHandler } from "express";

export function privateAddress(host:string){
  if(!isIPv4(host))return false;
  const [a,b]=host.split(".").map(Number);
  return a===10 || a===127 || (a===192&&b===168) || (a===172&&b>=16&&b<=31) ||
    (a===100&&b>=64&&b<=127);
}
export function privateConfig(env:NodeJS.ProcessEnv){
  const host=env.DAYFLOW_PRIVATE_IP||"";
  const origin=env.DAYFLOW_PRIVATE_ORIGIN||"";
  const site=URL.parse(origin);
  if(!privateAddress(host)||!site||site.protocol!=="https:"||site.origin!==origin||
    (isIPv4(site.hostname)&&site.hostname!==host)||site.hostname.includes(":")){
    throw Error("请指定私网 IPv4 和完整的 HTTPS 访问来源，不含路径。");
  }
  const port=Number(site.port||443);
  if(port<1||!env.DAYFLOW_TLS_CERT||!env.DAYFLOW_TLS_KEY)throw Error("请配置有效的端口及 TLS 证书和私钥文件。");
  try{
    const cert=readFileSync(env.DAYFLOW_TLS_CERT);
    const key=readFileSync(env.DAYFLOW_TLS_KEY);
    const leaf=new X509Certificate(cert);
    const valid=isIPv4(site.hostname)?leaf.checkIP(site.hostname):leaf.checkHost(site.hostname,{subject:"never"});
    if(!valid||Date.parse(leaf.validFrom)>Date.now()||Date.parse(leaf.validTo)<=Date.now())throw Error();
    const tls={cert,key,minVersion:"TLSv1.2" as const};
    createSecureContext(tls);
    return {tls,host,port,origin,authority:site.host};
  }catch{throw Error("请检查证书有效期、访问地址及证书和私钥是否匹配。");}
}

export function onlyPrivate(authority:string):RequestHandler {
  return (req,res,next)=>{
    if(req.headers.host?.toLowerCase()!==authority||!privateAddress(req.socket.remoteAddress||"")){
      res.sendStatus(403);return;
    }
    next();
  };
}
