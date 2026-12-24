import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, identity, initialize, inputs, localConfig, preflight, verify, versions } from '../android-preview/personal.mjs';

const script=fileURLToPath(import.meta.url);
const root=dirname(script);

// Assemble only the beta activity and its public resources. Never edit the preview sources.
export function withRegion(region, origin, run) {
  if(!['cn','global'].includes(region) || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(origin) ||
    URL.parse(origin)?.origin!==origin)throw Error('请选择 cn 或 global，并提供对应的独立 HTTPS 域名。');
  const release=versions[region];
  if(release.id!=='app.dayflow.beta.'+region)throw Error('区域包名不匹配。');
  const base=localConfig();
  const home=join(dirname(base.home),'Beta-'+region);
  const android=mkdtempSync(join(tmpdir(),'dayflow-beta-'));
  try{
    cpSync(join(root,'AndroidManifest.xml'),join(android,'AndroidManifest.xml'));
    cpSync(join(root,'src'),join(android,'src'),{recursive:true});
    const res=join(android,'res');
    cpSync(join(base.android,'res'),res,{recursive:true});
    rmSync(join(res,'xml','usb_network.xml'));
    writeFileSync(join(res,'xml','cloud_network.xml'),
      '<network-security-config><base-config cleartextTrafficPermitted="false"/></network-security-config>');
    const name=region==='cn'?'DayFlow 大陆内测':'DayFlow 海外内测';
    writeFileSync(join(res,'values','cloud.xml'),'<resources><string name="cloud_origin">'+origin+
      '</string><string name="cloud_region">'+region+'</string><string name="cloud_name">'+name+'</string></resources>');
    return run({...base,home,android,release,origin});
  }finally{rmSync(android,{recursive:true,force:true});}
}

if(process.argv[1] && resolve(process.argv[1])===script)try{
  const option=process.argv[2]||'--check';
  if(process.argv.length>3||!['--check','--init','--build','--verify'].includes(option))throw Error('无效选项。');
  withRegion(process.env.DAYFLOW_CLOUD_REGION,process.env.DAYFLOW_CLOUD_ORIGIN,ctx=>{
    console.log(ctx.release.id,ctx.release.name,ctx.origin,preflight(ctx));
    inputs(ctx);
    const info=identity(ctx);
    if(option==='--check'){console.log(info?'已找到对应区域签名。':'未找到签名。已有安装包时请先恢复原签名备份。');return;}
    if(option==='--init'){
      initialize(ctx);
      console.log('请离线备份整个签名目录',join(ctx.home,'signing'));
      return;
    }
    const {apk,last}=option==='--verify'?verify(ctx):build(ctx);
    console.log('核验通过',apk,'\nAPK SHA-256',last.sha256,'\n签名指纹',last.certificate);
  });
}catch(error){console.error(error.message);process.exitCode=1;}
