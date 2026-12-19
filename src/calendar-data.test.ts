import {describe,it,expect} from "vitest";
import {compareCalendarTasks,displayDate,calendarDate,calendarTasks,calendarRange,compactCalendarCaption,footprintLevel,navigateCalendar} from "./calendar-data";
import type {Task} from "./App";
const task=(id:string,patch:Partial<Task>={}):Task=>({id,title:id,priority:"medium",completed:false,category:"工作",createdAt:"2026-12-01T00:00:00Z",dueDate:null,...patch});
describe("calendar dates",()=>{
 it.each([
   ["day", "2026-12-07", "2026-12-07", "2026年12月7日"],
   ["month", "2026-12-01", "2026-12-31", "2026年12月"],
   ["week", "2026-12-07", "2026-12-13", "2026年12月7日 – 13日"],
   ["week", "2026-11-30", "2026-12-06", "2026年11月30日 – 12月6日"],
   ["week", "2026-12-28", "2027-01-03", "2026年12月28日 – 2027年1月3日"],
 ] as const)("formats compact %s starting %s", (mode, start, end, expected) => {
   expect(compactCalendarCaption(mode, start, end)).toBe(expected);
 });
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

describe("calendar navigation and footprints", () => {
 it("uses Monday-first weeks across a year boundary and local days during DST", () => {
  expect(calendarRange("2027-01-01","week").dates).toEqual([
   "2026-12-28","2026-12-29","2026-12-30","2026-12-31","2027-01-01","2027-01-02","2027-01-03",
  ]);
  expect(navigateCalendar("2026-03-28","week",1)).toBe("2026-04-04");
  expect(navigateCalendar("2026-03-29","day",1)).toBe("2026-03-30");
 });
 it("clamps the selected day when navigating to a shorter month", () => {
  expect(navigateCalendar("2028-01-31","month",1)).toBe("2028-02-29");
  expect(navigateCalendar("2026-03-31","month",-1)).toBe("2026-02-28");
  expect(calendarRange("2026-12-08","month")).toMatchObject({leadingDays:1});
 });
 it("keeps empty dates neutral and saturates the busiest dates", () => {
  expect([0,1,2,3,9].map(footprintLevel)).toEqual([0,1,2,3,3]);
 });
});

describe("calendar presentation", () => {
  it("formats local date keys without UTC conversion", () => {
    expect(displayDate("2028-02-29")).toBe("2028年2月29日");
    expect(displayDate("2026-01-03T00:00:00Z")).toBe("2026年1月3日");
  });
  it("sorts actual by instant newest first, keeping plan priority and stable ties", () => {
    const early = task("early", { priority: "high", completedAt: "2026-12-06T15:00:00+02:00" });
    const late = task("late", { priority: "low", completedAt: "2026-12-06T14:00:00Z" });
    expect(compareCalendarTasks(early, late, "actual")).toBeGreaterThan(0);
    expect(compareCalendarTasks(early, late, "plan")).toBeLessThan(0);
    expect(compareCalendarTasks(early, {...late, completedAt: early.completedAt}, "actual")).toBe(0);
  });
});
