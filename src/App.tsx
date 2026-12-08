import { calendarDate, calendarTasks, type CalendarView } from "./calendar-data";
import { selectTasks } from "./task-list";
import { FlexibleGoals } from "./FlexibleGoals";
import { TodayWorkspace } from "./TodayWorkspace";
import { ProjectsView } from "./ProjectsView";
import { CategoryOptions, ClassificationFields, TaxonomyManager, createTag, emptyTaxonomy, type Tag, type TaskClassification, type Taxonomy } from "./TaskTaxonomy";
import { LogoutButton } from "./AuthGate";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Check, CheckCircle2, Circle, Command, Mic, Square, PanelLeft, Plus, Search, Send, Sparkles, X } from "lucide-react";

import { pages, QuickCreate, readDevicePreference, useWorkspacePage, type Page, WorkspaceDialog, WorkspaceLinks, writeDevicePreference } from "./WorkspaceNavigation";

export type Task = TaskClassification & { id:string; title:string; dueDate:string|null; priority:"low"|"medium"|"high"; completed:boolean; category:string; createdAt:string; estimatedMinutes?:number|null; actualMinutes?:number|null; completedAt?:string|null; plannedDate?:string|null; inProgress?:boolean; projectId?:string|null; deletedWithProject?:boolean };
const API = import.meta.env.PROD ? "/api" : (import.meta.env.VITE_API_URL || "http://localhost:3001/api");
const today = new Date().toISOString().slice(0,10);
const starter: Task[] = [
 {id:"demo-1",title:"规划本周最重要的三件事",dueDate:today,priority:"high",completed:false,category:"个人",createdAt:new Date().toISOString()},
 {id:"demo-2",title:"留出 30 分钟阅读时间",dueDate:today,priority:"medium",completed:false,category:"成长",createdAt:new Date().toISOString()},
 {id:"demo-3",title:"整理桌面与工作空间",dueDate:today,priority:"low",completed:true,category:"生活",createdAt:new Date().toISOString()}
];

