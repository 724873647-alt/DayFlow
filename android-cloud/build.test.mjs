import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withRegion } from './build.mjs';
import { inputs } from '../android-preview/personal.mjs';

test('20 beta clients are bound to different HTTPS origins, with no private configuration or job permissions',()=>{
  const homes=new Set();
  for(const region of ['cn','global']){
    const origin='https://'+region+'.example.org';
    withRegion(region,origin,ctx=>{
      homes.add(ctx.home);
      const {xml}=inputs(ctx);
      assert.ok(xml.includes('package="app.dayflow.beta.'+region+'"'));
      assert.equal(xml.match(/<uses-permission/g)?.length,1);
      assert.match(xml,/android.permission.INTERNET/);
      assert.doesNotMatch(xml,/ReminderJob|usb_network/);
      assert.ok(readFileSync(join(ctx.android,'res/values/cloud.xml'),'utf8').includes(origin));
      assert.ok(!existsSync(join(ctx.android,'res/xml/usb_network.xml')));
    });
  }
  assert.equal(homes.size,2);
});
test('20 refuses unapproved address forms',()=>{
  for(const host of ['https://10.0.2.2','http://example.org','https://a.example.org/x','https://a.example.org?x','https://user@a.example.org','https://localhost'])
    assert.throws(()=>withRegion('cn',host,()=>{}));
  assert.throws(()=>withRegion('other','https://example.org',()=>{}));
});
