import {describe,it,expect} from "vitest";
import {backwardPlan} from "./project-planning.js";
const step=(id:string,dependsOn:string[]=[],waitDays=0,dueDate:string|null=null)=>({id,dependsOn,waitDays,dueDate});
describe("backward project planning",()=>{
 it("respects waiting and parallel prerequisites",()=>{const p=backwardPlan([step("a",[],30),step("b"),step("c",["a","b"])],"2027-04-15","2027-01-01");expect(p.find(x=>x.id==="a")?.suggestedDate).toBe("2027-03-16");expect(p.find(x=>x.id==="b")?.suggestedDate).toBe("2027-04-14");});
 it("honors earlier deadlines",()=>expect(backwardPlan([step("a",[],0,"2027-02-01")],"2027-04-15","2027-01-01")[0].suggestedDate).toBe("2027-02-01"));
 it("flags past suggestions",()=>expect(backwardPlan([step("a")],"2027-01-01","2027-01-02")[0].late).toBe(true));
 it("rejects cycles",()=>expect(()=>backwardPlan([step("a",["b"]),step("b",["a"])],"2027-04-15","2027-01-01")).toThrow());
 it("rejects missing dependencies",()=>expect(()=>backwardPlan([step("a",["b"])],"2027-04-15","2027-01-01")).toThrow());
 it("rejects duplicate ids",()=>expect(()=>backwardPlan([step("a"),step("a")],"2027-04-15","2027-01-01")).toThrow());
 it("rejects invalid waiting periods",()=>expect(()=>backwardPlan([step("a",[],-1)],"2027-04-15","2027-01-01")).toThrow());
});
