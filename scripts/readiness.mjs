import 'dotenv/config';
import { Pool } from 'pg';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { acceptanceUrl } from './acceptance-config.mjs';
import { saveFile } from './backup.mjs';
import { rehearseBackup } from '../dist-server/backup.js';
import { inspectPrivateService, modelConfigured } from '../dist-server/readiness.js';
import messages from '../shared/check-messages.json' with { type: 'json' };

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

// Keep only fixed result codes. Exceptions, DB rows, addresses and configuration values
// must never be serialized into the USB report or copied into a support message.
export async function collectChecks(env=process.env){
  let backup, https, pool;
  try{
    pool=new Pool({connectionString:acceptanceUrl(env),connectionTimeoutMillis:5000,max:1});
    const result=await exercise(pool);
    backup=result.version===13?'v13':'v12';
  }catch(error){
    backup=error.code==='42501'?'permission':
      ['ENOTEMPTY','EPERM','EBUSY'].includes(error.code)?'cleanup':'failed';
  }finally{await pool?.end();}
  try{ https=await inspectPrivateService(env); }
  catch(error){
    if(['ECONNREFUSED','ETIMEDOUT','ABORT_ERR','EHOSTUNREACH','ENETUNREACH','ADDRESS_INACTIVE'].includes(error.code))
      https='offline';
    else if(/CERT|TLS|SELF_SIGNED|VERIFY_LEAF|ISSUER/.test(error.code||''))https='certificate';
    else https='failed';
  }
  return {checkedAt:new Date().toISOString(),backup,https,model:modelConfigured(env)?'configured':'missing'};
}

export function printChecks(report){
  console.log('DayFlow 自检 · '+new Date(report.checkedAt).toLocaleString('zh-CN'));
  for(const key of ['backup','https','model']){
    const {title,results}=messages[key];
    const [state,hint]=results[report[key]];
    console.log(title+' · '+state+'  '+hint);
  }
  console.log('以上只检查电脑环境，手机私网与每日摘要送达仍需单独验证。');
  return ['v12','v13'].includes(report.backup)&&['local','missing'].includes(report.https);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(!printChecks(await collectChecks()))process.exitCode=1;
}
