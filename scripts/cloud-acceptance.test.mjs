import { after,before,test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Pool } from 'pg';
import { chromium } from 'playwright-core';
import { CloudStore,cloudConfig,cloudListener,token,hash } from '../dist-server/cloud-store.js';
import { cloudApp } from '../dist-server/cloud-app.js';

const url=URL.parse(process.env.DAYFLOW_TEST_DATABASE_URL);
assert.ok(url && ['localhost','127.0.0.1'].includes(url.hostname) && !url.search && !url.hash &&
  /^\/dayflow_v2_test(_[a-z0-9_]+)?$/.test(url.pathname) && /^postgres(ql)?:$/.test(url.protocol));
const admin=new Pool({connectionString:url.href});
const name='dayflow_v2_test_cloud_'+randomUUID().replaceAll('-','');
const temp=mkdtempSync(join(tmpdir(),'dayflow-https-'));
const password=randomUUID();
let created,store,server,browser,origin;
before(async()=>{
  await admin.query('CREATE DATABASE '+name);
  created=true;
  url.pathname='/'+name;
  const key=join(temp,'local.key'),cert=join(temp,'local.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',key,'-out',cert],{stdio:'ignore'});
  server=createServer({key:readFileSync(key),cert:readFileSync(cert)});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='https://127.0.0.1:'+server.address().port;
  store=new CloudStore({region:'cn',origin,database:url.href});
  await store.initialize();
  server.on('request',cloudApp(store,resolve('dist')));
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
});
after(async()=>{
  try{
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
    await store?.close();
  }finally{
    rmSync(temp,{force:true,recursive:true});
    try{if(created)await admin.query('DROP DATABASE '+name);}
    finally{await admin.end();}
  }
});
async function client(t){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:320,height:780}});
  t.after(()=>ctx.close());
  let id;
  async function send(path,method='GET',data,headers={}){
    const r=await ctx.request.fetch(origin+'/api/'+path,{method,headers:{Origin:origin,...id?{'X-DayFlow-Account':id}:{},...headers},data});
    return {status:r.status(),body:r.headers()['content-type']?.includes('json')?await r.json():null};
  }
  async function login(username,pass=password) {
    const response=await send('auth/login','POST',{username,password:pass,remember:true});
    assert.equal(response.status,200);
    id=(await send('auth/session')).body.account.id;
    return id;
  }
  return {ctx,send,login};
}

