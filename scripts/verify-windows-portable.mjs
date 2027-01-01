#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
function option(name, fallback = '') {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}
const port = Number(option('--port'));
const phase = option('--phase', 'first');
const newId = option('--new-id', 'portable-smoke');
const dataDir = path.resolve(option('--data-dir'));
const outputDir = path.resolve(option('--output'));
const expectedVersion = option('--version');
const asr = option('--asr') === '1';
if (!Number.isInteger(port) || port <= 0 || !['first', 'second'].includes(phase)) {
  throw new Error('用法：node scripts/verify-windows-portable.mjs --port <端口> --phase first|second --data-dir <目录> --output <目录> [--asr 1]');
}
fs.mkdirSync(outputDir, { recursive: true });

async function timeout(promise, milliseconds, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}超时`)), milliseconds); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const targets = await timeout(fetch(`http://127.0.0.1:${port}/json/list`).then((response) => {
  if (!response.ok) throw new Error(`CDP /json/list HTTP ${response.status}`);
  return response.json();
}), 10000, '连接 CDP');
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page?.webSocketDebuggerUrl) {
  const seen = targets.map((t) => `${t.type}:${t.url}`).join(', ');
  throw new Error(`找不到 portable 应用的 renderer（当前 targets: ${seen || 'empty'}）。`);
}
const socket = new WebSocket(page.webSocketDebuggerUrl);
await timeout(new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败。')), { once: true });
}), 10000, '连接 renderer');
let sequence = 0;
const pending = new Map();
const exceptions = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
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
async function evaluate(expression, milliseconds = 30000) {
  const result = await timeout(send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true,
  }), milliseconds, '执行应用验收');
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function clickControl(selector) {
  const point = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const rect = element?.getBoundingClientRect();
    if (!element || !rect || rect.width <= 0 || rect.height <= 0) throw new Error('控件不可见：' + ${JSON.stringify(selector)});
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !element.contains(hit)) throw new Error('控件被遮挡：' + ${JSON.stringify(selector)});
    return { x, y };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
}

