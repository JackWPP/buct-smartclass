#!/usr/bin/env node
import process from 'node:process';

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 9228;
const videoUrl = process.env.BUCT_SMOKE_VIDEO_URL || 'http://127.0.0.1:8765/test.mp4';
const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page?.webSocketDebuggerUrl) throw new Error('找不到学习中心 renderer。');
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
const exceptions = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  } else if (message.method === 'Runtime.exceptionThrown') {
    exceptions.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || '未知渲染异常');
  }
});
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
await send('Runtime.enable');
await evaluate(`window.smartclass.bootstrap()`);
const report = await evaluate(`(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const item = {
    newId: 'synthetic-study-smoke', title: '合成课程', courseName: '播放器验收', teacher: '演示教师',
    startTime: '', duration: 12, cover: '', course: { NewID: 'synthetic-study-smoke', Title: '合成课程', CourseName: '播放器验收' },
    tags: [], favorite: false, position: 0, completed: false, local: false, cached: false, size: 0,
  };
  state.media.items = [item];
  await startPlayback(item, { mode: 'stream', duration: 12, parts: [{ url: ${JSON.stringify(videoUrl)}, duration: 12 }] }, { autoplay: false });
  await sleep(1400);
  const metadataLoaded = Number(document.querySelector('#videoPlayer').duration) > 0;
  const segment = { id: 'T001', startMs: 1000, endMs: 3000, start: 1, end: 3, text: '这是用于验收的课程原句。' };
  state.player.summary.result = {
    overview: '合成课程概览', keyPointItems: [{ text: '合成知识点', evidence: ['T001'] }], keyPoints: ['合成知识点'],
    sections: [{ title: '合成章节', summary: '合成章节内容', startMs: 1000, endMs: 3000, start: '0:01', end: '0:03', evidence: ['T001'], verified: true }],
    terms: [], questionItems: [{ question: '这句话是什么？', answer: '这是用于验收的课程原句。', evidence: ['T001'] }], questions: ['这句话是什么？'],
    transcript: { segments: [segment], timePrecision: 'segment' }, evidence: [{ id: 'T001', kind: 'transcript', time: 1, end: 3, startMs: 1000, endMs: 3000 }],
    mindmap: { title: '合成课程', children: [{ title: '合成章节', startMs: 1000, evidence: ['T001'], children: [{ title: '合成知识点', evidence: ['T001'] }] }] },
    meta: {},
  };
  renderSummary();
  setStudyTab('mindmap');
  await sleep(700);
  const mindmapNodes = document.querySelectorAll('#mindmapCanvas .markmap-node').length;
  setStudyTab('review');
  const questionCount = document.querySelectorAll('#selfTestList .self-test-item').length;
  openTranscriptEvidence('T001');
  await sleep(200);
  const transcriptSeek = playerOverallPosition();
  state.player.abStart = 1;
  state.player.abEnd = 3;
  updateAbButton();
  const abLabel = document.querySelector('#abLoopBtn').textContent;
  openSummarySettings();
  await sleep(500);
  const settingsReady = Boolean(document.querySelector('#summaryTextProvider') && document.querySelector('#summaryAsrProvider') && document.querySelector('#sensevoiceModelStatus').textContent);
  closeSummarySettings();
  return {
    metadataLoaded, mindmapNodes, questionCount, transcriptSeek, abLabel, settingsReady,
    tabs: document.querySelectorAll('#studyTabs [data-study-tab]').length,
    chapterMarkers: document.querySelectorAll('#chapterMarkers .chapter-marker').length,
  };
})()`);
const checks = {
  metadataLoaded: report?.metadataLoaded === true,
  mindmap: Number(report?.mindmapNodes) > 0,
  selfTest: Number(report?.questionCount) === 1,
  transcriptSeek: Number(report?.transcriptSeek) >= 0.8 && Number(report?.transcriptSeek) < 2,
  abLoop: String(report?.abLabel || '').includes('0:01'),
  settings: report?.settingsReady === true,
  tabs: Number(report?.tabs) === 4,
  chapters: Number(report?.chapterMarkers) === 1,
  exceptions: exceptions.length === 0,
};
const output = { ok: Object.values(checks).every(Boolean), checks, report, exceptions };
console.log(JSON.stringify(output, null, 2));
socket.close();
if (!output.ok) process.exit(1);
