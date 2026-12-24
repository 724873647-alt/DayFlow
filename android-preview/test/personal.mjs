// Disposable hosted runners only. No signing material, test APK or CA is uploaded.
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { build, identity, initialize, localConfig, preflight, verify } from '../personal.mjs';

const env=process.env;
assert.ok(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' && env.RUNNER_TEMP);
const emulator=process.argv[2]==='--emulator';
const temp=mkdtempSync(join(env.RUNNER_TEMP,'DayFlow test '));
const tempPass=()=>randomBytes(32).toString('hex');
const current={...localConfig(),home:join(temp,'local'),testPass:tempPass()};
try{
  if(emulator){
    assert.ok(env.DAYFLOW_TLS_FIXTURE.startsWith(env.RUNNER_TEMP+'/dayflow-https-'));
    current.android=join(env.DAYFLOW_TLS_FIXTURE,'app');
  }
  console.log('Toolchain',preflight(current));
  assert.equal(identity(current),null);
  if(!process.stdin.isTTY){
    const plain={...current,android:localConfig().android};
    assert.throws(()=>initialize({...plain,testPass:undefined}),/交互窗口/);
    assert.throws(()=>initialize({...plain,testPass:true}),/交互窗口/);
    if(emulator)assert.throws(()=>initialize({...current,testPass:undefined}),/测试证书/);
    assert.equal(identity(current),null);
  }
  initialize(current);
  assert.throws(()=>initialize(current),/重复/);
  const old={...current,release:{...current.release,code:current.release.code-1,name:'2.0.0-rc.1'}};
  const first=build(old);
  const update=build(current);
  assert.equal(first.last.certificate,update.last.certificate);
  assert.notEqual(first.last.sha256,update.last.sha256);
  assert.throws(()=>build(old),/降级/);
  assert.deepEqual(build(current),update);
  assert.deepEqual(verify(current),update);
  console.log('Passed: personal signing, same signer upgrade, verified reuse and rollback guard');
  if(emulator){
    const different={...current,home:join(temp,'different'),testPass:tempPass()};
    initialize(different);
    const wrong=build(different);
    assert.notEqual(wrong.last.certificate,first.last.certificate);
    for(const [name,file] of Object.entries({old:first,update,wrong})){
      copyFileSync(file.apk,join(env.DAYFLOW_TLS_FIXTURE,name+'.apk'));
    }
  }
  const key=join(current.home,'signing','personal.p12');
  const original=readFileSync(key);
  appendFileSync(key,'changed');
  assert.throws(()=>build(current),/签名资料/);
  writeFileSync(key,original);
  const record=join(current.home,'signing','identity.json');
  const info=identity(current);
  writeFileSync(record,JSON.stringify({...info,last:{...info.last,certificate:'a'.repeat(64)}}));
  assert.throws(()=>verify(current),/版本记录/);
  writeFileSync(record,JSON.stringify(info));
  appendFileSync(update.apk,'changed');
  assert.throws(()=>verify(current),/校验失败/);
  rmSync(join(current.home,'signing'),{recursive:true});
  assert.throws(()=>initialize(current),/签名资料/);
  console.log('Passed: mismatched key, altered record, changed APK and lost signing directory were rejected');
}finally{
  rmSync(temp,{force:true,recursive:true});
}