function validMinutes(v:number|null|undefined){return v==null||(Number.isInteger(v)&&v>=1&&v<=10080)}
export default function App(){
 const [tab,navigate]=useWorkspacePage();
 const [collapsed,setCollapsed]=useState(()=>readDevicePreference("sidebar-collapsed")==="true");
 const [theme,setTheme]=useState(()=>{
  const saved=readDevicePreference("theme");
  return saved==="light"||saved==="dark"?saved:"system";
 });
 const main=useRef<HTMLElement>(null);
 const lastTab=useRef(tab);
 const todayScroll=useRef(0);
 useLayoutEffect(()=>{
  if(lastTab.current===tab)return;
  lastTab.current=tab;
  window.scrollTo(0,tab==="today"?todayScroll.current:0);
  if(!document.querySelector("dialog[open], [aria-modal=true]"))main.current?.focus({preventScroll:true});
 },[tab]);
 function setTab(next:Page){
  if(tab==="today"&&next!==tab)todayScroll.current=window.scrollY;
  navigate(next);
 }
 function selectTheme(next:string){
  setTheme(next);
  writeDevicePreference("theme",next);
  if(next==="system")delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme=next;
 }
 function toggleSidebar(){
  setCollapsed(!collapsed);
  writeDevicePreference("sidebar-collapsed",String(!collapsed));
 }
 const [tasks,setTasks]=useState<Task[]>([]);
 const taskWrites=useRef({pending:0,version:0});
 const [todayGoalRevision,setTodayGoalRevision]=useState(0);
 const [online,setOnline]=useState(false);
 const [draft,setDraft]=useState("");
 const [priority,setPriority]=useState<Task["priority"]>("medium");
 const [showAdd,setShowAdd]=useState(false);
 const [showCreateMenu,setShowCreateMenu]=useState(false);
 const [projectCreateRequest,setProjectCreateRequest]=useState(0);
 const [kind,setKind]=useState<"normal"|"flexible">("normal"),[cycle,setCycle]=useState("week"),[target,setTarget]=useState("4"),[repeatGoal,setRepeatGoal]=useState(false),[goalVersion,setGoalVersion]=useState(0);
 const [editing,setEditing]=useState<Task|null>(null);
 const [newPlanned,setNewPlanned]=useState(""),[newDue,setNewDue]=useState(""),[newMinutes,setNewMinutes]=useState(""),[creating,setCreating]=useState(false);
 const [assistant,setAssistant]=useState(false);
 const [query,setQuery]=useState("");
 const [searchRequest,setSearchRequest]=useState(0);
 const [showHelp,setShowHelp]=useState(false);
 const searchInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  if(searchRequest&&tab==="tasks")searchInput.current?.focus();
 },[searchRequest]);
 function searchTasks(){
  setTab("tasks");
  setSearchRequest(n=>n+1);
 }
 function openManual(){
  setShowCreateMenu(false);
  setKind("normal");
  setShowAdd(true);
 }
 function openSmart(){
  setShowCreateMenu(false);
  setAssistant(true);
 }
 useEffect(()=>{
  function handleKey(event:KeyboardEvent){
   if(event.defaultPrevented||event.repeat||event.isComposing||event.ctrlKey||event.metaKey)return;
   const target=event.target;
   if(target instanceof Element&&target.closest("input,textarea,select,[contenteditable],dialog,[aria-modal=true]"))return;
   if(document.querySelector("dialog[open], [aria-modal=true]"))return;
   const destination=event.altKey?pages[Number(event.key)-1]:undefined;
   if(destination){event.preventDefault();setTab(destination.id);return;}
   if(event.altKey)return;
   if(event.key==="/" ){event.preventDefault();searchTasks();}
   if(event.key.toLowerCase()==="n"){event.preventDefault();openManual();}
   if(event.key==="?"){event.preventDefault();setShowHelp(true);}
  }
  window.addEventListener("keydown",handleKey);
  return ()=>window.removeEventListener("keydown",handleKey);
 },[]);
 const [taxonomy,setTaxonomy]=useState<Taxonomy>(emptyTaxonomy);
 const [taxonomyError,setTaxonomyError]=useState("");

 const [categoryFilter,setCategoryFilter]=useState(""),[tagFilter,setTagFilter]=useState("");
 const [newClassification,setNewClassification]=useState<TaskClassification>({});
 const [createError,setCreateError]=useState("");
 const [tagPending,setTagPending]=useState(false);
 async function loadTaxonomy(){
  try {
   const response=await fetch(API+"/taxonomy");
   if(!response.ok)throw Error();
   setTaxonomy(await response.json());
   setTaxonomyError("");
  } catch {setTaxonomyError("分类与标签读取失败");}
 }
 useEffect(()=>{if(online)void loadTaxonomy();},[online]);
 async function addTag(name:string){
  setTagPending(true);
  try {
   const tag=await createTag(API,name);
   setTaxonomy(current=>({...current,tags:[...current.tags.filter(old=>old.id!==tag.id),tag]}));
   return tag;
  }finally{setTagPending(false);}
 }
 async function reloadTasks(){
  const response=await fetch(API+"/tasks");
  if(!response.ok)throw Error("读取任务失败");
  setTasks((await response.json()).tasks);
 }
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [aiText,setAiText]=useState("");
 const [taskDraft,setTaskDraft]=useState<Pick<Task,"title"|"dueDate"|"priority"|"category"|"estimatedMinutes">|null>(null);
 const [batch,setBatch]=useState<(Pick<Task,"title"|"dueDate"|"priority"|"category"|"estimatedMinutes">&{selected:boolean;dependsOn?:number[];waitDays?:number})[]>([]);
 const [saving,setSaving]=useState(false);
 const [aiReply,setAiReply]=useState("你好！我是 DayFlow 助手。你可以告诉我想完成什么，我会帮你整理成清晰的下一步。");
 useEffect(()=>{fetch(API+"/tasks").then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{setTasks(d.tasks);setOnline(true)}).catch(()=>{setTasks(starter);setOnline(false)})},[]);
 useEffect(()=>{
  if(!online)return;
  let active=true;
  let pending=false;
  async function refresh(){
   if(!active||pending||taskWrites.current.pending||document.visibilityState!=="visible")return;
   pending=true;
   const version=taskWrites.current.version;
   try{
    const response=await fetch(API+"/tasks");
    if(!response.ok)throw Error();
    const data=await response.json();
    if(active&&version===taskWrites.current.version){setTasks(data.tasks);setGoalVersion(v=>v+1);}
   }catch{if(active)setNotice("同步失败，请稍后刷新");}
   finally{pending=false;}
  }
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  return ()=>{active=false;window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};
 },[online]);
 const done=tasks.filter(t=>t.completed).length;
 const pending=tasks.filter(t=>!t.completed);
 const progress=tasks.length?Math.round(done/tasks.length*100):0;
 const [taskScope,setTaskScope]=useState<"all"|"today"|"unscheduled">("all");
 const [todayForTasks,setTodayForTasks]=useState(()=>localDay(new Date()));
 useEffect(()=>{
  let timer:number;
  function updateDay(){
   window.clearTimeout(timer);
   const now=new Date();
   setTodayForTasks(localDay(now));
   const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
   timer=window.setTimeout(updateDay,midnight.getTime()-now.getTime());
  }
  updateDay();
  document.addEventListener("visibilitychange",updateDay);
  return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",updateDay);};
 },[]);
 const visible=useMemo(()=>selectTasks(tasks,query,categoryFilter,tagFilter,todayForTasks,taskScope),[tasks,query,categoryFilter,tagFilter,todayForTasks,taskScope]);
 async function patchTask(id:string,patch:Record<string,unknown>):Promise<Task>{
  taskWrites.current.pending++;
  taskWrites.current.version++;
  try {
   const response=await fetch(API+"/lightweight-tasks/"+id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(patch)});
   const data=await response.json();
   if(!response.ok)throw Error(data.error||"保存失败");
   const updated:Task=data.task;
   setTasks(old=>old.map(task=>task.id===id?updated:task));
   return updated;
  } finally {
   taskWrites.current.pending--;
  }
 }
 async function addTask(){const title=draft.trim();if(!title||creating||tagPending)return;setCreateError("");const minutes=newMinutes===""?null:Number(newMinutes);if(minutes!==null&&(!Number.isInteger(minutes)||minutes<1||minutes>10080)){setNotice("预计耗时须为1至10080分钟");return;}if(kind==="flexible"){if(!online||!Number.isInteger(Number(target))||Number(target)<1||Number(target)>1000)return;setCreating(true);try{const r=await fetch(API+"/flexible-goals",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...newClassification,id:crypto.randomUUID(),title,cycle,targetCount:Number(target),repeat:repeatGoal,estimatedMinutes:minutes,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})});if(!r.ok)throw Error();setGoalVersion(v=>v+1);setNewClassification({});setDraft("");setNewMinutes("");setNewPlanned("");setNewDue("");setShowAdd(false);setTab("goals");}catch{setNotice("灵活任务创建失败，请检查后重试");}finally{setCreating(false);}return;}let task:Task={...newClassification,id:crypto.randomUUID(),title,dueDate:newDue||null,plannedDate:newPlanned||null,estimatedMinutes:minutes,priority,completed:false,category:"收件箱",createdAt:new Date().toISOString()};if(online){setCreating(true);try{const r=await fetch(API+"/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(task)});const result=await r.json();if(!r.ok)throw Error(result.error||"创建失败，请重试");task=result.task;}catch(error){setCreateError(error instanceof Error?error.message:"创建失败，请重试");return;}finally{setCreating(false);}}setTasks(old=>[task,...old]);setNewClassification({});setDraft("");setNewPlanned("");setNewDue("");setNewMinutes("");setShowAdd(false);}
 async function toggle(id:string){const t=tasks.find(t=>t.id===id);if(!t)return;if(online){try{await patchTask(id,{status:t.completed?"pending":"done"});}catch{setNotice("任务状态保存失败");}}else setTasks(old=>old.map(x=>x.id===id?{...x,completed:!x.completed,inProgress:false}:x));}
 async function remove(id:string){if(online){try{const r=await fetch(API+"/tasks/"+id,{method:"DELETE"});if(!r.ok)throw Error();}catch{setNotice("删除失败");return;}}setTasks(old=>old.filter(t=>t.id!==id));}
 const [allowSearch,setAllowSearch]=useState(false);
 const [sources,setSources]=useState<{title:string;url:string;retrievedAt:string}[]>([]);
 const [projectTitle,setProjectTitle]=useState("");
 const [projectTarget,setProjectTarget]=useState("");
 const [conversation,setConversation]=useState<{role:"user"|"assistant";content:string}[]>([]);
 async function ask(){if(!aiText.trim()||busy||saving)return;const message=aiText.trim();const messages=[...conversation,{role:"user" as const,content:message}];if(messages.length>23||messages.reduce((n,m)=>n+m.content.length,0)>36000){setAiReply("本次对话已达到长度上限，请开启新对话。");return;}setTaskDraft(null);setBatch([]);setBusy(true);try{const r=await fetch(API+"/ai/secretary",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages,today:localDay(new Date()),allowSearch})});const d=await r.json();if(!r.ok)throw Error(d.error||"请求失败");const reply=d.reply;setSources(old=>Array.from(new Map([...old,...(Array.isArray(d.sources)?d.sources as typeof old:[])].map(x=>[x.url,x])).values()).slice(-100));setConversation([...messages,{role:"assistant",content:reply}]);setAiReply(reply);if(d.kind==="draft"&&Array.isArray(d.drafts))setBatch(d.drafts.map((t:Pick<Task,"title"|"dueDate"|"priority"|"category"|"estimatedMinutes">)=>({...t,selected:true})));setAiText("");}catch(e){setAiReply(e instanceof Error?e.message:"请求失败，请重试");}finally{setBusy(false);}}
 async function parseTask(){if(!aiText.trim()||busy||saving)return;setBusy(true);setTaskDraft(null);setBatch([]);try{const now=new Date();const localDate=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;const r=await fetch(API+"/ai/task-draft",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:aiText,today:localDate})});const d=await r.json();if(!r.ok||!d.draft)throw Error(d.error||"无法解析任务");setTaskDraft(d.draft);setAiReply("请核对或编辑任务草稿，确认后才会保存。");}catch(e){setAiReply(e instanceof Error?e.message:"解析失败，请重试");}finally{setBusy(false)}}
 async function confirmTask(){if(!taskDraft||saving||busy||!online||!taskDraft.title.trim()||!taskDraft.category.trim()||!validMinutes(taskDraft.estimatedMinutes))return;setSaving(true);const task:Task={...taskDraft,title:taskDraft.title.trim(),category:taskDraft.category.trim(),id:crypto.randomUUID(),completed:false,createdAt:new Date().toISOString()};try{const r=await fetch(API+"/tasks",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(task)});if(!r.ok)throw Error();const result=await r.json();setTasks(prev=>[result.task,...prev]);void loadTaxonomy();setTaskDraft(null);setAiText("");setAiReply("任务已保存。");setTab("tasks");}catch{setAiReply("未能确认保存成功，请刷新任务列表核对后再试。");setTaskDraft(null);}finally{setSaving(false)}}

 async function breakdown(){if(!aiText.trim()||busy||saving)return;setBusy(true);setTaskDraft(null);setBatch([]);try{const now=new Date();const localDate=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;const r=await fetch(API+"/ai/task-breakdown",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:aiText,today:localDate})});const d=await r.json();if(!r.ok||!Array.isArray(d.drafts)||!d.drafts.length)throw Error(d.error||"拆解失败");setBatch(d.drafts.map((t:Pick<Task,"title"|"dueDate"|"priority"|"category"|"estimatedMinutes">)=>({...t,selected:true})));setAiReply("请编辑并勾选需要保存的任务。");}catch(e){setAiReply(e instanceof Error?e.message:"拆解失败");}finally{setBusy(false)}}
 function editBatch(i:number,patch:Partial<Pick<Task,"title"|"dueDate"|"priority"|"category"|"estimatedMinutes">&{selected:boolean}>){setBatch(prev=>prev.map((t,j)=>i===j?{...t,...patch}:t))}
 const selectedBatch=batch.filter(t=>t.selected);
 const missingPrerequisites=batch.some(t=>t.selected&&(t.dependsOn??[]).some(n=>!batch[n-1]?.selected));
 const validBatch=selectedBatch.length>0&&selectedBatch.every(t=>t.title.trim()&&t.category.trim()&&validMinutes(t.estimatedMinutes));
 async function confirmBatch(){if(!validBatch||saving||busy||!online)return;setSaving(true);const next:Task[]=selectedBatch.map(({selected,...t})=>({...t,title:t.title.trim(),category:t.category.trim(),id:crypto.randomUUID(),completed:false,createdAt:new Date().toISOString()}));try{const r=await fetch(API+"/tasks/batch",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tasks:next})});if(!r.ok)throw Error();const result=await r.json();setTasks(prev=>[...result.tasks,...prev]);void loadTaxonomy();setBatch([]);setAiText("");setAiReply("已保存 "+next.length+" 项任务。");setTab("tasks");}catch{setBatch([]);setAiReply("未能确认批量保存结果，请刷新任务列表核对后再试。");}finally{setSaving(false)}}
 async function saveProject(){if(!online||busy||saving||!projectTitle.trim()||!conversation.length||!validBatch||missingPrerequisites)return;if(!window.confirm("保存当前对话、调查来源及所选任务为项目？"))return;setSaving(true);try{const id=crypto.randomUUID();const ids=batch.map(()=>crypto.randomUUID());const next=batch.flatMap((t,i)=>t.selected?[{...t,id:ids[i],dependsOn:(t.dependsOn??[]).map(n=>ids[n-1]),waitDays:t.waitDays??0,completed:false,createdAt:new Date().toISOString()}]:[]);const r=await fetch(API+"/projects",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,title:projectTitle.trim(),goal:conversation.find(m=>m.role==="user")?.content||projectTitle,targetDate:projectTarget||null,conversation,sources,tasks:next})});if(!r.ok)throw Error((await r.json()).error||"保存失败");setTasks(old=>[...next,...old]);void fetch(API+"/tasks").then(response=>response.ok?response.json():null).then(data=>{if(data){const projectTasks=new Map<string,Task>((data.tasks as Task[]).map(task=>[task.id,task]));setTasks(old=>old.map(task=>next.some(created=>created.id===task.id)?projectTasks.get(task.id)??task:task));}}).catch(()=>{});void loadTaxonomy();setBatch([]);setConversation([]);setSources([]);setProjectTitle("");setProjectTarget("");setAiReply("项目已保存");setAssistant(false);setTab("goals");}catch(e){setAiReply(String(e)+"。请先核对项目列表，避免重复创建。");}finally{setSaving(false);}}
 const goalsProps={api:API,online,taxonomy,tagPending,onCreateTag:addTag};
 return <div className="app-shell" data-sidebar-collapsed={collapsed}>
  <a className="skip-link" href="#workspace-main" onClick={event=>{event.preventDefault();main.current?.focus();}}>跳至主内容</a>
  <aside className="workspace-sidebar">
   <div className="brand"><div className="brand-mark"><Command size={20} aria-hidden="true"/></div><span>DayFlow</span></div>
   <WorkspaceLinks page={tab} navigate={setTab}/>
   <button className="icon-button sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed?"展开侧栏":"收起侧栏"} title={collapsed?"展开侧栏":"收起侧栏"}><PanelLeft size={20}/></button>
  </aside>
  <main className="workspace-main" id="workspace-main" ref={main} tabIndex={-1} aria-label={pages.find(page=>page.id===tab)?.label}>
   <header className="topbar">
    <div className="mobile-brand"><div className="brand-mark"><Command size={17} aria-hidden="true"/></div>DayFlow</div>
    <div className="breadcrumb">{pages.find(page=>page.id===tab)?.label}</div>
    <button className="icon-button" onClick={searchTasks} aria-label="搜索任务" title="搜索任务"><Search size={20}/></button>
   </header>
   <div className="content">
   {notice&&<div className="notice" role="status">{notice}<button onClick={()=>setNotice("")} aria-label="关闭提示"><X size={15}/></button></div>}
   <div hidden={tab!=="today"}>
    <TodayWorkspace tasks={online?tasks:[]} date={todayForTasks} online={online} onEdit={setEditing}
     onPatch={patchTask} onCalendar={()=>setTab("calendar")}
     goals={<CurrentGoals key={`${goalVersion}:${todayGoalRevision}:${todayForTasks}`} {...goalsProps} date={todayForTasks} todayView/>}
     suggestions={<DailyPlan online={online}/>}/>
   </div>
   {tab==="calendar"&&<LightPlan goalVersion={goalVersion} tasks={tasks} online={online} onChange={patchTask} onDelete={remove} onEdit={setEditing} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={addTag} onReload={reloadTasks}/>}
   {tab==="goals"&&<>
    <ProjectsView createRequest={projectCreateRequest} onCreateRequestHandled={()=>setProjectCreateRequest(0)} api={API} online={online} tasks={tasks} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={addTag} onReload={reloadTasks} onEditTask={setEditing} renderPlan={(id,target)=><ProjectDatePreview key={id+":"+target} id={id} target={target} onReload={reloadTasks}/>}/>
    {online&&<CurrentGoals key={goalVersion} {...goalsProps} date={todayForTasks}
     onChanged={()=>setTodayGoalRevision(v=>v+1)}/>}
   </>}
   {tab==="more"&&<section>
    <h1>更多</h1>
    <div className="workspace-preferences">
     <label htmlFor="device-theme">外观主题</label>
     <select id="device-theme" value={theme} onChange={event=>selectTheme(event.target.value)}>
      <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
     </select>
    </div>
    <div className="workspace-actions">
     <button className="text-button" onClick={openSmart}>个人秘书</button>
     <button className="text-button" onClick={()=>setShowCreateMenu(true)}>新建选项</button>
     <button className="text-button" onClick={()=>setShowHelp(true)}>键盘快捷键</button>
    </div>
    <p className="sync-status"><span aria-hidden="true" className={online?"status-dot":"status-dot offline"}/>{online?"已连接数据库":"演示模式 · API 未连接"}</p>
    <details><summary>时间设置</summary><CapacitySettings/></details>
    {online&&<details className="settings-taxonomy"><summary>分类与标签管理</summary>{taxonomyError&&<p role="alert">{taxonomyError} <button className="text-button" onClick={()=>void loadTaxonomy()}>重试</button></p>}{taxonomy.categories.length>0&&<TaxonomyManager api={API} taxonomy={taxonomy} onChange={setTaxonomy}/>}</details>}
    {online&&<DeletedTasks onRestore={t=>setTasks(old=>[t,...old.filter(x=>x.id!==t.id)])}/>}
    <LogoutButton/>
   </section>}
   {tab==="tasks"&&<><div className="eyebrow">保持清晰，持续前进</div><div className="page-heading"><div><h1>任务清单</h1><p>把想法变成行动，把行动变成习惯。</p></div></div><div className="toolbar"><div className="search-box"><Search size={17}/><input ref={searchInput} id="task-search" aria-label="搜索任务" placeholder="搜索任务..." value={query} onChange={e=>setQuery(e.target.value)}/></div><span className="muted">{visible.length} 项任务</span></div>
   {online&&<details className="task-filter-panel"><summary>筛选任务{(categoryFilter||tagFilter)?"（已启用）":""}</summary><div className="taxonomy-filters">
    <select aria-label="按分类筛选" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}>
     <option value="">全部分类</option><CategoryOptions categories={taxonomy.categories} forFilter/>
    </select>
    <select aria-label="按标签筛选" value={tagFilter} onChange={e=>setTagFilter(e.target.value)}>
     <option value="">全部标签</option>
     {taxonomy.tags.map(tag=><option key={tag.id} value={tag.id}>{tag.name}{tag.archivedAt?"（已归档）":""}</option>)}
    </select>
    {(categoryFilter||tagFilter)&&<button className="text-button" onClick={()=>{setCategoryFilter("");setTagFilter("");}}>清除筛选</button>}
   </div></details>}
   {online&&taxonomyError&&<p role="alert">{taxonomyError} <button className="text-button" onClick={()=>void loadTaxonomy()}>重试</button></p>}
   <div className="toolbar" role="group" aria-label="任务范围">{(["all","today","unscheduled"] as const).map(scope=><button key={scope} aria-pressed={taskScope===scope} className={taskScope===scope?"primary-button":"text-button"} onClick={()=>setTaskScope(scope)}>{scope==="all"?"全部":scope==="today"?"今日":"待安排"}</button>)}</div><div className="task-list card-list"><h3>未完成 · {visible.filter(t=>!t.completed).length}</h3>{visible.filter(t=>!t.completed).map(t=><TaskRow key={t.id} task={{...t,category:taxonomy.categories.find(c=>c.id===t.categoryId)?.name??t.category}} tags={taxonomy.tags.filter(tag=>t.tagIds?.includes(tag.id))} onToggle={toggle} onDelete={remove} onEdit={()=>setEditing(t)} online={online} onSchedule={async date=>{await patchTask(t.id,{plannedDate:date});}}/>)}{!visible.some(t=>!t.completed)&&<Empty text="没有符合条件的未完成任务。"/>}</div>{visible.some(t=>t.completed)&&<details className="task-filter-panel" open={query.trim()||categoryFilter||tagFilter?true:undefined}><summary>已完成 · {visible.filter(t=>t.completed).length}</summary><div className="task-list card-list">{visible.filter(t=>t.completed).map(t=><TaskRow key={t.id} task={{...t,category:taxonomy.categories.find(c=>c.id===t.categoryId)?.name??t.category}} tags={taxonomy.tags.filter(tag=>t.tagIds?.includes(tag.id))} onToggle={toggle} onDelete={remove} onEdit={()=>setEditing(t)} online={online} onSchedule={async date=>{await patchTask(t.id,{plannedDate:date});}}/>)}</div></details>}</>}
   {tab==="more"&&<details><summary>任务总结</summary><div className="summary-card"><div><span>任务完成率</span><h2>{progress}%</h2><p>已完成 {done} 项任务，共有 {tasks.length} 项任务记录。</p></div><div className="summary-bar"><span style={{width:progress+"%"}}/></div></div><div className="insight-grid"><div className="mini-card"><span>已完成</span><b>{done}<small> 项</small></b></div><div className="mini-card"><span>待处理</span><b>{pending.length}<small> 项</small></b></div><div className="mini-card"><span>总任务</span><b>{tasks.length}<small> 项</small></b></div></div><div className="reflection"><Sparkles size={18}/><div><b>给今天的自己一句话</b><p>完成比完美更重要。为已经付出的努力点个赞。</p></div></div></details>}
  </div></main>
  <QuickCreate manual={openManual} smart={openSmart} menu={()=>setShowCreateMenu(true)}/>
  {showHelp&&<WorkspaceDialog label="键盘快捷键" variant="modal" onClose={()=>setShowHelp(false)}>
   <div className="modal-head"><h3>键盘快捷键</h3><button className="icon-button" aria-label="关闭" onClick={()=>setShowHelp(false)}><X size={18}/></button></div>
   <ul><li>Alt + 1–5 切换主页面</li><li>N 手动创建任务</li><li>/ 搜索任务</li><li>空格 激活聚焦按钮</li><li>Ctrl + Enter 保存手动创建表单</li><li>Esc 关闭弹层</li><li>? 显示键盘快捷键</li></ul>
  </WorkspaceDialog>}
  {editing&&<TaskEditor key={editing.id} task={editing} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={addTag} online={online} onClose={()=>setEditing(null)} onSave={async patch=>{await patchTask(editing.id,patch);setEditing(null);}}/>}
  {showCreateMenu&&<WorkspaceDialog label="新建" variant="modal" onClose={()=>setShowCreateMenu(false)}><div className="modal-head"><h3>新建</h3><button className="icon-button" aria-label="关闭" onClick={()=>setShowCreateMenu(false)}><X size={18}/></button></div><div className="project-actions"><button className="primary-button" onClick={openManual}>普通任务</button><button className="primary-button" disabled={!online} onClick={()=>{setShowCreateMenu(false);setTab("goals");setProjectCreateRequest(v=>v+1)}}>项目</button><button className="primary-button" disabled={!online} onClick={()=>{setShowCreateMenu(false);setKind("flexible");setShowAdd(true)}}>灵活目标</button><button className="text-button" onClick={openSmart}>智能录入</button></div></WorkspaceDialog>}{showAdd&&<WorkspaceDialog label={kind==="flexible"?"创建灵活目标":"手动创建"} variant="modal taxonomy-modal" onClose={()=>{if(!creating&&!tagPending)setShowAdd(false);}}><form onSubmit={e=>{e.preventDefault();void addTask();}} onKeyDown={e=>{if(e.ctrlKey&&e.key==="Enter"&&!e.nativeEvent.isComposing&&!e.defaultPrevented){e.preventDefault();e.currentTarget.requestSubmit();}}}><div className="modal-head"><h3>{kind==="normal"?"新建任务":"新建灵活目标"}</h3><button className="icon-button" type="button" aria-label="关闭" disabled={creating||tagPending} onClick={()=>setShowAdd(false)}><X size={18}/></button></div><label htmlFor="new-item-title">{kind==="normal"?"任务名称":"目标名称"}</label><input id="new-item-title" data-initial-focus value={draft} onChange={e=>setDraft(e.target.value)} placeholder="例如：完成项目方案初稿"/>{kind==="normal"?<><label>计划执行日期（选填）</label><input type="date" value={newPlanned} onChange={e=>setNewPlanned(e.target.value)}/><label>截止日期（选填）</label><input type="date" value={newDue} onChange={e=>setNewDue(e.target.value)}/></>:<><label>周期</label><select value={cycle} onChange={e=>setCycle(e.target.value)}><option value="day">每天</option><option value="week">每周</option><option value="month">每月</option></select><label>目标次数</label><input type="number" min={1} max={1000} step={1} value={target} onChange={e=>setTarget(e.target.value)}/><label><input type="checkbox" checked={repeatGoal} onChange={e=>setRepeatGoal(e.target.checked)}/> 下一周期自动延续</label></>}<label>{kind==="flexible"?"每次预计耗时（分钟，选填）":"预计耗时（分钟，选填）"}</label><input type="number" min={1} max={10080} step={1} value={newMinutes} onChange={e=>setNewMinutes(e.target.value)} placeholder="未估时"/>{kind==="normal"&&<><label>优先级</label><div className="priority-options">{(["low","medium","high"] as const).map(p=><button key={p} type="button" aria-pressed={priority===p} className={priority===p?"chosen":""} onClick={()=>setPriority(p)}>{p==="low"?"低":p==="medium"?"中":"高"}</button>)}</div></>}{online&&<details><summary>分类与标签</summary><ClassificationFields taxonomy={taxonomy} value={newClassification} onChange={setNewClassification} onCreateTag={addTag}/></details>}{createError&&<p role="alert">{createError}</p>}<button className="primary-button full" type="submit" disabled={creating||tagPending||!draft.trim()||(kind==="flexible"&&(!online||!Number.isInteger(Number(target))||Number(target)<1||Number(target)>1000))||(newMinutes!==""&&(!Number.isInteger(Number(newMinutes))||Number(newMinutes)<1||Number(newMinutes)>10080))}>{creating?"保存中…":kind==="flexible"?"创建目标":"创建任务"}</button></form></WorkspaceDialog>}
  {assistant&&<WorkspaceDialog label="智能录入与个人秘书" variant="assistant-panel" onClose={()=>setAssistant(false)}><div className="assistant-head"><div className="assistant-avatar"><Sparkles size={18}/></div><div><b>DayFlow AI</b><small>AI 个人秘书</small></div><button className="icon-button" aria-label="关闭" onClick={()=>setAssistant(false)}><X size={19}/></button></div><div className="assistant-body"><button className="text-button" disabled={busy||saving} onClick={()=>{if((conversation.length||batch.length||taskDraft)&&!window.confirm("开启新对话并清空当前未保存草稿？"))return;setConversation([]);setSources([]);setProjectTitle("");setProjectTarget("");setBatch([]);setTaskDraft(null);setAiReply("你好，请告诉我你的目标。");}}>新对话</button>{conversation.slice(0,-1).map((m,i)=><div key={i} className="assistant-message" style={{whiteSpace:"pre-wrap"}}><b>{m.role==="user"?"我":"个人秘书"}</b><p>{m.content}</p></div>)}<div className="assistant-message" style={{whiteSpace:"pre-wrap"}}>{aiReply}</div><label><input type="checkbox" checked={allowSearch} disabled={busy||saving} onChange={e=>setAllowSearch(e.target.checked)}/> 允许本次会话自动联网（最多3次搜索/轮）</label>{sources.length>0&&<div className="assistant-message"><b>本次对话累计搜索资料（网页摘要，非全文核实）</b>{sources.map((s,i)=><p key={s.url}>{i+1}. <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a><br/><small>查询时间：{s.retrievedAt}</small></p>)}</div>}{taskDraft&&<div className="assistant-message"><b>待确认任务 · 可编辑</b><fieldset disabled={saving||busy} style={{border:0,padding:0,margin:"12px 0",display:"grid",gap:10,minWidth:0}}><label>任务名称<input style={{display:"block",width:"100%",boxSizing:"border-box"}} value={taskDraft.title} maxLength={240} onChange={e=>setTaskDraft({...taskDraft,title:e.target.value})}/></label><label>截止日期<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="date" value={taskDraft.dueDate||""} onChange={e=>setTaskDraft({...taskDraft,dueDate:e.target.value||null})}/></label><button type="button" className="text-button" onClick={()=>setTaskDraft({...taskDraft,dueDate:null})}>清空截止日期</button><label>优先级<select style={{display:"block",width:"100%"}} value={taskDraft.priority} onChange={e=>setTaskDraft({...taskDraft,priority:e.target.value as Task["priority"]})}><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label><label>分类<input style={{display:"block",width:"100%",boxSizing:"border-box"}} value={taskDraft.category} maxLength={80} onChange={e=>setTaskDraft({...taskDraft,category:e.target.value})}/></label><label>预计耗时（分钟，可留空）<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="number" min={1} max={10080} step={1} value={taskDraft.estimatedMinutes??""} onChange={e=>setTaskDraft({...taskDraft,estimatedMinutes:e.target.value===""?null:Number(e.target.value)})}/></label></fieldset>{(!taskDraft.title.trim()||!taskDraft.category.trim()||!validMinutes(taskDraft.estimatedMinutes))&&<p role="alert">任务名称和分类不能为空，耗时须为1至10080的整数分钟或留空。</p>}<button className="primary-button" disabled={saving||busy||!online||!taskDraft.title.trim()||!taskDraft.category.trim()||!validMinutes(taskDraft.estimatedMinutes)} onClick={confirmTask}>{saving?"保存中…":"确认创建"}</button> <button className="text-button" disabled={saving} onClick={()=>{setTaskDraft(null);setAiReply("已取消，未创建任务。")}}>取消</button>{!online&&<p>数据库未连接，暂不能保存。</p>}</div>}{batch.length>0&&<div className="assistant-message"><b>智能拆解 · {selectedBatch.length}/{batch.length} 项已选择</b><p>已知预计耗时合计：{selectedBatch.reduce((sum,t)=>sum+(validMinutes(t.estimatedMinutes)?t.estimatedMinutes??0:0),0)} 分钟（{selectedBatch.filter(t=>t.estimatedMinutes==null).length} 项未估时）</p><fieldset disabled={saving||busy} style={{border:0,padding:0,minWidth:0}}><button className="text-button" onClick={()=>setBatch(prev=>prev.map(t=>({...t,selected:true})))}>全选</button> <button className="text-button" onClick={()=>setBatch(prev=>prev.map(t=>({...t,selected:false})))}>取消全选</button>{batch.map((t,i)=><div key={i} style={{borderTop:"1px solid #ddd",padding:"12px 0",display:"grid",gap:8}}><label><input type="checkbox" checked={t.selected} onChange={e=>editBatch(i,{selected:e.target.checked})}/> 任务 {i+1}</label>{!!t.dependsOn?.length&&<small>前置任务：{t.dependsOn.map(n=>batch[n-1]?.title??("任务 "+n)).join("、")}</small>}{!!t.waitDays&&<small>执行后预计外部等待：{t.waitDays} 天（不计入人工耗时）</small>}<label>任务名称<input style={{display:"block",width:"100%",boxSizing:"border-box"}} maxLength={240} value={t.title} onChange={e=>editBatch(i,{title:e.target.value})}/></label><label>截止日期<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="date" value={t.dueDate||""} onChange={e=>editBatch(i,{dueDate:e.target.value||null})}/></label><button className="text-button" onClick={()=>editBatch(i,{dueDate:null})}>清空截止日期</button><label>优先级<select value={t.priority} onChange={e=>editBatch(i,{priority:e.target.value as Task["priority"]})}><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label><label>分类<input style={{display:"block",width:"100%",boxSizing:"border-box"}} maxLength={80} value={t.category} onChange={e=>editBatch(i,{category:e.target.value})}/></label><label>预计耗时（分钟，可留空）<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="number" min={1} max={10080} step={1} value={t.estimatedMinutes??""} onChange={e=>editBatch(i,{estimatedMinutes:e.target.value===""?null:Number(e.target.value)})}/></label></div>)}</fieldset>{!validBatch&&<p>请选择任务，填写名称和分类，耗时须为1至10080的整数分钟或留空。</p>}{!online&&<p>数据库未连接，暂不能保存。</p>}<button className="primary-button" disabled={!validBatch||saving||busy||!online} onClick={confirmBatch}>{saving?"保存中…":"确认创建 "+selectedBatch.length+" 项任务"}</button>{conversation.length>0&&<fieldset disabled={busy||saving} style={{display:"grid",gap:8,marginTop:12}}><legend>或保存为个人事务</legend>{missingPrerequisites&&<p role="alert">所选任务缺少前置任务，请重新勾选相关任务。</p>}<label>项目名称<input value={projectTitle} maxLength={240} onChange={e=>setProjectTitle(e.target.value)}/></label><label>目标日期（可选）<input type="date" value={projectTarget} onChange={e=>setProjectTarget(e.target.value)}/></label><button className="primary-button" disabled={!online||!validBatch||missingPrerequisites||!projectTitle.trim()} onClick={saveProject}>保存为项目</button></fieldset>} <button className="text-button" disabled={saving} onClick={()=>{setBatch([]);setAiReply("已取消，未创建任务。")}}>取消</button></div>}<div className="assistant-note">直接发送目标，秘书会判断是否需要澄清或拆解。任务草稿需确认后保存；当前对话仅保留在本次页面；联网需授权及服务端配置。</div></div><VoiceInput disabled={busy||saving} onText={text=>setAiText(old=>old+(old?" ":"")+text)}/><div className="assistant-input"><input data-initial-focus aria-label="智能录入内容" value={aiText} onChange={e=>setAiText(e.target.value)} disabled={busy||saving} placeholder="告诉我你正在计划什么..." onKeyDown={e=>e.key==="Enter"&&ask()}/><button onClick={ask} disabled={busy||saving||!aiText.trim()} aria-label="发送聊天"><Send size={17}/></button><button onClick={parseTask} disabled={busy||saving||!aiText.trim()} aria-label="解析任务"><Plus size={17}/></button><button onClick={breakdown} disabled={busy||saving||!aiText.trim()} aria-label="智能拆解" title="智能拆解"><Sparkles size={17}/></button></div></WorkspaceDialog>}
 </div>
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
function DeletedTasks({onRestore}:{onRestore:(task:Task)=>void}){
 const [tasks,setTasks]=useState<Task[]|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 async function load(){
  setBusy(true);setError("");
  try{
   const r=await fetch(API+"/tasks/deleted");
   if(!r.ok)throw Error();
   setTasks((await r.json()).tasks);
  }catch{setError("读取已删除任务失败，请重试。");}
  finally{setBusy(false);}
 }
 async function restore(id:string){
  setBusy(true);setError("");
  try{
   const r=await fetch(API+"/tasks/"+id+"/restore",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
   if(!r.ok)throw Error();
   onRestore((await r.json()).task);
   setTasks(old=>old?.filter(t=>t.id!==id)??null);
  }catch{setError("恢复失败，请刷新列表后重试。");}
  finally{setBusy(false);}
 }
 return <details onToggle={e=>{if(e.currentTarget.open&&!busy)void load();}}>
  <summary>已删除任务</summary>
  <button className="text-button" disabled={busy} onClick={load}>刷新</button>
  {busy&&<p role="status">正在处理…</p>}
  {error&&<p role="alert">{error}</p>}
  {!busy&&!error&&tasks?.length===0&&<p>暂无已删除任务。</p>}
  {tasks?.map(t=><div className="task-row" key={t.id}>
   <span className="task-info">{t.title}</span>
   {t.deletedWithProject?<small>随项目恢复</small>:<button className="text-button" disabled={busy} onClick={()=>restore(t.id)}>恢复</button>}
  </div>)}
 </details>;
}

function TaskRow({task,tags,onToggle,onDelete,onEdit,onSchedule,online}:{task:Task;tags?:Taxonomy["tags"];onToggle:(id:string)=>Promise<void>;onDelete:(id:string)=>Promise<void>;onEdit:()=>void;onSchedule:(date:string|null)=>Promise<void>;online:boolean}){const [busy,setBusy]=useState(false);const lock=useRef(false);const [error,setError]=useState("");async function act(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError("");try{await fn();}catch{setError("保存失败，请重试");}finally{lock.current=false;setBusy(false);}}return <div className={"task-row "+(task.completed?"completed":"")}><button className="check-button" disabled={busy} aria-label={task.completed?"撤销完成":"完成任务"} onClick={()=>void act(()=>onToggle(task.id))}>{task.completed?<CheckCircle2 size={20}/>:<Circle size={20}/>}</button><div className="task-info"><button className="text-button" disabled={busy} onClick={onEdit} style={{textAlign:"left",padding:0,fontWeight:600}}>{task.title}</button><div><span className={"priority "+task.priority}>{task.priority==="high"?"高优先级":task.priority==="medium"?"中优先级":"低优先级"}</span>{!task.completed&&task.estimatedMinutes!=null&&<span className="task-category">预计 {task.estimatedMinutes} 分钟</span>}{task.completed&&<span className="task-category">{task.actualMinutes!=null?`实际 ${task.actualMinutes} 分钟`:"实际耗时未记录"}</span>}{task.completed&&task.completedAt&&<span className="task-category">完成 · {localDay(new Date(task.completedAt))}</span>}{!task.completed&&task.dueDate&&<span className={task.dueDate.slice(0,10)<localDay(new Date())?"priority high":"task-category"}>{task.dueDate.slice(0,10)<localDay(new Date())?"已逾期 · ":task.dueDate.slice(0,10)===localDay(new Date())?"今天截止 · ":"截止 · "}{task.dueDate.slice(0,10)}</span>}{!task.completed&&<span className="task-category">{task.plannedDate?"计划 · "+task.plannedDate:"待安排"}</span>}</div></div><details className="task-row-actions"><summary aria-label="任务操作">⋯</summary><div className="task-row-menu"><button className="text-button" disabled={busy} onClick={onEdit}>编辑</button>{online&&!task.completed&&<><button className="text-button" disabled={busy} onClick={()=>void act(()=>onSchedule(localDay(new Date())))}>安排今天</button><button className="text-button" disabled={busy} onClick={()=>{const d=new Date();d.setDate(d.getDate()+1);void act(()=>onSchedule(localDay(d)));}}>安排明天</button><button className="text-button" disabled={busy||!task.plannedDate} onClick={()=>void act(()=>onSchedule(null))}>取消安排</button></>}<button className="text-button" disabled={busy} onClick={()=>{if(window.confirm("删除任务「"+task.title+"」？"))void act(()=>onDelete(task.id));}}>删除任务</button></div>{(task.category&&task.category!=="收件箱"||!!tags?.length)&&<small className="muted">{[task.category==="收件箱"?"":task.category,...(tags??[]).map(tag=>tag.name)].filter(Boolean).join(" · ")}</small>}</details>{error&&<small role="alert">{error}</small>}</div>}
function Empty({text}:{text:string}){return <div className="empty-inline"><Check size={18}/>{text}</div>}

type Preferences={workdays:number[];wake:string;sleep:string;start:string;end:string;lunchStart:string;lunchEnd:string;focus:number;rest:number;buffer:number;unknown:number};
export function TimePreferences(){
 const [p,setP]=useState<Preferences|null>(null);
 const [status,setStatus]=useState("正在读取设置…");
 const [saving,setSaving]=useState(false);
 const [configured,setConfigured]=useState(false);
 const [reload,setReload]=useState(0);
 useEffect(()=>{let active=true;setP(null);setStatus("正在读取设置…");fetch(API+"/time-preferences").then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{if(active){setP(d.preferences);setConfigured(d.configured);setStatus("");}}).catch(()=>{if(active)setStatus("读取失败，请检查数据库连接或是否已执行迁移。");});return()=>{active=false};},[reload]);
 if(!p)return <section><h1>个人时间偏好</h1><p role="status">{status}</p><button className="text-button" onClick={()=>setReload(v=>v+1)}>重新读取</button></section>;
 const edit=<K extends keyof Preferences,>(key:K,value:Preferences[K])=>{setP(old=>old?{...old,[key]:value}:old);setStatus("有未保存的修改");};
 const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
 const valid=[p.wake,p.sleep,p.start,p.end,p.lunchStart,p.lunchEnd].every(v=>clock.test(v))&&p.wake<=p.start&&p.start<p.end&&p.end<=p.sleep&&p.start<=p.lunchStart&&p.lunchStart<=p.lunchEnd&&p.lunchEnd<=p.end&&([[p.focus,5,180],[p.rest,0,60],[p.buffer,0,50],[p.unknown,1,480]]).every(([v,min,max])=>Number.isInteger(v)&&v>=min&&v<=max);
 const minutes=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));
 const available=valid?minutes(p.end)-minutes(p.start)-minutes(p.lunchEnd)+minutes(p.lunchStart):0;
 const budget=Math.floor(available*(100-p.buffer)/100);
 async function save(){if(!valid||saving||!p)return;setSaving(true);try{const r=await fetch(API+"/time-preferences",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});if(!r.ok)throw Error();const d=await r.json();setP(d.preferences);setConfigured(true);setStatus("时间偏好已保存");}catch{setStatus("保存未确认，请重试或重新读取核对。");}finally{setSaving(false);}}
 const times=[["wake","起床时间"],["sleep","睡觉时间"],["start","任务开始"],["end","任务结束"],["lunchStart","午休开始"],["lunchEnd","午休结束"]] as const;
 const numbers=[["focus","专注时长（分钟）",5,180],["rest","休息间隔（分钟）",0,60],["buffer","弹性时间（%）",0,50],["unknown","未估时任务默认分钟数",1,480]] as const;
 return <section><div className="page-heading"><div><h1>个人时间偏好</h1><p>设置每日计划的时间边界。</p></div></div>{!configured&&<p>以下为建议默认值，确认保存后才成为你的偏好。</p>}<fieldset disabled={saving} style={{border:0,padding:0,margin:0,minWidth:0,display:"grid",gap:16}}><div className="mini-card"><h3>每周工作日</h3><div style={{display:"flex",flexWrap:"wrap",gap:12}}>{["一","二","三","四","五","六","日"].map((d,i)=><label key={i}><input type="checkbox" checked={p.workdays.includes(i+1)} onChange={e=>edit("workdays",e.target.checked?[...p.workdays,i+1].sort():p.workdays.filter(v=>v!==i+1))}/> 周{d}</label>)}</div><p>未勾选的日期不作为默认工作日。</p></div><div className="mini-card"><h3>日常作息与任务时间</h3><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:12}}>{times.map(([k,label])=><label key={k}>{label}<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="time" value={p[k]} onChange={e=>edit(k,e.target.value)}/></label>)}</div><p>仅支持同日作息；午休起止相同表示无午休。</p></div><div className="mini-card"><h3>专注与弹性</h3><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:12}}>{numbers.map(([k,label,min,max])=><label key={k}>{label}<input style={{display:"block",width:"100%",boxSizing:"border-box"}} type="number" min={min} max={max} step={1} value={Number.isNaN(p[k])?"":p[k]} onChange={e=>edit(k,e.target.value===""?NaN:Number(e.target.value))}/></label>)}</div></div></fieldset>{valid?<div className="mini-card"><h3>工作日时间预算</h3><p>扣除午休：{available} 分钟</p><p>预留弹性后：{budget} 分钟</p><p>尚未扣除专注后的休息间隔。</p></div>:<p role="alert">请检查时间顺序和数值范围，暂不支持跨午夜作息。</p>}<div style={{display:"flex",gap:12,marginTop:16}}><button className="primary-button" disabled={!valid||saving} onClick={save}>{saving?"保存中…":"保存时间偏好"}</button><button className="text-button" disabled={saving} onClick={()=>setReload(v=>v+1)}>放弃修改并重新读取</button></div><p role="status">{status}</p></section>;
}

