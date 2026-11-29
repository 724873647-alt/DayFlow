import { Router } from "express";
import { z } from "zod";
import { pool } from "./db.js";
export const router = Router();
const minutesSchema=z.number().int().min(1).max(10080).nullable().optional();
const taskSchema = z.object({ id:z.string().uuid(), title:z.string().trim().min(1).max(240), dueDate:z.string().nullable().optional(), priority:z.enum(["low","medium","high"]).default("medium"), completed:z.boolean().default(false), category:z.string().max(80).default("收件箱"), estimatedMinutes:minutesSchema, createdAt:z.string().optional() });
router.get("/health", async (_req,res)=>{ try { await pool.query("SELECT 1"); res.json({status:"ok",database:"connected"}); } catch { res.status(503).json({status:"error",database:"unavailable"}); } });
router.get("/tasks", async (_req,res,next)=>{ try { const q=await pool.query("SELECT id,title,due_date AS \"dueDate\",priority,completed,category,estimated_minutes AS \"estimatedMinutes\",created_at AS \"createdAt\" FROM tasks ORDER BY created_at DESC"); res.json({tasks:q.rows}); } catch(e){next(e)} });
router.post("/tasks", async (req,res,next)=>{ try { const t=taskSchema.parse(req.body); await pool.query("INSERT INTO tasks(id,title,due_date,priority,completed,category,created_at,estimated_minutes) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now()),$8)",[t.id,t.title,t.dueDate??null,t.priority,t.completed,t.category,t.createdAt??null,t.estimatedMinutes??null]); res.status(201).json({task:t}); } catch(e){next(e)} });
router.patch("/tasks/:id", async (req,res,next)=>{ try { const patch=taskSchema.partial().omit({id:true}).parse(req.body); const current=await pool.query("SELECT * FROM tasks WHERE id=$1",[req.params.id]); if(!current.rowCount)return res.status(404).json({error:"Task not found"}); const merged={...current.rows[0],...patch}; await pool.query("UPDATE tasks SET title=$2,due_date=$3,priority=$4,completed=$5,category=$6,estimated_minutes=$7,updated_at=now() WHERE id=$1",[req.params.id,merged.title,merged.dueDate??merged.due_date,merged.priority,merged.completed,merged.category,patch.estimatedMinutes===undefined?merged.estimated_minutes:patch.estimatedMinutes]); res.json({ok:true}); } catch(e){next(e)} });
router.delete("/tasks/:id", async (req,res,next)=>{ try { const q=await pool.query("DELETE FROM tasks WHERE id=$1",[req.params.id]); if(!q.rowCount)return res.status(404).json({error:"Task not found"}); res.status(204).end(); } catch(e){next(e)} });
router.put("/tasks/sync", async (req,res,next)=>{ try { const list=z.array(taskSchema).max(500).parse(req.body.tasks); const client=await pool.connect(); try { await client.query("BEGIN"); for(const t of list) await client.query("INSERT INTO tasks(id,title,due_date,priority,completed,category,created_at,updated_at,estimated_minutes) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now()),now(),$8) ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,due_date=EXCLUDED.due_date,priority=EXCLUDED.priority,completed=EXCLUDED.completed,category=EXCLUDED.category,estimated_minutes=EXCLUDED.estimated_minutes,updated_at=now()",[t.id,t.title,t.dueDate??null,t.priority,t.completed,t.category,t.createdAt??null,t.estimatedMinutes??null]); await client.query("DELETE FROM tasks WHERE NOT (id = ANY($1::uuid[]))",[list.map(t=>t.id)]); await client.query("COMMIT"); res.json({ok:true,count:list.length}); } catch(e){await client.query("ROLLBACK");throw e} finally {client.release()} } catch(e){next(e)} });
router.post("/ai/chat", async (req,res)=>{ const message=z.string().trim().min(1).max(4000).safeParse(req.body?.message); if(!message.success)return res.status(400).json({error:"A message is required"}); const key=process.env.AI_API_KEY; const model=process.env.AI_MODEL; const base=(process.env.AI_BASE_URL||"https://api.openai.com/v1").replace(/\/$/,""); if(!key||!model)return res.status(503).json({error:"AI provider is not configured",reply:"AI 服务尚未配置。请在服务端设置 AI_API_KEY 和 AI_MODEL 后再使用；不会用模拟内容冒充真实 AI 回复。"}); try { const response=await fetch(base+"/chat/completions",{method:"POST",headers:{"Authorization":`Bearer ${key}`,"Content-Type":"application/json"},body:JSON.stringify({model,messages:[{role:"system",content:"你是 DayFlow 个人工作台助手。请用简体中文回答，清晰、务实、友好。用户要求创建任务时先整理建议并等待确认，不要声称已写入任务。"}, {role:"user",content:message.data}]})}); if(!response.ok){const body=await response.text(); console.error("AI provider error",response.status,body.slice(0,500)); return res.status(502).json({error:"AI provider request failed",reply:"AI 服务暂时无法完成请求，请检查模型配置或稍后重试。"});} const data=await response.json() as {choices?:{message?:{content?:string}}[]}; res.json({reply:data.choices?.[0]?.message?.content??"模型未返回文本内容。"}); } catch(err){console.error("AI request failed",err);res.status(502).json({error:"AI provider unavailable",reply:"暂时无法连接 AI 服务，请稍后重试。"});} });

