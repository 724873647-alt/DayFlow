import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceUrl, usbForward } from './acceptance-config.mjs';

test('ordinary local connection supplies credentials but never the database name', () => {
  const env = {DATABASE_URL:'postgresql://tester@localhost:5433/old'};
  assert.equal(acceptanceUrl(env),'postgresql://tester@localhost:5433/dayflow_v2_acceptance');
  assert.equal(env.DATABASE_URL,'postgresql://tester@localhost:5433/old');
});
test('rejects remote, ambiguous or incorrectly configured dedicated connections', () => {
  for (const raw of ['postgres://example.org/db','postgres://localhost/db?host=remote','invalid']) {
    assert.throws(() => acceptanceUrl({DATABASE_URL:raw}));
  }
  assert.throws(() => acceptanceUrl({DAYFLOW_ACCEPTANCE_DATABASE_URL:'postgres://localhost/old'}));
});
const endpoint = 'tcp:5188';
function fixture(state = 'device', occupied = false) {
  const calls = [];
  let mapping = '';
  const forwarding = usbForward((...args) => {
    calls.push(args);
    if (args[1] === 'get-state') return state;
    if (args[1] === 'get-serialno') return 'phone';
    assert.deepEqual(args.slice(0,3),['-s','phone','reverse']);
    if (args[3] === '--no-rebind') {
      if (occupied) throw Error('busy');
      mapping = 'UsbFfs tcp:5188 tcp:5188';
    }
    if (args[3] === '--list') return mapping;
    if (args[3] === '--remove') mapping = '';
    return '';
  },endpoint);
  return {forwarding,calls,replace:() => {mapping='UsbFfs tcp:5188 tcp:9000';}};
}
test('checks and removes only the owned USB reverse', () => {
  const {forwarding,calls} = fixture();
  forwarding.connect();
  assert.equal(forwarding.connected(),true);
  forwarding.close();
  assert.deepEqual(calls.at(-1),['-s','phone','reverse','--remove',endpoint]);
});
test('unauthorized and occupied USB devices fail closed', () => {
  for (const {forwarding,calls} of [fixture('unauthorized'),fixture('device',true)]) {
    assert.throws(() => forwarding.connect());
    forwarding.close();
    assert.ok(!calls.some(args=>args.includes('--remove')));
  }
});
test('a replaced mapping is detected and preserved', () => {
  const {forwarding,calls,replace} = fixture();
  forwarding.connect();
  replace();
  assert.equal(forwarding.connected(),false);
  forwarding.close();
  assert.ok(!calls.some(args=>args.includes('--remove')));
});

test('joint acceptance registers only fixed local AI examples',async()=>{
  const {exampleRoutes}=await import('./acceptance-examples.mjs');
  const handlers=new Map();
  exampleRoutes({post(path,action){handlers.set(path,action);}});
  assert.equal(handlers.size,3);
  for(const [path,action] of handlers){
    let output;
    action({body:{message:'do not echo'}},{json(value){output=value;}});
    assert.ok(!JSON.stringify(output).includes('do not echo'));
    if(path.endsWith('/secretary'))assert.deepEqual(output.drafts[1].dependsOn,[1]);
    else assert.ok(output.draft||output.drafts.length===2);
  }
});
