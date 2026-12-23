// Fixed offline fixtures only. Do not mount the provider handlers in acceptance mode.
export function exampleRoutes(app) {
  const item=title=>({title,category:'收件箱',priority:'medium',plannedDate:null,dueDate:null,estimatedMinutes:15});
  app.post('/api/ai/task-draft',(_req,res)=>res.json({draft:item('示例 · 联系场地')}));
  app.post('/api/ai/task-breakdown',(_req,res)=>res.json({drafts:[item('示例 · 联系场地'),item('示例 · 确认时间')]}));
  app.post('/api/ai/secretary',(_req,res)=>res.json({kind:'draft',reply:'本地示例。请核对前置任务，再保存为项目。',sources:[],
    drafts:[item('示例 · 联系场地'),{...item('示例 · 确认时间'),dependsOn:[1]}]}));
}
