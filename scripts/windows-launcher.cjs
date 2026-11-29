const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const state=path.join(root,'.dayflow-runtime.json');
if(process.argv[2]==='stop'){
  try {
    const info=JSON.parse(fs.readFileSync(state,'utf8'));
    const c=net.connect(info.port,'127.0.0.1',()=>c.end(info.token+'\n'));
    c.setTimeout(3000,()=>c.destroy());
    c.on('data',d=>console.log(d.toString().trim()));
    c.on('error',()=>{console.log('DayFlow is not running or cannot be contacted.');process.exitCode=1;});
  } catch { console.log('No managed DayFlow session found.'); }
} else {
  const token=crypto.randomBytes(32).toString('hex');
  let child, stopping=false;

  const http=require('node:http');
  let readinessTimer, browserCheckCancelled=false;
  function ready(url){
    return new Promise(resolve=>{
      const req=http.get(url,res=>{res.resume();resolve(res.statusCode>=200&&res.statusCode<300);});
      req.on('error',()=>resolve(false));
      req.setTimeout(2000,()=>req.destroy());
    });
  }
  async function openWhenReady(attempt=0){
    if(stopping||browserCheckCancelled)return;
    const checks=await Promise.all([ready('http://127.0.0.1:5173/'),ready('http://127.0.0.1:3001/api/health')]);
    if(stopping||browserCheckCancelled)return;
    if(checks.every(Boolean)){
      console.log('[DayFlow] Services ready. Opening http://localhost:5173');
      const opener=spawn('cmd.exe',['/d','/c','start','""','http://localhost:5173'],{stdio:'ignore',windowsHide:true,windowsVerbatimArguments:true});
      opener.on('error',e=>console.error('[DayFlow] Browser launch failed: '+e.message+'; open http://localhost:5173 manually.'));
      opener.on('exit',code=>console.log(code===0?'[DayFlow] Browser launch requested.':'[DayFlow] Browser launch failed; open http://localhost:5173 manually.'));
    }else if(attempt<59){
      readinessTimer=setTimeout(()=>openWhenReady(attempt+1),1000);
    }else console.log('[DayFlow] Readiness check timed out. Try http://localhost:5173 manually.');
  }
  const server=net.createServer(c=>{
    let data='';
    c.setTimeout(2000,()=>c.destroy());
    c.on('error',()=>{});
    c.on('data',d=>{
      data+=d;
      if(data.length>128){c.destroy();return;}
      if(data.includes('\n')){
        if(data.trim()!==token){c.end('Unauthorized\n');return;}
        c.end('Stopping DayFlow...\n'); stop();
      }
    });
  });
  function cleanup(){
    browserCheckCancelled=true;
    clearTimeout(readinessTimer);
    try{if(JSON.parse(fs.readFileSync(state,'utf8')).token===token)fs.unlinkSync(state);}catch{}
    server.close();
  }
  function stop(){
    if(stopping)return;stopping=true;
    if(child&&child.exitCode===null){
      const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{stdio:'inherit',windowsHide:true});
      killer.on('error',()=>{console.error('Stop failed; use Ctrl+C in the launcher.');stopping=false;});
      killer.on('exit',code=>{if(code!==0&&child.exitCode===null){console.error('Stop failed; use Ctrl+C in the launcher.');stopping=false;}});
    }else cleanup();
  }
  server.on('error',e=>{console.error(e.message);process.exitCode=1;});
  server.listen(0,'127.0.0.1',()=>{
    try{fs.writeFileSync(state,JSON.stringify({port:server.address().port,token}),{flag:'w'});}
    catch(e){console.error(e.message);cleanup();return;}
    child=spawn(process.execPath,[path.join(root,'node_modules','concurrently','dist','bin','concurrently.js'),'--kill-others','npm.cmd run dev:api','npm.cmd run dev:web -- --host 127.0.0.1 --strictPort'],{cwd:root,stdio:'inherit'});
    child.on('error',e=>{console.error(e.message);cleanup();});
    child.on('exit',()=>cleanup());
    openWhenReady();
  });
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
}
