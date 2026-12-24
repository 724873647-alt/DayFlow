import { CloudAccountActions, CloudGate, type CloudSession } from "./CloudAccount";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import App from "./App";
import { Button, TextInput } from "./design-system/controls";
import "./auth.css";

export default function AuthGate(){
 const [state,setState]=useState<"loading"|"login"|"ready"|"error">(import.meta.env.PROD?"loading":"ready");
 const [cloud,setCloud]=useState<CloudSession>();
 const [usbPreview,setUsbPreview]=useState(false);
 const [username,setUsername]=useState(""),[password,setPassword]=useState(""),[remember,setRemember]=useState(true),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function check(){try{const r=await fetch("/api/auth/session",{cache:"no-store"});if(!r.ok)throw Error();const data=await r.json();
 document.documentElement.dataset.usbPreview=String(data.usbPreview===true);
 setUsbPreview(data.usbPreview===true);
 document.documentElement.dataset.dayflowMode=data.mode||"";
 const requiredRegion=/ DayFlowBeta\/(cn|global)$/.exec(navigator.userAgent)?.[1];
 if(requiredRegion&&(data.mode!=="cloud"||data.region!==requiredRegion))throw Error();
 if(data.mode==="cloud"){
   if(!["cn","global"].includes(data.region)||!!data.authenticated!==!!data.account?.id)throw Error();
   document.documentElement.dataset.cloudAccount=data.account?.id||"";
   setCloud(data);return;
 }
 setState(data.authenticated?"ready":"login");}catch{setState(current=>current==="ready"?current:"error");}}
 useEffect(()=>{if(!import.meta.env.PROD||cloud)return;void check();const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void check();},30000);return()=>window.clearInterval(timer);},[cloud]);
 async function login(e:FormEvent){e.preventDefault();setBusy(true);setError("");try{const r=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,password,remember:!usbPreview&&remember})});const data=await r.json();if(!r.ok){setError(data.error||"登录失败");return;}setPassword("");await check();}catch{setError("连接失败，请重试");}finally{setBusy(false);}}
 if(cloud)return <CloudGate session={cloud}><App/></CloudGate>;
 if(state==="ready")return <App/>;
 return (
  <main className="auth-page">
   <section className="auth-card">
    <h1>DayFlow</h1>
    <p>轻松规划，有序生活</p>
    {state === "loading" && <p role="status">正在检查登录状态…</p>}
    {state === "error" && <>
     <p role="alert">暂时无法连接服务器</p>
     <Button onClick={() => void check()}>重试</Button>
    </>}
    {state === "login" && (
     <form onSubmit={login}>
      <h2>欢迎回来</h2>
      <label>
       账号
       <TextInput autoComplete="username" autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value)} required />
      </label>
      <label>
       密码
       <TextInput type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
      </label>
      <label className="auth-check">
       <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />
       显示密码
      </label>
      {usbPreview?<p>仅本次 USB 验收有效，关闭电脑验收窗口后自动失效，最长 60 分钟。</p>:<label className="auth-check">
       <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
       记住登录（最长30天）
      </label>}
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy} type="submit">{busy ? "正在登录…" : "登录 DayFlow"}</Button>
     </form>
    )}
   </section>
  </main>
 );
}
export function LogoutButton(){const [busy,setBusy]=useState(false),[error,setError]=useState("");if(!import.meta.env.PROD)return null;if(document.documentElement.dataset.dayflowMode==="cloud")return <CloudAccountActions/>;return <section className="auth-logout"><button disabled={busy} onClick={async()=>{setBusy(true);setError("");try{const r=await fetch("/api/auth/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(!r.ok)throw Error();window.location.reload();}catch{setError("退出失败，请重试");setBusy(false);}}}>退出登录</button>{error&&<p role="alert">{error}</p>}</section>;}
