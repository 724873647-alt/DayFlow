// Only for a disposable CI emulator. Never load .env, a PostgreSQL connection or production credentials.
import express from 'express';
import { randomUUID } from 'node:crypto';
import { installSessionAuth } from '../../dist-server/session-auth.js';

if(process.env.GITHUB_ACTIONS!=='true'||process.env.ANDROID_SERIAL!=='emulator-5554')
  throw Error('CI emulator only');
const password=randomUUID();
const sessions=new Set();
const app=express();
app.use(express.json());
installSessionAuth(app,'tester',password,'http://127.0.0.1:5188',{
  async valid(key){return sessions.has(key);},
  async create(key,version,expiry,old){sessions.delete(old);sessions.add(key);},
  async revoke(key){sessions.delete(key);}
},'acceptance','usb-preview');
app.get('/',(_req,res)=>{
  console.log('opened');
  res.type('html').send(`<!doctype html><dialog>DayFlow</dialog><script>
    async function run(){
      const login=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({username:'tester',password:'${password}',remember:true})});
      if(!login.ok)throw Error();
      const session=await (await fetch('/api/auth/session')).json();
      if(!session.authenticated||!session.usbPreview)throw Error();
      const dialog=document.querySelector('dialog');
      dialog.addEventListener('cancel',()=>{dialog.close();fetch('/api/cancel')});
      dialog.showModal();
      onhashchange=async()=>{
        if(location.hash!=='#/inbox') return;
        await fetch('/api/inbox');
        await fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        if((await fetch('/api/ready')).status===401)await fetch('/done');
      };
      await fetch('/api/ready');
    }
    run().catch(()=>fetch('/failed'));
  </script>`);
});
for(const event of ['ready','cancel','inbox']){
  app.get('/api/'+event,(_req,res)=>{console.log(event);res.sendStatus(200);});
}
app.get('/done',(_req,res)=>{if(!sessions.size)console.log('revoked');res.sendStatus(200);});
app.get('/failed',(_req,res)=>{console.log('failed');res.sendStatus(500);});
app.listen(5188,'127.0.0.1',()=>console.log('listening'));
