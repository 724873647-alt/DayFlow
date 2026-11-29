import { z } from "zod";
const responseSchema=z.object({results:z.array(z.object({title:z.string(),url:z.string().url(),content:z.string()}))});
export type SearchSource={title:string;url:string;content:string;retrievedAt:string};
export async function searchWeb(queries:string[]):Promise<SearchSource[]>{
 const key=process.env.TAVILY_API_KEY;
 if(!key)throw Error("搜索服务尚未配置");
 const sources=new Map<string,SearchSource>();
 for(const query of [...new Set(queries)].slice(0,3)){
 if(query.length>180||/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\d{6,}|\b[A-Z]{1,2}\d{6,9}\b/i.test(query))continue;
 const r=await fetch("https://api.tavily.com/search",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},signal:AbortSignal.timeout(20000),body:JSON.stringify({query,search_depth:"basic",auto_parameters:false,max_results:5,include_answer:false,include_raw_content:false})});
 if(!r.ok)throw Error("搜索服务请求失败");
 const data=responseSchema.parse(await r.json());
 for(const item of data.results){const u=new URL(item.url);if(u.protocol!=="https:"&&u.protocol!=="http:")continue;sources.set(item.url,{title:item.title.slice(0,300),url:item.url,content:item.content.slice(0,1800),retrievedAt:new Date().toISOString()});}
 }
 return [...sources.values()].slice(0,15);
}
