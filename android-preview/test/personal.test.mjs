import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPackage, checkVersion, inputs, localConfig, manifest, versions } from '../personal.mjs';

const config=localConfig();
const release=versions.personal;
const {xml,source}=inputs(config);
test('16 personal manifest leaves preview intact and resolves both Java components',()=>{
  assert.equal(versions.preview.id,'app.dayflow.preview');
  assert.match(readFileSync(new URL('../AndroidManifest.xml',import.meta.url),'utf8'),/package="app.dayflow.preview"/);
  assert.match(xml,/package="app.dayflow.personal"/);
  assert.match(xml,/android:name="app.dayflow.preview.MainActivity"/);
  assert.match(xml,/android:name="app.dayflow.preview.ReminderJob"/);
  assert.match(xml,/android:label="@string\/personal_name"/);
  assert.match(xml,/android:allowBackup="false"/);
  assert.match(xml,/android:usesCleartextTraffic="false"/);
  assert.throws(()=>manifest(xml,release),/清单/);
  for(const change of [{name:'../x'},{id:'app.dayflow.preview'},{code:0},{code:1.5}]){
    assert.throws(()=>manifest(xml,{...release,...change}),/版本清单/);
  }
});
test('16 blocks downgrades and reusing a build number for other inputs',()=>{
  const last={...release,source};
  checkVersion(null,release,source);
  checkVersion(last,release,source);
  checkVersion(last,{...release,code:release.code+1},'changed');
  assert.throws(()=>checkVersion(last,{...release,code:release.code-1},source),/降级/);
  assert.throws(()=>checkVersion(last,{...release,name:'changed'},source),/内容已改变/);
  assert.throws(()=>checkVersion(last,release,'changed'),/内容已改变/);
});
test('16 checks APK identity, SDK, permission list and single signer',()=>{
  const badging=["package: name='"+release.id+"' versionCode='"+release.code+"' versionName='"+release.name+"'",
    "launchable-activity: name='app.dayflow.preview.MainActivity'","sdkVersion:'28'","targetSdkVersion:'35'",
    ...['INTERNET','POST_NOTIFICATIONS','RECEIVE_BOOT_COMPLETED','ACCESS_NETWORK_STATE'].map(p=>
      "uses-permission: name='android.permission."+p+"'")].join('\r\n');
  const signer='Signer #1 certificate SHA-256 digest: '+source+'\r\n';
  assert.equal(checkPackage(badging,signer,release),source);
  for(const bad of [badging.replace('personal','preview'),badging.replace('35','34'),
    badging.replace('INTERNET','SOMETHING_ELSE'),badging+"\nuses-permission: name='android.permission.CAMERA'",
    badging+'\napplication-debuggable'])assert.throws(()=>checkPackage(bad,signer,release));
  for(const bad of ['',signer+signer])assert.throws(()=>checkPackage(badging,bad,release),/签名/);
});
