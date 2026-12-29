#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const { createTranscriptChunks } = require('../desktop/src/study-document.js');
const courseId = process.env.BUCT_ASR_COURSE_ID || '732ee8b42cb74a3caf221786e283cd1e';
let provider = process.env.BUCT_ASR_PROVIDER || 'deepseek';
const question = process.env.BUCT_STUDY_QUESTION || '';
const studyModel = process.env.BUCT_STUDY_MODEL || 'bailian/deepseek-v4.1-flash-1214';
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
function stageTimings(events) {
  const first = new Map();
  for (const event of events) {
    const phase = event.phase || 'other';
    if (!first.has(phase)) first.set(phase, { ...event, phase, at: event.at, progress: Number(event.progress) || 0 });
  }
  return [...first.values()].map((event, index, all) => ({
    ...event,
    elapsedMs: Number.isFinite(Number(event.elapsedMs)) ? Math.max(0, Number(event.elapsedMs)) : Math.max(0, (all[index + 1]?.at || Date.now()) - event.at),
  }));
}
function latency(records) {
  const values = records.map((record) => Number(record.elapsedMs) || 0).sort((a, b) => a - b);
  return {
    p50: values.length ? values[Math.floor((values.length - 1) * 0.5)] : 0,
    p95: values.length ? values[Math.ceil((values.length - 1) * 0.95)] : 0,
  };
}
function visibleTokens(record) {
  if (record.answerTokens != null) return record.answerTokens;
  if (record.reasoningTokens == null) return null;
  const completion = Number(record.completionTokens) || 0;
  const reasoning = Number(record.reasoningTokens) || 0;
  return Math.max(0, completion - reasoning);
}
function summarizeUsage(records) {
  const phases = {};
  for (const record of records) {
    const phase = record.phase || 'other';
    const summary = phases[phase] || { calls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: null, answerTokens: null, totalTokens: 0, elapsedMs: 0, maxTokens: 0, truncated: 0 };
    summary.calls += 1;
    for (const key of ['promptTokens', 'completionTokens', 'totalTokens', 'elapsedMs']) summary[key] += Number(record[key]) || 0;
    if (record.reasoningTokens != null) summary.reasoningTokens = (summary.reasoningTokens || 0) + Number(record.reasoningTokens);
    const answerTokens = visibleTokens(record);
    if (answerTokens != null) summary.answerTokens = (summary.answerTokens || 0) + Number(answerTokens);
    summary.maxTokens = Math.max(summary.maxTokens, Number(record.maxTokens) || 0);
    if (['length', 'max_tokens'].includes(record.finishReason)) summary.truncated += 1;
    phases[phase] = { ...summary, latencyMs: latency(records.filter((record) => (record.phase || 'other') === phase)) };
  }
  const totals = { calls: records.length, promptTokens: 0, completionTokens: 0, reasoningTokens: null, answerTokens: null, totalTokens: 0, elapsedMs: 0, truncated: 0 };
  for (const summary of Object.values(phases)) {
    for (const key of ['promptTokens', 'completionTokens', 'totalTokens', 'elapsedMs', 'truncated']) totals[key] += summary[key];
    if (summary.reasoningTokens != null) totals.reasoningTokens = (totals.reasoningTokens || 0) + summary.reasoningTokens;
    if (summary.answerTokens != null) totals.answerTokens = (totals.answerTokens || 0) + summary.answerTokens;
  }
  return { ...totals, latencyMs: latency(records), phases };
}
async function readModelUsage(runId, meta = {}, transcript = null) {
  if (!runId) return null;
  const model = await evaluate('window.smartclass.getSenseVoiceModelStatus()');
  const dataDir = path.dirname(path.dirname(model.modelDir));
  const root = path.join(dataDir, 'summary-work');
  const safeId = courseId.replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 60);
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const records = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(`${safeId}-`)) continue;
    const filePath = path.join(root, entry.name, 'model-metrics.jsonl');
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) continue;
    const lines = await fs.readFile(filePath, 'utf8').catch(() => '');
    for (const line of lines.split('\n')) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record.runId === runId) records.push(record);
      } catch {}
    }
  }
  let degradedNodes = 0;
  let mapNodes = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(`${safeId}-`)) continue;
    const mapPath = path.join(root, entry.name, 'study-map.json');
    try {
      const cached = JSON.parse(await fs.readFile(mapPath, 'utf8'));
      if (!cached.cacheKey?.includes(`|${meta.model}|`)) continue;
      const maps = Array.isArray(cached.maps) ? cached.maps : Object.values(cached.maps || {});
      if (cached.cacheKey?.startsWith('map-reduce-v')) mapNodes = maps.length;
      if (!cached.cacheKey?.startsWith(`${meta.studyPipeline}|`)) continue;
      degradedNodes = Math.max(degradedNodes, maps.filter((map) => map.degraded || map.fallbackKind || /输出截断|没有提供带有效证据|未完成二次概括/.test(map.limitations || '')).length);
    } catch {}
  }
  const mapRecords = records.filter((record) => record.phase === 'map');
  const expectedMapNodes = transcript?.segments ? createTranscriptChunks(transcript.segments).length : null;
  const networkMapNodes = new Set(mapRecords.map((record) => record.nodeId).filter(Boolean)).size;
  const mapCache = expectedMapNodes != null && mapRecords.every((record) => record.nodeId)
    ? { expectedNodes: expectedMapNodes, networkNodes: networkMapNodes, cachedNodes: Math.max(0, expectedMapNodes - networkMapNodes) }
    : null;
  let expectedReduceNodes = expectedMapNodes == null ? null : 0;
  if (expectedMapNodes != null) {
    let level = expectedMapNodes;
    while (level > 2) { level = Math.ceil(level / 4); expectedReduceNodes += 1; }
    expectedReduceNodes += 1;
  }
  const reduceRecords = records.filter((record) => record.phase?.startsWith('reduce'));
  const networkReduceNodes = new Set(reduceRecords.map((record) => record.nodeId).filter(Boolean)).size;
  const reduceCache = expectedReduceNodes != null && reduceRecords.every((record) => record.nodeId)
    ? { expectedNodes: expectedReduceNodes, networkNodes: networkReduceNodes, cachedNodes: Math.max(0, expectedReduceNodes - networkReduceNodes) }
    : null;
  const checkpoints = { mapNodes, reduceNodes: 0 };
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(`${safeId}-`)) continue;
    const files = await fs.readdir(path.join(root, entry.name, 'study-reduce')).catch(() => []);
    checkpoints.reduceNodes += files.filter((file) => file.endsWith('.json')).length;
  }
  const calls = records.map((record) => ({
    timestamp: record.timestamp, phase: record.phase, nodeId: record.nodeId, parentNodeId: record.parentNodeId,
    attempt: record.attempt, provider: record.provider, model: record.model, maxTokens: record.maxTokens,
    elapsedMs: record.elapsedMs, finishReason: record.finishReason, promptTokens: record.promptTokens,
    completionTokens: record.completionTokens, reasoningTokens: record.reasoningTokens,
    answerTokens: visibleTokens(record),
    totalTokens: record.totalTokens, jsonMode: record.jsonMode,
  }));
  return { runId, degradedNodes, ...summarizeUsage(records), mapCache, reduceCache, checkpoints, calls };
}
await send('Runtime.enable');
const client = new SmartClassClient({ cookieHeader: '' });
await client.syncClock();
const course = publicInfo(await client.getVideoInfo(courseId));
let result;
try {
  result = await evaluate(`(async()=>{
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
      elapsedMs:Number(result.meta?.elapsedMs)||0,overview:result.overview,sections:result.sections,keyPointItems:result.keyPointItems,
      questionItems:result.questionItems,transcript:result.transcript,meta:result.meta,
      evidenceCount:result.evidence?.length||0,mindmapBranches:result.mindmap?.children?.length||0,
      questionAnswer:${JSON.stringify(question)} ? await window.smartclass.askStudyQuestion(id, ${JSON.stringify(question)}) : null,
      stageTimings:result.meta?.stageTimings||[],
      mediaParts:state.player.parts.map((part)=>({index:part.index,trackName:part.trackName,duration:part.duration})),
    };
  }
  await window.smartclass.saveSummarySettings({
    textProvider:'magpie',textBaseUrl:'http://127.0.0.1:3425/v1',textModel:${JSON.stringify(studyModel)},
    visionProvider:'magpie',visionBaseUrl:'http://127.0.0.1:3425/v1',visionModel:${JSON.stringify(studyModel)},
    asrProvider:${JSON.stringify(provider)},asrBaseUrl:'https://api.deepseek.com',asrModel:${JSON.stringify(provider === 'deepseek' ? 'deepseek-asr' : provider.startsWith('tinyasr') ? 'tinyasr-zh' : 'sensevoice-small-int8')},visionEnabled:true,
  });
  await window.smartclass.testSummaryProvider('text');
  await window.smartclass.testSummaryProvider('vision');
  await window.smartclass.testSummaryProvider('asr');
  const startedAt=Date.now();
  window.__studyHarnessEvents=[];
  window.__studyHarnessRunId=null;
  let finish;
  const completion=new Promise((resolve)=>{finish=resolve;});
  const unsubscribe=window.smartclass.onSummaryUpdate((event)=>{
    if(event.newId!==id)return;
    window.__studyHarnessRunId=event.metricsRunId||window.__studyHarnessRunId;
    window.__studyHarnessEvents.push({phase:event.phase||'other',at:Date.now(),progress:Number(event.progress)||0});
    if(['done','error','cancelled'].includes(event.status))finish(event);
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
    stageTimings:result.meta?.stageTimings?.length ? result.meta.stageTimings : window.__studyHarnessEvents,
    mediaParts:state.player.parts.map((part)=>({index:part.index,trackName:part.trackName,duration:part.duration})),
  };
})()`, 1200000);
} catch (error) {
  const events = await evaluate('window.__studyHarnessEvents||[]').catch(() => []);
  const runId = await evaluate('window.__studyHarnessRunId||null').catch(() => null);
  const modelUsage = await readModelUsage(runId).catch(() => null);
  await fs.writeFile(path.join(outputDir, `${provider}-long-course.json`), JSON.stringify({ ok: false, provider, model: studyModel, error: error.message, modelUsage, stageTimings: stageTimings(events), outputDir }, null, 2));
  socket.close();
  throw error;
}
if (process.env.BUCT_READ_ONLY === '1') {
  provider = ({
    'tinyasr-zh': 'tinyasr',
    'sensevoice-small': 'sensevoice',
    deepseek: 'deepseek',
    'deepseek+sensevoice-aligned': 'deepseek-aligned',
    'deepseek+tinyasr-aligned': 'tinyasr-aligned',
  })[result.transcript?.engine] || provider;
}
const invalidSections = (result.sections || []).filter((section) => section.verified !== true || !section.evidence?.length || section.endMs < section.startMs);
const invalidQuestions = (result.questionItems || []).filter((item) => !item.question || !item.answer || !item.evidence?.length);
const invalidTimestamps = (result.transcript?.segments || []).filter((segment) => segment.startMs < 0 || segment.endMs < segment.startMs);
result.modelUsage = await readModelUsage(result.meta?.metricsRunId, result.meta, result.transcript);
result.stageTimings = stageTimings(result.stageTimings || []);
const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
result.manifest = {
  schemaVersion: 1,
  corpusId: process.env.BUCT_CORPUS_ID || 'public-lien-89m58s',
  media: { id: courseId, trackId: result.meta?.trackId, durationMs: Math.round((result.meta?.duration || 0) * 1000), parts: result.mediaParts || [] },
  transcript: { engine: result.transcript?.engine, model: result.transcript?.model, segments: result.transcript?.segments?.length || 0, sha256: crypto.createHash('sha256').update(JSON.stringify((result.transcript?.segments || []).map((segment) => [segment.id, segment.startMs, segment.endMs, segment.text]))).digest('hex') },
  config: { provider, textModel: result.meta?.model, visionModel: result.meta?.visionModel, pipeline: result.meta?.studyPipeline, promptVersion: result.meta?.promptVersion, budgets: result.meta?.tokenBudgets || {} },
  metricsRunId: result.meta?.metricsRunId || null,
  goldVersion: process.env.BUCT_GOLD_VERSION || null,
  gitCommit: revision.status === 0 ? revision.stdout.trim() : null,
  worktreeDirty: spawnSync('git', ['diff', '--quiet']).status !== 0,
};
delete result.mediaParts;
result.quality = {
  chapters: result.sections?.length || 0,
  keyPoints: result.keyPointItems?.length || 0,
  questions: result.questionItems?.length || 0,
  fallbackSections: (result.sections || []).filter((section) => section.title?.startsWith('原始转写')).length,
  degraded: Boolean(result.meta?.degraded || result.modelUsage?.degradedNodes),
  degradedNodes: Math.max(Number(result.meta?.degradedNodes) || 0, Number(result.modelUsage?.degradedNodes) || 0),
  unresolvedTruncated: (result.meta?.degraded || result.modelUsage?.degradedNodes) ? Number(result.modelUsage?.truncated) || 0 : 0,
  recoveredFromTruncation: Boolean(result.meta?.recoveredFromTruncation),
  invalidSections: invalidSections.length,
  invalidQuestions: invalidQuestions.length,
  invalidTimestamps: invalidTimestamps.length,
  metricsAvailable: Boolean(result.modelUsage),
};
const qualityPassed = result.meta?.transcriptUsed === true && result.transcript?.complete === true
  && result.meta.model === studyModel && result.meta.visionModel === studyModel
  && result.quality.chapters > 0 && result.quality.questions > 0
  && result.quality.fallbackSections === 0 && result.quality.degradedNodes === 0 && result.quality.unresolvedTruncated === 0
  && !invalidSections.length && !invalidQuestions.length && !invalidTimestamps.length
  && (!result.meta?.metricsRunId || result.modelUsage?.runId === result.meta.metricsRunId);
result.ok = qualityPassed;
if (process.env.BUCT_READ_ONLY === '1') {
  const previous = JSON.parse(await fs.readFile(path.join(outputDir, `${provider}-long-course.json`), 'utf8').catch(() => 'null'));
  if (previous?.meta?.generatedAt === result.meta?.generatedAt) {
    result.elapsedMs = Number(result.meta?.elapsedMs) || Number(previous.elapsedMs) || result.elapsedMs;
    if (!result.modelUsage && previous.modelUsage?.runId === result.meta?.metricsRunId) result.modelUsage = previous.modelUsage;
  }
}
await fs.writeFile(path.join(outputDir, `${provider}-long-course.json`), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  ok: qualityPassed,
  provider,
  model: result.meta?.model,
  visionModel: result.meta?.visionModel,
  elapsedMs: result.elapsedMs,
  quality: result.quality,
  stageTimings: result.stageTimings,
  modelUsage: result.modelUsage,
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
if (!qualityPassed) process.exitCode = 1;
