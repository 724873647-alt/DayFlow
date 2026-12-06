import {describe,it,expect} from "vitest";
import {calendarDate,calendarTasks} from "./calendar-data";
import type {Task} from "./App";
const task=(id:string,patch:Partial<Task>={}):Task=>({id,title:id,priority:"medium",completed:false,category:"工作",createdAt:"2026-12-01T00:00:00Z",dueDate:null,...patch});
describe("calendar dates",()=>{
 it("keeps early and late completion separate from planned dates",()=>{
 const early=task("early",{plannedDate:"2026-12-07",completed:true,completedAt:"2026-12-06T12:00:00"});
 const late=task("late",{plannedDate:"2026-12-05",completed:true,completedAt:"2026-12-06T12:00:00"});
 expect(calendarTasks([early,late],["2026-12-06"],"plan")).toEqual([]);
 expect(calendarTasks([early,late],["2026-12-06"],"actual")).toEqual([early,late]);
 });
 it("includes unscheduled completed tasks only in actual view",()=>{
 const t=task("done",{completed:true,completedAt:"2026-12-06T12:00:00"});
 expect(calendarDate(t,"plan")).toBeNull();
 expect(calendarDate(t,"actual")).toBe("2026-12-06");
 });
 it("does not invent unknown or invalid completion dates",()=>{
 expect(calendarDate(task("unknown",{completed:true}),"actual")).toBeNull();
 expect(calendarDate(task("invalid",{completed:true,completedAt:"invalid"}),"actual")).toBeNull();
 });
 it("keeps actual date independent of rescheduling and duration",()=>{
 const t=task("done",{completed:true,completedAt:"2026-12-06T12:00:00",plannedDate:"2026-12-05"});
 expect(calendarDate({...t,plannedDate:"2026-12-08",actualMinutes:0},"actual")).toBe(calendarDate(t,"actual"));
 });
 it("excludes revoked completion and shows only the current completion after redo",()=>{
 const t=task("done",{completed:true,completedAt:"2026-12-06T12:00:00",plannedDate:"2026-12-05"});
 expect(calendarDate({...t,completed:false,completedAt:null},"actual")).toBeNull();
 expect(calendarDate({...t,completedAt:"2026-12-07T12:00:00"},"actual")).toBe("2026-12-07");
 });
 it("uses local dates across UTC midnight and daylight saving transitions",()=>{
 const original=process.env.TZ;
 try {
 for(const [zone,expected] of [["UTC","2026-03-28"],["Europe/Amsterdam","2026-03-29"],["Asia/Shanghai","2026-03-29"]]){
 process.env.TZ=zone;
 const t=task("boundary",{completed:true,completedAt:"2026-03-28T23:30:00Z",plannedDate:"2026-03-28"});
 expect(calendarDate(t,"actual")).toBe(expected);
 expect(calendarDate(t,"plan")).toBe("2026-03-28");
 }
 process.env.TZ="Europe/Amsterdam";
 for(const instant of ["2026-03-29T00:59:59Z","2026-03-29T01:00:00Z","2026-10-25T00:59:59Z","2026-10-25T01:00:00Z"]){
 expect(calendarDate(task("dst",{completed:true,completedAt:instant}),"actual")).toBe(instant.slice(0,10));
 }
 } finally {
 if(original===undefined)delete process.env.TZ;else process.env.TZ=original;
 }
 });
 it("uses the same date membership for day week and month ranges",()=>{
 const t=task("done",{completed:true,completedAt:"2026-12-06T12:00:00"});
 for(const dates of [["2026-12-06"],Array.from({length:7},(_,i)=>"2026-12-0"+(i+1)),Array.from({length:31},(_,i)=>"2026-12-"+String(i+1).padStart(2,"0"))]){
 expect(calendarTasks([t],dates,"actual")).toEqual([t]);
 }
 expect(calendarTasks([t],["2026-12-07"],"actual")).toEqual([]);
 });
});
