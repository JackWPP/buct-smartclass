#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const publicId = process.env.BUCT_ASR_COURSE_ID || '732ee8b42cb74a3caf221786e283cd1e';
const port = Number(process.env.BUCT_CDP_PORT || 9228);
const outputDir = path.resolve(process.env.BUCT_TINYASR_OUTPUT_DIR || 'artifacts/tinyasr-validation');
await fs.mkdir(outputDir, { recursive: true });
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page) throw new Error('学习中心未运行');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
const errors = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  } else if (message.method === 'Runtime.exceptionThrown') {
    errors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text);
  }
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
async function click(selector) {
  const point = await evaluate(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});if(!node)return null;node.scrollIntoView({block:'center',behavior:'instant'});const r=node.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;return{x,y,hit:node.contains(document.elementFromPoint(x,y))};})()`);
  if (!point?.hit) throw new Error(`控件不可点击：${selector}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
}
try {
  await send('Runtime.enable');
  await send('Page.enable');
  await evaluate(`(async()=>{for(let i=0;i<100;i++){if(window.smartclass&&typeof playProgressive==='function'&&document.querySelector('#summarySettingsBtn'))return;await new Promise(r=>setTimeout(r,100));}throw new Error('学习中心未初始化');})()`);
  const client = new SmartClassClient({ cookieHeader: '' });
  await client.syncClock();
  const course = publicInfo(await client.getVideoInfo(publicId));
  await evaluate(`(async()=>{
    if(state.player.activeId!==${JSON.stringify(publicId)}){
      document.querySelector('#loginView').classList.add('hidden');
      document.querySelector('#mainView').classList.remove('hidden');
      await playProgressive(${JSON.stringify(course)},'VGA');
    }
  })()`, 60000);
  await evaluate(`(()=>{if(!document.querySelector('#summaryBackdrop').classList.contains('hidden'))closeSummarySettings();})()`);
  const settingsSelector = await evaluate(`['#summarySettingsBtn','#summarySettingsInline'].find(selector=>{const node=document.querySelector(selector);return node&&node.getBoundingClientRect().width>0;})`);
  if (process.argv.includes('--playback')) await evaluate('openSummarySettings()');
  else {
    if (!settingsSelector) throw new Error('找不到播放器内的 AI 设置入口');
    await click(settingsSelector);
  }
  await evaluate(`(async()=>{for(let i=0;i<100;i++){if(!document.querySelector('#summaryBackdrop').classList.contains('hidden')&&document.querySelector('#summaryAsrProvider').value)return;await new Promise(r=>setTimeout(r,100));}throw new Error('AI 设置未打开');})()`);
  await evaluate(`(()=>{const select=document.querySelector('#summaryAsrProvider');select.value='tinyasr';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const model = await evaluate('window.smartclass.getTinyAsrModelStatus()');
  if (!model.ready) throw new Error('TinyASR 模型或配套 VAD 未安装');
  await click('[data-test-provider="asr"]');
  const status = await evaluate(`(async()=>{for(let i=0;i<200;i++){const text=document.querySelector('#summarySettingsStatus').textContent;if(/已就绪/.test(text))return text;if(/错误|失败|未安装|HTTP/.test(text))throw new Error(text);await new Promise(r=>setTimeout(r,100));}throw new Error('转写设置检查超时');})()`);
  const settings = await evaluate('window.smartclass.getSummarySettings()');
  const form = await evaluate(`({baseDisabled:document.querySelector('#summaryAsrBaseUrl').disabled,modelDisabled:document.querySelector('#summaryAsrModel').disabled,modelText:document.querySelector('#summaryAsrModel').value,statusText:document.querySelector('#sensevoiceModelStatus').textContent})`);
  const image = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(path.join(outputDir, 'settings.png'), Buffer.from(image.data, 'base64'));
  const result = { ok: settings.asrProvider === 'tinyasr' && form.baseDisabled && form.modelDisabled && errors.length === 0, modelReady: model.ready, modelBytes: model.bytes, status, settings, form, errors };
  if (process.argv.includes('--playback')) {
    await click('#summarySettingsCancel');
    const summary = await evaluate(`window.smartclass.getSummary(${JSON.stringify(publicId)})`);
    const target = summary?.transcript?.segments?.find((segment) => segment.id === 'T600');
    if (summary?.transcript?.engine !== 'tinyasr-zh' || !target) throw new Error('完整 TinyASR 逐字稿尚未生成');
    await click('[data-study-tab="transcript"]');
    await click('#transcriptSearch');
    await send('Input.insertText', { text: target.text });
    await evaluate(`(async()=>{for(let i=0;i<100;i++){if(document.querySelector('[data-transcript-id="T600"] .transcript-time'))return;await new Promise(r=>setTimeout(r,100));}throw new Error('搜索后未找到目标字幕');})()`);
    await click('[data-transcript-id="T600"] .transcript-time');
    const playback = await evaluate(`(async()=>{for(let i=0;i<150;i++){const actualMs=Math.round(playerOverallPosition()*1000);if(Math.abs(actualMs-${target.startMs})<2000)return{actualMs,partIndex:state.player.partIndex,trackId:state.player.primaryTrackId};await new Promise(r=>setTimeout(r,100));}throw new Error('跨分段字幕回跳未完成');})()`, 20000);
    result.playback = { ...playback, id: target.id, requestedMs: target.startMs, text: target.text, ok: true };
    await evaluate(`(async()=>{for(let i=0;i<150;i++){const video=document.querySelector('#videoPlayer');if(video.readyState>=2&&!video.seeking&&video.videoWidth>0)return;await new Promise(r=>setTimeout(r,100));}throw new Error('目标视频帧尚未加载');})()`, 20000);
    const transcriptImage = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(outputDir, 'playback-transcript.png'), Buffer.from(transcriptImage.data, 'base64'));
    await evaluate(`(async()=>{window.scrollTo({top:0,behavior:'instant'});await new Promise(r=>setTimeout(r,400));})()`);
    const playerImage = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fs.writeFile(path.join(outputDir, 'playback.png'), Buffer.from(playerImage.data, 'base64'));
    result.ok = result.ok && playback.actualMs >= 2698000;
  }
  await fs.writeFile(path.join(outputDir, 'ui-report.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} finally {
  socket.close();
}
