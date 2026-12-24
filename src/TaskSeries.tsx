import { workspaceFetch as fetch } from "./workspace-fetch";
import { displayDate } from "./calendar-data";
import { useState } from "react";
import { taskId } from "./task-id";
import { WorkspaceDialog } from "./WorkspaceNavigation";

const labels={daily:"每天",weekday:"工作日",weekly:"每周",monthly:"每月"};
type Series={id:string;definition:{title:string;start:string;frequency:keyof typeof labels};stoppedAt:string|null;total:number;done:number};
export function TaskSeries({api,today,onReload}:{api:string;today:string;onReload:()=>Promise<unknown>}) {
 const [open,setOpen]=useState(false);
 const [series,setSeries]=useState<Series[]>([]);
 const [busy,setBusy]=useState(false);
 const [note,setNote]=useState("");
 const [form,setForm]=useState({title:"",start:today,count:4,frequency:"weekly",minutes:15});
 const [preview,setPreview]=useState<{id:string;dates:string[];zone:string}|null>(null);
 const [uncertain,setUncertain]=useState(false);
 function change(patch:Partial<typeof form>){
   setForm({...form,...patch});setPreview(null);setNote("");
 }
 async function request(path:string,body?:object){
   const response=await fetch(api+"/series"+path,{cache:"no-store",signal:AbortSignal.timeout(15000),
     ...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
   const data=await response.json();
   if(!response.ok){
     if([400,409,422].includes(response.status))setUncertain(false);
     throw Error(data.error||"暂时无法操作");
   }
   return data;
 }
 async function load(){
   const data=await request("");
   setSeries(data.series);
 }
 async function perform(action:()=>Promise<void>){
   if(busy)return;
   setBusy(true);setNote("");
   try{await action();}catch(e){setNote(e instanceof Error&&/[\u4e00-\u9fa5]/.test(e.message)?e.message:"连接异常，请重试并核对列表");}
   finally{setBusy(false);}
 }
 async function submit(){
   if(!preview){
     const result=await request("/preview",form);
     setPreview({id:taskId(),dates:result.dates,zone:Intl.DateTimeFormat().resolvedOptions().timeZone});return;
   }
   setUncertain(true);
   await request("",{...form,id:preview.id,estimatedMinutes:form.minutes,planningTimeZone:preview.zone});
   setUncertain(false);change({title:""});setNote("已创建 "+preview.dates.length+" 项计划任务");
   await Promise.all([load(),onReload()]).catch(()=>setNote("操作已保存，请刷新页面核对列表"));
 }
 async function stop(id:string){
   if(!window.confirm("将明天起未开始的原日期任务移入已删除任务，保留已完成、进行中、改期和已确认时段。继续？"))return;
   const result=await request("/"+id+"/stop",{});
   setNote("已停止，移入已删除任务 "+result.removed+" 项，可逐项恢复");
   await Promise.all([load(),onReload()]).catch(()=>setNote("操作已保存，请刷新页面核对列表"));
 }
 function close(){if(!busy)setOpen(false);}
 return <>
  <button className="text-button" onClick={()=>{setOpen(true);void perform(load);}}>周期任务</button>
  {open&&<WorkspaceDialog label="周期任务" variant="modal series-dialog" onClose={close}>
   <div className="modal-head"><h3>周期任务</h3><button className="text-button" disabled={busy} onClick={close}>关闭</button></div>
   <form onSubmit={e=>{e.preventDefault();void perform(submit);}}>
    <fieldset disabled={busy||uncertain}>
     <label>周期任务名称<input data-initial-focus required maxLength={240} value={form.title} onChange={e=>change({title:e.target.value})}/></label>
     <label>开始日期<input type="date" min={today} required value={form.start} onChange={e=>change({start:e.target.value})}/></label>
     <label>重复频率<select value={form.frequency} onChange={e=>change({frequency:e.target.value})}>{Object.entries(labels).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
     <label>次数<input type="number" min={2} max={52} required value={form.count||""} onChange={e=>change({count:Number(e.target.value)})}/></label>
     <label>每次估时（分钟）<input type="number" min={1} max={1440} required value={form.minutes||""} onChange={e=>change({minutes:Number(e.target.value)})}/></label>
    </fieldset>
    {preview&&<p className="series-dates">{preview.dates.map(displayDate).join(" · ")}</p>}
    <button className="primary-button" disabled={busy||!form.title.trim()}>{uncertain?"按原编号重试":preview?"确认创建 "+preview.dates.length+" 项":"预览日期"}</button>
   </form>
   <p role="status">{note||"按次数生成独立任务，可逐次编辑、完成或改期。"}</p>
   {series.map(item=><div key={item.id} className="series-row">
    <strong>{item.definition.title}</strong>
    <p>{displayDate(item.definition.start)} 起 · {labels[item.definition.frequency]} · 已完成 {item.done}/{item.total}</p>
    {item.stoppedAt?"已停止":<button className="text-button" disabled={busy||uncertain} onClick={()=>perform(()=>stop(item.id))}>停止后续安排</button>}
   </div>)}
  </WorkspaceDialog>}
 </>;
}
