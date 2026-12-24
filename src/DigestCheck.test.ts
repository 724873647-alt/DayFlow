import { expect, it } from "vitest";
import { explainDigest } from "./DigestCheck";
const ready={enabled:true,count:1,ready:true,quiet:false,remindAt:"09:00"};
it("15 explains inactive and empty digests separately from scheduling",()=>{
  expect(explainDigest({enabled:false,ready:false,count:0})).toContain("类别");
  expect(explainDigest({...ready,ready:false,count:0,quiet:true})).toContain("没有待提醒");
});
it("15 never claims delivery when quiet, before the reminder, or eligible",()=>{
  expect(explainDigest({...ready,ready:false,quiet:true})).toContain("安静时段");
  expect(explainDigest({...ready,ready:false})).toContain("09:00");
  expect(explainDigest(ready)).toContain("需在设备上确认");
  expect(()=>explainDigest({...ready,count:-1})).toThrow();
});
