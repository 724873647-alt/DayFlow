import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { makeBackup, restoreBackup, verifyBackup } from '../dist-server/backup.js';
import { acceptanceUrl } from './acceptance-config.mjs';

export async function saveFile(pool,directory) {
  const file=await makeBackup(pool);
  const target=join(resolve(directory),'dayflow-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,8)+'.dayflow');
  await mkdir(resolve(directory),{recursive:true,mode:0o700});
  await writeFile(target,file,{flag:'wx',mode:0o600});
  verifyBackup(await readFile(target,'utf8'));
  return target;
}
async function run(){
  const [action,arg]=process.argv.slice(2);
  if(!['save','verify','restore','acceptance'].includes(action)||(!arg&&['restore','verify'].includes(action)))throw Error();
  const file=['verify','restore'].includes(action)?await readFile(resolve(arg),'utf8'):null;
  if(file!==null){
    const data=verifyBackup(file);
    console.log('校验通过 · V'+data.version+' · '+data.created+' · 任务 '+data.tables.tasks.count+' · 项目 '+data.tables.personal_projects.count);
    if(action==='verify')return;
  }
  const url=new URL(action==='acceptance'?acceptanceUrl(process.env):process.env.DATABASE_DIRECT_URL||process.env.DATABASE_URL);
  if(!['postgresql:','postgres:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||
    url.search||url.hash||!/^\/[a-zA-Z0-9_-]+$/.test(url.pathname))throw Error();
  const pool=new Pool({connectionString:url.href});
  try{
    if(action!=='restore'){
      console.log('本地库 '+url.pathname.slice(1)+' 已备份并校验',await saveFile(pool,arg||'../DayFlow-Backups'));
      return;
    }
    const name='dayflow_restore_'+randomUUID().replaceAll('-','');
    await pool.query('CREATE DATABASE '+name+' TEMPLATE template0');
    console.log('已新建独立恢复库 '+name);
    url.pathname='/'+name;
    const target=new Pool({connectionString:url.href});
    try{await restoreBackup(target,file);console.log('还原通过。当前连接配置保持原样。');}
    finally{await target.end();}
  }finally{await pool.end();}
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)run().catch(()=>{
  console.error('未完成，请检查操作参数、本地数据库权限、文件完整性与版本。已有库未被替换。');
  process.exitCode=1;
});
