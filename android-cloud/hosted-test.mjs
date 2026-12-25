// Disposable hosted signing only. The emulator's HTTPS trust anchor is confined
// to the temporary copy and can never enter the two normal regional packages.
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { withRegion } from './build.mjs';
import { build, initialize, preflight, verify, identity } from '../android-preview/personal.mjs';
const env=process.env;
assert.ok(env.GITHUB_ACTIONS==='true'&&env.RUNNER_ENVIRONMENT==='github-hosted'&&env.RUNNER_TEMP);
const tls=env.DAYFLOW_TLS_FIXTURE;
if(tls)assert.ok(tls.startsWith(env.RUNNER_TEMP+'/dayflow-https-'));
const temp=mkdtempSync(join(env.RUNNER_TEMP,'beta build '));
try{
  for(const region of ['cn','global']){
    withRegion(region,'https://'+region+'.example.org',config=>{
      const ctx={...config,home:join(temp,region),testPass:randomBytes(32).toString('hex')};
      preflight(ctx);
      if(tls){
        const res=join(ctx.android,'res');
        const values=join(res,'values/cloud.xml');
        writeFileSync(values,readFileSync(values,'utf8').replace(ctx.origin,'https://10.0.2.2:'+(region==='cn'?5189:5190)));
        mkdirSync(join(res,'raw'));
        copyFileSync(join(tls,'ca.pem'),join(res,'raw/ci_ca.pem'));
        writeFileSync(join(res,'xml/cloud_network.xml'),'<network-security-config><base-config cleartextTrafficPermitted="false"/>'+
          '<domain-config><domain includeSubdomains="false">10.0.2.2</domain><trust-anchors><certificates src="@raw/ci_ca"/></trust-anchors></domain-config></network-security-config>');
      }
      initialize(ctx);
      assert.throws(()=>identity({...ctx,origin:'https://other.example.org'}),/签名资料/);
      const bundle=build(ctx);
      assert.equal(verify(ctx).last.id,'app.dayflow.beta.'+region);
      if(tls)copyFileSync(bundle.apk,join(tls,'beta-'+region+'.apk'));
      console.log('Passed: beta '+region+' signed and verified, mismatched origin refused');
    });
  }
}finally{rmSync(temp,{force:true,recursive:true});}
