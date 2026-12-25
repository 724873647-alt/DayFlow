import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { resolve,join } from 'node:path';
import { createInterface } from 'node:readline';
import { Pool } from 'pg';
import { CloudStore } from '../dist-server/cloud-store.js';
import { cloudApp } from '../dist-server/cloud-app.js';

const env=process.env;
assert.ok(env.GITHUB_ACTIONS==='true'&&env.RUNNER_ENVIRONMENT==='github-hosted'&&env.ANDROID_SERIAL==='emulator-5554');
const region=process.argv[2];
assert.ok(['cn','global'].includes(region));
const port=region==='cn'?5189:5190;
const url=new URL(env.DAYFLOW_TEST_DATABASE_URL);
assert.equal(url.host,'127.0.0.1:5432');
assert.equal(url.pathname,'/dayflow_v2_test_ci');
const admin=new Pool({connectionString:url.href});
const name='dayflow_v2_test_cloud_'+randomUUID().replaceAll('-','');
const folder=env.DAYFLOW_TLS_FIXTURE;
const server=createServer({key:readFileSync(join(folder,'server.key')),cert:readFileSync(join(folder,'server.pem'))});
let store,created=false;
try{
  await admin.query('CREATE DATABASE '+name);
  created=true;
  url.pathname='/'+name;
  store=new CloudStore({region,origin:'https://10.0.2.2:'+port,database:url.href});
  await store.initialize();
  const app=cloudApp(store,resolve('../dist'));
  server.on('request',(req,res)=>{
    res.on('finish',()=>{
      if(req.url==='/api/auth/session' && res.statusCode===200 && req.headers['user-agent']?.endsWith(' DayFlowBeta/'+region))
        console.log('regional-session');
    });
    app(req,res);
  });
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  console.log('listening');
  for await(const line of createInterface({input:process.stdin}))if(line==='quit')break;
}finally{
  server.closeAllConnections();
  server.close();
  await store?.close();
  try{if(created)await admin.query('DROP DATABASE '+name+' WITH (FORCE)');}
  finally{await admin.end();}
  console.log('cleaned');
}
