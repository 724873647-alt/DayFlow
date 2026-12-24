import { acceptanceUrl, usbForward } from './acceptance-config.mjs';
import 'dotenv/config';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { installSessionAuth } from '../dist-server/session-auth.js';

const host = '127.0.0.1';
const port = 5188;
const origin = 'http://' + host + ':' + port;
const endpoint = 'tcp:' + port;
const usb = process.argv.includes('--usb');
const joint = process.argv.includes('--joint');
const preview = usb && joint && process.argv.includes('--preview');
const sessions = new Set();
const sessionStore = {
  async valid(hash) { return sessions.has(hash); },
  async create(hash, version, expiry, previous) {
    sessions.delete(previous);
    sessions.add(hash);
  },
  async revoke(hash) { sessions.delete(hash); }
};
let server, pool, watchdog, deadline;
const officialAdb = join(process.env.LOCALAPPDATA || '', 'DayFlowUsbCheck', 'platform-tools', 'adb.exe');
const adbPath = process.argv.slice(2).find(value=>!value.startsWith("--")) || (existsSync(officialAdb) ? officialAdb : 'adb.exe');
function adb(...args) {
  return execFileSync(adbPath, args, {
    encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore','pipe','pipe']
  }).trim();
}
const forwarding = usbForward(adb, endpoint);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  process.stdin.destroy();
  clearInterval(watchdog);
  clearTimeout(deadline);
  server?.close();
  server?.closeAllConnections();
  sessions.clear();
  if (usb) {
    try {
      forwarding.close();
    } catch {
      console.warn('无法确认 USB 映射已移除。请断开 USB 并关闭 USB 调试。');
    }
  }
  await pool?.end();
  console.log('验收服务已关闭，临时登录已失效。');
  process.exit(process.exitCode ?? 0);
}
async function start() {
  process.env.DATABASE_URL = acceptanceUrl(process.env);
  ({pool} = await import('../dist-server/db.js'));
  const {rows:[db]} = await pool.query(
    'SELECT current_database() AS name, max(version) AS version FROM dayflow_schema_migrations');
  if (db.name !== 'dayflow_v2_acceptance' || ![12,13].includes(db.version)) throw Error('验收库名称或版本不符。');
  if (db.version === 12) {
    if (!joint) throw Error('验收库需要 V13。请使用联合验收命令先备份再升级。');
    const {saveFile}=await import('./backup.mjs');
    const {runMigrations}=await import('../dist-server/migration-runner.js');
    const {migrations}=await import('../dist-server/migrations.js');
    console.log('验收库 V12 备份已核验',await saveFile(pool,'../DayFlow-Backups'));
    await runMigrations(pool,migrations);
  }
  let checks;
  if(preview){
    const {collectChecks,printChecks}=await import('./readiness.mjs');
    checks=await collectChecks();
    if(!printChecks(checks))console.warn('部分自检未完成，保留待验记录。继续启动独立验收服务。');
  }
  const {router} = await import('../dist-server/routes.js');
  const app = express();
  app.disable('x-powered-by');
  app.use((req,res,next) => {
    if (req.headers.host !== new URL(origin).host) return res.sendStatus(403);
    next();
  });
  app.use(express.json({limit:'1mb'}));
  const password = randomBytes(9).toString('base64url');
  installSessionAuth(app,'oppo',password,origin,sessionStore,'acceptance',preview?'usb-preview':'secure');
  app.locals.dayflowMode=joint?'examples':'acceptance';
  // This read-only snapshot is installed after the session guard, in USB preview only.
  if(preview)app.get('/api/preview/checks',(_req,res)=>res.set('Cache-Control','no-store').json(checks));
  if(joint){
    const {exampleRoutes}=await import('./acceptance-examples.mjs');
    exampleRoutes(app);
    console.log('联合验收仅使用固定 AI 示例。');
  }
  app.use('/api/ai',(_req,res) => res.status(403).json({error:'验收模式未开放 AI'}));
  app.use('/api',router);
  app.use('/api',(_req,res) => res.sendStatus(404));
  app.use(express.static('dist'));
  app.use((_error,_req,res,_next) => res.status(500).json({error:'验收请求失败'}));
  server = app.listen(port,host);
  await once(server,'listening');
  const check = await fetch(origin+'/api/tasks',{signal:AbortSignal.timeout(4000)});
  if (check.status !== 401) throw Error('登录保护检查失败。');
  if (usb) {
    try {
      forwarding.connect();
    } catch {
      throw Error('USB 连接失败。请连接一台已授权的 USB 设备，确认手机端 5188 没有已有转发。');
    }
    watchdog = setInterval(() => {
      try { if (forwarding.connected()) return; } catch {}
      console.warn('USB 已断开或转发丢失。');
      void stop();
    },5000);
  }
  deadline = setTimeout(stop,60*60*1000);
  console.log('dayflow_v2_acceptance V13 | '+(usb?'USB 已连接':'仅电脑')+' | '+origin);
  console.log('账号 oppo，本次口令 '+password+'。输入 q 回车关闭，最长 60 分钟。');
}
try {
  await start();
  process.stdin.on('data', data => { if (data.toString().trim() === 'q') void stop(); });
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? '5188 已被占用，请先关闭已有验收服务。' :
    error.code || error.name !== 'Error' ? '无法启动，请检查本地数据库、依赖和端口。' : error.message);
  process.exitCode = 1;
  await stop();
}
