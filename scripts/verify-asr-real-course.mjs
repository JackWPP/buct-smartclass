#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveBinary } = require('../desktop/src/download-manager.js');
const { TranscriptionService } = require('../desktop/src/transcription-service.js');
const { ModelGateway } = require('../desktop/src/model-providers.js');
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const port = Number(process.env.BUCT_CDP_PORT || 9228);
const publicId = process.env.BUCT_ASR_COURSE_ID || '0925f93043ca40b6aaf70cf05f243e28';
const startSeconds = Math.max(0, Number(process.env.BUCT_ASR_TEST_START) || 300);
const durationSeconds = Math.max(10, Math.min(180, Number(process.env.BUCT_ASR_TEST_SECONDS) || 90));
const outputDir = path.resolve(process.env.BUCT_ASR_OUTPUT_DIR || 'artifacts/asr-validation');
await fs.mkdir(outputDir, { recursive: true });

function run(binary, args, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('媒体处理超时'));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-4000); });
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim().split(/\r?\n/).pop() || `媒体处理退出码 ${code}`));
    });
  });
}

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page?.webSocketDebuggerUrl) throw new Error('请先启动学习中心。');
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
await evaluate(`(async()=>{for(let i=0;i<100;i++){if(window.smartclass&&typeof playProgressive==='function')return true;await new Promise(r=>setTimeout(r,100));}throw new Error('学习中心未完成初始化');})()`);
const client = new SmartClassClient({ cookieHeader: '' });
await client.syncClock();
const course = publicInfo(await client.getVideoInfo(publicId));
const playback = await evaluate(`(async()=>{
  if(state.player.activeId!==${JSON.stringify(publicId)}){
    document.querySelector('#loginView').classList.add('hidden');
    document.querySelector('#mainView').classList.remove('hidden');
    await playProgressive(${JSON.stringify(course)},'VGA');
  }
  for(let i=0;i<100;i++){
    if(state.player.parts.length&&document.querySelector('#videoPlayer').readyState>=2)break;
    await new Promise(r=>setTimeout(r,100));
  }
  const model=await window.smartclass.getSenseVoiceModelStatus();
  return {newId:state.player.activeId,part:state.player.parts[0],model};
})()`, 60000);
if (!playback.part?.url) throw new Error('真实课程没有可用的音频来源。');
const dataDir = path.dirname(path.dirname(playback.model.modelDir));
const audioPath = path.join(outputDir, 'real-course-audio.wav');
console.log(JSON.stringify({ phase: 'audio', startSeconds, durationSeconds }));
await run(resolveBinary('ffmpeg'), [
  '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
  '-threads', '1', '-filter_threads', '1',
  '-seekable', '1', '-multiple_requests', '1', '-rw_timeout', '30000000',
  '-ss', String(startSeconds), '-t', String(durationSeconds),
  '-i', playback.part.url, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audioPath,
]);
const audioStat = await fs.stat(audioPath);
if (!audioStat.size) throw new Error('真实课程音频提取为空。');

let modelReady = null;
if (!playback.model.ready) {
  console.log(JSON.stringify({ phase: 'sensevoice-model-download' }));
  modelReady = evaluate(`(async()=>{
    const status=await window.smartclass.getSenseVoiceModelStatus();
    if(status.ready)return status;
    let unsubscribe;
    const completion=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{unsubscribe?.();reject(new Error('本地模型下载超时'));},840000);
      unsubscribe=window.smartclass.onSenseVoiceModelUpdate((state)=>{
        if(state.error){clearTimeout(timer);unsubscribe?.();reject(new Error(state.error));}
        else if(state.ready){clearTimeout(timer);unsubscribe?.();resolve(state);}
      });
    });
    await window.smartclass.downloadSenseVoiceModel();
    return completion;
  })()`, 850000).catch((error) => ({ error: error.message }));
}

const gateway = new ModelGateway({ getApiKey: (_provider, config) => (
  config.provider === 'deepseek' ? process.env.DEEPSEEK_API_KEY || '' : ''
) });
const service = new TranscriptionService({
  dataDir,
  ffmpegPath: resolveBinary('ffmpeg'),
  ffprobePath: resolveBinary('ffprobe'),
  gateway,
});
const report = { courseId: publicId, audio: { startSeconds, durationSeconds, bytes: audioStat.size }, results: {} };
if (process.env.DEEPSEEK_API_KEY) {
  const startedAt = Date.now();
  try {
    const result = await service.transcribe({
      inputPath: audioPath,
      workDir: path.join(outputDir, 'deepseek-work'),
      config: { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-asr' },
      duration: durationSeconds,
      force: true,
    });
    const output = {
      used: result.used, engine: result.engine, model: result.model,
      timePrecision: result.timePrecision, complete: result.complete,
      elapsedMs: Date.now() - startedAt, segments: result.segments,
    };
    report.results.deepseek = output;
    await fs.writeFile(path.join(outputDir, 'deepseek.json'), JSON.stringify(output, null, 2));
    console.log(JSON.stringify({ provider: 'deepseek', used: result.used, segments: result.segments.length, elapsedMs: output.elapsedMs, excerpt: result.text.slice(0, 180) }));
  } catch (error) {
    report.results.deepseek = { error: error.message, code: error.code || null, elapsedMs: Date.now() - startedAt };
    console.error(JSON.stringify({ provider: 'deepseek', error: error.message }));
  }
} else {
  report.results.deepseek = { error: 'DEEPSEEK_API_KEY 未设置' };
  console.error(JSON.stringify({ provider: 'deepseek', error: '缺少进程环境变量' }));
}
if (modelReady) {
  const model = await modelReady;
  if (model?.error) report.results.senseVoiceModel = { error: model.error };
  else if (model?.ready) playback.model = model;
}
if (playback.model.ready || modelReady?.ready) {
  const startedAt = Date.now();
  try {
    const result = await service.transcribe({
      inputPath: audioPath,
      workDir: path.join(outputDir, 'sensevoice-work'),
      config: { provider: 'sensevoice', model: 'sensevoice-small-int8', numThreads: 1 },
      duration: durationSeconds,
      force: true,
    });
    const output = {
      used: result.used, engine: result.engine, model: result.model,
      timePrecision: result.timePrecision, complete: result.complete,
      elapsedMs: Date.now() - startedAt, segments: result.segments,
    };
    report.results.sensevoice = output;
    await fs.writeFile(path.join(outputDir, 'sensevoice.json'), JSON.stringify(output, null, 2));
    console.log(JSON.stringify({ provider: 'sensevoice', used: result.used, segments: result.segments.length, elapsedMs: output.elapsedMs, excerpt: result.text.slice(0, 180) }));
  } catch (error) {
    report.results.sensevoice = { error: error.message, code: error.code || null, elapsedMs: Date.now() - startedAt };
    console.error(JSON.stringify({ provider: 'sensevoice', error: error.message }));
  }
} else if (!report.results.senseVoiceModel) {
  report.results.senseVoiceModel = { error: '本地模型未就绪' };
}
await fs.writeFile(path.join(outputDir, 'results.json'), JSON.stringify(report, null, 2));
socket.close();
const deepseekOk = report.results.deepseek?.used === true;
const senseVoiceOk = report.results.sensevoice?.used === true;
console.log(JSON.stringify({ ok: deepseekOk && senseVoiceOk, deepseekOk, senseVoiceOk, outputDir }));
if (!deepseekOk || !senseVoiceOk) process.exitCode = 1;
