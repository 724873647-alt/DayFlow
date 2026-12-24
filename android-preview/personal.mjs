// Local, interactive signing. The CLI has no password, key path or package ID flags.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const script=fileURLToPath(import.meta.url);
const root=dirname(script);
export const versions=JSON.parse(readFileSync(join(root,'../shared/android-versions.json'),'utf8'));
const id='app.dayflow.personal';
function betaRegion(release){
  return ['cn','global'].find(region=>release.id==='app.dayflow.beta.'+region);
}
const alias='dayflow-personal';
const sha=data=>createHash('sha256').update(data).digest('hex');
const digest=file=>sha(readFileSync(file));
const read=file=>readFileSync(file,'utf8');
const hashPattern=/^[a-f0-9]{64}$/;
function requireThat(ok,message){if(!ok)throw Error(message);}

export function localConfig(env=process.env){
  const windows=process.platform==='win32';
  const base=windows ? env.LOCALAPPDATA || join(homedir(),'AppData','Local') : join(homedir(),'.local','share');
  const home=resolve(base,'DayFlow','Personal');
  const sdk=env.ANDROID_HOME || env.ANDROID_SDK_ROOT || (windows ? join(base,'Android','Sdk') : join(homedir(),'Android','Sdk'));
  const dir=join(sdk,'build-tools','35.0.0');
  const exe=name=>windows?name+'.exe':name;
  const bins=[env.JAVA_HOME,env.JAVA_HOME_17_X64,windows && join(env.ProgramFiles || 'C:\\Program Files','Android','Android Studio','jbr')]
    .filter(Boolean).map(p=>join(p,'bin')).concat((env.PATH || '').split(delimiter).filter(Boolean));
  const names=['java','javac','jar','keytool'];
  const bin=bins.find(p=>names.every(name=>existsSync(join(p,exe(name)))));
  const tools=Object.fromEntries(names.map(name=>[name,bin && join(bin,exe(name))]));
  for(const name of ['aapt2','aapt','zipalign'])tools[name]=join(dir,exe(name));
  tools.d8=join(dir,'lib','d8.jar');
  tools.signer=join(dir,'lib','apksigner.jar');
  tools.platform=join(sdk,'platforms','android-35','android.jar');
  return {android:root,home,tools,release:versions.personal};
}

function run(cmd,args,interactive=false,pass){
  const result=spawnSync(cmd,args,{encoding:'utf8',stdio:interactive?'inherit':'pipe',
    env:pass?{...process.env,DAYFLOW_TEMPORARY_TEST_PASSWORD:pass}:process.env});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('工具执行失败 '+cmd.split(sep).pop()+' '+(result.stderr || result.stdout || '').slice(-900));
  return result.stdout;
}

export function preflight(ctx){
  const {tools,home}=ctx;
  const rel=relative(dirname(root),home);
  requireThat(rel.startsWith('..'+sep) || isAbsolute(rel),'请将本地签名目录放在项目以外。');
  const missing=Object.entries(tools).filter(([,p])=>!p||!existsSync(p)).map(([k])=>k);
  requireThat(!missing.length,'缺少 '+missing.join('、')+'。请检查 Android Studio 自带 JDK 或 JAVA_HOME，以及 SDK Manager 中的 Android SDK Platform 35 和 Build-Tools 35.0.0。');
  const javac=run(tools.javac,['-version']);
  requireThat(Number(/javac (\d+)/.exec(javac)?.[1])>=17,'请使用 JDK 17 或更高版本。');
  return javac.trim();
}

export function manifest(xml,release){
  const region=betaRegion(release);
  requireThat((release.id===id || region) && /^[0-9][A-Za-z0-9.-]{0,40}$/.test(release.name) &&
    Number.isInteger(release.code) && release.code>0 && release.code<=2100000000,'版本清单无效。');
  if(region){
    requireThat(xml.includes('package="app.dayflow.beta.REGION"') && xml.includes('android:usesCleartextTraffic="false"'),'内测清单无效。');
    return xml.replace('app.dayflow.beta.REGION',release.id).replace('"CODE"','"'+release.code+'"').replace('"VERSION"','"'+release.name+'"');
  }
  const preview=versions.preview;
  const source='package="'+preview.id+'" android:versionCode="'+preview.code+'" android:versionName="'+preview.name+'"';
  requireThat(xml.includes(source) && xml.includes('android:label="@string/app_name"'),'请先核对预览版清单。');
  return xml.replace(source,'package="'+id+'" android:versionCode="'+release.code+'" android:versionName="'+release.name+'"')
    .replace('android:label="@string/app_name"','android:label="@string/personal_name"')
    .replaceAll('android:name=".','android:name="app.dayflow.preview.');
}