await send('Runtime.enable');
const report = { phase, asr: [], exceptions };
try {
  const bootstrap = await evaluate('window.smartclass.bootstrap()');
  if (!bootstrap || bootstrap.startupError) throw new Error(`应用初始化失败：${bootstrap?.startupError || '空响应'}`);
  report.version = bootstrap.version;
  // Fresh profiles defer the secure-storage probe until a save is requested.
  // Exercise the packaged app's encrypted write with a disposable test value.
  const verifyStorage = async () => {
    const api = window.smartclass;
    try {
      const settings = await api.saveSummarySettings({ asrApiKey: 'buct-synthetic-release-verification' });
      return settings.hasAsrApiKey && (await api.bootstrap()).secureStorageAvailable === true;
    } finally {
      await api.saveSummarySettings({ asrApiKey: '' });
    }
  };
  report.secureStorageAvailable = await evaluate('(' + verifyStorage.toString() + ')()');
  if (phase === 'first') {
    report.playback = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, milliseconds = 20000) => {
        const start = Date.now();
        while (!predicate()) {
          if (Date.now() - start > milliseconds) throw new Error('播放器状态等待超时');
          await sleep(100);
        }
      };
      await loadMedia();
      const offlineButton = document.querySelector('#loginOfflinePlayerBtn');
      if (!state.user && offlineButton && !offlineButton.classList.contains('hidden')) offlineButton.click();
      if (document.querySelector('#mainView').classList.contains('hidden')) throw new Error('离线入口未进入学习中心');
      const id = ${JSON.stringify(newId)};
      const item = state.media.items.find((entry) => entry.newId === id);
      if (!item) throw new Error('隔离的本地下载夹具没有出现在学习中心');
      const playButton = document.querySelector('.media-play-btn[data-action="play-media"][data-id="' + id + '"]');
      if (!playButton || playButton.getBoundingClientRect().width <= 0) throw new Error('本地课程播放按钮不可见');
      playButton.click();
      const video = document.querySelector('#videoPlayer');
      await waitFor(() => video.readyState >= 2 && video.duration > 0 && !video.error);
      const metadata = { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
      const bounds = video.getBoundingClientRect();
      const uiVisible = bounds.width > 0 && bounds.height > 0 &&
        document.querySelector('#loginView').classList.contains('hidden') &&
        !document.querySelector('#theaterView').classList.contains('hidden');
      if (!uiVisible) throw new Error('播放器仍被登录页或其它界面遮挡');
      await video.play();
      await waitFor(() => video.currentTime > 0.25 && !video.paused);
      video.pause();
      const played = video.currentTime > 0.2 && video.paused;
      await seekToOverall(4, false);
      await waitFor(() => Math.abs(video.currentTime - 4) < 0.3);
      const seeked = Math.abs(playerOverallPosition() - 4) < 0.3;
      await window.smartclass.updatePlayback({ newId: id, position: 4, duration: video.duration, playbackRate: 1.25, completed: false });
      await window.smartclass.createNote({ newId: id, positionMs: 4000, body: 'Portable synthetic note', draft: false });
      await window.smartclass.addTag(id, '重点');
      const notes = await window.smartclass.listNotes(id);
      const screenshot = await window.smartclass.captureScreenshot({ newId: id, positionMs: 4000, trackId: null, viewSessionId: null });
      const image = await window.smartclass.readScreenshot(screenshot.id);
      const preview = await window.smartclass.getPlaybackPreview({ newId: id, positionMs: 5000, trackId: null, viewSessionId: null });
      if (!image.startsWith('data:image/png;base64,') || image.length < 1000) throw new Error('截图不是有效 PNG');
      return { metadata, uiVisible, played, seeked, notes: notes.length, screenshot, image, preview };
    })()`);
    await send('Page.bringToFront').catch(() => {});
    await clickControl('#fullscreenBtn');
    report.playback.fullscreenButtonClickable = true;
    const fullscreenEntered = await evaluate(`(async () => {
      const start = Date.now();
      while (!document.fullscreenElement && Date.now() - start < 10000) await new Promise((resolve) => setTimeout(resolve, 100));
      return Boolean(document.fullscreenElement);
    })()`);
    let fullscreenExited = true;
    if (fullscreenEntered) {
      await clickControl('#fullscreenBtn');
      fullscreenExited = await evaluate(`(async () => {
        const start = Date.now();
        while (document.fullscreenElement && Date.now() - start < 10000) await new Promise((resolve) => setTimeout(resolve, 100));
        return !document.fullscreenElement;
      })()`);
    }
    report.playback.fullscreen = fullscreenEntered && fullscreenExited;
    const image = report.playback.image;
    fs.writeFileSync(path.join(outputDir, 'source-frame.png'), Buffer.from(image.split(',')[1], 'base64'));
    delete report.playback.image;
    report.playback.screenshotBytes = fs.statSync(report.playback.screenshot.filePath).size;
    delete report.playback.screenshot.filePath;
    delete report.playback.screenshot.thumbnail;
    const preview = Buffer.from(report.playback.preview || '', 'base64');
    if (preview.length < 100 || preview[0] !== 0xff || preview[1] !== 0xd8) throw new Error('时间点预览不是有效 JPEG');
    fs.writeFileSync(path.join(outputDir, 'preview.jpg'), preview);
    report.playback.previewBytes = preview.length;
    delete report.playback.preview;
    const db = new DatabaseSync(path.join(dataDir, 'data', 'content.db'), { readOnly: true });
    try {
      report.sqlite = {
        note: db.prepare('SELECT body, position_ms AS positionMs FROM notes WHERE lecture_id = ? AND deleted_at IS NULL').get(newId),
        playback: db.prepare('SELECT position_ms AS positionMs, duration_ms AS durationMs, playback_rate AS playbackRate FROM playback WHERE lecture_id = ?').get(newId),
        screenshotCount: db.prepare('SELECT COUNT(*) AS count FROM screenshots WHERE lecture_id = ?').get(newId).count,
        tagCount: db.prepare('SELECT COUNT(*) AS count FROM tags WHERE scope_id = ?').get(newId).count,
      };
    } finally {
      db.close();
    }
    if (report.sqlite.note?.body !== 'Portable synthetic note' || report.sqlite.note.positionMs !== 4000) throw new Error('笔记未写入 SQLite');
    if (Math.abs((report.sqlite.playback?.positionMs || 0) - 4000) > 500 || report.sqlite.screenshotCount < 1 || report.sqlite.tagCount < 1) {
      throw new Error('播放进度、截图或标签未写入 SQLite');
    }
    if (asr) {
      for (const provider of ['sensevoice', 'tinyasr']) {
        const result = await evaluate(`(async () => {
          await window.smartclass.saveSummarySettings({ asrProvider: ${JSON.stringify(provider)} });
          return await window.smartclass.testSummaryProvider('asr');
        })()`, 180000);
        if (!result?.ok || result.segmentCount < 1) throw new Error(`${provider} 实际音频验收失败`);
        report.asr.push(result);
        fs.writeFileSync(path.join(outputDir, `asr-${provider}.json`), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
      }
    }
    await evaluate(`(() => {
      const video = document.querySelector('#videoPlayer');
      if (video) video.pause();
      return true;
    })()`);
  } else {
    report.persistence = await evaluate(`(async () => {
      await loadMedia();
      const offlineButton = document.querySelector('#loginOfflinePlayerBtn');
      if (!state.user && offlineButton && !offlineButton.classList.contains('hidden')) offlineButton.click();
      if (document.querySelector('#mainView').classList.contains('hidden')) throw new Error('离线入口未进入学习中心');
      const id = ${JSON.stringify(newId)};
      const item = state.media.items.find((entry) => entry.newId === id);
      const notes = await window.smartclass.listNotes(id);
      const screenshots = await window.smartclass.listScreenshots(id);
      if (!item || Math.abs(item.position - 4) > 0.6) throw new Error('重启后播放进度丢失');
      if (!notes.some((note) => note.body === 'Portable synthetic note' && note.positionMs === 4000)) throw new Error('重启后笔记丢失');
      if (!screenshots.length) throw new Error('重启后截图索引丢失');
      const image = await window.smartclass.readScreenshot(screenshots[0].id);
      if (!image.startsWith('data:image/png;base64,')) throw new Error('重启后截图无法读取');
      const playButton = document.querySelector('.media-play-btn[data-action="play-media"][data-id="' + id + '"]');
      if (!playButton || playButton.getBoundingClientRect().width <= 0) throw new Error('本地课程播放按钮不可见');
      playButton.click();
      const video = document.querySelector('#videoPlayer');
      const start = Date.now();
      while ((video.readyState < 2 || Math.abs(video.currentTime - 4) > 0.6) && Date.now() - start < 20000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (video.error || video.readyState < 2 || Math.abs(playerOverallPosition() - 4) > 0.6) throw new Error('重启后未从原进度续播');
      const bounds = video.getBoundingClientRect();
      const uiVisible = bounds.width > 0 && bounds.height > 0 && document.querySelector('#loginView').classList.contains('hidden') && !document.querySelector('#theaterView').classList.contains('hidden');
      if (!uiVisible) throw new Error('重启后的播放器界面不可见');
      return { position: item.position, notes: notes.length, screenshots: screenshots.length, resumePosition: playerOverallPosition(), readyState: video.readyState, uiVisible };
    })()`);
  }
  const image = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(path.join(outputDir, `${phase}.png`), Buffer.from(image.data, 'base64'));
  const checks = {
    version: Boolean(report.version) && (!expectedVersion || report.version === expectedVersion),
    secureStorage: report.secureStorageAvailable,
    noRendererExceptions: exceptions.length === 0,
  };
  if (phase === 'first') {
    Object.assign(checks, {
      realVideo: report.playback.metadata.width > 0 && report.playback.metadata.height > 0,
      uiVisible: report.playback.uiVisible === true,
      fullscreen: report.playback.fullscreen === true || (process.env.GITHUB_ACTIONS === 'true' && report.playback.fullscreenButtonClickable === true),
      playedAndPaused: report.playback.played === true,
      seeked: report.playback.seeked === true,
      screenshot: report.playback.screenshot.width > 0 && report.playback.screenshot.height > 0 && report.playback.screenshotBytes > 0,
      preview: report.playback.previewBytes > 100,
      sqlite: Boolean(report.sqlite),
      asr: !asr || report.asr.length === 2,
    });
  } else {
    checks.persistence = Boolean(report.persistence);
  }
  report.checks = checks;
  report.ok = Object.values(checks).every(Boolean);
} catch (error) {
  report.ok = false;
  report.error = error.message;
} finally {
  socket.close();
}
fs.writeFileSync(path.join(outputDir, `${phase}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exit(1);