const draftSchema=z.object({title:z.string().trim().min(1).max(240),dueDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().refine(v=>v===null||(!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v)),priority:z.enum(["low","medium","high"]),category:z.string().trim().min(1).max(80),estimatedMinutes:minutesSchema});
router.post("/ai/task-draft",async(req,res)=>{
 const input=z.object({message:z.string().trim().min(1).max(4000),today:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).safeParse(req.body);
 if(!input.success)return res.status(400).json({error:"请输入任务描述"});
 const key=process.env.AI_API_KEY,model=process.env.AI_MODEL,base=(process.env.AI_BASE_URL||"https://api.openai.com/v1").replace(/\/$/,"");
 if(!key||!model)return res.status(503).json({error:"AI 服务尚未配置"});
 try{
 const response=await fetch(base+"/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json"},body:JSON.stringify({model,messages:[{role:"system",content:"你是任务草稿解析器。今天是 "+input.data.today+"（用户本地日期）。只输出一个 JSON 对象，字段 title、dueDate（YYYY-MM-DD 或 null）、priority（low/medium/high，默认 medium）、category（默认 收件箱）。只提取一个明确任务；不明确或包含多个任务时输出 null。不要编造日期，不要声称已保存，不要输出 Markdown。另输出 estimatedMinutes（预计实际投入分钟数，1至10080的整数，无法估计时为 null；优先采用用户明确提供的耗时，不是截止时间）。"}, {role:"user",content:input.data.message}]}),signal:AbortSignal.timeout(90000)});
 if(!response.ok)return res.status(502).json({error:"模型请求失败，请检查额度或稍后重试"});
 const data=await response.json() as {choices?:{message?:{content?:string}}[]};
 const raw=data.choices?.[0]?.message?.content?.trim()||"";
 const parsed=draftSchema.safeParse(JSON.parse(raw.replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"")));
 if(!parsed.success)return res.status(422).json({error:"未能识别单个有效任务，请补充描述"});
 res.json({draft:parsed.data});
 }catch{return res.status(502).json({error:"无法解析任务，请重试"});}
});

