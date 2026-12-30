#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

if (process.argv.includes('--help')) {
  console.log([
    '在已运行且开启 CDP 的 Electron 中捕获真实播放器/复习界面。',
    '用法：node scripts/capture-docs.mjs',
    '环境变量：',
    '  BUCT_CDP_PORT                 默认 9228',
    '  BUCT_DOCS_COURSE_ID           公开课件课程 ID',
    '  BUCT_DOCS_OUTPUT_DIR          默认 docs/assets',
    '  BUCT_DOCS_MODEL               默认 bailian/deepseek-v4.1-flash-1214',
    '  BUCT_DOCS_EXPECT_ENGINE       默认 tinyasr-zh',
    '  BUCT_DOCS_EXPECT_SECTIONS     默认 14；真实成果改变时可调整',
    '只捕获公开课件 VGA 画面；运行后必须人工检查图片中的隐私信息。',
  ].join('\n'));
  process.exit(0);
}

const require = createRequire(import.meta.url);
const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
const courseId = process.env.BUCT_DOCS_COURSE_ID || '732ee8b42cb74a3caf221786e283cd1e';
const studyModel = process.env.BUCT_DOCS_MODEL || 'bailian/deepseek-v4.1-flash-1214';
const expectedEngine = process.env.BUCT_DOCS_EXPECT_ENGINE || 'tinyasr-zh';
const expectedSections = Number(process.env.BUCT_DOCS_EXPECT_SECTIONS || 14);
const port = Number(process.env.BUCT_CDP_PORT || 9228);
const outputDir = path.resolve(process.env.BUCT_DOCS_OUTPUT_DIR || 'docs/assets');
if (!Number.isInteger(port) || port <= 0 || !Number.isInteger(expectedSections) || expectedSections < 1) {
  throw new Error('CDP 端口与预期章节数必须是有效正整数。');
}
const client = new SmartClassClient({ cookieHeader: '' });
await client.syncClock();
const course = publicInfo(await client.getVideoInfo(courseId));

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => {
  if (!response.ok) throw new Error(`CDP HTTP ${response.status}`);
  return response.json();
});
const page = targets.find((target) => target.type === 'page' && target.url.includes('renderer/index.html'));
if (!page) throw new Error('学习中心未运行或未开启 CDP。');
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
  if (message.error) entry.reject(new Error(message.error.message));
  else entry.resolve(message.result);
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

try {
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate(`(async()=>{
    document.querySelector('#loginView').classList.add('hidden');
    document.querySelector('#mainView').classList.remove('hidden');
    await playProgressive(${JSON.stringify(course)}, 'VGA');
    await selectPrimaryTrack('VGA');
    document.querySelector('#videoPlayer').pause();
  })()`);
  const original = await evaluate('({ view: state.player.viewMode, tab: state.player.studyTab, time: playerOverallPosition() })');
  await fs.mkdir(outputDir, { recursive: true });
  async function capture(name) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await evaluate(`(async()=>{
      const video = document.querySelector('#videoPlayer');
      if (state.player.activeId !== ${JSON.stringify(courseId)}) throw new Error('课程身份不正确');
      if (state.player.primaryTrackId !== 'VGA') throw new Error('主视角不是课件录屏');
      if (video.error || video.readyState < 2) throw new Error('课件视频未正确加载');
      const summary = await window.smartclass.getSummary(state.player.activeId);
      if (summary.meta.model !== ${JSON.stringify(studyModel)} || summary.transcript.engine !== ${JSON.stringify(expectedEngine)} || summary.sections.length < ${expectedSections}) {
        throw new Error('复习结果与本次真实课程验收不一致');
      }
    })()`);
    const image = await send('Page.captureScreenshot', { format: 'webp', quality: 88, fromSurface: true });
    const file = path.join(outputDir, `screenshot-${name}.webp`);
    await fs.writeFile(file, Buffer.from(image.data, 'base64'));
    return file;
  }
  await evaluate(`(() => {
    document.querySelector('#singleViewBtn').click();
    seekToOverall(375, false);
    document.querySelector('#videoPlayer').pause();
    setStudyTab('notes');
    document.querySelector('#notesCard').style.display = 'none';
    document.querySelector('#videoShell').scrollIntoView({ block: 'start', behavior: 'instant' });
  })()`);
  const files = [await capture('player')];
  await evaluate(`(() => { setStudyTab('review'); window.scrollTo(0, 0); })()`);
  files.push(await capture('study'));
  await evaluate("openEvidenceById('F003')");
  files.push(await capture('evidence'));
  await evaluate(`(() => {
    closeScreenshot();
    document.querySelector('#notesCard').style.display = '';
    setStudyTab(${JSON.stringify(original.tab)});
    document.querySelector('[data-view-mode="${original.view}"]').click();
    seekToOverall(${original.time}, false);
  })()`);
  console.log(JSON.stringify({ ok: true, files, privacyReviewRequired: true }, null, 2));
} finally {
  socket.close();
}
