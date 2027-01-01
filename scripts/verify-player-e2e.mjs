#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

const args = process.argv.slice(2);
const option = (name, fallback = '') => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const port = Number(option('--port', '9228'));
const publicId = option('--public-id');
const newId = option('--new-id', publicId);
const inspectOnly = args.includes('--inspect-only');
const synthetic = args.includes('--synthetic');
const waitForAuth = args.includes('--wait-auth');
const studyReadOnly = args.includes('--study-read-only');
const withStudy = args.includes('--study') || studyReadOnly;
const withTags = args.includes('--tags');
const withPreview = args.includes('--preview');
const outputDir = path.resolve(option('--output-dir', 'artifacts/player-e2e'));
await fs.mkdir(outputDir, { recursive: true });
let targets;
for (let attempt = 0; attempt < 30; attempt += 1) {
  try {
    targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
    if (targets.some((target) => target.type === 'page' && target.url.includes('/renderer/index.html'))) break;
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 300));
}
const page = targets?.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
if (!page?.webSocketDebuggerUrl) throw new Error('找不到正在运行的学习中心页面。');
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
    const entry = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  } else if (message.method === 'Runtime.exceptionThrown') {
    exceptions.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || '未知渲染异常');
  }
});
function send(method, params = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} 超时`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression, timeoutMs = 30000) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}
async function screenshot(name) {
  const image = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(path.join(outputDir, `${name}.png`), Buffer.from(image.data, 'base64'));
}
async function click(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })`);
  await new Promise((resolve) => setTimeout(resolve, 350));
  const point = await evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hit: hit ? (hit.id || hit.tagName) : null, inside: node.contains(hit) || hit === node };
  })()`);
  if (!point?.inside) throw new Error(`控件不可点击：${selector}，${JSON.stringify(point)}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
}
await send('Runtime.enable');
await send('Page.enable');
const rendererReady = await evaluate(`(async () => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (window.smartclass && typeof playProgressive === 'function' && document.querySelector('#videoPlayer')) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
})()`);
if (!rendererReady) throw new Error('学习中心尚未完成初始化。');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
if (synthetic) {
  await send('Page.reload', { ignoreCache: true });
  await new Promise((resolve) => setTimeout(resolve, 800));
}
if (waitForAuth) {
  const authenticated = await evaluate(`new Promise((resolve) => {
    let observer;
    let unsubscribe;
    const done = (value) => {
      observer?.disconnect();
      unsubscribe?.();
      resolve(value);
    };
    const check = () => { if (state.user && document.querySelector('#loginView').classList.contains('hidden')) done(true); };
    unsubscribe = window.smartclass.onSessionValidated((payload) => { if (payload?.user) setTimeout(check, 0); });
    observer = new MutationObserver(check);
    observer.observe(document.querySelector('#loginView'), { attributes: true, attributeFilter: ['class'] });
    check();
    setTimeout(() => done(false), 840000);
  })`, 850000);
  if (!authenticated) throw new Error('等待扫码确认超时。');
}
const initial = synthetic ? { authenticated: true, page: 'player', courses: [{ newId: 'synthetic-dual', title: '双视角合成课程', courseName: '界面验收', duration: 12 }] } : publicId ? await (async () => {
  const { SmartClassClient, publicInfo } = require('../desktop/src/core.js');
  const client = new SmartClassClient({ cookieHeader: '' });
  await client.syncClock();
  const course = publicInfo(await client.getVideoInfo(publicId));
  return { authenticated: true, public: true, page: 'player', courses: [{ ...course, newId: publicId, title: course.Title, courseName: '公开录播', duration: course.Duration }] };
})() : await evaluate(`(async () => {
  await window.smartclass.bootstrap();
  const user = await window.smartclass.whoami();
  if (!user) return { authenticated: false, page: state.page, error: state.coursesError || '' };
  if (!state.coursesLoaded && !state.coursesLoading) await loadCourses();
  if (state.coursesLoading) await new Promise((resolve) => {
    const timer = setInterval(() => { if (!state.coursesLoading) { clearInterval(timer); resolve(); } }, 200);
    setTimeout(() => { clearInterval(timer); resolve(); }, 20000);
  });
  renderPlayerLibrary();
  return {
    authenticated: true, page: state.page, courseCount: state.courses.length, error: state.coursesError || '',
    courses: state.courses.map((course) => ({ newId: String(course.NewID), title: course.Title, courseName: course.CourseName, duration: Number(course.Duration) || 0 })),
  };
})()`);
if (!initial.authenticated) {
  console.log(JSON.stringify({ ok: false, reason: '桌面登录态无效', initial }, null, 2));
  socket.close();
  process.exit(2);
}
await screenshot('library');
if (inspectOnly || (!newId && !synthetic)) {
  console.log(JSON.stringify({ ok: true, initial, exceptions }, null, 2));
  socket.close();
  process.exit(0);
}
const course = initial.courses.find((item) => item.newId === (synthetic ? 'synthetic-dual' : newId));
if (!course) throw new Error(`课程不在当前账号列表中：${newId}`);
if (synthetic) {
  const videoUrl = process.env.BUCT_SMOKE_VIDEO_URL || pathToFileURL(path.resolve('artifacts/electron-study-smoke/test.mp4')).href;
  await evaluate(`(async () => {
    document.querySelector('#loginView').classList.add('hidden');
    document.querySelector('#mainView').classList.remove('hidden');
    const parts = [{ index: 0, url: ${JSON.stringify(videoUrl)}, duration: 12, trackName: 'VGA', size: 118445 }];
    const item = playerItemForCourse({ NewID: 'synthetic-dual', Title: '双视角合成课程', CourseName: '界面验收', Duration: 12 });
    await startPlayback(item, { mode: 'local', duration: 12, parts, tracks: [
      { id: 'VGA', label: '课件录屏', kind: 'slides', name: 'VGA', parts, duration: 12 },
      { id: 'auto', label: '教师画面', kind: 'teacher', name: 'Video1', parts: parts.map((part) => ({ ...part, trackName: 'Video1' })), duration: 12 },
    ] }, { autoplay: false });
  })()`);
} else if (publicId) {
  await evaluate(`(async () => {
    document.querySelector('#loginView').classList.add('hidden');
    document.querySelector('#mainView').classList.remove('hidden');
    await playProgressive(${JSON.stringify(course)}, 'VGA');
  })()`);
} else {
await evaluate(`(() => {
  const input = document.querySelector('#playerSearchInput');
  input.value = ${JSON.stringify(course.courseName || course.title)};
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await new Promise((resolve) => setTimeout(resolve, 300));
await click(`#playerLibraryGrid [data-action="play-online"][data-id="${newId}"]`);
}
let ready = false;
for (let attempt = 0; attempt < 80; attempt += 1) {
  ready = await evaluate(`Boolean(state.player.activeId && document.querySelector('#videoPlayer').readyState >= 2 && document.querySelector('#videoPlayer').duration > 0)`);
  if (ready) break;
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (!ready) throw new Error(await evaluate(`document.querySelector('#videoErrorText').textContent || '课程视频未能加载。'`));
await click('#compareViewBtn');
await evaluate(`seekToOverall(Math.min(3, playerTotalDuration() / 3), true)`);
await new Promise((resolve) => setTimeout(resolve, 2500));
await evaluate(`document.querySelector('#videoPlayer').pause()`);
await new Promise((resolve) => setTimeout(resolve, 300));
const playback = await evaluate(`({
  activeId: state.player.activeId,
  tracks: state.player.tracks.map((track) => ({ id: track.id, name: track.name, parts: track.parts.length, assetKey: track.assetKey, state: track.state || '' })),
  mode: state.player.viewMode, primary: state.player.primaryTrackId,
  primaryTime: playerOverallPosition(), primaryReady: document.querySelector('#videoPlayer').readyState,
  secondaryTime: PlayerView.overallPosition(state.player.secondaryParts, state.player.secondaryPartIndex, document.querySelector('#secondaryVideoPlayer').currentTime),
  secondaryReady: document.querySelector('#secondaryVideoPlayer').readyState,
  secondaryMuted: document.querySelector('#secondaryVideoPlayer').muted,
  duration: playerTotalDuration(),
})`);
await screenshot('compare');
await click('#focusViewBtn');
await new Promise((resolve) => setTimeout(resolve, 300));
await screenshot('focus');
await click('#fullscreenBtn');
await new Promise((resolve) => setTimeout(resolve, 400));
const fullscreen = await evaluate(`Boolean(document.fullscreenElement === document.querySelector('#videoShell'))`);
await screenshot('fullscreen');
await click('#fullscreenBtn');
await evaluate(`(async()=>{ if(document.fullscreenElement) await document.exitFullscreen(); })()`);
await evaluate(`document.querySelector('#playerView').scrollTo({ top: 0, behavior: 'instant' })`);
await click('#swapTracksBtn');
await new Promise((resolve) => setTimeout(resolve, 600));
const swapped = await evaluate(`state.player.primaryTrackId`);
const modeAfterSwap = await evaluate(`state.player.viewMode`);
const controls = [];
for (const selector of ['#fullscreenBtn', '#pipBtn', '#abLoopBtn', '#playbackRateSelect', '#muteBtn', '#volumeInput']) {
  await evaluate(`window.dispatchEvent(new Event('resize'))`);
  controls.push(await evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    const rect = node.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { selector: ${JSON.stringify(selector)}, visible: rect.width > 0 && rect.height > 0, clickable: node.contains(hit) || hit === node };
  })()`));
}
const crossPart = synthetic ? null : await evaluate(`(async () => {
  await selectPrimaryTrack('VGA');
  const track = currentPrimaryTrack();
  if (!track || track.parts.length < 2) return null;
  const targetMs = Math.round((Number(track.parts[0].duration) + 5) * 1000);
  await seekToOverall(targetMs / 1000, false);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const request = playbackRequestForActive(targetMs);
  const preview = await window.smartclass.getPlaybackPreview(request);
  const shot = await window.smartclass.captureScreenshot(request);
  return {
    targetMs, partCount: track.parts.length, partIndex: state.player.partIndex,
    shot: shot ? { id: shot.id, trackId: shot.trackId, positionMs: shot.positionMs, partIndex: shot.partIndex, partPositionMs: shot.partPositionMs } : null,
    preview,
  };
})()`, 70000);
const preview = synthetic ? null : crossPart?.preview || await evaluate(`window.smartclass.getPlaybackPreview(playbackRequestForActive(Math.min(2000, playerTotalDuration() * 500)))`, 40000);
if (preview) await fs.writeFile(path.join(outputDir, 'timeline-preview.jpg'), Buffer.from(preview, 'base64'));
if (crossPart?.shot?.id) {
  const image = await evaluate(`window.smartclass.readScreenshot(${JSON.stringify(crossPart.shot.id)})`);
  await fs.writeFile(path.join(outputDir, 'second-part.png'), Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'));
}
const hoverPreview = withPreview ? await (async () => {
  const point = await evaluate(`(() => {
    const wrap = document.querySelector('#seekWrap');
    wrap.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = wrap.getBoundingClientRect();
    const ratio = Math.min(0.9, Math.max(0.05, 2703 / playerTotalDuration()));
    return { x: rect.left + rect.width * ratio, y: rect.top + rect.height / 2 };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await new Promise((resolve) => setTimeout(resolve, 3200));
  const result = await evaluate(`({
    visible: !document.querySelector('#seekPreview').classList.contains('hidden'),
    image: document.querySelector('#seekPreviewImage').src.startsWith('data:image/jpeg'),
    prefetched: previewCache.size >= 2,
    bounded: previewCache.size <= 64,
    caption: document.querySelector('#seekPreviewTime').textContent,
    cachedFrames: previewCache.size,
  })`);
  await screenshot('hover-preview');
  return result;
})() : null;
await evaluate(`seekToOverall(0, false)`);
await send('Emulation.setDeviceMetricsOverride', { width: 1120, height: 720, deviceScaleFactor: 1.5, mobile: false });
await evaluate(`document.querySelector('#videoShell')?.scrollIntoView({ block: 'start', behavior: 'instant' })`);
await new Promise((resolve) => setTimeout(resolve, 300));
await screenshot('compact-150');
const compact = await evaluate(`['#fullscreenBtn','#pipBtn','#playbackRateSelect'].map((selector) => {
  const node = document.querySelector(selector); const rect = node.getBoundingClientRect();
  return { selector, right: rect.right, viewport: innerWidth, clickable: node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) };
})`);
await evaluate(`window.smartclass.updatePlayback({ newId: state.player.activeId, position: 0, duration: playerTotalDuration(), playbackRate: 1, completed: false })`);
const tagCheck = withTags ? await (async () => {
  const tag = `验收${Date.now()}`;
  await click('#playerTagsMenu summary');
  await click('#addTagInput');
  await send('Input.insertText', { text: tag });
  await click('#addTagForm button[type="submit"]');
  await new Promise((resolve) => setTimeout(resolve, 400));
  const added = await evaluate(`(async()=>{const data=await window.smartclass.listMedia();return (data.tags[state.player.activeId]||[]).includes(${JSON.stringify(tag)});})()`);
  await click(`#theaterTags [data-action="remove-tag"][data-tag="${tag}"]`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const removed = await evaluate(`(async()=>{const data=await window.smartclass.listMedia();return !(data.tags[state.player.activeId]||[]).includes(${JSON.stringify(tag)});})()`);
  return { added, removed };
})() : null;
const study = withStudy ? await evaluate(`(async () => {
  const id = state.player.activeId;
  const previous = await window.smartclass.getSummarySettings();
  try {
    if (state.player.tracks.some((track) => track.id === 'VGA')) await selectPrimaryTrack('VGA');
    const media = await window.smartclass.listMedia();
    const localPlayback = await window.smartclass.getPlaybackSource(id);
    const before = {
      cached: localPlayback?.state === 'complete' || localPlayback?.offlineReady === true,
      local: localPlayback?.mode === 'local', streaming: localPlayback?.mode === 'stream',
      state: localPlayback?.state || null,
    };
    const backgroundCaching = (media.cacheTasks || []).some((task) => task.newId === id && task.state === 'downloading');
    if (!${JSON.stringify(studyReadOnly)}) {
      await window.smartclass.saveSummarySettings({ asrProvider: 'none', visionEnabled: true });
      let finish;
      const completion = new Promise((resolve) => { finish = resolve; });
      const unsubscribe = window.smartclass.onSummaryUpdate((event) => {
        if (event.newId === id && ['done', 'error', 'cancelled'].includes(event.status)) finish(event);
      });
      try {
        await window.smartclass.generateSummary(id, false, state.player.assetKey, {
          trackId: state.player.primaryTrackId, viewSessionId: state.player.viewSessionId,
        });
        const event = await completion;
        if (event.status !== 'done') throw new Error(event.error || event.message || '在线摘要未完成');
      } finally {
        unsubscribe();
      }
    }
    const result = await window.smartclass.getSummary(id);
    if (!result || !Array.isArray(result.sections)) throw new Error('摘要结果未持久化');
    return {
      before: before ? { cached: before.cached, local: before.local, streaming: before.streaming } : null,
      backgroundCaching,
      overview: result.overview,
      sections: result.sections,
      keyPointItems: result.keyPointItems,
      evidence: result.evidence,
      meta: {
        duration: result.meta?.duration, frameCount: result.meta?.frameCount, trackId: result.meta?.trackId,
        mediaInput: result.meta?.mediaInput, model: result.meta?.model, visionModel: result.meta?.visionModel,
        asrModel: result.meta?.asrModel, generatedAt: result.meta?.generatedAt,
      },
    };
  } finally {
    await window.smartclass.saveSummarySettings({ asrProvider: previous.asrProvider, visionEnabled: previous.visionEnabled });
  }
})()`, 900000) : null;
if (study) await fs.writeFile(path.join(outputDir, 'online-study.json'), JSON.stringify(study, null, 2));
let studyUi = null;
if (study) {
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`setStudyTab('mindmap')`);
  await new Promise((resolve) => setTimeout(resolve, 700));
  studyUi = await evaluate(`(() => {
    const svg = document.querySelector('#mindmapCanvas');
    return { mindmapNodes: svg.querySelectorAll('.markmap-node').length, graphWidth: svg.getBBox().width, transform: svg.querySelector(':scope > g')?.getAttribute('transform') || '' };
  })()`);
  await evaluate(`document.querySelector('#mindmapCard').scrollIntoView({ block: 'start' })`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await screenshot('study-mindmap');
  await evaluate(`setStudyTab('notes')`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  await screenshot('study-notes');
  const transcriptEvidence = await evaluate(`(() => {
    const result = state.player.summary.result;
    const id = result?.sections?.flatMap((section) => section.evidence || []).find((value) => result.transcript?.segments?.findIndex((segment) => segment.id === value) >= 500);
    return id ? { id, startMs: result.transcript.segments.find((segment) => segment.id === id).startMs, text: result.transcript.segments.find((segment) => segment.id === id).text } : null;
  })()`);
  if (transcriptEvidence) {
    await click(`#summaryResult [data-evidence-id="${transcriptEvidence.id}"]`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    studyUi.transcriptEvidence = await evaluate(`(() => {
      const node = document.querySelector('[data-transcript-id="${transcriptEvidence.id}"]');
      return { found: Boolean(node), active: node?.classList.contains('active') || false, positionMs: Math.round(playerOverallPosition() * 1000), targetMs: ${transcriptEvidence.startMs}, query: state.player.transcriptQuery };
    })()`);
    studyUi.transcriptEvidence.ok = studyUi.transcriptEvidence.found && studyUi.transcriptEvidence.active && Math.abs(studyUi.transcriptEvidence.positionMs - transcriptEvidence.startMs) < 2000 && studyUi.transcriptEvidence.query === transcriptEvidence.text;
    await screenshot('study-transcript-evidence');
  }
  const evidenceId = await evaluate(`state.player.summary.result?.sections?.flatMap((section) => section.evidence || []).find((id) => id.startsWith('F') && state.player.summary.result.evidence.find((item) => item.id === id)?.time > 2700) || null`);
  await evaluate(`setStudyTab('notes')`);
  if (evidenceId) await click(`#summaryResult [data-evidence-id="${evidenceId}"]`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  studyUi.evidenceOpen = await evaluate(`!document.querySelector('#screenshotBackdrop').classList.contains('hidden') && document.querySelector('#screenshotFull').src.startsWith('data:image/')`);
  await screenshot('study-evidence');
  await evaluate(`closeScreenshot()`);
}
const checks = {
  realCourse: playback.activeId === (synthetic ? 'synthetic-dual' : newId),
  dualTracks: playback.tracks.length >= 2,
  primaryReady: playback.primaryReady >= 2,
  secondaryReady: playback.secondaryReady >= 2,
  synchronized: Math.abs(playback.primaryTime - playback.secondaryTime) < 1,
  secondaryMuted: playback.secondaryMuted,
  fullscreen,
  trackSwitchPreserved: swapped !== playback.primary,
  focusLayoutPreserved: modeAfterSwap === 'focus',
  controlsClickable: controls.every((control) => control.visible && control.clickable),
  compactControls: compact.every((control) => control.right <= control.viewport && control.clickable),
  ...(synthetic ? {} : { timelinePreview: Boolean(preview) }),
  ...(synthetic ? {} : { crossSegment: Boolean(crossPart && crossPart.partIndex === 1 && crossPart.shot?.partIndex === 1 && crossPart.shot.partPositionMs === 5000) }),
  noExceptions: exceptions.length === 0,
  ...(withTags ? { playerTags: tagCheck?.added && tagCheck?.removed } : {}),
  ...(withPreview ? { hoverPreview: hoverPreview?.visible && hoverPreview.image && hoverPreview.prefetched && hoverPreview.bounded } : {}),
  ...(study ? {
    onlineStudyWithoutFullCache: study.before?.cached === false && !study.backgroundCaching,
    onlineStudyEvidence: study.sections?.length > 0 && study.sections.every((section) => section.verified !== false && section.evidence?.length > 0),
    onlineStudyAcrossParts: study.evidence?.some((item) => item.kind === 'frame' && item.time > 2700),
    studyMindmap: studyUi?.mindmapNodes > 0 && studyUi.graphWidth > 0 && Number(/scale\(([^)]+)\)/.exec(studyUi.transform)?.[1]) >= 0.15,
    studyEvidenceOpen: studyUi?.evidenceOpen === true,
    ...(studyUi?.transcriptEvidence ? { studyTranscriptEvidence: studyUi.transcriptEvidence.ok } : {}),
  } : {}),
};
console.log(JSON.stringify({ ok: Object.values(checks).every(Boolean), checks, studyUi, tagCheck, hoverPreview, study, playback, swapped, modeAfterSwap, crossPart: crossPart ? { ...crossPart, preview: crossPart.preview ? '[image]' : null } : null, controls, compact, screenshots: outputDir, exceptions }, null, 2));
socket.close();
if (!Object.values(checks).every(Boolean)) process.exit(1);
