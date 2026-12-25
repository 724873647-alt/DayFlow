import { randomBytes,createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function prepareInvites(region,origin,count){
  if(!['cn','global'].includes(region)||!Number.isInteger(count)||count<1||count>10||
     !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(origin)||
     URL.parse(origin)?.origin!==origin||
     (region==='cn'&&origin.endsWith('.onrender.com')))
    throw Error('请核对区域、HTTPS 服务地址和邀请数量（1～10）。');
  const expires=Date.now()+7*86400000;
  const codes=Array.from({length:count},()=>randomBytes(32).toString('hex'));
  const fingerprints=codes.map(code=>createHash('sha256').update(code).digest('hex'));
  return {codes,expires,batch:['v1',region,origin,expires,...fingerprints].join('|')};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))try{
  if(!process.stdout.isTTY||process.argv.length!==5)throw Error('仅限本机交互窗口，需提供区域、地址和数量。');
  const [, ,region,origin,count]=process.argv;
  const {codes,expires,batch}=prepareInvites(region,origin,Number(count));
  console.log('仅限 '+origin+' · 截止 '+new Date(expires).toLocaleString());
  console.log('以下为邀请码，每人一条。请私下保存，勿截图，勿填入服务器配置。');
  codes.forEach((code,i)=>console.log((i+1)+'. '+code));
  console.log('\n仅将下一整行复制到服务器的 DAYFLOW_CLOUD_INVITES 配置项中，重新部署后生效。');
  console.log(batch);
}catch(error){console.error(error.message);process.exitCode=1;}