type PlanDraft={date:string;source:"ai"|"rules";reason:string;workday:boolean;available:number;budget:number;used:number;configured:boolean;dayStart:string;dayEnd:string;lunchStart:string;lunchEnd:string;blocks:{kind:"task"|"rest";start:string;end:string;taskId?:string;title:string;category?:string;priority?:"high"|"medium"|"low";dueDate?:string|null;estimatedMinutes?:number;status?:"pending"|"active"|"done"|"skipped";actualMinutes?:number}[];unscheduled:{id:string;title:string;minutes:number;reason:string}[]};
function localDay(now:Date){return now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0");}
export function DailyPlan({online}:{online:boolean}){
 const [date,setDate]=useState(()=>localDay(new Date()));
 const [plan,setPlan]=useState<PlanDraft|null>(null);
 const [busy,setBusy]=useState(false);
 const [saved,setSaved]=useState(false);
 const [delay,setDelay]=useState(0);const [proposal,setProposal]=useState<PlanDraft|null>(null);
 async function adjust(useAI:boolean){if(!saved||!plan||busy)return;setBusy(true);setError("");setProposal(null);try{const r=await fetch(API+"/ai/daily-plan",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({date,useAI,adjust:true,delay})});const d=await r.json();if(!r.ok)throw Error(d.error);setProposal(d);}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function load(){setBusy(true);setError("");try{const r=await fetch(API+"/daily-schedules/"+date);const d=await r.json();if(!r.ok)throw Error(d.error);setProposal(null);setPlan(d.plan);setSaved(!!d.plan);if(!d.plan)setError("该日期没有已保存计划");}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function save(){if(!plan||!window.confirm("确认保存并覆盖该日期的已有计划？"))return;setBusy(true);setError("");try{const r=await fetch(API+"/daily-schedules/"+date,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(plan)});const d=await r.json();if(!r.ok)throw Error(d.error);setPlan(d.plan);setSaved(true);}catch(e){setError(e instanceof Error?e.message:"保存失败");}finally{setBusy(false);}}
 const [error,setError]=useState("");
 const today=localDay(new Date());
 const past=!!date&&date<today;
 async function generate(useAI:boolean){
 if(date<localDay(new Date())){setError("不能为过去的日期生成计划，请选择今天或未来日期");setPlan(null);return;}
 if(busy||!date||!online)return;
 if(plan&&!saved&&!window.confirm("放弃当前草稿？"))return;
 setBusy(true);setProposal(null);setPlan(null);setSaved(false);setError("");
 try{const now=new Date();const notBefore=date===localDay(now)?String(now.getHours()).padStart(2,"0")+":"+String(now.getMinutes()).padStart(2,"0"):undefined;
 const r=await fetch(API+"/ai/daily-plan",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({date,useAI,notBefore})});
 const d=await r.json();if(!r.ok)throw Error(d.error||"生成失败");setPlan(d);
 }catch(e){setError(e instanceof Error?e.message:"生成失败，请重试");}finally{setBusy(false);}
 }
 return <section className="section"><div className="mini-card"><h3>智能每日计划</h3><p>根据已保存的时间偏好和未完成任务生成草稿，不会自动保存。</p><label>计划日期 <input type="date" value={date} disabled={busy} onChange={e=>{if(plan&&!saved&&!window.confirm("放弃当前草稿？"))return;setDate(e.target.value);setProposal(null);setPlan(null);setSaved(false);setError("");}}/></label>{past&&<p role="alert">历史日期仅可查看已保存计划。</p>}<div style={{display:"flex",flexWrap:"wrap",gap:8,margin:"12px 0"}}><button className="primary-button" disabled={busy||!online||!date||past} onClick={()=>generate(true)}><Sparkles size={16}/> AI 生成计划</button><button className="text-button" disabled={busy||!online||!date||past} onClick={()=>generate(false)}>基础规则生成（不调用 AI）</button><button className="text-button" disabled={busy||!online||!date} onClick={()=>{if(!plan||saved||window.confirm("放弃当前草稿？"))void load();}}>读取已保存计划</button></div>{busy&&<p role="status">正在处理计划，请稍候…</p>}{!online&&<p>数据库未连接，暂不能生成。</p>}{error&&<p role="alert">{error}</p>}{plan&&<div><h3>{plan.date} · {saved?"已保存计划":"未保存草稿"}</h3><p>{plan.reason}</p>{!plan.configured&&<p>尚未保存时间偏好，本次使用建议默认值。</p>}{!plan.workday&&<p>所选日期为非工作日，默认不安排任务。</p>}{saved&&date===today&&<div><h3>动态调整剩余计划</h3><label>临时事务占用分钟 <input type="number" min={0} max={720} value={delay} onChange={e=>{setDelay(Number(e.target.value));setProposal(null);}}/></label><button className="text-button" disabled={busy||!Number.isInteger(delay)||delay<0||delay>720} onClick={()=>adjust(false)}>免费规则调整</button><button className="primary-button" disabled={busy||!Number.isInteger(delay)||delay<0||delay>720} onClick={()=>adjust(true)}>AI 调整</button></div>}{proposal&&<div style={{border:"1px solid #94a3b8",padding:12}}><h3>调整方案对比</h3><p>{proposal.reason}</p><p>原计划 {plan.used} 分钟 / {plan.blocks.length} 段；调整后 {proposal.used} 分钟 / {proposal.blocks.length} 段</p><h4>调整后日程</h4>{proposal.blocks.map((b,i)=><p key={i}>{b.start}–{b.end} {b.title}</p>)}<h4>未安排任务</h4>{proposal.unscheduled.map(t=><p key={t.id}>{t.title} · {t.minutes} 分钟</p>)}<button className="primary-button" onClick={()=>{setPlan(proposal);setSaved(false);setProposal(null);}}>接受调整草稿</button><button className="text-button" onClick={()=>setProposal(null)}>保留原计划</button></div>}<PlanTimeline key={plan.date} plan={plan} editable={!past&&!busy&&!proposal} onEdit={p=>{setPlan(p);setSaved(false);}}/>{!past&&<button className="primary-button" disabled={busy||saved} onClick={save}>确认保存计划</button>}<button className="text-button" onClick={()=>{if(saved||window.confirm("放弃未保存草稿？"))setPlan(null);}}>关闭计划</button></div>}</div></section>;
}

