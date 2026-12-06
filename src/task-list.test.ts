import { describe,it,expect } from "vitest";
import { selectTasks } from "./task-list";
import type { Task } from "./App";
const day="2026-12-06";
const task=(id:string,patch:Partial<Task>={}):Task=>({id,title:id,priority:"medium",completed:false,category:"工作",createdAt:"2026-12-01T00:00:00Z",dueDate:null,...patch});
describe("task list selection",()=>{
 it("orders overdue before priority and completed last without mutating input",()=>{
 const tasks=[task("done",{completed:true}),task("low",{priority:"low"}),task("high",{priority:"high"}),task("late",{priority:"low",dueDate:"2026-12-05"}),task("today",{dueDate:day})];
 expect(selectTasks(tasks,"","","",day,"all").map(t=>t.id)).toEqual(["late","high","today","low","done"]);
 expect(tasks[0].id).toBe("done");
 });
 it("orders completed tasks by latest completion, with unknown dates last",()=>{
 const tasks=[task("unknown",{completed:true}),task("old",{completed:true,completedAt:"2026-12-04T10:00:00Z"}),task("new",{completed:true,completedAt:"2026-12-05T10:00:00Z"})];
 expect(selectTasks(tasks,"","","",day,"all").map(t=>t.id)).toEqual(["new","old","unknown"]);
 });
 it("combines title, category, tag and today filters",()=>{
 const base={title:"Read",categoryId:"work",tagIds:["study"],plannedDate:day};
 const tasks=[task("match",base),task("other", {...base,tagIds:[]}),task("later",{...base,plannedDate:"2026-12-07"}),task("category",{...base,categoryId:"life"})];
 expect(selectTasks(tasks,"read","work","study",day,"today").map(t=>t.id)).toEqual(["match"]);
 });
 it("includes today's deadline and local completion in today scope",()=>{
 const tasks=[task("due",{dueDate:day}),task("done",{completed:true,completedAt:"2026-12-06T12:00:00"}),task("later",{plannedDate:"2026-12-07"})];
 expect(selectTasks(tasks,"","","",day,"today").map(t=>t.id)).toEqual(["due","done"]);
 });
 it("shows only unfinished tasks without a planned date in unscheduled scope",()=>{
 const tasks=[task("pending"),task("done",{completed:true}),task("planned",{plannedDate:day})];
 expect(selectTasks(tasks,"","","",day,"unscheduled").map(t=>t.id)).toEqual(["pending"]);
 });
});
