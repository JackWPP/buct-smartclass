#!/usr/bin/env node
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'desktop', 'package.json'));
const buildDir = path.join(root, 'desktop', 'build', 'promo-brand');
const dataDir = path.join(buildDir, 'data');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
const courseId = 'promo-data-structures-demo';
const createdAt = new Date().toISOString();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timeout(promise, milliseconds, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}超时`)), milliseconds); }),
  ]).finally(() => clearTimeout(timer));
}

const result = {
  title: '数据结构 · 树与图',
  overview: '用两个视角理解树的遍历，再把重点变成可以回跳、可以自测的复习资料。',
  keyPoints: ['先序遍历先访问根节点', '中序遍历适合检查有序结构', '将算法步骤与课件帧关联复习'],
  keyPointItems: [
    { text: '先序遍历先访问根节点', evidence: ['T001'] },
    { text: '中序遍历适合检查有序结构', evidence: ['T002'] },
    { text: '将算法步骤与课件帧关联复习', evidence: ['F001', 'T003'] },
  ],
  sections: [
    { title: '先序遍历：从根节点开始', summary: '先访问根节点，再访问左子树与右子树，用访问顺序理解递归过程。', start: '0:00', end: '0:04', startMs: 0, endMs: 4000, evidence: ['F001', 'T001'], verified: true },
    { title: '中序遍历：左、根、右', summary: '先访问左子树，再访问根节点，最后访问右子树，并将讲解与课件顺序对应。', start: '0:04', end: '0:08', startMs: 4000, endMs: 8000, evidence: ['F002', 'T002'], verified: true },
    { title: '用对照加深记忆', summary: '把节点顺序与课件中的图示一一对照，形成可回跳的复习路径。', start: '0:08', end: '0:12', startMs: 8000, endMs: 12000, evidence: ['T003'], verified: true },
  ],
  terms: [{ term: '树的高度', explanation: '从根节点到最远叶子节点的边数。' }],
  questions: ['先序遍历首先访问哪个节点？', '中序遍历的访问顺序是什么？'],
  questionItems: [
    { question: '先序遍历首先访问哪个节点？', answer: '首先访问根节点，然后依次访问左子树和右子树。', evidence: ['T001'] },
    { question: '中序遍历的访问顺序是什么？', answer: '左子树 → 根节点 → 右子树。', evidence: ['F002', 'T002'] },
  ],
  transcript: {
    engine: 'demo',
    timePrecision: 'segment',
    segments: [
      { id: 'T001', startMs: 0, endMs: 4000, start: 0, end: 4, text: '先序遍历先访问根节点，再依次访问左子树和右子树。' },
      { id: 'T002', startMs: 4000, endMs: 8000, start: 4, end: 8, text: '中序遍历先访问左子树，再访问根节点，最后访问右子树。' },
      { id: 'T003', startMs: 8000, endMs: 12000, start: 8, end: 12, text: '把遍历过程与课件中的节点顺序对照，更容易发现理解偏差。' },
    ],
  },
  evidence: [
    { id: 'F001', kind: 'frame', time: 0, end: 4, label: '先序遍历示意图' },
    { id: 'F002', kind: 'frame', time: 4, end: 8, label: '中序遍历示意图' },
    { id: 'T001', kind: 'transcript', time: 0, end: 4, startMs: 0, endMs: 4000 },
    { id: 'T002', kind: 'transcript', time: 4, end: 8, startMs: 4000, endMs: 8000 },
    { id: 'T003', kind: 'transcript', time: 8, end: 12, startMs: 8000, endMs: 12000 },
  ],
  limitations: '',
  meta: { model: '功能演示', frameCount: 2, transcriptUsed: true, createdAt },
};
result.mindmap = {
  title: '树的遍历',
  children: [
    { title: '先序遍历', startMs: 0, evidence: ['T001'], children: [{ title: '根节点' }, { title: '左子树' }, { title: '右子树' }] },
    { title: '中序遍历', startMs: 4000, evidence: ['T002'], children: [{ title: '左子树' }, { title: '根节点' }, { title: '右子树' }] },
    { title: '复习路径', startMs: 8000, evidence: ['T003'], children: [{ title: '双视角' }, { title: '原句回跳' }, { title: '自测导出' }] },
  ],
};
await fsPromises.mkdir(sourceDir, { recursive: true });
await fsPromises.writeFile(path.join(sourceDir, 'summary.json'), JSON.stringify(result, null, 2), 'utf8');

const videoPath = path.join(buildDir, 'media', 'F001.mp4');
const videoSize = fs.statSync(videoPath).size;
const task = {
  id: 'promo-demo-task', newId: courseId, title: result.title, teacher: '合成课程',
  course: { NewID: courseId, Title: result.title, CourseName: '功能演示', Duration: 12 },
  mode: 'auto', trackLabel: '主画面', outDir: path.dirname(videoPath),
  createdAt, updatedAt: createdAt, state: 'completed',
  progress: { overall: 1, currentFile: 1, totalFiles: 1, downloaded: videoSize, total: videoSize, speed: 0, eta: 0, currentName: 'F001.mp4' },
  files: [videoPath], primary: videoPath, workDir: null, size: videoSize, duration: 12,
  error: null, errorCode: null, warning: null,
};
fs.mkdirSync(path.join(dataDir, 'data'), { recursive: true });
const extraTasks = [
  ['tree-traversal-02', '树与图 · 第 2 讲', 'paused', 0.64],
  ['tree-properties-03', '二叉树性质 · 第 3 讲', 'paused', 0.38],
  ['graph-basics-04', '图的基本概念 · 第 4 讲', 'completed', 1],
  ['review-checklist-05', '复习清单 · 第 1 讲', 'failed', 0.27],
].map(([id, title, state, overall]) => ({
  ...task,
  id, newId: `promo-${id}`, title, state,
  course: { ...task.course, NewID: `promo-${id}`, Title: title },
  primary: state === 'completed' ? videoPath : null,
  files: state === 'completed' ? [videoPath] : [],
  size: Math.round(videoSize * overall),
  progress: { ...task.progress, overall, downloaded: Math.round(videoSize * overall), speed: 0, eta: state === 'paused' ? 96 : 0 },
  error: state === 'failed' ? '网络连接中断，已保留当前进度。' : null,
  errorCode: state === 'failed' ? 'NETWORK_ERROR' : null,
}));
fs.writeFileSync(path.join(dataDir, 'data', 'downloads.json'), JSON.stringify([task, ...extraTasks], null, 2), 'utf8');

const listener = net.createServer();
await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_DISABLE_SANDBOX;
delete env.BUCT_APP_DATA_DIR;
delete env.DEEPSEEK_API_KEY;
await fsPromises.mkdir(path.join(root, 'artifacts'), { recursive: true });
const log = fs.createWriteStream(path.join(root, 'artifacts', 'promo-capture.log'), { flags: 'w' });
const child = spawn(require('electron'), [
  '.', '--no-sandbox', `--remote-debugging-port=${port}`, '--data-dir', dataDir,
], { cwd: path.join(root, 'desktop'), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
child.stdout.pipe(log);
child.stderr.pipe(log);
const exited = new Promise((resolve) => child.once('exit', resolve));
let socket;
let sequence = 0;
const pending = new Map();
const exceptions = [];

async function stopApp() {
  if (process.platform === 'win32') {
    spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue).CloseMainWindow()`], { windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
  await Promise.race([exited, sleep(12000)]);
  if (child.exitCode === null) child.kill();
  log.end();
}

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
  }), milliseconds, '执行页面操作');
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function capture(name, clip = null) {
  const response = await send('Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: true,
    ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
  });
  const file = path.join(sourceDir, `${name}.png`);
  await fsPromises.writeFile(file, Buffer.from(response.data, 'base64'));
  return { file, bytes: fs.statSync(file).size };
}

