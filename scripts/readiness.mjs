import 'dotenv/config';
import { Pool } from 'pg';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acceptanceUrl } from './acceptance-config.mjs';
import { saveFile } from './backup.mjs';
import { rehearseBackup } from '../dist-server/backup.js';
import { modelReadiness, checkPrivateService } from '../dist-server/readiness.js';

async function exercise(pool){
  const db=(await pool.query('SELECT current_database() AS name')).rows[0];
  if(db.name!=='dayflow_v2_acceptance')throw Error('wrong database');
  const folder=await mkdtemp(join(tmpdir(),'dayflow-check-'));
  try {
    const file=await saveFile(pool,folder);
    return await rehearseBackup(pool,await readFile(file,'utf8'));
  } finally {
    // Only the fresh private folder returned by mkdtemp, including partial files.
    await rm(folder,{recursive:true,force:true,maxRetries:3});
  }
}

export async function readiness(env=process.env){
  let ok=true;
  let pool;
  try{
    pool=new Pool({connectionString:acceptanceUrl(env),connectionTimeoutMillis:5000,max:1});
    const result=await exercise(pool);
    console.log('08 通过 · 验收库 V'+result.version+'，临时文件核验、还原和 '+result.tables+' 张表比对通过。临时副本已清理。');
  }catch(error){
    ok=false;
    const hint=error.code==='42501'?'当前验收库账号没有所需的读表或新建隔离区权限。':
      ['ENOTEMPTY','EPERM','EBUSY'].includes(error.code)?'临时目录未清空，请检查系统临时目录中的 dayflow-check- 文件夹。':
      '请检查本机 PostgreSQL、独立验收库版本和临时目录权限。';
    console.error('08 未完成 · '+hint);
  }finally{await pool?.end();}
  try{console.log('09 HTTPS · '+await checkPrivateService(env));}
  catch{
    ok=false;
    console.error('09 HTTPS 未通过 · 请检查私网服务是否已启动、本机地址和证书信任。');
  }
  console.log('06 真实 AI · '+modelReadiness(env));
  return ok;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(!await readiness())process.exitCode=1;
}
