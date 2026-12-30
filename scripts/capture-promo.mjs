#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const buildDir = path.join(root, 'desktop', 'build', 'promo-capture');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
const mediaDir = path.join(root, 'desktop', 'build', 'promo-brand', 'media');
const frameDir = path.join(root, 'desktop', 'build', 'promo-brand', 'data', 'summary-work', 'promo-demo', 'frames');
const courseId = 'demo-tree-01';

const result = {
  title: '数据结构 · 树与图',
  overview: '用访问顺序理解树的遍历，再把原句、课件帧和个人笔记组织成可以回跳的复习路径。',
  keyPoints: ['先序遍历先访问根节点', '中序遍历遵循左、根、右', '用画面与原句核对算法步骤'],
  keyPointItems: [
    { text: '先序遍历先访问根节点', evidence: ['T001'] },
    { text: '中序遍历遵循左、根、右', evidence: ['T002'] },
    { text: '用画面与原句核对算法步骤', evidence: ['F001', 'T003'] },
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
    engine: 'synthetic-demo', timePrecision: 'segment',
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
  limitations: '本页面使用明确标注的合成学习内容，仅用于界面演示。',
  meta: { model: '合成复习示例', frameCount: 2, transcriptUsed: true, createdAt: '2026-09-15T08:00:00.000Z' },
};
result.mindmap = {
  title: '树的遍历',
  children: [
    { title: '先序遍历', startMs: 0, evidence: ['T001'], children: [{ title: '根节点' }, { title: '左子树' }, { title: '右子树' }] },
    { title: '中序遍历', startMs: 4000, evidence: ['T002'], children: [{ title: '左子树' }, { title: '根节点' }, { title: '右子树' }] },
    { title: '复习路径', startMs: 8000, evidence: ['T003'], children: [{ title: '课件关键帧' }, { title: '原句回跳' }, { title: '自测与导出' }] },
  ],
};

const times = [
  ['2026-09-15 08:00', '2026-09-15 09:30'],
  ['2026-09-15 10:00', '2026-09-15 11:30'],
  ['2026-09-15 14:00', '2026-09-15 15:30'],
  ['2026-09-17 08:00', '2026-09-17 09:30'],
  ['2026-09-17 10:00', '2026-09-17 11:30'],
  ['2026-09-19 08:00', '2026-09-19 09:30'],
];
const treeLectures = times.map(([start, stop], index) => ({
  NewID: index === 0 ? courseId : `demo-tree-${String(index + 1).padStart(2, '0')}`,
  Title: ['树的遍历 · 先序', '树的遍历 · 中序', '树的遍历 · 后序', '二叉树的性质', '树与森林', '图的基本概念'][index],
  CourseName: '数据结构', Teachers: '示例课程组', StartTime: start, StopTime: stop,
  Duration: 2700, TeachingBuildingName: '示例教学楼', ClassRoomName: '合成教室',
  tags: index < 3 ? ['重点', '待复习'] : ['算法'],
  media: index === 0 ? { local: true, cached: true, duration: 2700, position: 480, lastPlayedAt: '2026-09-15T12:00:00.000Z' } : {},
})).reverse();
const otherGroup = (key, name, prefix) => ({
  key, name, teacher: '示例课程组',
  lectures: [2, 1, 0].map((n) => ({
    NewID: `${prefix}-${n + 1}`, Title: `${name} · 示例课时 ${n + 1}`, CourseName: name,
    Teachers: '示例课程组', StartTime: `2026-09-${10 + n} 08:00`, Duration: 2700,
    TeachingBuildingName: '示例教学楼', ClassRoomName: '合成教室', tags: ['示例'],
  })),
});
const snapshot = {
  groups: [
    { key: 'demo-data-structures', name: '数据结构', teacher: '示例课程组', lectures: treeLectures },
    otherGroup('demo-probability', '概率论与数理统计', 'demo-probability'),
    otherGroup('demo-physics', '大学物理', 'demo-physics'),
  ],
  notes: [{ id: 'note-demo-01', lectureId: courseId, positionMs: 4000, body: '先序遍历先访问根节点；把访问顺序与课件帧一起复习。' }],
  favorites: ['demo-data-structures'],
  storage: {
    cache: { bytes: 1879048192, files: 6, chunkCount: 248, ephemeralCount: 2, pinnedCount: 3, exportedCount: 1 },
    downloadDir: 'C:/Courses/Demo', releaseChunksAfterExport: true,
  },
};
const pipelineJobs = [
  {
    id: 'demo-pipeline-ai', name: '数据结构 · 2026.09.15（转写总结）', status: 'running',
    scope: 'session', steps: ['transcribe', 'summarize'], options: { streamNoCache: true },
    summary: { progress: 0.62, total: 3, completed: 1, running: 1, failed: 0 },
    items: treeLectures.slice().reverse().slice(0, 3).map((lecture, index) => ({
      id: `demo-ai-${index}`, lectureId: lecture.NewID, title: lecture.Title, date: '2026-09-15',
      currentStep: index === 0 ? 'summarize' : 'transcribe', status: index === 0 ? 'completed' : index === 1 ? 'running' : 'queued',
    })),
  },
  {
    id: 'demo-pipeline-download', name: '数据结构 · 2026.09.17（下载与导出）', status: 'completed',
    scope: 'session', steps: ['cache', 'download', 'export'], options: {},
    summary: { progress: 1, total: 2, completed: 2, running: 0, failed: 0 }, items: [],
  },
];
const downloads = [
  { id: 'demo-download-01', title: '树的遍历 · 先序', state: 'completed', trackLabel: '课件录屏', progress: { overall: 1, downloaded: 734003200, total: 734003200, speed: 0 } },
  { id: 'demo-download-02', title: '二叉树的性质', state: 'paused', trackLabel: '主画面', progress: { overall: 0.48, downloaded: 402653184, total: 838860800, speed: 0 } },
];
const cacheTasks = [
  { id: 'demo-cache-01', title: '树的遍历 · 中序', state: 'downloading', trackLabel: '课件录屏', progress: { overall: 0.72, downloaded: 605286400, total: 838860800, speed: 8388608 } },
];

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const { spawn } = await import('node:child_process');
  const code = await new Promise((resolve, reject) => {
    const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox'], {
      cwd: root, env, stdio: 'inherit', windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (status) => resolve(status ?? 1));
  });
  if (code !== 0) process.exitCode = code;
} else {
  const { app, BrowserWindow } = requireDesktop('electron');
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  app.setPath('userData', path.join(buildDir, 'profile'));
  const fail = (error) => {
    console.error(error?.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  async function main() {
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(buildDir, { recursive: true });
    await fs.writeFile(path.join(sourceDir, 'summary.json'), JSON.stringify(result, null, 2), 'utf8');

    const server = http.createServer((request, response) => {
      const serve = async () => {
        const name = new URL(request.url, 'http://127.0.0.1').pathname.slice(1);
        if (!['F001.mp4', 'F002.mp4', 'teacher.mp4'].includes(name)) {
          response.writeHead(404).end();
          return;
        }
        const file = path.join(mediaDir, name);
        const stat = await fs.stat(file);
        const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
        const start = range ? Number(range[1]) : 0;
        const end = range ? Math.min(Number(range[2] || stat.size - 1), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) {
          response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
          return;
        }
        response.writeHead(range ? 206 : 200, {
          'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {}),
        });
        const { createReadStream } = await import('node:fs');
        createReadStream(file, { start, end }).pipe(response);
      };
      serve().catch((error) => response.writeHead(500).end(error.message));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const preload = path.join(buildDir, 'synthetic-preload.cjs');
    const preloadSource = `const { contextBridge } = require('electron');
const fs = require('node:fs');
const data = ${JSON.stringify({ snapshot, result, pipelineJobs, downloads, cacheTasks, courseId, baseUrl, frameDir })};
const image = (id) => 'data:image/png;base64,' + fs.readFileSync(data.frameDir + '/' + id + '.png').toString('base64');
const source = (raw) => ({
  local: true,
  playback: {
    mode: 'local', duration: Number(raw.Duration) || 12, assetKey: 'synthetic-' + raw.NewID,
    tracks: [
      { id: 'VGA', name: 'VGA', label: '课件录屏', kind: 'slides', duration: Number(raw.Duration) || 12, parts: [{ url: data.baseUrl + (raw.NewID.endsWith('02') ? '/F002.mp4' : '/F001.mp4'), duration: Number(raw.Duration) || 12, trackName: 'VGA' }] },
      { id: 'Video1', name: 'Video1', label: '教师画面', kind: 'teacher', duration: Number(raw.Duration) || 12, parts: [{ url: data.baseUrl + '/teacher.mp4', duration: Number(raw.Duration) || 12, trackName: 'Video1' }] },
    ],
  },
});
const later = (value) => Promise.resolve(typeof value === 'function' ? value() : value);
const noop = () => () => {};
contextBridge.exposeInMainWorld('smartclass', {
  bootstrap: () => later({ user: { Name: '演示模式' }, startupError: null }),
  listCourses: () => later([]),
  getCourseLibrary: () => later(data.snapshot),
  getSettings: () => later({ uiTheme: 'light', downloadDir: 'C:/Courses/Demo' }),
  updateSettings: (patch) => later(patch),
  getStorageSummary: () => later(data.snapshot.storage),
  listPipelineJobs: () => later(data.pipelineJobs),
  listDownloads: () => later(data.downloads),
  listCache: () => later(data.cacheTasks),
  listFavorites: () => later([]),
  webvpnStatus: () => later({ enabled: false, hasTicket: false, state: 'offline' }),
  startProgressive: (raw) => later(source(raw)),
  getPlaybackSource: () => { throw new Error('synthetic source fallback'); },
  refreshProgressive: () => { throw new Error('synthetic source refresh unavailable'); },
  updatePlayback: (patch) => later(patch),
  getSummary: () => later(data.result),
  readEvidenceImage: (_id, evidenceId) => later(image(evidenceId)),
  listScreenshots: () => later([{ id: 'shot-demo-01', positionMs: 4000, trackId: 'VGA' }]),
  readScreenshot: () => later(image('F002')),
  captureScreenshot: () => later({ id: 'shot-demo-01', positionMs: 4000, trackId: 'VGA' }),
  getReviewStatus: () => later(null),
  setReviewStatus: (_id, _index, status) => later({ data: { status } }),
  addTag: (_id, tag) => later({ tags: ['重点', '待复习', tag] }),
  removeTag: () => later({ tags: ['重点'] }),
  getPlaybackPreview: () => later(image('F001').split(',')[1]),
  createNote: () => later({ id: 'note-demo-new' }),
  updateNote: () => later({}),
  onDownloadsUpdate: noop,
  onCacheUpdate: (callback) => { queueMicrotask(() => callback(data.cacheTasks)); return () => {}; },
  onMediaUpdate: noop, onSummaryUpdate: noop,
  onAuthRequired: noop, onWebVpnRequired: noop, onSessionValidated: noop,
  onSenseVoiceModelUpdate: noop, onTinyAsrModelUpdate: noop,
});`;
    await fs.writeFile(preload, preloadSource, 'utf8');

    const window = new BrowserWindow({
      width: 1600, height: 1100, useContentSize: true, enableLargerThanScreen: true,
      show: false, backgroundColor: '#FFFFFF',
      webPreferences: {
        preload, sandbox: false, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, paintWhenInitiallyHidden: true,
      },
    });
    const captures = [];
    try {
      await window.loadFile(path.join(root, 'desktop', 'renderer', 'course-library', 'index.html'));
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Page.enable');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
      const evaluate = (expression) => window.webContents.executeJavaScript(expression);
      const waitFor = async (expression, label) => {
        const start = Date.now();
        while (Date.now() - start < 20000) {
          if (await evaluate(`Boolean(${expression})`)) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        throw new Error(`等待超时：${label}`);
      };
      const capture = async (name, selector = null, maxHeight = 0) => {
        console.log(`capture:start ${name}`);
        await evaluate('document.fonts.ready');
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (selector) {
          await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw new Error('找不到截图区域');const r=e.getBoundingClientRect();window.scrollTo(0,Math.max(0,r.top+scrollY-24));})()`);
          await new Promise((resolve) => setTimeout(resolve, 120));
        } else {
          await evaluate('window.scrollTo(0,0)');
        }
        const clip = selector ? await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:Math.max(0,Math.round(r.x)),y:Math.max(0,Math.round(r.y)),width:Math.round(r.width),height:Math.round(${maxHeight} ? Math.min(r.height,${maxHeight}) : r.height)};})()`) : { x: 0, y: 0, width: 1600, height: 1100 };
        await evaluate('new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        window.webContents.invalidate();
        await new Promise((resolve) => setTimeout(resolve, 80));
        const file = path.join(sourceDir, `${name}.png`);
        const image = await window.webContents.capturePage(clip);
        const size = image.getSize();
        await fs.writeFile(file, image.toPNG());
        captures.push({ file: path.relative(root, file), width: size.width, height: size.height });
        console.log(`capture:done ${name}`);
      };
      const clickTab = async (label) => {
        console.log(`capture:tab ${label}`);
        await evaluate(`(()=>{const b=[...document.querySelectorAll('.wbTabs [role=tab]')].find(x=>x.textContent.includes(${JSON.stringify(label)}));if(!b)throw new Error('找不到工作台页签');b.click();return true;})()`);
        await waitFor(`[...document.querySelectorAll('.wbTabs [role=tab]')].some(x=>x.textContent.includes(${JSON.stringify(label)})&&x.getAttribute('aria-selected')==='true')`, `选中页签 ${label}`);
        const ready = {
          'AI 导读': "document.querySelectorAll('.wbGuide .evThumb img').length >= 2",
          '笔记与截图': "document.querySelector('.wbNotes .shotImgBtn img')?.naturalWidth > 0",
          '逐字稿': "document.querySelectorAll('.wbTranscript .trRow').length >= 3",
          '思维导图': "document.querySelectorAll('.mmCanvas .mmCard').length >= 4",
          '自测与问答': "document.querySelectorAll('.flashList .flashCard').length >= 2",
        }[label];
        await waitFor(ready, `渲染页签 ${label}`);
      };

      await waitFor("document.querySelector('.library') && document.querySelectorAll('.courseRow').length >= 3", '纸墨课程库');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await capture('courses');

      await evaluate("location.hash='/watch/0/0'");
      await waitFor("document.querySelector('.classroom') && document.querySelector('.workbench')", '课程播放器');
      await waitFor("document.querySelector('video')?.readyState >= 2", '合成课件视频就绪');
      await evaluate("document.querySelector('video').pause()");
      await new Promise((resolve) => setTimeout(resolve, 600));
      await waitFor("document.querySelector('video')?.readyState >= 2 && !document.querySelector('video')?.seeking && !document.querySelector('.screenOverlay') && document.querySelectorAll('.evThumb img').length >= 2", '播放画面与证据关键帧');
      await evaluate("const style=document.createElement('style');style.textContent='.bigplay{display:none!important}';document.head.appendChild(style)");
      await capture('player');

      await evaluate("const wb=document.querySelector('.workbench');wb.style.position='fixed';wb.style.left='0';wb.style.top='0';wb.style.width='1280px';wb.style.margin='0';wb.style.zIndex='9999';wb.style.borderRadius='0';window.scrollTo(0,0)");
      await new Promise((resolve) => setTimeout(resolve, 250));
      await clickTab('笔记与截图');
      await waitFor("document.querySelector('.shotImgBtn img')", '课堂截图');
      await capture('notes', '.workbench', 900);
      await clickTab('逐字稿');
      await capture('transcript', '.workbench', 720);
      await clickTab('思维导图');
      await capture('mindmap', '.workbench', 780);
      await clickTab('自测与问答');
      await evaluate("document.querySelector('.flashActions button')?.click()");
      await waitFor("document.querySelector('.flashList .flashAns')", '显示自测答案');
      await capture('review', '.workbench', 850);
      await clickTab('AI 导读');
      await waitFor("document.querySelectorAll('.evThumb img').length >= 2", 'AI 导读证据');
      await capture('study', '.workbench', 980);
      await fs.copyFile(path.join(frameDir, 'F001.png'), path.join(sourceDir, 'evidence.png'));
      captures.push({ file: path.join('docs', 'assets', 'promo', 'sources', 'evidence.png'), width: 1280, height: 720 });

      await evaluate("location.hash='/tasks'");
      await waitFor("document.querySelector('.tasksPage') && document.querySelectorAll('.pipelineCard').length >= 2", '统一任务与缓存');
      await evaluate("document.querySelector('.jobTitleBtn')?.click()");
      await capture('tasks');

      console.log(JSON.stringify({ ok: true, synthetic: true, captures }, null, 2));
    } finally {
      window.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