function PlanTimeline({plan,editable,onEdit}:{plan:PlanDraft;editable:boolean;onEdit:(p:PlanDraft)=>void}){
 const [view,setView]=useState<"timeline"|"list">("timeline");
 const [selected,setSelected]=useState<number|null>(null);
 const [status,setStatus]=useState<"pending"|"active"|"done"|"skipped">("pending");const [actual,setActual]=useState("");
 const [editStart,setEditStart]=useState("");const [editEnd,setEditEnd]=useState("");const [editError,setEditError]=useState("");
 const [addId,setAddId]=useState("");const [addStart,setAddStart]=useState("");const [addEnd,setAddEnd]=useState("");
 function open(i:number){setSelected(i);setStatus(plan.blocks[i].status??"pending");setActual(plan.blocks[i].actualMinutes?.toString()??"");setEditStart(plan.blocks[i].start);setEditEnd(plan.blocks[i].end);setEditError("");}
 useEffect(()=>{if(selected===null)return;const fn=(e:KeyboardEvent)=>{if(e.key==="Escape")setSelected(null);};window.addEventListener("keydown",fn);return()=>window.removeEventListener("keydown",fn);},[selected]);
 const [now,setNow]=useState(()=>new Date());
 useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),15000);return()=>clearInterval(timer)},[]);
 const m=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));
 const fmt=(n:number)=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
 const start=m(plan.dayStart),end=m(plan.dayEnd),span=end-start;
 const duration=(b:PlanDraft["blocks"][number])=>m(b.end)-m(b.start);
 const taskMinutes=plan.blocks.filter(b=>b.kind==="task").reduce((n,b)=>n+duration(b),0);
 const restMinutes=plan.blocks.filter(b=>b.kind==="rest").reduce((n,b)=>n+duration(b),0);
 const colors=["#4338ca","#0f766e","#7e22ce","#9a3412","#0369a1","#be185d"];
 const color=(category:string)=>colors[Array.from(category).reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%colors.length];
 const categories=Array.from(new Set(plan.blocks.filter(b=>b.kind==="task").map(b=>b.category||"未分类")));
 const current=now.getHours()*60+now.getMinutes();
 const showNow=plan.date===localDay(now)&&current>=start&&current<=end;
 const detail=selected===null?null:plan.blocks[selected];
 const locked=(b:PlanDraft["blocks"][number])=>plan.date===localDay(new Date())&&m(b.start)<=new Date().getHours()*60+new Date().getMinutes()||!!b.status&&b.status!=="pending";
 const ticks=Array.from(new Set([start,...Array.from({length:Math.max(0,Math.ceil(end/60)-Math.floor(start/60)-1)},(_,i)=>(Math.floor(start/60)+i+1)*60),end])).sort((a,b)=>a-b);
 function apply(blocks:PlanDraft["blocks"],unscheduled=plan.unscheduled){
 if(blocks.some(b=>!plan.blocks.includes(b)&&plan.date===localDay(new Date())&&m(b.start)<new Date().getHours()*60+new Date().getMinutes())){setEditError("不能新增或移动日程至已过去时间");return;}
 const sorted=[...blocks].sort((a,b)=>a.start.localeCompare(b.start));let last=plan.dayStart,used=0;
 for(const b of sorted){if(!plan.workday||!b.start||!b.end||b.start<last||b.start>=b.end||b.end>plan.dayEnd||(plan.lunchStart<plan.lunchEnd&&b.start<plan.lunchEnd&&b.end>plan.lunchStart)){setEditError("时间冲突、超出工作时段或占用午休");return;}used+=duration(b);last=b.end;}
 if(used>plan.budget){setEditError("超过时间预算");return;}onEdit({...plan,blocks:sorted,used,unscheduled});setSelected(null);setEditError("");setAddId("");}
 const pos=(n:number)=>(n-start)/span*100+"%";
 return <div style={{minWidth:0}}>
 <p>可用 {plan.available} 分钟 · 预算 {plan.budget} 分钟 · 已安排（含休息）{plan.used} 分钟</p>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(100px,1fr))",gap:8,margin:"12px 0"}}>{[["任务时间",taskMinutes],["专注休息",restMinutes],["预算剩余",Math.max(0,plan.budget-plan.used)],["预留弹性",plan.available-plan.budget]].map(([label,value])=><div key={label} style={{border:"1px solid #cbd5e1",borderRadius:8,padding:10}}><small>{label}</small><div style={{fontSize:20,fontWeight:700}}>{value} 分钟</div></div>)}</div>
 <div style={{display:"flex",gap:8,flexWrap:"wrap",margin:"12px 0"}}><button className={view==="timeline"?"primary-button":"text-button"} aria-pressed={view==="timeline"} onClick={()=>setView("timeline")}>时间轴</button><button className={view==="list"?"primary-button":"text-button"} aria-pressed={view==="list"} onClick={()=>setView("list")}>列表</button></div>
 <div style={{display:"flex",gap:10,flexWrap:"wrap",fontSize:12,marginBottom:12}}>{categories.map(c=><span key={c}><span style={{display:"inline-block",width:10,height:10,background:color(c),borderRadius:2,marginRight:4}}/>{c}</span>)}<span>灰色：专注休息 / 午休</span><span>空白：未分配时间</span></div>
 {view==="timeline"&&plan.workday&&span>0?<div style={{position:"relative",margin:"20px 0 24px",height:Math.max(240,span*2),paddingLeft:56}}>
 {ticks.map(n=><div key={n} style={{position:"absolute",top:pos(n),left:0,right:0,borderTop:"1px dashed #cbd5e1",fontSize:11}}><span style={{position:"absolute",top:-8,left:0,background:"inherit"}}>{fmt(n)}</span></div>)}
 {m(plan.lunchEnd)>m(plan.lunchStart)&&<div style={{position:"absolute",left:56,right:0,top:pos(m(plan.lunchStart)),height:(m(plan.lunchEnd)-m(plan.lunchStart))/span*100+"%",background:"#e2e8f0",color:"#334155",borderRadius:4,overflow:"hidden",fontSize:12,paddingLeft:6}}>午休 {plan.lunchStart}–{plan.lunchEnd}</div>}
 {plan.blocks.map((b,i)=><button key={i} title={b.start+"–"+b.end+" "+b.title} aria-label={b.start+" 至 "+b.end+" "+b.title} onClick={()=>open(i)} style={{position:"absolute",left:56,right:0,top:pos(m(b.start)),height:duration(b)/span*100+"%",border:"1px solid white",borderRadius:4,background:b.kind==="rest"?"#64748b":color(b.category||"未分类"),color:"white",textAlign:"left",padding:"0 6px",overflow:"hidden",fontSize:12,cursor:"pointer",boxSizing:"border-box"}}>{duration(b)>=10?b.start+"–"+b.end+" "+b.title:b.title}</button>)}
 {showNow&&<div style={{position:"absolute",top:pos(current),left:48,right:0,borderTop:"2px solid #dc2626",pointerEvents:"none",zIndex:2}}><span style={{position:"absolute",right:0,top:-17,fontSize:11,color:"#b91c1c",background:"#fff"}}>现在 {fmt(current)}</span></div>}
 </div>:<div>{plan.blocks.map((b,i)=><button key={i} onClick={()=>open(i)} style={{display:"block",width:"100%",textAlign:"left",padding:"10px 8px",marginBottom:4,border:"1px solid #cbd5e1",borderLeft:"5px solid "+(b.kind==="rest"?"#64748b":color(b.category||"未分类")),borderRadius:5,background:"transparent",color:"inherit",overflowWrap:"anywhere"}}>{b.start} – {b.end}　{b.title}（{duration(b)} 分钟）</button>)}{plan.workday&&plan.lunchStart!==plan.lunchEnd&&<p>午休：{plan.lunchStart} – {plan.lunchEnd}</p>}</div>}
 {!plan.blocks.length&&<p>暂无可安排时段。</p>}
 {detail&&<div onClick={()=>setSelected(null)} style={{position:"fixed",inset:0,zIndex:1000,background:"#0008",display:"flex",alignItems:"center",justifyContent:"center",padding:16}}><div role="dialog" aria-modal="true" aria-label="日程详情" onClick={e=>e.stopPropagation()} style={{background:"#fff",color:"#172033",borderRadius:12,padding:20,width:"min(100%,440px)",maxHeight:"85vh",overflow:"auto",overflowWrap:"anywhere"}}><h3>{detail.title}</h3><p>{detail.start} – {detail.end} · 本段 {duration(detail)} 分钟</p>{detail.kind==="task"&&<><p>类别：{detail.category||"未分类"} · 优先级：{detail.priority==="high"?"高":detail.priority==="medium"?"中":"低"}</p><p>截止日期：{detail.dueDate||"未设置"} · 任务总预计耗时：{detail.estimatedMinutes} 分钟</p></>}{editable&&detail.kind==="task"&&<><label>执行状态 <select value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="pending">未开始</option><option value="active">进行中</option><option value="done">已完成</option><option value="skipped">跳过</option></select></label><label>实际耗时（分钟） <input type="number" min={0} max={10080} value={actual} onChange={e=>setActual(e.target.value)}/></label><button className="text-button" onClick={()=>{const n=Number(actual);if(actual!==""&&(!Number.isInteger(n)||n<0||n>10080)){setEditError("实际耗时无效");return;}onEdit({...plan,blocks:plan.blocks.map((b,i)=>i===selected?{...b,status,actualMinutes:actual===""?undefined:n}:b)});setSelected(null);}}>应用执行记录</button></>}{editable&&!locked(detail)&&<><label>开始 <input type="time" value={editStart} onChange={e=>setEditStart(e.target.value)}/></label><label>结束 <input type="time" value={editEnd} onChange={e=>setEditEnd(e.target.value)}/></label><p><button className="primary-button" onClick={()=>apply(plan.blocks.map((b,i)=>i===selected?{...b,start:editStart,end:editEnd}:b))}>应用修改</button> <button className="text-button" onClick={()=>{const remaining=plan.blocks.filter((_,i)=>i!==selected);const missing=detail.kind==="task"&&detail.taskId&&!remaining.some(b=>b.taskId===detail.taskId)?[...plan.unscheduled,{id:detail.taskId,title:detail.title,minutes:detail.estimatedMinutes??duration(detail),reason:"手动移除"}]:plan.unscheduled;apply(remaining,missing);}}>移除本段</button></p>{editError&&<p role="alert">{editError}</p>}</>}{editable&&locked(detail)&&<p>已开始或已记录状态的日程时间受保护。</p>}{editError&&<p role="alert">{editError}</p>}<button className="text-button" onClick={()=>setSelected(null)}>关闭详情</button></div></div>}
 <h3>未安排任务（{plan.unscheduled.length}）</h3>{editable&&plan.unscheduled.length>0&&<div><label>手动安排 <select value={addId} onChange={e=>setAddId(e.target.value)}><option value="">选择任务</option>{plan.unscheduled.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label><label>开始 <input type="time" value={addStart} onChange={e=>setAddStart(e.target.value)}/></label><label>结束 <input type="time" value={addEnd} onChange={e=>setAddEnd(e.target.value)}/></label><button className="text-button" disabled={!addId} onClick={()=>{const t=plan.unscheduled.find(t=>t.id===addId);if(t)apply([...plan.blocks,{kind:"task",taskId:t.id,title:t.title,start:addStart,end:addEnd,estimatedMinutes:t.minutes}],plan.unscheduled.filter(x=>x.id!==addId));}}>添加日程</button>{!detail&&editError&&<p role="alert">{editError}</p>}</div>}{plan.unscheduled.length?plan.unscheduled.map(t=><div key={t.id} style={{borderBottom:"1px solid #cbd5e1",padding:"8px 0",overflowWrap:"anywhere"}}><strong>{t.title}</strong><p>{t.minutes} 分钟 · {t.reason}</p></div>):<p>没有未安排任务。</p>}
 </div>;
}