function tree(dir){
  return readdirSync(dir,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile())
    .map(entry=>join(entry.parentPath,entry.name)).sort();
}
function fixturePassword(ctx){
  return process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted' &&
    ctx.home.startsWith(process.env.RUNNER_TEMP+sep) && /^[a-f0-9]{64}$/.test(ctx.testPass) ? ctx.testPass : undefined;
}
export function inputs(ctx){
  const {android,release}=ctx;
  const xml=manifest(read(join(android,'AndroidManifest.xml')),release);
  const files=[...tree(join(android,'src')),...tree(join(android,'res'))];
  if(!fixturePassword(ctx)||android===root){
    requireThat(!files.some(f=>/ci_ca|\.(pem|p12|key|crt)$/i.test(f)) &&
      !files.some(f=>f.endsWith('.xml') && /<certificates|<trust-anchors/.test(read(f))),'签名已停止。请移除测试证书和额外信任设置。');
  }
  const normalized=s=>s.replaceAll('\r\n','\n');
  const rows=files.map(f=>[relative(android,f).split(sep).join('/'),/\.(xml|java)$/.test(f)?sha(normalized(read(f))):digest(f)]);
  return {xml,source:sha(JSON.stringify([normalized(xml),rows]))};
}

function paths(home){
  const signing=join(home,'signing');
  return {signing,key:join(signing,'personal.p12'),identity:join(signing,'identity.json'),packages:join(home,'packages')};
}
function write(file,value){writeFileSync(file,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});}
function temporary(home,fn){
  const work=mkdtempSync(join(home,'.work-'));
  try{return fn(work);}finally{rmSync(work,{force:true,recursive:true});}
}

export function identity(ctx){
  const p=paths(ctx.home);
  const restore='原签名资料缺失或不匹配。请恢复完整的 signing 备份，请勿重建密钥或卸载手机应用。';
  if(!existsSync(p.signing)){
    requireThat(!existsSync(p.packages),restore);
    return null;
  }
  requireThat(existsSync(p.key)&&existsSync(p.identity),restore);
  let info;
  try{info=JSON.parse(read(p.identity));}catch{throw Error(restore);}
  requireThat(info?.id===ctx.release.id && info.origin===ctx.origin && info.keyHash===digest(p.key),restore);
  if(info.last!==null){
    const last=info.last;
    requireThat(last?.id===ctx.release.id && [last.source,last.sha256,last.certificate].every(s=>hashPattern.test(s)),restore);
    manifest(read(join(ctx.android,'AndroidManifest.xml')),last);
  }
  return info;
}

export function initialize(ctx){
  requireThat(!identity(ctx),'签名已存在，不能重复创建。');
  inputs(ctx);
  const {home,tools}=ctx;
  const test=fixturePassword(ctx);
  requireThat(test || process.stdin.isTTY && process.stdout.isTTY,'请在本机交互窗口中设置密码。');
  mkdirSync(home,{recursive:true,mode:0o700});
  temporary(home,work=>{
    const temp=join(work,'signing');
    mkdirSync(temp,{mode:0o700});
    const key=join(temp,'personal.p12');
    run(tools.keytool,['-genkeypair','-keystore',key,'-storetype','PKCS12','-alias',alias,
      '-keyalg','RSA','-keysize','3072','-validity','12000','-dname','CN=DayFlow Personal','-noprompt',
      ...(test?['-storepass:env','DAYFLOW_TEMPORARY_TEST_PASSWORD']:[])],!test,test);
    // Some keytool versions exit successfully after too many invalid answers.
    requireThat(existsSync(key),'未生成密钥。请重新打开工具，设置独立长密码并确保两次输入一致。');
    write(join(temp,'identity.json'),{id:ctx.release.id,origin:ctx.origin,keyHash:digest(key),last:null});
    renameSync(temp,paths(home).signing);
  });
}

