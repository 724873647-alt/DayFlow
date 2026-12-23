import {expect,it} from "vitest";
import {reminderClock} from "./reminder-clock.js";
const prefs={timeZone:"Asia/Shanghai",quiet:true,start:"22:00",end:"07:00",remindAt:"06:30"};
it("05 pauses at the start of quiet hours, rolls the account date and resumes at the end",()=>{
 const at=(time:string)=>reminderClock(prefs,new Date("2026-12-24T"+time+":00Z"));
 expect(at("13:59").ready).toBe(true);
 expect(at("14:00").ready).toBe(false);
 expect(at("16:00")).toMatchObject({day:"2026-12-25",quiet:true,ready:false});
 expect(at("22:59").ready).toBe(false);
 expect(at("23:00").ready).toBe(true);
});
it("05 uses wall time over DST and respects a quiet interval within one day",()=>{
 const at=(time:string)=>reminderClock({...prefs,timeZone:"Europe/Berlin",start:"12:00",end:"13:00",remindAt:undefined},new Date("2026-03-29T"+time+":00Z"));
 expect(at("06:59").ready).toBe(false);
 expect(at("07:00").ready).toBe(true);
 expect(at("10:00").ready).toBe(false);
 expect(at("11:00").ready).toBe(true);
});