type Capacity={minutes:number[];buffer:number;unknown:number};
const defaultCapacity:Capacity={minutes:[360,360,360,360,360,120,0],buffer:30,unknown:30};
function CapacitySettings(){
 const [p,setP]=useState<Capacity|null>(null),[message,setMessage]=useState("正在读取…"),[busy,setBusy]=useState(false);
 useEffect(()=>{fetch(API+"/capacity-preferences").then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{setP(d.preferences);setMessage("");}).catch(()=>setMessage("读取失败，请检查数据库"));},[]);
 if(!p)return <p>{message}</p>;
 const valid=p.minutes.every(n=>Number.isInteger(n)&&n>=0&&n<=1440)&&Number.isInteger(p.buffer)&&p.buffer>=0&&p.buffer<=90&&Number.isInteger(p.unknown)&&p.unknown>=1&&p.unknown<=480;
 async function save(){setBusy(true);try{const r=await fetch(API+"/capacity-preferences",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(p)});if(!r.ok)throw Error();setMessage("设置已保存");}catch{setMessage("保存失败");}finally{setBusy(false);}}
 return <section><h1>我的计划偏好</h1><p>容量仅供参考，不限制人工安排。</p><fieldset disabled={busy} style={{display:"grid",gap:12,border:0,padding:0}}>{["一","二","三","四","五","六","日"].map((d,i)=><label key={d}>星期{d}可用分钟 <input type="number" min={0} max={1440} value={p.minutes[i]} onChange={e=>setP({...p,minutes:p.minutes.map((n,j)=>i===j?Number(e.target.value):n)})}/></label>)}<label>自由时间比例 % <input type="number" min={0} max={90} value={p.buffer} onChange={e=>setP({...p,buffer:Number(e.target.value)})}/></label><label>未估时任务参考分钟 <input type="number" min={1} max={480} value={p.unknown} onChange={e=>setP({...p,unknown:Number(e.target.value)})}/></label><button className="primary-button" disabled={!valid||busy} onClick={save}>保存设置</button></fieldset><p role="status">{message}</p></section>;
}
function CurrentGoals({onChanged=()=>{},...props}: Omit<Parameters<typeof FlexibleGoals>[0],"unknown"|"onChanged">&{onChanged?:()=>void}){
 const [unknown,setUnknown]=useState(defaultCapacity.unknown);
 useEffect(()=>{
  const controller=new AbortController();
  if(!props.online)return;
  fetch(API+"/capacity-preferences",{signal:controller.signal}).then(r=>r.ok?r.json():null)
   .then(data=>{if(data&&!controller.signal.aborted)setUnknown(data.preferences.unknown);}).catch(()=>{});
  return ()=>controller.abort();
 },[props.online]);
 return <FlexibleGoals {...props} unknown={unknown} onChanged={onChanged}/>;
}
function LightPlan({tasks,online,onChange,onReload,onEdit,onDelete,goalVersion,taxonomy,tagPending,onCreateTag}:{goalVersion:number;taxonomy:Taxonomy;tagPending:boolean;onCreateTag:(name:string)=>Promise<Tag>;tasks:Task[];online:boolean;onChange:(id:string,patch:Record<string,unknown>)=>Promise<Task>;onReload:()=>Promise<void>;onEdit:(t:Task)=>void;onDelete:(id:string)=>Promise<void>}){
 const [calendarView,setCalendarView]=useState<CalendarView>("plan");
 const [mode,setMode]=useState<"week"|"month"|"today">("week"),[anchor,setAnchor]=useState(()=>localDay(new Date())),[p,setP]=useState(defaultCapacity),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{fetch(API+"/capacity-preferences").then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>setP(d.preferences)).catch(()=>setMessage("容量读取失败，暂显示默认参考值"));},[]);
 const [chosen,setChosen]=useState<string|null>(null);
 const [showDatePanel,setShowDatePanel]=useState(true);
 const [proposal,setProposal]=useState<{reason:string;moves:{id:string;title:string;from:string|null;to:string;minutes:number;dueDate:string|null}[];unplaced:{id:string;title:string;reason:string}[];reservations?:{title:string;periodStart:string;remaining:number;minutes:number;reservedMinutes:number;reason:string}[];reserveByDate?:Record<string,number>;days?:{date:string;load:number;budget:number;available:number}[]}|null>(null);const [selected,setSelected]=useState<string[]>([]);
 const base=new Date(anchor+"T12:00:00");if(mode==="week")base.setDate(base.getDate()-(base.getDay()+6)%7);if(mode==="month")base.setDate(1);
 const count=mode==="week"?7:mode==="month"?new Date(base.getFullYear(),base.getMonth()+1,0).getDate():1;
 const dates=Array.from({length:count},(_,i)=>{const d=new Date(base);d.setDate(d.getDate()+i);return localDay(d);});
 function goTo(date:string){setAnchor(date);setChosen(null);setProposal(null);setSelected([]);setMessage("");}
 function navigate(direction:number){const d=new Date(base);if(mode==="month")d.setMonth(d.getMonth()+direction);else d.setDate(d.getDate()+direction*(mode==="week"?7:1));goTo(localDay(d));}
 const [capacityDays,setCapacityDays]=useState<{date:string;load:number;budget:number;available:number}[]>([]);
 const [capacityRefresh,setCapacityRefresh]=useState(0);
 const start=dates[0],end=dates[dates.length-1];
 useEffect(()=>{const refresh=()=>setCapacityRefresh(n=>n+1);window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);return()=>{window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};},[]);
 useEffect(()=>{setCapacityDays([]);if(!online||calendarView!=="plan"||end<localDay(new Date()))return;const controller=new AbortController();fetch(API+"/planning/capacity",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({start,end,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}),signal:controller.signal}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{if(!controller.signal.aborted)setCapacityDays(d.days);}).catch(()=>{});return()=>controller.abort();},[start,end,online,calendarView,tasks,goalVersion,capacityRefresh]);
 const period=calendarTasks(tasks,dates,calendarView);
 async function suggest(useAI:boolean){setBusy(true);setProposal(null);setMessage("");try{const r=await fetch(API+"/planning/balance",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({start:dates[0],end:dates[dates.length-1],useAI,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})});const d=await r.json();if(!r.ok)throw Error(d.error);setProposal(d);setSelected(d.moves.map((m:{id:string})=>m.id));}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 async function applyMoves(){if(!proposal||!selected.length||!window.confirm("确认保存所选日期调整？"))return;setBusy(true);try{const r=await fetch(API+"/planning/apply",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({moves:proposal.moves.filter(m=>selected.includes(m.id)),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})});if(!r.ok)throw Error((await r.json()).error);setProposal(null);await onReload();setMessage("调整已保存");}catch(e){setMessage(String(e)+"，请刷新核对");}finally{setBusy(false);}}
 async function change(id:string,patch:Record<string,unknown>){setProposal(null);setBusy(true);setMessage("");try{await onChange(id,patch);}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 async function deleteFromPlan(t:Task){if(!window.confirm("确认移至已删除任务「"+t.title+"」？"))return;setBusy(true);setProposal(null);setMessage("");try{await onDelete(t.id);}catch{setMessage("删除失败，请重试");}finally{setBusy(false);}}
 function row(t:Task){return <div key={t.id} className="task-row"><button className="check-button" aria-label={t.completed?"取消完成":"完成任务"} disabled={!online||busy} onClick={()=>change(t.id,{status:t.completed?"pending":"done"})}>{t.completed?<CheckCircle2 size={20}/>:<Circle size={20}/>}</button><div className="task-info"><button className="text-button" style={{textAlign:"left",padding:0,fontWeight:600,textDecoration:t.completed?"line-through":"none"}} disabled={busy} onClick={()=>{setProposal(null);onEdit(t);}}>{t.title}</button><div><span className={"priority "+t.priority}>{t.priority==="high"?"高":t.priority==="medium"?"中":"低"}</span>{calendarView==="plan"&&t.inProgress&&<small>进行中</small>}{calendarView==="plan"&&t.dueDate&&<small>截止 {t.dueDate.slice(0,10)}</small>}{calendarView==="plan"&&t.estimatedMinutes!=null&&<small>预计 {t.estimatedMinutes} 分钟</small>}{calendarView==="actual"&&t.actualMinutes!=null&&<small>实际 {t.actualMinutes} 分钟</small>}</div></div><details className="task-row-actions"><summary aria-label="任务操作">⋯</summary><div className="task-row-menu"><button className="text-button" disabled={busy} onClick={()=>onEdit(t)}>编辑</button>{calendarView==="plan"&&!t.completed&&<><button className="text-button" disabled={!online||busy} onClick={()=>change(t.id,{plannedDate:localDay(new Date())})}>安排今天</button><button className="text-button" disabled={!online||busy} onClick={()=>{const d=new Date();d.setDate(d.getDate()+1);void change(t.id,{plannedDate:localDay(d)});}}>安排明天</button><button className="text-button" disabled={!online||busy||!t.plannedDate} onClick={()=>change(t.id,{plannedDate:null})}>取消安排</button></>}<button className="text-button" disabled={!online||busy} onClick={()=>deleteFromPlan(t)}>删除任务</button></div></details></div>}
 return <section>{calendarView==="plan"&&online&&<details><summary>当期灵活目标</summary><FlexibleGoals key={goalVersion+":"+anchor} api={API} online={online} date={anchor} unknown={p.unknown} taxonomy={taxonomy} tagPending={tagPending} onCreateTag={onCreateTag} onChanged={()=>{setProposal(null);setCapacityRefresh(n=>n+1);}}/></details>}<div className="page-heading"><div><h1>日历</h1></div></div><div className="calendar-controls"><div className="calendar-controls-row" role="group" aria-label="日历视图">{(["plan","actual"] as const).map(v=><button key={v} disabled={busy} aria-pressed={calendarView===v} className={calendarView===v?"primary-button":"text-button"} onClick={()=>{setCalendarView(v);setProposal(null);setSelected([]);setMessage("");}}>{v==="plan"?"计划执行":"实际完成"}</button>)}</div><div className="calendar-controls-row" role="group" aria-label="日历周期">{(["week","month","today"] as const).map(v=><button key={v} className={mode===v?"primary-button":"text-button"} disabled={busy} onClick={()=>{setMode(v);goTo(chosen??anchor);}}>{v==="week"?"周":v==="month"?"月":"日"}</button>)}<input aria-label="查看日期" type="date" disabled={busy} value={anchor} onChange={e=>{if(e.target.value)goTo(e.target.value)}}/></div></div><div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,margin:"12px 0"}}><button className="calendar-nav-button" disabled={busy} aria-label={mode==="month"?"上一月":mode==="week"?"上一周":"上一天"} title={mode==="month"?"上一月":mode==="week"?"上一周":"上一天"} onClick={()=>navigate(-1)}><ChevronLeft size={26}/></button><div style={{textAlign:"center"}}><span>{dates[0]}{mode!=="today"?" — "+dates[dates.length-1]:""}</span><button className="text-button" disabled={busy} onClick={()=>goTo(localDay(new Date()))}>今天</button></div><button className="calendar-nav-button" disabled={busy} aria-label={mode==="month"?"下一月":mode==="week"?"下一周":"下一天"} title={mode==="month"?"下一月":mode==="week"?"下一周":"下一天"} onClick={()=>navigate(1)}><ChevronRight size={26}/></button></div>{calendarView==="plan"&&<><details><summary>规划与容量</summary>{mode!=="today"&&<div><button className="text-button" disabled={!online||busy||dates[dates.length-1]<localDay(new Date())} onClick={()=>suggest(false)}>免费规则均衡</button> <button className="primary-button" disabled={!online||busy||dates[dates.length-1]<localDay(new Date())} onClick={()=>suggest(true)}>AI 均衡计划</button></div>}{proposal&&<div style={{border:"1px solid #aaa",padding:12}}><h3>调整建议</h3><p>{proposal.reason}</p>{proposal.moves.map(m=><label key={m.id} style={{display:"block"}}><input type="checkbox" disabled={busy} checked={selected.includes(m.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,m.id]:old.filter(id=>id!==m.id))}/> {m.title}：{m.from??"未安排"} → {m.to}（{m.minutes}分钟）</label>)}{!proposal.moves.length&&<p>暂无日期调整建议</p>}{proposal.unplaced.map(m=><p key={m.id}>{m.title}：{m.reason}</p>)}{!!proposal.reservations?.length&&<details><summary>灵活目标预留 · {proposal.reservations.reduce((n,g)=>n+g.reservedMinutes,0)} 分钟</summary>{proposal.reservations.map((g,i)=><p key={i}>{g.title} · {g.periodStart} 起 · 剩余 {g.remaining} 次 · 剩余预计 {g.minutes} 分钟 · 本查看范围预留约 {g.reservedMinutes} 分钟 · {g.reason}</p>)}<small>仅用于容量估算，不代表固定执行日期。</small></details>}{proposal.days?.map(d=>{const after=d.load+proposal.moves.filter(m=>!selected.includes(m.id)).reduce((sum,m)=>sum-(m.to===d.date?m.minutes:0)+(m.from===d.date?m.minutes:0),0);return after>d.budget?<p key={d.date} role="status">{d.date} 安排较满，请调整所选任务。</p>:null;})}<button className="primary-button" disabled={busy||!selected.length} onClick={applyMoves}>确认所选调整</button> <button className="text-button" disabled={busy} onClick={()=>setProposal(null)}>保留原计划</button></div>}</details></>}{message&&<p role="status">{message}</p>}<div className="calendar-layout" data-panel-open={showDatePanel}>
 <div className="calendar-main">
 <button className="text-button calendar-panel-toggle" aria-expanded={showDatePanel} aria-controls="calendar-date-panel" onClick={()=>setShowDatePanel(open=>!open)}>{showDatePanel?"收起日期详情":"展开日期详情"}</button>
 {mode!=="today"&&<div className={"calendar-grid "+mode}>{["一","二","三","四","五","六","日"].map(d=><small key={d} style={{textAlign:"center"}}>{d}</small>)}{mode==="month"&&Array.from({length:(base.getDay()+6)%7},(_,i)=><div key={"blank"+i}/>)}{dates.map(d=>{const ts=period.filter(t=>calendarDate(t,calendarView)===d);return <button key={d} aria-pressed={(dates.includes(chosen??"")?chosen:dates.includes(anchor)?anchor:dates[0])===d} disabled={busy} onClick={()=>setChosen(d)} className={"calendar-day"+(d===localDay(new Date())?" is-today":"")}><strong>{Number(d.slice(-2))}</strong><div className="calendar-count">{ts.length} 项</div>{mode==="week"&&ts.slice(0,2).map(t=><div key={t.id} className="calendar-task" style={{textDecoration:t.completed?"line-through":"none"}}>{t.title}</div>)}</button>})}</div>}</div><aside className="calendar-date-panel" id="calendar-date-panel" aria-label="日期详情">{(()=>{const d=mode==="today"?dates[0]:dates.includes(chosen??"")?chosen!:dates.includes(anchor)?anchor:dates[0];const ts=period.filter(t=>calendarDate(t,calendarView)===d).sort((a,b)=>["high","medium","low"].indexOf(a.priority)-["high","medium","low"].indexOf(b.priority));const capacity=capacityDays.find(day=>day.date===d);return <div className="day-detail"><h3>{d} · {ts.length} {calendarView==="plan"?"项任务":"项完成"}</h3>{calendarView==="plan"&&capacity&&capacity.load>capacity.budget&&<p role="status">当天安排较满</p>}{ts.map(row)}{!ts.length&&<p>{calendarView==="plan"?"暂无安排":"暂无完成记录"}</p>}</div>})()}</aside></div>{calendarView==="plan"&&<><h3>未安排及待顺延任务</h3>{tasks.filter(t=>!t.completed&&(!t.plannedDate||t.plannedDate<localDay(new Date())&&!dates.includes(t.plannedDate))).map(row)}</>}</section>;
}

