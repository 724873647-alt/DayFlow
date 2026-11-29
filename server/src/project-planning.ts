export type ProjectStep={id:string;dependsOn:string[];waitDays:number;dueDate:string|null};
export function backwardPlan(steps:ProjectStep[],target:string,today:string){
 const byId=new Map(steps.map(s=>[s.id,s]));
 if(byId.size!==steps.length)throw Error("重复任务");
 const order:ProjectStep[]=[],visiting=new Set<string>(),visited=new Set<string>();
 function visit(id:string){if(visiting.has(id))throw Error("任务依赖存在循环");if(visited.has(id))return;const s=byId.get(id);if(!s)throw Error("依赖任务不存在");if(!Number.isInteger(s.waitDays)||s.waitDays<0||s.waitDays>365)throw Error("等待周期无效");visiting.add(id);for(const d of s.dependsOn)visit(d);visiting.delete(id);visited.add(id);order.push(s);}
 for(const s of steps)visit(s.id);
 function shift(date:string,days:number){const d=new Date(date+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
 const latest=new Map(steps.map(s=>[s.id,s.dueDate&&s.dueDate<target?s.dueDate:target]));
 for(const s of [...order].reverse()){const date=latest.get(s.id)!;for(const id of s.dependsOn){const prior=byId.get(id)!;const limit=shift(date,-Math.max(1,prior.waitDays));if(limit<latest.get(id)!)latest.set(id,limit);}}
 return order.map(s=>({id:s.id,suggestedDate:latest.get(s.id)!,late:latest.get(s.id)!<today}));
}
