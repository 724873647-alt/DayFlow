// Device integration fixture. It runs only in the CI emulator job and uses disposable data.
import assert from 'node:assert/strict';
import versions from '../../shared/android-versions.json' with {type:'json'};
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import express from 'express';
import { Pool } from 'pg';
import { runMigrations } from '../../dist-server/migration-runner.js';
import { migrations } from '../../dist-server/migrations.js';
import { privateConfig, onlyPrivate } from '../../dist-server/private-access.js';
import { installSessionAuth } from '../../dist-server/session-auth.js';
import { activateCredentials, postgresSessionStore } from '../../dist-server/session-store.js';

const env=process.env;
if(env.GITHUB_ACTIONS!=='true'||env.RUNNER_ENVIRONMENT!=='github-hosted'||env.ANDROID_SERIAL!=='emulator-5554')
  throw Error('Disposable GitHub emulator only');
const base=new URL(env.DAYFLOW_TEST_DATABASE_URL);
assert.equal(base.host,'127.0.0.1:5432');
assert.equal(base.pathname,'/dayflow_v2_test_ci');
assert.ok(base.protocol==='postgresql:'&&!base.search&&!base.hash);
const config=privateConfig({
  DAYFLOW_PRIVATE_IP:'10.0.2.2',DAYFLOW_PRIVATE_ORIGIN:'https://10.0.2.2:5189',
  DAYFLOW_TLS_CERT:join(env.DAYFLOW_TLS_FIXTURE,'server.pem'),
  DAYFLOW_TLS_KEY:join(env.DAYFLOW_TLS_FIXTURE,'server.key'),
});
const admin=new Pool({connectionString:base.href});
const schema='android_test_'+randomUUID().replaceAll('-','');
await admin.query('CREATE SCHEMA '+schema);
base.searchParams.set('options','-c search_path='+schema);
env.DATABASE_URL=base.href;
const { pool }=await import('../../dist-server/db.js');
const { workspaceSettingsRouter }=await import('../../dist-server/workspace-settings.js');
const app=express();
const server=createServer(config.tls,app);
const password=randomUUID();
const hour=(delta)=>String((new Date().getUTCHours()+delta+24)%24).padStart(2,'0')+':00';
const settings={tasks:true,projects:false,goals:false,quiet:true,start:hour(-2),end:hour(2),timeZone:'UTC',remindAt:'00:00'};
try{
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema);
  await runMigrations(pool,migrations);
  const generation=await activateCredentials(pool,randomUUID());
  await pool.query("INSERT INTO tasks(id,title,due_date) VALUES($1,'CI-only item','2000-01-01')",[randomUUID()]);
  await pool.query('INSERT INTO notification_settings(singleton,preferences) VALUES(true,$1)',[settings]);
  app.locals.dayflowMode='private';
  app.use(onlyPrivate(config.authority));
  app.use(express.json());
  installSessionAuth(app,'tester',password,config.origin,postgresSessionStore(pool),generation);
  app.get('/',(_req,res)=>res.type('html').send(`<!doctype html><meta charset="utf-8"><p>CI</p><script>
    async function login(){
      const personal=navigator.userAgent.includes(" DayFlowAndroid/personal/");
      if(personal && !navigator.userAgent.includes(" DayFlowAndroid/personal/${versions.personal.code-1}/")){
        const session=await (await fetch('/api/auth/session')).json();
        if(session.authenticated && localStorage.getItem('saved-choice')==='flexible' &&
           navigator.userAgent.endsWith(" DayFlowAndroid/personal/${versions.personal.code}/${versions.personal.name}")){
          await fetch('/api/retained');
        }
        return; // A lost cookie must fail the test, not trigger another login.
      }
      const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:'tester',password:'${password}',remember:true})});
      if(r.ok && personal){
        localStorage.setItem('saved-choice','flexible');
        await fetch('/api/personal');
      }else if(r.ok)await fetch('/api/connected');
    }
    onhashchange=()=>{if(location.hash==='#/inbox')fetch('/api/opened')};
    login();
  </script>`));
  for(const name of ['connected','opened','personal','retained']){
    app.get('/api/'+name,(_req,res)=>{console.log(name);res.sendStatus(200);});
  }
  app.get('/api/reminders',(req,res,next)=>{
    if(req.query.summary!=='1')return res.sendStatus(400);
    const send=res.json.bind(res);
    res.json=body=>{
      assert.equal(body.count,1);
      assert.equal('items' in body,false);
      assert.equal(JSON.stringify(body).includes('CI-only item'),false);
      console.log(body.quiet?'quiet':body.ready?'eligible':'unexpected');
      return send(body);
    };
    next();
  });
  app.use('/api',workspaceSettingsRouter);
  // Only 127.0.0.1 is bound. The AVD routes 10.0.2.2 to this address.
  server.listen(config.port,'127.0.0.1');
  await once(server,'listening');
  console.log('listening');
  for await(const line of createInterface({input:process.stdin})){
    if(line==='enable'){
      await pool.query('UPDATE notification_settings SET preferences=$1 WHERE singleton',[{...settings,quiet:false}]);
      console.log('enabled');
    }
  }
}finally{
  if(server.listening){
    const closed=once(server,'close');
    server.close();
    server.closeAllConnections();
    await closed;
  }
  await pool.end();
  try{
    await admin.query('DROP SCHEMA '+schema+' CASCADE');
    assert.equal((await admin.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rowCount,0);
  }finally{await admin.end();}
  console.log('cleaned');
}
