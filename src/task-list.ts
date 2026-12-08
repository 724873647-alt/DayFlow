import type { Task } from "./App";
export type TaskScope = "all"|"today"|"unscheduled";
function localDay(now:Date){return now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0");}
export function comparePendingTasks(a:Task,b:Task,today:string){
 const overdue=(t:Task)=>!!t.dueDate&&t.dueDate.slice(0,10)<today;
 const priorityRank={high:0,medium:1,low:2};
 return Number(overdue(b))-Number(overdue(a))||priorityRank[a.priority]-priorityRank[b.priority]||
  (a.dueDate?.slice(0,10)??"9999").localeCompare(b.dueDate?.slice(0,10)??"9999")||
  (a.plannedDate??"9999").localeCompare(b.plannedDate??"9999")||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id);
}
export function selectTasks(tasks:Task[],query:string,categoryFilter:string,tagFilter:string,todayForTasks:string,taskScope:TaskScope):Task[]{
 return tasks.filter(t=>
  t.title.toLowerCase().includes(query.toLowerCase()) &&
  (!categoryFilter || t.categoryId===categoryFilter) &&
  (!tagFilter || t.tagIds?.includes(tagFilter)) &&
  (taskScope==="all" || (taskScope==="today" ? t.plannedDate===todayForTasks || t.dueDate?.slice(0,10)===todayForTasks || (!!t.completedAt && localDay(new Date(t.completedAt))===todayForTasks && t.completed) : !t.completed&&!t.plannedDate))
 ).sort((a,b)=>{
  if(a.completed!==b.completed)return Number(a.completed)-Number(b.completed);
  if(a.completed)return (b.completedAt??"").localeCompare(a.completedAt??"")||b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id);
  return comparePendingTasks(a,b,todayForTasks);
 });
}