export function checkVersion(last,release,source){
  if(!last)return;
  requireThat(release.code>=last.code,'当前版本过旧，请同步电脑项目，不能降级。');
  requireThat(release.code!==last.code || release.name===last.name && source===last.source,
    '同一版本的内容已改变，请使用递增的版本号。');
}

export function checkPackage(badging,signers,release){
  const first=badging.split(/\r?\n/)[0];
  requireThat(first.startsWith("package: name='"+release.id+"' versionCode='"+release.code+"' versionName='"+release.name+"'")
    && badging.includes("launchable-activity: name='app.dayflow.preview.MainActivity'")
    && badging.includes("sdkVersion:'28'") && badging.includes("targetSdkVersion:'35'")
    && !badging.includes('application-debuggable'),'安装包身份、入口、版本或 SDK 不符。');
  const actual=[...badging.matchAll(/^uses-permission[^:]*: name='([^']+)'/gm)].map(m=>m[1]).sort();
  const allowed=(betaRegion(release)?['INTERNET']:['ACCESS_NETWORK_STATE','INTERNET','POST_NOTIFICATIONS','RECEIVE_BOOT_COMPLETED']).map(s=>'android.permission.'+s);
  requireThat(JSON.stringify(actual)===JSON.stringify(allowed),'安装包权限与预期不符。');
  const certs=[...signers.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})\s*$/gmi)];
  requireThat(certs.length===1,'无法确认唯一签名。');
  return certs[0][1].toLowerCase();
}

function inspect(tools,apk,release){
  const signers=run(tools.java,['-jar',tools.signer,'verify','--verbose','--print-certs',apk]);
  run(tools.zipalign,['-c','4',apk]);
  return checkPackage(run(tools.aapt,['dump','badging',apk]),signers,release);
}
function filename(release){return 'DayFlow-'+(betaRegion(release)||'Personal')+'-'+release.name+'-'+release.code+'.apk';}
function output(home,release){return join(paths(home).packages,String(release.code));}
function checksum(last){return last.sha256+'  '+filename(last)+'\n';}

export function verify(ctx){
  const last=identity(ctx)?.last;
  requireThat(last,'本机还没有生成个人版安装包。');
  const dir=output(ctx.home,last);
  const apk=join(dir,filename(last));
  requireThat(existsSync(apk)&&digest(apk)===last.sha256,'安装包缺失或校验失败，请勿安装。');
  requireThat(read(apk+'.sha256')===checksum(last) && read(join(dir,'version.json'))===JSON.stringify(last,null,2)+'\n',
    '版本记录不一致，请勿安装。');
  requireThat(inspect(ctx.tools,apk,last)===last.certificate,'签名指纹不匹配，请勿安装。');
  return {apk,last};
}

function compile(t,android,xml,work){
  const path=name=>join(work,name);
  for(const name of ['classes','gen','dex'])mkdirSync(path(name));
  writeFileSync(path('AndroidManifest.xml'),xml);
  run(t.aapt2,['compile','--dir',join(android,'res'),'-o',path('resources.zip')]);
  run(t.aapt2,['link','-I',t.platform,'--manifest',path('AndroidManifest.xml'),'--java',path('gen'),
    '--custom-package','app.dayflow.preview','-o',path('raw.apk'),path('resources.zip')]);
  run(t.javac,['--release','8','-encoding','UTF-8','-cp',t.platform,'-d',path('classes'),
    ...tree(path('gen')),...tree(join(android,'src')).filter(f=>f.endsWith('.java'))]);
  run(t.java,['-cp',t.d8,'com.android.tools.r8.D8','--min-api','28','--release','--lib',t.platform,
    '--output',path('dex'),...tree(path('classes')).filter(f=>f.endsWith('.class'))]);
  run(t.jar,['uf',path('raw.apk'),'-C',path('dex'),'classes.dex']);
  run(t.zipalign,['-f','4',path('raw.apk'),path('aligned.apk')]);
  return path('aligned.apk');
}