test('17–19 reject a mismatched region, a personal DB, anonymous reads and foreign origins',async t=>{
  const env={DAYFLOW_CLOUD_ORIGIN:'https://beta.example.org',DAYFLOW_CLOUD_REGION:'global',DAYFLOW_CLOUD_DATABASE_URL:'postgres://db/dayflow_cloud_global'};
  assert.equal(cloudConfig(env).region,'global');
  for(const change of [{DAYFLOW_CLOUD_REGION:'cn'},{DAYFLOW_CLOUD_DATABASE_URL:'postgres://db/dayflow'},
    {DAYFLOW_CLOUD_ORIGIN:'http://beta.example.org'},{DAYFLOW_CLOUD_ORIGIN:'https://x.example.org/a'}]){
    assert.throws(()=>cloudConfig({...env,...change}));
  }
  const other=new CloudStore({...store.config,region:'global'});
  try{await assert.rejects(other.initialize(),/不匹配/);}finally{await other.close();}
  const {send}=await client(t);
  assert.equal((await send('tasks')).status,401);
  assert.equal((await send('auth/register','POST',{},{Origin:'https://other.invalid'})).status,403);
  assert.equal((await send('auth/register','POST',{username:'user',password,invite:token()})).status,400);
});
test('17–18 one invite grants one workspace, a duplicate name rolls back invite use',async()=>{
  const invite=await store.invite();
  const r=await Promise.allSettled(['alice','bob'].map(n=>store.register(n,password,invite)));
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
  const retry=await store.invite();
  const winner=r[0].status==='fulfilled'?'alice':'bob';
  await assert.rejects(store.register(winner,password,retry),/用户名/);
  await store.register(winner==='alice'?'bob':'alice',password,retry);
  await store.initialize();
});
test('17 private task, goal, project, preference and history data with concurrent accounts',async t=>{
  const a=await client(t), b=await client(t);
  const [alice,bob]=await Promise.all([a.login('ALICE'),b.login('bob')]);
  assert.notEqual(alice,bob);
  const id=randomUUID();
  assert.equal((await a.send('tasks','POST',{id,title:'A only'})).status,201);
  assert.equal((await b.send('tasks/'+id,'PATCH',{title:'B only'})).status,404);
  assert.equal((await b.send('tasks/'+id,'DELETE')).status,404);
  assert.equal((await b.send('tasks','GET',undefined,{'X-DayFlow-Account':alice})).status,409);
  assert.equal((await b.send('tasks','POST',{id,title:'B only'})).status,201);
  const project=randomUUID();
  assert.equal((await a.send('projects','POST',{id:project,title:'A project'})).status,201);
  assert.equal((await b.send('projects/'+project)).status,404);
  assert.equal((await a.send('flexible-goals','POST',{id:randomUUID(),title:'A goal',cycle:'week',targetCount:3})).status,201);
  assert.ok(!JSON.stringify((await b.send('flexible-goals')).body).includes('A goal'));
  const preferences={tasks:true,goals:true,projects:true,quiet:false,start:'20:00',end:'07:00',timeZone:'UTC'};
  assert.equal((await a.send('notification-settings','PUT',preferences)).status,200);
  assert.equal((await b.send('notification-settings')).body.settings,null);
  await Promise.all(Array.from({length:12},async(_,i)=>{
    const rows=(await (i%2?a:b).send('tasks')).body.tasks;
    assert.deepEqual(rows.map(x=>x.title),[i%2?'A only':'B only']);
  }));
  assert.equal((await a.send('tasks/'+id,'DELETE')).status,204);
  assert.equal((await b.send('tasks/deleted')).body.tasks.length,0);
  assert.equal((await b.send('ai/chat','POST',{})).status,503);
});
test('18 account recovery rotates codes and invalidates every session',async t=>{
  const a=await client(t), b=await client(t);
  const username='resettest';
  const reg=await a.send('auth/register','POST',{username,password,invite:await store.invite()});
  assert.equal(reg.status,201);
  await Promise.all([a.login(username),b.login(username)]);
  const fresh=randomUUID();
  const change=await a.send('auth/change','POST',{current:password,password:fresh});
  assert.equal(change.status,200);
  assert.equal((await b.send('tasks')).status,401);
  await b.login(username,fresh);
  const reset=recovery=>a.send('auth/reset','POST',{username,recovery,password});
  assert.equal((await reset(reg.body.recovery)).status,400);
  const results=await Promise.all([reset(change.body.recovery),reset(change.body.recovery)]);
  assert.equal(results.filter(r=>r.status===200).length,1);
  assert.equal((await b.send('tasks')).status,401);
  await a.login(username);
  assert.equal((await a.send('auth/logout','POST',{})).status,200);
  assert.equal((await a.send('tasks')).status,401);
});
test('18 cloud registration, recovery and signed-in UI at phone and desktop widths',async t=>{
  const {ctx}=await client(t);
  const page=await ctx.newPage();
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(10000);
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=name=>page.getByLabel(name,{exact:true});
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(origin+'/#/more');
  await button('受邀注册').click();
  await field('账号').fill('内测用户');
  await field('邀请码').fill(await store.invite());
  await field('设置新密码').fill(password);
  await field('确认新密码').fill(password);
  await fit();
  await button('受邀注册').click();
  const recovery=await page.locator('.cloud-recovery code').innerText();
  assert.equal(recovery.length,64);
  await fit();
  await button('已保存，前往登录').click();
  await button('忘记密码').click();
  const newPassword=randomUUID();
  await field('账号').fill('内测用户');
  await field('一次性恢复码').fill(recovery);
  await field('设置新密码').fill(newPassword);
  await field('确认新密码').fill(newPassword);
  await button('找回密码').click();
  await button('已保存，前往登录').click();
  await field('账号').fill('内测用户');
  await field('密码').fill(newPassword);
  await button('登录 DayFlow').click();
  await page.locator('summary').filter({hasText:'数据与同步'}).click();
  await page.locator('.cloud-identity').getByText('内测用户').waitFor();
  await page.getByText('任务服务已连接',{exact:true}).waitFor();
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:800});
    await fit();
  }
  await button('修改密码').click();
  await field('当前密码').fill(newPassword);
  await field('设置新密码').fill(password);
  await field('确认新密码').fill(password);
  await button('修改密码').click();
  await button('已保存，前往登录').click();
  await button('登录 DayFlow').waitFor();
  assert.deepEqual(errors,[]);
});
test('19–20 a stale tab cannot write after switching accounts, and wrong region clients do not open',async t=>{
  const c=await client(t);
  const old=await c.login('alice');
  await c.login('bob');
  assert.equal((await c.send('tasks','POST',{id:randomUUID(),title:'old draft'},{'X-DayFlow-Account':old})).status,409);
  assert.ok(!(await c.send('tasks')).body.tasks.some(x=>x.title==='old draft'));
  const page=await c.ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{value:'DayFlow DayFlowBeta/global'}));
  await page.goto(origin);
  await page.getByText('暂时无法连接服务器',{exact:true}).waitFor();
  assert.equal(await page.locator('.today-workspace').count(),0);
});
test('17–20 separate regions accept the same username but never share invites, recovery codes, sessions or tasks',async()=>{
  const secondName='dayflow_v2_test_global_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE DATABASE '+secondName);
  const remote=new URL(url.href);
  remote.pathname='/'+secondName;
  const overseas=new CloudStore({region:'global',origin:'https://global.example.org',database:remote.href});
  try{
    await overseas.initialize();
    const username='regional_user', invite=await store.invite();
    await assert.rejects(overseas.register(username,password,invite),/邀请码/);
    const recovery=await store.register(username,password,invite);
    const other=await overseas.invite();
    const secondPassword=randomUUID();
    await overseas.register(username,secondPassword,other);
    await assert.rejects(overseas.replace(username,randomUUID(),{code:recovery}),/恢复码/);
    const cn=await store.login(username,password,false,'');
    const global=await overseas.login(username,secondPassword,false,'');
    assert.equal(await overseas.session(cn.value),undefined);
    assert.equal(await store.session(global.value),undefined);
    const a=await store.session(cn.value), b=await overseas.session(global.value);
    assert.notEqual(a.id,b.id);
    await store.workspace(a.id).query('INSERT INTO tasks(id,title) VALUES($1,$2)',[randomUUID(),'CN task']);
    assert.equal((await overseas.workspace(b.id).query('SELECT id FROM tasks')).rowCount,0);
  }finally{
    await overseas.close();
    await admin.query('DROP DATABASE '+secondName);
  }
});

