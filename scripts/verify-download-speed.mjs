#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const port = Number(process.env.BUCT_CDP_PORT || 9228);
const courseId = process.env.BUCT_SPEED_COURSE_ID || '7774fd7cfa0b47d68be4b5d5c9a10c8f';
const outputDir = path.resolve('artifacts/download-speed');
await fs.mkdir(outputDir, { recursive: true });
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page?.webSocketDebuggerUrl) throw new Error('学习中心未运行');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (!message.id || !pending.has(message.id)) return;
  const entry = pending.get(message.id);
  pending.delete(message.id);
  clearTimeout(entry.timer);
  if (message.error) entry.reject(new Error(message.error.message));
  else entry.resolve(message.result);
});
function send(method, params = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 超时`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression, timeoutMs = 30000) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
await send('Runtime.enable');
const client = new SmartClassClient({ cookieHeader: '' });
await client.syncClock();
const course = publicInfo(await client.getVideoInfo(courseId));
const result = await evaluate(`(async()=>{
  for(let i=0;i<100;i++){if(window.smartclass&&typeof playProgressive==='function')break;await new Promise(r=>setTimeout(r,100));}
  const startedAt=Date.now();
  const job=await window.smartclass.enqueueCache(${JSON.stringify(course)},'VGA');
  if(job.completed)throw new Error('这条课程已完成缓存，请更换测试课程');
  await new Promise(r=>setTimeout(r,8000));
  const before=await window.smartclass.listMedia();
  const task=before.cacheTasks.find(item=>item.id===job.id);
  const elapsedMs=Date.now()-startedAt;
  const paused=await window.smartclass.pauseCache(job.id);
  const firstBytes=Number(task?.progress?.downloaded)||0;
  const firstSpeed=Number(task?.progress?.speed)||0;
  const resumeStarted=Date.now();
  const resumed=await window.smartclass.resumeCache(job.id);
  await new Promise(r=>setTimeout(r,1500));
  const resumeElapsedMs=Date.now()-resumeStarted;
  await window.smartclass.pauseCache(job.id);
  await new Promise(r=>setTimeout(r,300));
  const after=await window.smartclass.listMedia();
  const finalTask=after.cacheTasks.find(item=>item.id===job.id);
  const finalBytes=Number(finalTask?.progress?.downloaded)||0;
  return {
    jobId:job.id,paused,resumed,elapsedMs,firstBytes,firstSpeed,
    resumeElapsedMs,resumedBytes:finalBytes-firstBytes,
    resumedSpeed:(finalBytes-firstBytes)/(resumeElapsedMs/1000),
    state:finalTask?.state,totalBytes:Number(finalTask?.progress?.total)||0,
  };
})()`, 60000);
const output = { ...result, ok: result.paused && result.resumed && result.firstBytes > 0 && result.resumedBytes > 0 };
await fs.writeFile(path.join(outputDir, 'speed.json'), JSON.stringify(output, null, 2));
console.log(JSON.stringify(output, null, 2));
socket.close();
if (!output.ok) process.exitCode = 1;
