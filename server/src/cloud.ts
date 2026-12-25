import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { cloudConfig, cloudListener, CloudStore } from "./cloud-store.js";
import { cloudApp } from "./cloud-app.js";

const invite=process.argv[2]==="--invite";
if(process.argv.length!==(invite?3:2) || process.env.DATABASE_URL || process.env.DATABASE_DIRECT_URL ||
  process.env.AI_API_KEY || process.env.TAVILY_API_KEY)throw Error("请在独立内测环境启动，不加载个人库或模型配置。");
const config=cloudConfig(process.env);
const store=new CloudStore(config);
try {
  const dist=resolve("dist");
  if(!invite&&!existsSync(resolve(dist,"index.html")))throw Error("请先构建网页。");
  if(invite){
    if(!process.stdout.isTTY)throw Error("仅在管理员交互终端生成邀请码。");
    const site=(await store.control.query("SELECT * FROM df_cloud.site")).rows[0];
    if(site?.region!==config.region||site?.origin!==config.origin)throw Error("请先启动对应的区域服务。");
    console.log("仅限 "+config.origin+" · 一次有效 · 7 天内使用\n"+await store.invite());
    await store.close();
  } else {
    const listener=cloudListener(process.env);
    await store.initialize(process.env.DAYFLOW_CLOUD_INVITES);
    const app=cloudApp(store,dist);
    const service=app.listen(listener.port,listener.host,
      ()=>console.log("DayFlow 邀请内测 · "+config.region));
    const stop=()=>service.close(()=>void store.close());
    process.once("SIGINT",stop);process.once("SIGTERM",stop);
  }
} catch(error) {
  await store.close();
  console.error("内测服务无法启动，请核对专用库、权限和区域配置。",error instanceof Error && !("code" in error)?error.message:"");
  process.exitCode=1;
}
