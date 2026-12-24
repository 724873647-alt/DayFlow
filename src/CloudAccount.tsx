import { useEffect, useState, createContext, useContext, useRef, type FormEvent, type ReactNode } from "react";
import { Button, TextInput } from "./design-system/controls";
import { workspaceFetch } from "./workspace-fetch";

type Mode="login"|"register"|"reset"|"change";
export type CloudSession={ region:"cn"|"global"; account?:{ id:string; username:string } };
const label=(region:CloudSession["region"])=>region==="cn"?"中国大陆区":"海外区";
const title={login:"登录 DayFlow",register:"受邀注册",reset:"找回密码",change:"修改密码"};
const Context=createContext<{session:CloudSession;change:()=>void}|null>(null);
const reload=()=>window.location.reload();

async function post(action:string,data:object) {
  const r=await workspaceFetch("/api/auth/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const result=await r.json();
  if(!r.ok)throw Error(result.error||"操作未完成，请稍后重试。");
  return result;
}

export function CloudAccountActions(){
  const cloud=useContext(Context);
  const [failed,setFailed]=useState(false);
  if(!cloud)return null;
  return <section className="cloud-identity">
    <strong>{cloud.session.account?.username}</strong>
    <p>{label(cloud.session.region)} · 邀请内测</p>
    <div><button className="text-button" onClick={cloud.change}>修改密码</button>
    <button className="text-button" onClick={()=>void post("logout",{}).then(reload).catch(()=>setFailed(true))}>退出登录</button></div>
    {failed&&<p role="alert">退出失败，请刷新后重试。</p>}
  </section>;
}

export function CloudGate({session,children}:{session:CloudSession;children:ReactNode}){
  const [mode,setMode]=useState<Mode>("login");
  const [username,setUsername]=useState(session.account?.username||"");
  const [password,setPassword]=useState(""),[extra,setExtra]=useState("");
  const [confirm,setConfirm]=useState(""),[show,setShow]=useState(false),[remember,setRemember]=useState(false);
  const [recovery,setRecovery]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const changing=useRef(false);
  useEffect(()=>{
    if(!session.account)return;
    const verify=async()=>{
      if(changing.current || document.hidden)return;
      try{
        const r=await fetch("/api/auth/session",{cache:"no-store"});
        if(r.ok && (await r.json()).account?.id!==session.account?.id && !changing.current)reload();
      }catch{ /* Network loss alone must not discard an edit. */ }
    };
    const timer=window.setInterval(verify,30000);
    window.addEventListener("focus",verify);
    document.addEventListener("visibilitychange",verify);
    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",verify);document.removeEventListener("visibilitychange",verify);};
  },[session]);
  function select(next:Mode){
    setMode(next);setPassword("");setConfirm("");setShow(false);setExtra("");setError("");
  }
  async function submit(event:FormEvent){
    event.preventDefault();
    if(busy)return;
    if(mode!=="login" && password!==confirm){setError("两次输入的密码不一致。");return;}
    changing.current=true;
    setError("");setBusy(true);
    try{
      const data=await post(mode,mode==="change"?{password,current:extra}:
        {username,password,...(mode==="login"?{remember}:mode==="register"?{invite:extra}:{recovery:extra})});
      if(mode==="login"){reload();return;}
      if(!/^[a-f0-9]{64}$/.test(data.recovery))throw Error("没有收到恢复码，请登录后修改密码获取新码。");
      setRecovery(data.recovery);setExtra("");setConfirm("");setPassword("");
    }catch(e){changing.current=false;setError(e instanceof Error&&!(e instanceof TypeError)?e.message:"连接失败，请重试。");}
    finally{setBusy(false);}
  }
  if(session.account && mode!=="change")return <Context.Provider value={{session,change:()=>select("change")}}>{children}</Context.Provider>;
  const secretType=show?"text":"password";
  return <main className="auth-page">
    <section className="auth-card cloud-card">
      <header><h1>DayFlow</h1><span>{label(session.region)} · 内测</span></header>
      {recovery?<div className="cloud-recovery">
        <h2>{mode==="register"?"账号已创建":"密码已更新"}</h2>
        <p>请把恢复码保存在密码管理器中。它只显示这一次，忘记密码时需要使用，请勿发给他人。</p>
        <code>{recovery}</code>
        {mode!=="register"&&<p>旧恢复码已失效，所有设备需重新登录。</p>}
        <Button onClick={reload}>已保存，前往登录</Button>
      </div>:<form onSubmit={submit}>
        <h2>{mode==="login"?"欢迎回来":title[mode]}</h2>
        {mode==="register"&&<p>邀请码仅在本区有效，注册后会创建独立的空白空间。</p>}
        {mode==="change"?<p>正在修改 {username} 的密码，保存后需重新登录。</p>:
          <label>账号<TextInput value={username} required autoCapitalize="none" autoComplete="username"
            placeholder="3～32 位汉字、字母、数字或下划线" onChange={e=>setUsername(e.target.value)}/></label>}
        {mode!=="login"&&<label>{mode==="register"?"邀请码":mode==="change"?"当前密码":"一次性恢复码"}
          <TextInput value={extra} required autoComplete={mode==="change"?"current-password":"off"}
            type={mode==="register"?"text":secretType} onChange={e=>setExtra(e.target.value)}/></label>}
        <label>{mode==="login"?"密码":"设置新密码"}
          <TextInput type={secretType} value={password} autoComplete={mode==="login"?"current-password":"new-password"}
            minLength={12} maxLength={128} placeholder="至少 12 个字符" required onChange={e=>setPassword(e.target.value)}/></label>
        {mode!=="login"&&<label>确认新密码<TextInput value={confirm} autoComplete="new-password" type={secretType}
          required onChange={e=>setConfirm(e.target.value)}/></label>}
        <div className="cloud-controls">
          <label className="auth-check"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>显示密码</label>
          {mode==="login"&&<label className="auth-check"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>记住登录 30 天</label>}
        </div>
        {error&&<p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>{busy?"请稍候…":title[mode]}</Button>
        <div className="cloud-controls">
          {mode==="login"?<>
            <button type="button" disabled={busy} onClick={()=>select("register")}>受邀注册</button>
            <button type="button" disabled={busy} onClick={()=>select("reset")}>忘记密码</button>
          </>:<button type="button" disabled={busy} onClick={()=>select("login")}>{mode==="change"?"取消":"返回登录"}</button>}
        </div>
      </form>}
    </section>
  </main>;
}
