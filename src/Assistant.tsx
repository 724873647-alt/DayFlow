import { workspaceFetch as fetch } from "./workspace-fetch";
import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { taskId } from "./task-id";
import { displayDate, localDay } from "./calendar-data";
import { WorkspaceDialog } from "./WorkspaceNavigation";

type Message = {role:"user"|"assistant";content:string};
type Source = {title:string;url:string;retrievedAt:string};
type Draft = {
 title:string; category:string; priority:string; estimatedMinutes:number|null;
 plannedDate:string|null; dueDate:string|null; dependsOn:number[]; waitDays:number; selected:boolean;
};
type Submission = {path:string; body:string; receipt:string; project:boolean; count:number};
type Props = {api:string;quick:boolean;open:boolean;online:boolean;close:()=>void;saved:(project:boolean,count:number)=>Promise<void>};

function issue(row:Draft) {
 if(!row.title.trim() || !row.category.trim()) return "请填写任务名称和分类";
 if(row.estimatedMinutes!==null && (!Number.isInteger(row.estimatedMinutes)||row.estimatedMinutes<1||row.estimatedMinutes>10080))return "估时应为 1 至 10080 分钟的整数";
 if(row.plannedDate && row.dueDate && row.plannedDate>row.dueDate)return "计划日期晚于截止日期";
 if(row.plannedDate && row.plannedDate<localDay(new Date()))return "不能安排到过去日期";
 return "";
}