router.post("/ai/task-breakdown",async(req,res)=>{
 const input=z.object({message:z.string().trim().min(1).max(4000),today:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).safeParse(req.body);
 if(!input.success)return res.status(400).json({error:"请输入任务描述"});
 const key=process.env.AI_API_KEY,model=process.env.AI_MODEL,base=(process.env.AI_BASE_URL||"https://api.openai.com/v1").replace(/\/$/,"");
 if(!key||!model)return res.status(503).json({error:"AI 服务尚未配置"});
 try{
 const response=await fetch(base+"/chat/completions",{method:"POST",headers:{Authorization:`Bearer ${key}`,"Content-Type":"application/json"},body:JSON.stringify({model,messages:[{role:"system",content:"你是任务草稿解析器。今天是 "+input.data.today+"（用户本地日期）。只输出一个包含 1 至 10 个可执行子任务的 JSON 数组，每项字段 title、dueDate（YYYY-MM-DD 或 null）、priority（low/medium/high，默认 medium）、category（默认 收件箱）。按执行顺序拆解目标，避免重复，不明确时输出空数组。不要编造日期，不要声称已保存，不要输出 Markdown。另输出 estimatedMinutes（预计实际投入分钟数，1至10080的整数，无法估计时为 null；优先采用用户明确提供的耗时，不是截止时间）。"}, {role:"user",content:input.data.message}]}),signal:AbortSignal.timeout(90000)});
 if(!response.ok)return res.status(502).json({error:"模型请求失败，请检查额度或稍后重试"});
 const data=await response.json() as {choices?:{message?:{content?:string}}[]};
 const raw=data.choices?.[0]?.message?.content?.trim()||"";
 const parsed=z.array(draftSchema).min(1).max(10).safeParse(JSON.parse(raw.replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"")));
 if(!parsed.success)return res.status(422).json({error:"未能拆解有效任务，请补充描述"});
 res.json({drafts:parsed.data});
 }catch{return res.status(502).json({error:"无法解析任务，请重试"});}
});


router.post("/tasks/batch",async(req,res,next)=>{
 try{
 const list=z.array(taskSchema.extend({dueDate:draftSchema.shape.dueDate,category:draftSchema.shape.category})).min(1).max(10).parse(req.body?.tasks);
 const client=await pool.connect();
 try{
 await client.query("BEGIN");
 for(const t of list)await client.query("INSERT INTO tasks(id,title,due_date,priority,completed,category,created_at,estimated_minutes) VALUES($1,$2,$3,$4,$5,$6,COALESCE($7::timestamptz,now()),$8)",[t.id,t.title,t.dueDate,t.priority,t.completed,t.category,t.createdAt??null,t.estimatedMinutes??null]);
 await client.query("COMMIT");
 }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
 res.status(201).json({tasks:list});
 }catch(e){next(e);}
});

const clock=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const timePreferencesSchema=z.object({
 workdays:z.array(z.number().int().min(1).max(7)).max(7).refine(v=>new Set(v).size===v.length),
 wake:clock,sleep:clock,start:clock,end:clock,lunchStart:clock,lunchEnd:clock,
 focus:z.number().int().min(5).max(180),rest:z.number().int().min(0).max(60),
 buffer:z.number().int().min(0).max(50),unknown:z.number().int().min(1).max(480)
}).refine(p=>p.wake<=p.start&&p.start<p.end&&p.end<=p.sleep&&p.start<=p.lunchStart&&p.lunchStart<=p.lunchEnd&&p.lunchEnd<=p.end,{message:"时间顺序不正确；暂仅支持同日作息"});
const defaultPreferences={workdays:[1,2,3,4,5],wake:"07:00",sleep:"23:00",start:"09:00",end:"18:00",lunchStart:"12:00",lunchEnd:"13:30",focus:45,rest:10,buffer:20,unknown:30};
router.get("/time-preferences",async(_req,res,next)=>{
 try{const q=await pool.query("SELECT preferences FROM time_preferences WHERE id=1");res.json({preferences:timePreferencesSchema.parse(q.rows[0]?.preferences??defaultPreferences),configured:q.rows.length>0});}catch(e){next(e);}
});
router.put("/time-preferences",async(req,res,next)=>{
 const parsed=timePreferencesSchema.safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"时间偏好无效，请检查时间顺序及数值范围"});
 try{await pool.query("INSERT INTO time_preferences(id,preferences) VALUES(1,$1::jsonb) ON CONFLICT(id) DO UPDATE SET preferences=EXCLUDED.preferences,updated_at=now()",[JSON.stringify(parsed.data)]);res.json({preferences:parsed.data,configured:true});}catch(e){next(e);}
});
