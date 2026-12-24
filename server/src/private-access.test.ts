import { checkPrivateService, modelReadiness } from "./readiness.js";
import { it,expect } from "vitest";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, get } from "node:https";
import express from "express";
import { privateAddress, privateConfig, onlyPrivate } from "./private-access.js";

it("09-01 refuses public and wildcard listeners, HTTP and ambiguous origins",()=>{
 for(const value of ["0.0.0.0","1.1.1.1","172.32.0.1","100.128.1.2","::","localhost"])expect(privateAddress(value)).toBe(false);
 for(const value of ["10.1.2.3","172.16.0.1","192.168.3.2","100.64.0.1"])expect(privateAddress(value)).toBe(true);
 for(const origin of ["http://10.1.1.1","https://10.1.1.2","https://a:b@host.test","https://host.test/abc","https://host.test?x=3"]){
  expect(()=>privateConfig({DAYFLOW_PRIVATE_IP:"10.1.1.1",DAYFLOW_PRIVATE_ORIGIN:origin})).toThrow(/IPv4/);
 }
});

it("09-02 starts a certificate-verified HTTPS server and enforces the configured authority",async()=>{
 const folder=mkdtempSync(join(tmpdir(),"dayflow-https-"));
 try{
  const cert=join(folder,"cert.pem"),key=join(folder,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout",key,"-out",cert],{stdio:"ignore"});
  const env={DAYFLOW_TLS_CERT:cert,DAYFLOW_TLS_KEY:key,DAYFLOW_PRIVATE_IP:"127.0.0.1",DAYFLOW_PRIVATE_ORIGIN:"https://127.0.0.1:5189"};
  expect(()=>privateConfig({...env,DAYFLOW_PRIVATE_ORIGIN:"https://wrong.test"})).toThrow(/证书/);
  const config=privateConfig(env);
  const app=express();
  app.use(onlyPrivate(config.authority));
  app.get("/",(_req,res)=>{res.sendStatus(200);});
  const server=createServer(config.tls,app).listen(0,config.host);
  await once(server,"listening");
  try{
   const addr=server.address();
   if(!addr||typeof addr==="string")throw Error();
   const request=(host:string)=>new Promise<number|undefined>((resolve,reject)=>{
    get({hostname:config.host,port:addr.port,ca:config.tls.cert,headers:{host},servername:""},res=>{
      res.resume();resolve(res.statusCode);
    }).on("error",reject);
   });
   expect(await request(config.authority)).toBe(200);
   expect(await request("attacker.test")).toBe(403);
  }finally{server.closeAllConnections();server.close();}
 }finally{rmSync(folder,{recursive:true,force:true});}
},15000);

it("10-02 does not treat absent configuration or a model name as live verification",async()=>{
 expect(await checkPrivateService({})).toContain("未测");
 expect(modelReadiness({})).toContain("未测");
 const status=modelReadiness({AI_MODEL:"example",AI_API_KEY:"private-value"});
 expect(status).toContain("未调用");
 expect(status).not.toContain("private-value");
});

it("10-03 checks a local TLS service without sending credentials and rejects an open API",async()=>{
 const folder=mkdtempSync(join(tmpdir(),"dayflow-check-"));
 try{
  const cert=join(folder,"cert.pem"),key=join(folder,"key.pem");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout",key,"-out",cert],{stdio:"ignore"});
  const env={DAYFLOW_TLS_CERT:cert,DAYFLOW_TLS_KEY:key,DAYFLOW_PRIVATE_IP:"127.0.0.1",DAYFLOW_PRIVATE_ORIGIN:"https://127.0.0.1:5189"};
  const config=privateConfig(env);
  let protectedAPI=true;
  let protectedSummary=true;
  const calls:string[]=[];
  const server=createServer(config.tls,(req,res)=>{
    calls.push(req.method+" "+req.url+" "+(req.headers.authorization||req.headers.cookie||"anonymous"));
    if(req.url==="/api/auth/session")res.end(JSON.stringify({mode:"private",authenticated:false}));
    else{res.statusCode=(req.url?.includes("reminders")?protectedSummary:protectedAPI)?401:200;res.end();}
  }).listen(0,config.host);
  await once(server,"listening");
  try{
   const addr=server.address();
   if(!addr||typeof addr==="string")throw Error();
   env.DAYFLOW_PRIVATE_ORIGIN="https://127.0.0.1:"+addr.port;
   await expect(checkPrivateService(env)).rejects.toThrow();
   expect(await checkPrivateService(env,config.tls.cert)).toContain("手机私网连通性未测");
   expect(calls).toEqual(["GET /api/auth/session anonymous","GET /api/tasks anonymous","GET /api/reminders?summary=1 anonymous"]);
   protectedSummary=false;
   await expect(checkPrivateService(env,config.tls.cert)).rejects.toThrow("登录保护异常");
   protectedSummary=true;
   protectedAPI=false;
   await expect(checkPrivateService(env,config.tls.cert)).rejects.toThrow("登录保护异常");
  }finally{server.closeAllConnections();server.close();}
 }finally{rmSync(folder,{recursive:true,force:true});}
},15000);