export function Assistant({api,quick,open,online,close,saved}:Props) {
 const [text,setText]=useState("");
 const [rows,setRows]=useState<Draft[]>([]);
 const [history,setHistory]=useState<Message[]>([]);
 const [sources,setSources]=useState<Source[]>([]);
 const [search,setSearch]=useState(false);
 const [project,setProject]=useState(false);
 const [name,setName]=useState("");
 const [target,setTarget]=useState("");
 const [note,setNote]=useState("");
 const [generating,setGenerating]=useState(false);
 const [saving,setSaving]=useState(false);
 const [pending,setPending]=useState<Submission|null>(null);
 const [retry,setRetry]=useState(false);
 const active=useRef<AbortController|null>(null);
 const lock=useRef(false);
 const review=useRef<HTMLDivElement>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
 if(!open)return null;
 const chosen=rows.filter(r=>r.selected);
 const locked=saving||!!pending||generating;
 const missing=(r:Draft)=>r.dependsOn.filter(n=>!rows[n-1]?.selected);
 const problem=!chosen.length?"请至少选择一项":chosen.map(issue).find(Boolean)||
  (project && chosen.some(r=>missing(r).length)?"请先补选前置任务":project&&!name.trim()?"请填写项目名称":"");
 function edit(i:number,patch:Partial<Draft>) {
  setRows(old=>old.map((r,j)=>i===j?{...r,...patch}:r));setNote("");
 }
 function include(index:number) {
  const picked=new Set<number>();
  function visit(i:number) {
   if(picked.has(i)||!rows[i])return;
   picked.add(i); rows[i].dependsOn.forEach(n=>visit(n-1));
  }
  visit(index);setRows(rows.map((r,i)=>picked.has(i)?{...r,selected:true}:r));
 }
 function reset() {
  setText("");setHistory([]);setSources([]);setRows([]);setName("");setTarget("");
  setProject(false);setSearch(false);setNote("");setPending(null);setRetry(false);
 }
 function stop(message="已停止生成，原内容已保留") {
  active.current?.abort();active.current=null;setGenerating(false);setNote(message);
 }
 function dismiss() {
  if(lock.current)return;
  if(active.current)stop();
  close();
 }
 async function generate(mode:"task-draft"|"task-breakdown"|"secretary") {
  if(locked||active.current||!text.trim())return;
  const chat=mode==="secretary";
  const messages:Message[]=[...history,{role:"user",content:text.trim()}];
  if(chat && (messages.length>23||messages.reduce((n,m)=>n+m.content.length,0)>36000)){
   setNote("对话较长，请先处理草稿，再开启新对话");return;
  }
  const controller=new AbortController();
  active.current=controller;setGenerating(true);setNote("");
  const timeout=setTimeout(()=>{if(active.current===controller)stop("生成超时，内容已保留，请重试");},chat?195000:95000);
  try{
   const today=localDay(new Date());
   const response=await fetch(api+"/ai/"+mode,{method:"POST",headers:{"Content-Type":"application/json"},
    signal:controller.signal,body:JSON.stringify(chat?{messages,today,allowSearch:search}:{message:text.trim(),today})});
   const data=await response.json();
   if(active.current!==controller)return;
   if(!response.ok){setNote(data.error||data.reply||"暂时无法生成，请重试");return;}
   const next:Draft[]=data.draft?[data.draft]:data.drafts||[];
   if(!next.length&&!data.reply){setNote("未能识别任务，请补充具体内容");return;}
   if(next.length&&rows.length&&!window.confirm("用新结果替换现有草稿及勾选状态？")){
    setNote("已保留原草稿和输入");return;
   }
   if(chat){
    setHistory([...messages,{role:"assistant",content:data.reply}]);
    setSources(old=>Array.from(new Map([...old,...(data.sources||[])].map(item=>[item.url,item])).values()).slice(-100));setText("");
   }
   if(next.length){
    setRows(next.map(r=>({...r,selected:true,plannedDate:r.plannedDate??null,estimatedMinutes:r.estimatedMinutes??null,
     dependsOn:r.dependsOn??[],waitDays:r.waitDays??0})));
    setName(chat?messages[0].content.slice(0,240):text.trim().slice(0,240));setTarget("");setProject(false);
    requestAnimationFrame(()=>review.current?.scrollIntoView({block:"start"}));
   }else if(rows.length)setNote("以下仍为上一次的草稿");
  }catch{if(active.current===controller)setNote("暂时无法生成，输入和草稿已保留");}
  finally{
   clearTimeout(timeout);
   if(active.current===controller){active.current=null;setGenerating(false);}
  }
 }
 function submit() {
  if(locked||problem||lock.current)return;
  const ids=rows.map(()=>taskId());
  const tasks=rows.flatMap((r,i)=>r.selected?[{
   id:ids[i],title:r.title.trim(),category:r.category.trim(),priority:r.priority,estimatedMinutes:r.estimatedMinutes,
   plannedDate:r.plannedDate,dueDate:r.dueDate,completed:false,createdAt:new Date().toISOString(),
   ...(project?{dependsOn:r.dependsOn.map(n=>ids[n-1]),waitDays:r.waitDays}:{})
  }]:[]);
  const id=project?taskId():tasks[0].id;
  const planningTimeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const payload=project?{id,title:name.trim(),targetDate:target||null,goal:history[0]?.content||name.trim(),
    conversation:history,sources,tasks,planningTimeZone}:{tasks,planningTimeZone};
  void persist({path:project?"/projects":"/tasks/batch",receipt:(project?"project/":"task/")+id,
   body:JSON.stringify(payload),count:tasks.length,project},false);
 }
 // A batch commits atomically. Its first task ID also identifies a committed batch.
 async function persist(snapshot:Submission,check:boolean) {
  if(lock.current)return;
  lock.current=true;setSaving(true);setRetry(false);setNote("");
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
   const response=await fetch(api+(check?"/assistant-saves/"+snapshot.receipt:snapshot.path),{
    signal:controller.signal,cache:"no-store",...(check?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:snapshot.body})});
   if(check){
    if(!response.ok)throw Error();
    const result=await response.json();
    if(result.saved===false){setRetry(true);setNote("暂未查到记录，可按原内容重试");return;}
    if(result.saved!==true)throw Error();
   }else if(response.status!==201){
    if([400,409,422].includes(response.status)&&!pending){
     const result=await response.json();
     setNote(result.error||"未保存，请检查草稿");return;
    }
    throw Error();
   }
   reset();void saved(snapshot.project,snapshot.count);
  }catch{
   setPending(snapshot);setNote("保存结果待核对，请勿刷新页面");
  }finally{clearTimeout(timer);lock.current=false;setSaving(false);}
 }
 const title=quick?"智能录入":"个人秘书";
 const demo=document.documentElement.dataset.dayflowMode==="examples";
 return <WorkspaceDialog label={title} variant="assistant-panel ai-panel" onClose={dismiss}>
  <div className="ai-bar"><strong>{title}{demo?" · 本地示例":""}</strong><button disabled={saving} onClick={dismiss}>关闭</button></div>
  <div className="ai-scroll">
   <small>确认前不会创建任务。关闭面板保留内容，刷新页面会清空。</small>
   {history.length>0&&<>
    <details><summary>本次对话 · {history.length} 条，来源 {sources.length} 条</summary>
     {history.map((m,i)=><p key={i}><b>{m.role==="user"?"我":"秘书"}</b> {m.content}</p>)}
     {sources.map((s,i)=><p key={i}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></p>)}
    </details><p className="ai-reply">{history.at(-1)?.content}</p>
   </>}
   <textarea aria-label="智能录入内容" data-initial-focus rows={3} disabled={locked} maxLength={4000}
    onKeyDown={e=>{
      if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&!e.repeat&&matchMedia("(min-width:768px)").matches){
       e.preventDefault();void generate(quick?"task-draft":"secretary");
      }
    }}
    value={text} onChange={e=>setText(e.target.value)} placeholder={quick?"例如，明天联系场地":"描述目标，或补充上一次的细节"}/>
   {demo?<small>仅演示固定示例，不调用真实 AI 或联网搜索。</small>:<VoiceInput disabled={locked} onText={value=>setText(old=>(old+value).slice(0,4000))}/>}
   {!demo&&!quick&&<label><input type="checkbox" checked={search} disabled={locked} onChange={e=>setSearch(e.target.checked)}/>允许本次对话按需联网搜索</label>}
   <div className="ai-actions">
    {!quick&&<button className="primary" disabled={locked||!text.trim()} onClick={()=>generate("secretary")}>发送聊天</button>}
    <button className={quick?"primary":""} disabled={locked||!text.trim()} onClick={()=>generate("task-draft")}>解析任务</button>
    <button disabled={locked||!text.trim()} onClick={()=>generate("task-breakdown")}>智能拆解</button>
   </div>
   {rows.length>0&&<div ref={review} className="ai-review">
    <strong>审核草稿</strong> <small>勾选表示采纳，点名称编辑</small>
    <fieldset disabled={locked}>
    {rows.length>1&&<button onClick={()=>{setRows(rows.map(r=>({...r,selected:chosen.length!==rows.length})));setNote("");}}>
      {chosen.length===rows.length?"取消全选":"全选"}
    </button>}
    {rows.map((r,i)=><div className="ai-item" key={i}>
     <input type="checkbox" aria-label={"采纳第"+(i+1)+"项"} checked={r.selected} onChange={e=>edit(i,{selected:e.target.checked})}/>
     <div><details>
      <summary>{i+1}. {r.title||"未命名任务"}<small>{r.plannedDate?"计划 "+displayDate(r.plannedDate):"未安排"} {r.dueDate&&"截止 "+displayDate(r.dueDate)}</small></summary>
      <label>任务名称<input maxLength={240} value={r.title} onChange={e=>edit(i,{title:e.target.value})}/></label>
      <label>计划日期<input type="date" value={r.plannedDate||""} onChange={e=>edit(i,{plannedDate:e.target.value||null})}/></label>
      {r.plannedDate&&<button onClick={()=>edit(i,{plannedDate:null})}>清空计划日期</button>}
      <label>截止日期<input type="date" value={r.dueDate||""} onChange={e=>edit(i,{dueDate:e.target.value||null})}/></label>
      {r.dueDate&&<button onClick={()=>edit(i,{dueDate:null})}>清空截止日期</button>}
      <label>估时（分钟）<input type="number" value={r.estimatedMinutes??""} onChange={e=>edit(i,{estimatedMinutes:e.target.value?Number(e.target.value):null})}/></label>
      <label>分类<input value={r.category} maxLength={80} onChange={e=>edit(i,{category:e.target.value})}/></label>
      <label>优先级<select value={r.priority} onChange={e=>edit(i,{priority:e.target.value})}><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></label>
     </details>
     {r.selected&&issue(r)&&<small>{issue(r)}</small>}
     {!!r.dependsOn.length&&<small>前置任务 {r.dependsOn.join("、")} · 等待 {r.waitDays} 天</small>}
     {project&&r.selected&&!!missing(r).length&&<button onClick={()=>include(i)}>补选前置任务</button>}
     </div>
    </div>)}
    {!quick&&<>
     <label><input type="checkbox" checked={project} onChange={e=>setProject(e.target.checked)}/>保存为项目</label>
     {project&&<>
      <label>项目名称<input maxLength={240} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>项目目标日期<input type="date" value={target} onChange={e=>setTarget(e.target.value)}/></label>
      <small>确认后随项目保存本次全部 {history.length} 条对话及 {sources.length} 条来源，可在上方展开核对。</small>
     </>}
    </>}
    {!project&&chosen.some(r=>r.dependsOn.length||r.waitDays>0)&&<small>普通任务不保留项目依赖与等待期。</small>}
    </fieldset>
   </div>}
   {(rows.length>0||history.length>0||text)&&<button disabled={locked} onClick={()=>{if(window.confirm("清空本入口全部输入、对话和草稿？"))reset();}}>清空并重新开始</button>}
  </div>
  <div className="ai-bar" aria-live="polite">
   {saving?"正在核对或保存…":generating?<button onClick={()=>stop()}>停止生成</button>:<>
    {note&&<span role="status">{note}</span>}
    {pending?<><button onClick={()=>persist(pending,true)}>核对保存结果</button>
     {retry&&<><button onClick={()=>persist(pending,false)}>重试原提交</button>
     <button onClick={()=>{if(window.confirm("原提交仍可能成功。放弃本次草稿并自行核对列表？"))reset();}}>放弃本次提交</button></>}</>:
     rows.length>0?<>{problem&&<small>{problem}</small>}<span>已选 {chosen.length}/{rows.length}</span>
      <button className="primary" disabled={!!problem||!online} onClick={submit}>{project?"确认创建项目":"确认创建"}</button>
      {!online&&<small>数据库未连接，请恢复连接后保存</small>}</>:null}
   </>}
  </div>
 </WorkspaceDialog>;
}
type VoiceRecognition={lang:string;continuous:boolean;interimResults:boolean;onresult:((e:{resultIndex:number;results:ArrayLike<{isFinal:boolean;0:{transcript:string}}>})=>void)|null;onerror:((e:{error:string})=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void;abort:()=>void};
function VoiceInput({disabled,onText}:{disabled:boolean;onText:(text:string)=>void}){
 const [active,setActive]=useState(false),[error,setError]=useState("");
 const ref=useRef<VoiceRecognition|null>(null);
 const callback=useRef(onText);callback.current=onText;
 const w=window as unknown as {SpeechRecognition?:new()=>VoiceRecognition;webkitSpeechRecognition?:new()=>VoiceRecognition};
 const Recognition=w.SpeechRecognition??w.webkitSpeechRecognition;
 const mobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
 const fallback="可点击下方输入框，使用手机键盘的麦克风听写。";
 function cancel(){const r=ref.current;ref.current=null;if(r){r.onresult=null;r.onerror=null;r.onend=null;try{r.abort();}catch{}}}
 useEffect(()=>()=>cancel(),[]);
 useEffect(()=>{if(disabled){cancel();setActive(false);}},[disabled]);
 function toggle(){
  if(disabled)return;
  if(ref.current){try{ref.current.stop();}catch{cancel();setActive(false);setError("停止识别失败，请重试。");}return;}
  if(!Recognition)return;
  setError("");
  try{
   const r=new Recognition();r.lang="zh-CN";r.continuous=!mobile;r.interimResults=false;ref.current=r;
   let received=false;
   r.onresult=e=>{if(ref.current!==r)return;const parts:string[]=[];for(let i=e.resultIndex;i<e.results.length;i++){if(e.results[i].isFinal)parts.push(e.results[i][0].transcript);}const text=parts.join("").trim();if(text){received=true;callback.current(text);}};
   r.onerror=e=>{if(ref.current!==r)return;const messages:Record<string,string>={"not-allowed":"麦克风或语音识别权限被拒绝，请检查网站及系统权限。","service-not-allowed":"浏览器语音识别服务不允许使用。","network":"浏览器语音服务连接失败，请检查网络。","audio-capture":"无法获取麦克风音频，请检查权限或其他录音应用。","no-speech":"未检测到语音，请重试。","language-not-supported":"浏览器语音服务不支持当前中文识别。","aborted":"语音识别已中断，请重试。"};setError((messages[e.error]??"浏览器语音识别失败。")+"（"+e.error+"）");cancel();setActive(false);};
   r.onend=()=>{if(ref.current===r){ref.current=null;setActive(false);if(!received)setError("识别已结束，未收到文字，请重试。");}};
   r.start();setActive(true);
  }catch(e){cancel();setActive(false);setError("无法启动语音识别"+(e instanceof Error?"（"+e.name+"）":"")+"，请检查浏览器及权限。");}
 }
 return <div style={{display:"flex",alignItems:"center",gap:8,padding:"6px 12px",flexWrap:"wrap"}}><button type="button" className="text-button" style={{display:"inline-flex",alignItems:"center",gap:6,minHeight:44}} disabled={disabled||!Recognition} onClick={toggle} aria-label={active?"停止语音输入":"开始语音输入"} aria-pressed={active}>{active?<Square size={18}/>:<Mic size={18}/>} {active?"停止录音":"语音输入"}</button><small role="status">{error||(!Recognition?"浏览器不支持语音识别。":active?"正在听写，停止后可编辑文字":"浏览器语音服务可能联网；识别后手动发送")}{(mobile||error||!Recognition)&&!active&&(" "+fallback)}</small></div>;
}