try {
  let page;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html'));
      if (page) break;
    } catch {}
    await sleep(250);
  }
  if (!page) throw new Error('无法连接宣传图播放器，详见 artifacts/promo-capture.log');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await timeout(new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  }), 10000, '连接 CDP');
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      exceptions.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || '未知页面异常');
    }
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1.5, mobile: false });
  await evaluate(`(async()=>{
    const start = Date.now();
    while ((typeof state === 'undefined' || typeof startPlayback !== 'function') && Date.now() - start < 15000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (typeof state === 'undefined' || typeof startPlayback !== 'function') throw new Error('渲染层未完成初始化');
    await window.smartclass.bootstrap();
    return document.readyState;
  })()`);
  const item = {
    newId: courseId,
    title: result.title,
    courseName: '功能演示',
    teacher: '合成课程',
    startTime: '',
    duration: 12,
    cover: '',
    course: { NewID: courseId, Title: result.title, CourseName: '功能演示' },
    tags: ['重点', '待复习'],
    favorite: false,
    position: 4,
    completed: false,
    local: true,
    cached: false,
    size: 0,
  };
  const source = {
    mode: 'local',
    duration: 12,
    tracks: [
      { id: 'VGA', name: 'VGA', label: '课件录屏', kind: 'slides', duration: 12, parts: [{ url: pathToFileURL(path.join(buildDir, 'media', 'F001.mp4')).href, duration: 12, trackName: 'VGA' }] },
      { id: 'Video1', name: 'Video1', label: '教师画面', kind: 'teacher', duration: 12, parts: [{ url: pathToFileURL(path.join(buildDir, 'media', 'teacher.mp4')).href, duration: 12, trackName: 'Video1' }] },
    ],
  };
  await evaluate(`(async()=>{
    state.media.items = [${JSON.stringify(item)}];
    state.media.loaded = true;
    enterApp();
    await startPlayback(${JSON.stringify(item)}, ${JSON.stringify(source)}, { autoplay: false });
    await loadSummaryForActive();
    state.player.summary.result = ${JSON.stringify(result)};
    renderSummary();
    setPlayerViewMode('focus');
    document.querySelector('.theater-side').style.display = 'none';
    document.querySelector('.theater-layout').style.gridTemplateColumns = 'minmax(0, 1fr)';
    document.querySelector('#notesCard').style.display = 'none';
    document.querySelector('#summaryCard').style.display = 'none';
    document.querySelector('.now-playing-card').style.display = 'none';
    await seekToOverall(4, false);
  })()`);
  await evaluate(`(async()=>{
    const start = Date.now();
    const primary = document.querySelector('#videoPlayer');
    const secondary = document.querySelector('#secondaryVideoPlayer');
    while ((primary.readyState < 2 || secondary.readyState < 2) && Date.now() - start < 20000) await new Promise((resolve) => setTimeout(resolve, 100));
    if (primary.error || secondary.error || primary.readyState < 2 || secondary.readyState < 2) throw new Error('两路合成视频未能加载');
    if (secondary.getBoundingClientRect().width <= 0) throw new Error('第二视角未显示');
    if (document.querySelector('#loginView').getBoundingClientRect().width > 0) throw new Error('登录层遮挡播放器');
    if (document.querySelector('#appVersion').textContent.trim() !== 'v0.6.0') throw new Error('截图不是 0.6.0');
    return { primary: primary.videoWidth, secondary: secondary.videoWidth, view: state.player.viewMode };
  })()`);
  const playerClip = await evaluate(`(()=>{
    const header = document.querySelector('.theater-header').getBoundingClientRect();
    const video = document.querySelector('#videoShell').getBoundingClientRect();
    return { x: header.x, y: header.y, width: header.width, height: video.bottom - header.y };
  })()`);
  const captures = [await capture('player', playerClip)];

  await evaluate(`(async()=>{
    document.querySelector('#videoShell').style.display = 'none';
    document.querySelector('.now-playing-card').style.display = 'none';
    setStudyTab('review');
    document.querySelector('#studyTabs').style.width = '900px';
    document.querySelector('#reviewCard').style.width = '900px';
    await setReviewStatus(0, 'again');
    document.querySelector('[data-question-toggle="0"]').click();
    document.querySelector('[data-question-toggle="1"]').click();
    window.scrollTo(0, 0);
  })()`);
  const studyClip = await evaluate(`(()=>{
    const tabs = document.querySelector('#studyTabs').getBoundingClientRect();
    const card = document.querySelector('#selfTestList .self-test-item:first-child').getBoundingClientRect();
    return { x: tabs.x, y: tabs.y, width: tabs.width, height: card.bottom - tabs.y + 24 };
  })()`);
  captures.push(await capture('study', studyClip));

  await evaluate(`(async()=>{
    const shot = await window.smartclass.captureScreenshot({ newId: ${JSON.stringify(courseId)}, positionMs: 4000, trackId: null, viewSessionId: null });
    await loadNotesForActive();
    openScreenshot(shot.id);
    const start = Date.now();
    const image = document.querySelector('#screenshotFull');
    while ((!image.complete || !image.naturalWidth) && Date.now() - start < 15000) await new Promise((resolve) => setTimeout(resolve, 100));
    if (!image.complete || !image.naturalWidth) throw new Error('课件证据没有加载');
    if (document.querySelector('#screenshotBackdrop').classList.contains('hidden')) throw new Error('证据弹窗未显示');
  })()`);
  captures.push(await capture('evidence'));

  const courses = [
    { ...item.course, NewID: courseId, Title: '树的遍历 · 第 1 讲', Teachers: '合成教师', Duration: 3600, StartTime: '2026-12-20 08:00', ClassRoomName: '示范教室' },
    { NewID: 'tree-traversal-02', Title: '树与图 · 第 2 讲', CourseName: '数据结构', Teachers: '合成教师', Duration: 4200, StartTime: '2026-12-22 08:00', ClassRoomName: '示范教室' },
    { NewID: 'graph-basics-04', Title: '图的基本概念 · 第 4 讲', CourseName: '数据结构', Teachers: '合成教师', Duration: 3900, StartTime: '2026-12-24 08:00', ClassRoomName: '示范教室' },
  ];
  await evaluate(`(async()=>{
    closeScreenshot();
    const courses = ${JSON.stringify(courses)};
    for (const [index, course] of courses.entries()) {
      const tag = ['重点', '待复习', '难点'][index];
      const result = await window.smartclass.addTag(course.NewID, tag);
      state.media.tags[course.NewID] = result.tags;
    }
    await window.smartclass.toggleFavorite(courses[0]);
    await window.smartclass.toggleFavorite(courses[1]);
    state.courses = courses;
    state.coursesLoaded = true;
    state.favorites = await window.smartclass.listFavorites();
    state.tasks = await window.smartclass.listDownloads();
    state.media.items = courses.map((course) => ({
      ...playerItemForCourse(course),
      favorite: isFavorite(course.NewID),
      tags: state.media.tags[course.NewID] || [],
    }));
    state.visibleCount = 3;
    state.page = 'player';
    state.player.showLibrary = true;
    state.player.scope = 'all';
    state.player.query = '';
    state.player.tag = null;
    enterApp();
    renderPlayerLibrary();
  })()`);
  captures.push(await capture('courses', await evaluate(`(()=>{
    const view = document.querySelector('#playerView').getBoundingClientRect();
    return { x: view.x, y: view.y, width: view.width, height: Math.min(view.height, 620) };
  })()`)));

  await evaluate(`(async()=>{
    state.page = 'downloads';
    enterApp();
    await window.smartclass.updateSettings({ downloadDir: 'D:/Courses/Demo' });
    state.settings.downloadDir = 'D:/Courses/Demo';
    state.tasks = await window.smartclass.listDownloads();
    updateDownloadDirLabels();
    renderDownloads();
  })()`);
  captures.push(await capture('downloads', await evaluate(`(()=>{
    const view = document.querySelector('#downloadsView').getBoundingClientRect();
    return { x: view.x, y: view.y, width: view.width, height: view.height };
  })()`)));

  await evaluate(`(async()=>{
    await startPlayback(${JSON.stringify(item)}, ${JSON.stringify(source)}, { autoplay: false });
    await loadSummaryForActive();
    state.player.summary.result = ${JSON.stringify(result)};
    renderSummary();
    setStudyTab('mindmap');
    document.querySelector('#mindmapCard').style.width = '1100px';
    const start = Date.now();
    while (document.querySelectorAll('#mindmapCanvas .markmap-node').length < 3 && Date.now() - start < 15000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (document.querySelectorAll('#mindmapCanvas .markmap-node').length < 3) throw new Error('思维导图未生成');
    mindmapInstance.setOptions({ duration: 0, spacingHorizontal: 140, spacingVertical: 18 });
    await mindmapInstance.fit(1.2);
    await new Promise((resolve) => setTimeout(resolve, 500));
  })()`);
  captures.push(await capture('mindmap', await evaluate(`(()=>{
    const card = document.querySelector('#mindmapCard').getBoundingClientRect();
    return { x: card.x, y: card.y, width: card.width, height: card.height };
  })()`)));

  await evaluate(`(async()=>{
    setStudyTab('transcript');
    document.querySelector('#transcriptCard').style.width = '1000px';
    state.player.transcriptQuery = '根节点';
    document.querySelector('#transcriptSearch').value = '根节点';
    renderTranscript();
    openTranscriptEvidence('T001');
    await seekToOverall(0, false);
    state.player.transcriptQuery = '根节点';
    document.querySelector('#transcriptSearch').value = '根节点';
    renderTranscript();
  })()`);
  captures.push(await capture('transcript', await evaluate(`(()=>{
    const card = document.querySelector('#transcriptCard').getBoundingClientRect();
    return { x: card.x, y: card.y, width: card.width, height: card.height };
  })()`)));
  if (exceptions.length) throw new Error(exceptions.join('\n'));
  console.log(JSON.stringify({ ok: true, synthetic: true, captures }, null, 2));
} finally {
  if (socket) socket.close();
  await stopApp();
}
