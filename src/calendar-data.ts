import type { Task } from "./App";
export type CalendarView = "plan" | "actual";
export function calendarDate(task:Task,view:CalendarView):string|null {
 if(view==="plan")return task.plannedDate??null;
 if(!task.completed||!task.completedAt)return null;
 const date=new Date(task.completedAt);
 if(!Number.isFinite(date.getTime()))return null;
 return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}
export function calendarTasks(tasks:Task[],dates:string[],view:CalendarView):Task[]{
 const days=new Set(dates);
 return tasks.filter(task=>{const day=calendarDate(task,view);return day!==null&&days.has(day);});
}
