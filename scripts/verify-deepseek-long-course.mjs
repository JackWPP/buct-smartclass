#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const courseId = process.env.BUCT_ASR_COURSE_ID || '732ee8b42cb74a3caf221786e283cd1e';
const provider = process.env.BUCT_ASR_PROVIDER || 'deepseek';
const question = process.env.BUCT_STUDY_QUESTION || '';
if (!['deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'sensevoice', 'tinyasr'].includes(provider)) throw new Error('不支持的 ASR 提供方');

const port = Number(process.env.BUCT_CDP_PORT || 9228);
const outputDir = path.resolve(process.env.BUCT_ASR_OUTPUT_DIR || 'artifacts/asr-long-course');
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
  if(state.player.activeId!==${JSON.stringify(courseId)}){
    document.querySelector('#loginView').classList.add('hidden');
    document.querySelector('#mainView').classList.remove('hidden');
    await playProgressive(${JSON.stringify(course)},'VGA');
  }
  for(let i=0;i<100;i++){if(state.player.parts.length&&document.querySelector('#videoPlayer').readyState>=2)break;await new Promise(r=>setTimeout(r,100));}
  const id=state.player.activeId;
  if(!id)throw new Error('目标公开课程未能打开');
  if(${JSON.stringify(process.env.BUCT_READ_ONLY === '1')}){
    const result=await window.smartclass.getSummary(id);
    if(!result)throw new Error('尚未生成完整复习文档');
    return {
      elapsedMs:0,overview:result.overview,sections:result.sections,keyPointItems:result.keyPointItems,
      questionItems:result.questionItems,transcript:result.transcript,meta:result.meta,
      evidenceCount:result.evidence?.length||0,mindmapBranches:result.mindmap?.children?.length||0,
      questionAnswer:${JSON.stringify(question)} ? await window.smartclass.askStudyQuestion(id, ${JSON.stringify(question)}) : null,
    };
  }
  await window.smartclass.saveSummarySettings({
    asrProvider:${JSON.stringify(provider)},asrBaseUrl:'https://api.deepseek.com',asrModel:${JSON.stringify(provider === 'deepseek' ? 'deepseek-asr' : provider.startsWith('tinyasr') ? 'tinyasr-zh' : 'sensevoice-small-int8')},visionEnabled:true,
  });
  await window.smartclass.testSummaryProvider('asr');
  const startedAt=Date.now();
  let finish;
  const completion=new Promise((resolve)=>{finish=resolve;});
  const unsubscribe=window.smartclass.onSummaryUpdate((event)=>{
    if(event.newId===id&&['done','error','cancelled'].includes(event.status))finish(event);
  });
  try{
    await window.smartclass.generateSummary(id,false,state.player.assetKey,{
      trackId:state.player.primaryTrackId||'VGA',viewSessionId:state.player.viewSessionId,
    });
    const event=await completion;
    if(event.status!=='done')throw new Error(event.error||event.message||'完整课程处理失败');
  }finally{unsubscribe();}
  const result=await window.smartclass.getSummary(id);
  return {
    elapsedMs:Date.now()-startedAt,
    overview:result.overview,
    sections:result.sections,
    keyPointItems:result.keyPointItems,
    questionItems:result.questionItems,
    transcript:result.transcript,
    meta:result.meta,
    evidenceCount:result.evidence?.length||0,
    mindmapBranches:result.mindmap?.children?.length||0,
  };
})()`, 1200000);
await fs.writeFile(path.join(outputDir, `${provider}-long-course.json`), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  ok: result.meta?.transcriptUsed === true && result.transcript?.complete === true,
  provider,
  elapsedMs: result.elapsedMs,
  transcriptSegments: result.transcript?.segments?.length || 0,
  transcriptComplete: result.transcript?.complete,
  timePrecision: result.transcript?.timePrecision,
  chapters: result.sections?.length || 0,
  keyPoints: result.keyPointItems?.length || 0,
  questions: result.questionItems?.length || 0,
  mindmapBranches: result.mindmapBranches,
  outputDir,
}, null, 2));
socket.close();
if (result.meta?.transcriptUsed !== true || result.transcript?.complete !== true) process.exitCode = 1;