export function build(ctx){
  const {home,release,android,tools}=ctx;
  const info=identity(ctx);
  requireThat(info,'未找到签名资料。原用户请先恢复备份，首次使用请选择初始化。');
  const {xml,source}=inputs(ctx);
  checkVersion(info.last,release,source);
  const dest=output(home,release);
  if(existsSync(dest)){
    requireThat(info.last?.code===release.code,'本机已有未匹配的同版本安装包，已保留。请核对签名记录。');
    return verify(ctx);
  }
  const p=paths(home);
  const test=fixturePassword(ctx);
  requireThat(test || process.stdin.isTTY && process.stdout.isTTY,'请在本机交互窗口中签名。');
  // A directory lock prevents two builds from publishing versions in reverse order.
  const lock=join(home,'.building');
  requireThat(!existsSync(lock),'已有构建在运行。若上次中断，请先确认所有构建已退出再清理 .building 空目录。');
  mkdirSync(lock);
  try{
    requireThat(identity(ctx).last?.sha256===info.last?.sha256,'签名记录已更新，请重试。');
    temporary(home,work=>{
      const aligned=compile(tools,android,xml,work);
      const bundle=join(work,'bundle');
      mkdirSync(bundle);
      const apk=join(bundle,filename(release));
      run(tools.java,['-jar',tools.signer,'sign','--ks',p.key,'--ks-key-alias',alias,
        ...(test?['--ks-pass','env:DAYFLOW_TEMPORARY_TEST_PASSWORD']:[]),
        '--v4-signing-enabled','false','--out',apk,aligned],!test,test);
      const certificate=inspect(tools,apk,release);
      requireThat(!info.last || info.last.certificate===certificate,'签名指纹已更换，已取消输出。');
      requireThat(inputs(ctx).source===source && identity(ctx).keyHash===info.keyHash,'构建过程中输入发生变化。');
      const last={id:release.id,name:release.name,code:release.code,source,certificate,sha256:digest(apk)};
      writeFileSync(apk+'.sha256',checksum(last));
      write(join(bundle,'version.json'),last);
      const next=join(work,'identity.json');
      write(next,{...info,last});
      mkdirSync(p.packages,{recursive:true});
      renameSync(next,p.identity);
      renameSync(bundle,dest);
    });
    return verify(ctx);
  }finally{rmSync(lock,{recursive:true,force:true});}
}

function report({apk,last}){
  console.log('个人版 '+last.name+'（'+last.code+'）核验通过。\n'+apk+
    '\n安装包 SHA-256  '+last.sha256+'\n签名证书 SHA-256  '+last.certificate);
}
async function main(args){
  const ctx=localConfig();
  const option=args[0];
  requireThat(args.length<=1 && [undefined,'--check','--init','--build','--verify'].includes(option),
    '请使用 --check、--init、--build 或 --verify。');
  console.log('DayFlow 个人版 '+ctx.release.name+' · 本机签名与更新\n只需查环境时不生成密钥。不会安装到手机。');
  console.log('环境就绪，'+preflight(ctx));
  const info=identity(ctx);
  const state=inputs(ctx);
  if(option!=='--verify')checkVersion(info?.last,ctx.release,state.source);
  console.log(info?'已找到本机签名资料。':'本机未找到签名。换过电脑或重装过系统，请先恢复原 signing 文件夹。');
  if(option==='--check')return;
  if(option==='--verify')return report(verify(ctx));
  if(!option){
    const reader=createInterface({input:process.stdin,output:process.stdout});
    try{
      const answer=await reader.question(info?'输入 1 生成或核验当前版本，直接回车退出。 ':
        '仅限从未生成过个人版的用户。输入 NEW 首次创建个人密钥并生成安装包，直接回车退出。 ');
      if(answer.trim()!==(info?'1':'NEW'))return;
    }finally{reader.close();}
  }
  if(option==='--init'||(!option&&!info)){
    console.log('请在下方签名工具中设置独立长密码并重复输入。输入时不显示字符。请另行妥善保存。');
    initialize(ctx);
    console.log('请备份完整文件夹，禁止上传或发送。\n'+paths(ctx.home).signing);
    if(option==='--init')return;
  }
  console.log('如签名工具提示输入密码，请使用原签名密码。');
  report(build(ctx));
  console.log('请更新 signing 文件夹的离线备份。只把 APK 传到自己的手机。已有个人版请直接更新，勿卸载。');
}
if(process.argv[1] && resolve(process.argv[1])===script)main(process.argv.slice(2)).catch(error=>{
  console.error('未完成。'+error.message+'\n请参阅 docs/DayFlow-Android-Personal.md。');
  process.exitCode=1;
});