test('19 Render uses the assigned overseas hostname, no preview service or wrong region',()=>{
  const env={RENDER:'true',RENDER_EXTERNAL_URL:'https://demo-dayflow.onrender.com',
    DAYFLOW_CLOUD_REGION:'global',DAYFLOW_CLOUD_DATABASE_URL:'postgres://host/dayflow_cloud_global'};
  assert.equal(cloudConfig(env).origin,env.RENDER_EXTERNAL_URL);
  assert.deepEqual(cloudListener(env),{host:'0.0.0.0',port:10000});
  assert.equal(cloudListener({...env,PORT:'11111'}).port,11111);
  assert.throws(()=>cloudListener({...env,PORT:'65536'}));
  for(const change of [{DAYFLOW_CLOUD_REGION:'cn'},{IS_PULL_REQUEST:'true'},{RENDER_EXTERNAL_URL:'https://office.example.org'},
    {DAYFLOW_CLOUD_ORIGIN:'https://other.onrender.com'},{RENDER_EXTERNAL_URL:''}]){
    assert.throws(()=>cloudConfig({...env,...change}));
  }
});
test('19 offline invite import uses digests, cannot cross regions, renew or replay used codes',async()=>{
  const {prepareInvites}=await import('./prepare-invites.mjs');
  const host='https://demo-dayflow.onrender.com';
  const {codes,batch,expires}=prepareInvites('global',host,2);
  assert.ok(codes.every(code=>!batch.includes(code)&&batch.includes(hash(code))));
  assert.throws(()=>prepareInvites('cn',host,1));
  assert.throws(()=>prepareInvites('global',host,11));
  await assert.rejects(store.initialize(batch),/邀请摘要/);
  const local=batch.replace('global|'+host,'cn|'+origin);
  await store.initialize(local);
  await store.register('sample1',password,codes[0]);
  await store.initialize(local);
  await assert.rejects(store.register('sample2',password,codes[0]),/邀请码/);
  await store.register('sample2',password,codes[1]);
  const stale=prepareInvites('global',host,1);
  await store.initialize(stale.batch.replace('global|'+host,'cn|'+origin).replace(String(stale.expires),String(expires-8*86400000)));
  await assert.rejects(store.register('sample3',password,stale.codes[0]),/邀请码/);
});
test('19 a request without a query cannot exhaust the workspace pool limit',()=>{
  for(let n=0;n<40;n++)assert.equal(store.workspace(randomUUID()).totalCount,0);
});