function ProjectDatePreview({id,target,onReload}:{id:string;target:string|null;onReload:()=>Promise<void>}){
 type Suggestion={id:string;title:string;plannedDate:string|null;suggestedDate:string;late:boolean};
 const [overloaded,setOverloaded]=useState<string[]>([]);
 const [rows,setRows]=useState<Suggestion[]|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function generate(){setBusy(true);setMessage("");setRows(null);setOverloaded([]);try{const r=await fetch(API+"/projects/"+id+"/plan",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})});const d=await r.json();if(!r.ok)throw Error(d.error||"生成失败");setRows(d.suggestions);setOverloaded(d.overloaded??[]);}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 async function apply(){if(!rows||overloaded.length||rows.some(t=>t.late)||!window.confirm("确认应用全部建议执行日期？"))return;setBusy(true);setMessage("");try{const r=await fetch(API+"/projects/"+id+"/plan/apply",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,moves:rows.map(t=>({id:t.id,from:t.plannedDate,to:t.suggestedDate}))})});const d=await r.json();if(!r.ok)throw Error(d.error||"保存失败");setRows(null);setMessage("日期已保存");try{await onReload();}catch{setMessage("日期已保存，请刷新页面查看");}}catch(e){setMessage(String(e));}finally{setBusy(false);}}
 return <div style={{border:"1px solid #ddd",padding:12,borderRadius:8,margin:"12px 0"}}><h3>项目日期建议</h3><button className="text-button" disabled={busy||!target} onClick={generate}>生成日期建议（无需 AI）</button>{!target&&<p>项目尚未设置目标日期。</p>}{message&&<p role="status">{message}</p>}{rows&&<>{overloaded.length>0&&<p role="status">以下日期安排较满：{overloaded.join("、")}。请调整任务日期或时间设置。</p>}<p>仅调整建议执行日期，不改变截止日期。</p>{rows.map(t=><p key={t.id}>{t.title}：{t.plannedDate??"未安排"} → {t.suggestedDate}{t.late?"（已过期，需重新规划）":""}</p>)}<button disabled={busy||!rows.length||overloaded.length>0||rows.some(t=>t.late)} onClick={apply}>确认应用全部建议</button> <button disabled={busy} onClick={()=>setRows(null)}>取消</button></>}</div>;
}

