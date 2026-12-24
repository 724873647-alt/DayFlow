import { workspaceFetch as fetch } from "./workspace-fetch";
import { DigestCheck } from "./DigestCheck";
import { useEffect, useRef, useState } from "react";
import { displayDate } from "./calendar-data";

const names={task:"任务",goal:"灵活目标",project:"项目"};
export type Reminder = {kind:keyof typeof names;id:string;title:string;date:string|null;detail:string;dismissed:boolean};
type Inbox = {enabled:boolean;quiet:boolean;count:number;day:string;remindAt:string;timeZone:string;items:Reminder[]};
export function ReminderCenter({api,refresh,onView,onSettings}:{
  api:string;refresh:number;onView:(item:Reminder)=>void;onSettings:()=>void;
}){
 const url=api+"/reminders";
 const [list,setList]=useState<Inbox>();
 const [version,update]=useState(0);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const lock=useRef(false);
 const [unconfirmed,setUnconfirmed]=useState(false);
 useEffect(()=>{
   if(busy)return;
   const controller=new AbortController();
   fetch(url,{cache:"no-store",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])})
     .then(async response=>{
       if(!response.ok)throw Error();
       const data=await response.json();
       if(!controller.signal.aborted&&!lock.current){setList(data);setError("");}
     }).catch(()=>{if(!controller.signal.aborted)setError("通知暂时无法刷新，请检查连接后重试。");});
   return ()=>controller.abort();
 },[url,refresh,version,busy]);
 async function toggle(item:Reminder){
   if(lock.current||!list)return;
   lock.current=true;setBusy(true);setError("");setUnconfirmed(false);
   try{
     const response=await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json"},
       signal:AbortSignal.timeout(15000),body:JSON.stringify({day:list.day,kind:item.kind,id:item.id,dismissed:!item.dismissed})});
     if(!response.ok)throw Error();
     setList({...list,count:list.count+(item.dismissed?1:-1),items:list.items.map(row=>row===item?{...row,dismissed:!row.dismissed}:row)});
   }catch{setUnconfirmed(true);}
   finally{lock.current=false;setBusy(false);}
 }
 function render(item:Reminder){
   return <li key={item.kind+item.id}>
     <button className="reminder-link" onClick={()=>onView(item)}>
       <strong>{item.title}</strong>
       <small><span>{names[item.kind]} · {item.detail}</span>
         {item.date&&<time dateTime={item.date}>{displayDate(item.date)}</time>}
       </small>
     </button>
     <button className="text-button" disabled={busy} onClick={()=>toggle(item)}>{item.dismissed?"撤销忽略":"今日忽略"}</button>
   </li>;
 }
 const dismissed=list?.items.filter(item=>item.dismissed)??[];
 return <div className="reminder-center">
   {error&&<p role="alert">{error}</p>}
   {unconfirmed&&<p role="alert">操作未确认，请核对列表后重试。</p>}
   {!list&&!error&&<p role="status">正在核对提醒…</p>}
   {list&&(list.enabled?<><p role="status">{list.count?"待处理 "+list.count+" 项":"目前没有待处理的提醒"}</p>
     <small>{list.quiet?"当前为安静时段":"每日摘要 "+list.remindAt} · {list.timeZone}</small>
     <ul>{list.items.filter(item=>!item.dismissed).map(render)}</ul>
     {dismissed.length>0&&<details><summary>今日已忽略 · {dismissed.length}</summary><ul>{dismissed.map(render)}</ul></details>}
     <p className="muted">忽略只影响今天的提醒，在设备间同步。原事项进度保持不变。</p>
    </>:<p>还没有开启提醒类别。可在通知设置中选择任务、目标或项目。</p>)}
   {list&&<DigestCheck url={url} snapshot={list}/>}
   <div className="workspace-actions">
    <button className="text-button" disabled={busy} onClick={()=>{setUnconfirmed(false);update(v=>v+1);}}>刷新通知</button>
    <button className="text-button" onClick={onSettings}>调整提醒</button>
   </div>
 </div>;
}
