import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import App from "./App";

export default function AuthGate(){
 const [state,setState]=useState<"loading"|"login"|"ready"|"error">(import.meta.env.PROD?"loading":"ready");
 const [username,setUsername]=useState(""),[password,setPassword]=useState(""),[remember,setRemember]=useState(true),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function check(){try{const r=await fetch("/api/auth/session",{cache:"no-store"});if(!r.ok)throw Error();setState((await r.json()).authenticated?"ready":"login");}catch{setState("error");}}
 useEffect(()=>{if(!import.meta.env.PROD)return;void check();const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void check();},30000);return()=>window.clearInterval(timer);},[]);
 async function login(e:FormEvent){e.preventDefault();setBusy(true);setError("");try{const r=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,password,remember})});const data=await r.json();if(!r.ok){setError(data.error||"登录失败");return;}setPassword("");await check();}catch{setError("连接失败，请重试");}finally{setBusy(false);}}
 if(state==="ready")return <App/>;
 return <main className="auth-page"><section className="auth-card"><h1>DayFlow</h1><p>轻松规划，有序生活</p>{state==="loading"?<p>正在检查登录状态…</p>:state==="error"?<><p>暂时无法连接服务器</p><button onClick={()=>void check()}>重试</button></>:<form onSubmit={login}><h2>欢迎回来</h2><label>账号<input autoComplete="username" autoCapitalize="none" value={username} onChange={e=>setUsername(e.target.value)} required/></label><label>密码<input type={show?"text":"password"} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><label className="auth-check"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>显示密码</label><label className="auth-check"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>记住登录（最长30天）</label>{error&&<p role="alert">{error}</p>}<button disabled={busy} type="submit">{busy?"正在登录…":"登录 DayFlow"}</button></form>}</section></main>;
}
export function LogoutButton(){const [busy,setBusy]=useState(false),[error,setError]=useState("");if(!import.meta.env.PROD)return null;return <section className="auth-logout"><button disabled={busy} onClick={async()=>{setBusy(true);setError("");try{const r=await fetch("/api/auth/logout",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(!r.ok)throw Error();window.location.reload();}catch{setError("退出失败，请重试");setBusy(false);}}}>退出登录</button>{error&&<p role="alert">{error}</p>}</section>;}