function TaskEditor({task,taxonomy,tagPending,onCreateTag,online,onClose,onSave}:{task:Task;taxonomy:Taxonomy;tagPending:boolean;onCreateTag:(name:string)=>Promise<Tag>;online:boolean;onClose:()=>void;onSave:(patch:Record<string,unknown>)=>Promise<void>}){
 const [classification,setClassification]=useState<TaskClassification>({categoryId:task.categoryId,tagIds:task.tagIds});
 const [title,setTitle]=useState(task.title),[planned,setPlanned]=useState(task.plannedDate??""),[due,setDue]=useState(task.dueDate?.slice(0,10)??""),[priority,setPriority]=useState(task.priority),[status,setStatus]=useState(task.completed?"done":task.inProgress?"active":"pending"),[minutes,setMinutes]=useState(task.estimatedMinutes==null?"":String(task.estimatedMinutes)),[actual,setActual]=useState(task.actualMinutes==null?"":String(task.actualMinutes)),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const valid=title.trim().length>0&&title.trim().length<=240&&(minutes===""||(Number.isInteger(Number(minutes))&&Number(minutes)>=1&&Number(minutes)<=10080))&&(actual===""||(Number.isInteger(Number(actual))&&Number(actual)>=0&&Number(actual)<=10080));
 async function save(){if(!valid||busy||tagPending||!online)return;setBusy(true);setError("");try{await onSave({title:title.trim(),plannedDate:planned||null,dueDate:due||null,priority,status,estimatedMinutes:minutes===""?null:Number(minutes),actualMinutes:actual===(task.actualMinutes==null?"":String(task.actualMinutes))?undefined:actual===""?null:Number(actual),categoryId:classification.categoryId===task.categoryId?undefined:classification.categoryId,tagIds:classification.tagIds===task.tagIds?undefined:classification.tagIds});}catch(e){setError(String(e));}finally{setBusy(false);}}
 return <WorkspaceDialog label="编辑任务" variant="modal" onClose={()=>{if(!busy&&!tagPending)onClose();}}><div className="modal-head"><h3>编辑任务</h3><button className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={18}/></button></div><label>任务名称</label><input data-initial-focus aria-label="任务名称" maxLength={240} value={title} onChange={e=>setTitle(e.target.value)}/><label>计划执行日期（选填）</label><input type="date" value={planned} onChange={e=>setPlanned(e.target.value)}/><label>截止日期（选填）</label><input type="date" value={due} onChange={e=>setDue(e.target.value)}/><ClassificationFields taxonomy={taxonomy} value={classification} onChange={setClassification} onCreateTag={onCreateTag}/><label>任务状态</label><select aria-label="任务状态" value={status} onChange={e=>setStatus(e.target.value)}><option value="pending">待完成</option><option value="active">进行中</option><option value="done">已完成</option></select><label>优先级</label><div className="priority-options">{(["low","medium","high"] as const).map(p=><button key={p} className={priority===p?"chosen":""} onClick={()=>setPriority(p)}>{p==="low"?"低":p==="medium"?"中":"高"}</button>)}</div><label>预计耗时（分钟，选填）</label><input type="number" min={1} max={10080} step={1} value={minutes} onChange={e=>setMinutes(e.target.value)}/><label htmlFor="task-actual-minutes">实际耗时（分钟，选填）</label><input id="task-actual-minutes" type="number" min={0} max={10080} step={1} value={actual} onChange={e=>setActual(e.target.value)} placeholder="未记录"/>{task.completed&&<p className="muted">实际完成时间：{task.completedAt?new Date(task.completedAt).toLocaleString("zh-CN"):"历史时间未记录"}</p>}{!online&&<p>数据库未连接，暂不能保存。</p>}{error&&<p role="alert">{error}</p>}<button className="primary-button full" disabled={!valid||busy||tagPending||!online} onClick={save}>{busy?"保存中…":"保存修改"}</button></WorkspaceDialog>;
}
