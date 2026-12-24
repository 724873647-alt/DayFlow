import { it,expect } from "vitest";
import { versionMessage } from "./AndroidVersion";
import versions from "../shared/android-versions.json";

it("16 leaves ordinary browsers and old unmarked builds alone",()=>{
  for (const ua of ["Mozilla/5.0 (Android)", "x DayFlowAndroid/other/1/1", "x DayFlowAndroid/personal/0/1"]) {
    expect(versionMessage(ua)).toBeNull();
  }
});
it("16 compares only the current channel and does not suggest downgrades",()=>{
  const {code,name}=versions.personal;
  expect(versionMessage("x DayFlowAndroid/personal/"+(code-1)+"/old")?.update).toContain(name+" 可更新");
  expect(versionMessage("x DayFlowAndroid/preview/1/1")?.hint).toContain("临时签名");
  expect(versionMessage("x DayFlowAndroid/personal/"+code+"/"+name)?.hint).toContain("一致");
  expect(versionMessage("x DayFlowAndroid/personal/"+(code+1)+"/new")?.hint).toContain("无需降级");
  expect(versionMessage("x DayFlowAndroid/personal/"+code+"/other")?.hint).toContain("不一致");
});
