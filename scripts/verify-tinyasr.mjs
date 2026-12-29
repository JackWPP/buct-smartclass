#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(process.cwd());
const upstream = path.join(root, 'artifacts', 'tinyasr-upstream');
const outputDir = path.join(root, 'artifacts', 'tinyasr-validation');
await fs.mkdir(outputDir, { recursive: true });
const official = await fs.readFile(path.join(upstream, 'web', 'index.html'), 'utf8');
const section = (id) => {
  const match = official.match(new RegExp(`<script id="${id}" type="text/plain">([\\s\\S]*?)<\\/script>`));
  if (!match) throw new Error(`官方 worker 缺少 ${id}`);
  return match[1];
};
const sources = Object.fromEntries(['threads-src', 'worker-src', 'helper-src'].map((id) => [id, section(id)]));
const html = `<!doctype html><meta charset="utf-8"><title>TinyASR 中文课程实测</title>
<style>body{font:14px/1.6 system-ui;margin:28px;background:#f5f7fb;color:#17233c}main{max-width:1100px;margin:auto}pre{white-space:pre-wrap;background:#fff;padding:16px;border:1px solid #dde4ef;border-radius:12px}</style>
<h1>TinyASR 中文课程实测</h1><p id="status">正在准备官方 WebAssembly…</p><pre id="report"></pre>
${Object.entries(sources).map(([id, code]) => `<script id="${id}" type="text/plain">${code}</script>`).join('\n')}
<script>
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const threadCount = Math.max(1, Math.min(2, Number(params.get('threads')) || 1));
const workerSource = URL.createObjectURL(new Blob([$('threads-src').textContent, $('worker-src').textContent], { type: 'text/javascript' }));
const worker = new Worker(workerSource);
let words = [];
let ready = false;
let resolveRun;
let rejectRun;
window.__tinyStatus = 'initializing';
window.__tinyResult = new Promise((resolve, reject) => { resolveRun = resolve; rejectRun = reject; });
const report = { language: 'zh-Hans', requestedThreads: threadCount, events: [] };
function setStatus(value) { window.__tinyStatus = value; $('status').textContent = value; }
async function arrayBuffer(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ': HTTP ' + response.status);
  return response.arrayBuffer();
}
worker.onmessage = async (event) => {
  const message = event.data;
  try {
    if (message.type === 'ready') {
      report.threads = message.threads;
      const started = performance.now();
      const model = await arrayBuffer('../models/zh.tzf');
      worker.postMessage({ type: 'model', file: 'zh.tzf', buf: model }, [model]);
      report.modelDownloadMs = performance.now() - started;
      setStatus('模型已载入，开始识别…');
    } else if (message.type === 'loaded') {
      report.modelLoadMs = message.ms;
      const audioContext = new AudioContext();
      const bytes = await arrayBuffer('../../asr-validation/real-course-audio.wav');
      const decoded = await audioContext.decodeAudioData(bytes);
      await audioContext.close();
      const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start();
      const pcm = (await offline.startRendering()).getChannelData(0).slice();
      ready = true;
      report.audioSeconds = pcm.length / 16000;
      const started = performance.now();
      worker.postMessage({ type: 'file', file: 'zh.tzf', x: pcm, lang: 'zh-Hans' }, [pcm.buffer]);
      report.fileStartedAt = started;
    } else if (message.type === 'events') {
      for (const item of message.ev) {
        if (item.type === 'commit') words.push(...item.words);
      }
    } else if (message.type === 'filedone') {
      report.elapsedMs = performance.now() - report.fileStartedAt;
      report.rtf = message.rtf;
      report.realtimeFactor = 1 / message.rtf;
      report.text = words.map((word, index) => (index && !word.join ? ' ' : '') + word.text).join('');
      report.words = words;
      setStatus('识别完成：' + report.realtimeFactor.toFixed(2) + '× 实时');
      $('report').textContent = JSON.stringify({ ...report, words: undefined }, null, 2);
      resolveRun(report);
    } else if (message.type === 'error') {
      rejectRun(new Error(message.text));
    }
  } catch (error) { rejectRun(error); }
};
worker.onerror = (event) => rejectRun(new Error(event.message || 'WebAssembly worker 启动失败'));
(async () => {
  const [wasm, vad, mt] = await Promise.all([
    arrayBuffer('./tinyasr-relaxed.wasm'),
    arrayBuffer('../models/silero_vad.onnx'),
    threadCount > 1 ? arrayBuffer('./tinyasr-mt-relaxed.wasm') : Promise.resolve(null),
  ]);
  worker.postMessage({ type: 'init', wasm, vad, para: null, mt, threads: threadCount, helper: $('helper-src').textContent });
})().catch(rejectRun);
</script>`;
await fs.writeFile(path.join(upstream, 'web', 'benchmark.html'), html);

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.wasm', 'application/wasm'], ['.onnx', 'application/octet-stream'],
  ['.tzf', 'application/octet-stream'], ['.wav', 'audio/wav'], ['.json', 'application/json'],
]);
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const filePath = path.resolve(root, `.${pathname}`);
    if (path.relative(root, filePath).startsWith('..')) { res.writeHead(403).end(); return; }
    const content = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': mime.get(path.extname(filePath)) || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(content);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(8766, '127.0.0.1', resolve));
let child;
let socket;
const output = { source: 'https://github.com/dkaraush/tinyasr', revision: 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84', runs: [] };
try {
  child = spawn(require('../desktop/node_modules/electron'), [
    '.', '--no-sandbox', '--remote-debugging-port=9229',
    '--data-dir', path.join(root, 'artifacts', 'tinyasr-browser-smoke'),
  ], { cwd: path.join(root, 'desktop'), windowsHide: true, stdio: 'ignore', env: (() => { const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; return env; })() });
  child.on('error', (error) => { output.launchError = error.message; });
  let page;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const targets = await fetch('http://127.0.0.1:9229/json/list').then((response) => response.json());
      page = targets.find((target) => target.type === 'page');
      if (page?.webSocketDebuggerUrl) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!page?.webSocketDebuggerUrl) throw new Error('TinyASR 浏览器测试窗口未启动');
  socket = new WebSocket(page.webSocketDebuggerUrl);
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
  await send('Page.enable');
  async function run(threads) {
    await send('Page.navigate', { url: `http://127.0.0.1:8766/artifacts/tinyasr-upstream/web/benchmark.html?threads=${threads}` });
    const initialized = await evaluate(`(async()=>{for(let i=0;i<100;i++){if(window.__tinyResult)return true;await new Promise(r=>setTimeout(r,100));}return false;})()`);
    if (!initialized) throw new Error('TinyASR 测试页未初始化');
    const result = await evaluate('window.__tinyResult', 120000);
    output.runs.push(result);
    console.log(JSON.stringify({ threads: result.threads, elapsedMs: result.elapsedMs, realtimeFactor: result.realtimeFactor, excerpt: result.text?.slice(0, 180) }));
  }
  await run(1);
  await run(2);
  const image = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(path.join(outputDir, 'harness.png'), Buffer.from(image.data, 'base64'));
  const browser = await fetch('http://127.0.0.1:9229/json/version').then((response) => response.json());
  const closeSocket = new WebSocket(browser.webSocketDebuggerUrl);
  await new Promise((resolve) => closeSocket.addEventListener('open', resolve, { once: true }));
  closeSocket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await new Promise((resolve) => closeSocket.addEventListener('close', resolve, { once: true }));
} finally {
  socket?.close();
  if (child && child.exitCode === null) child.kill();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
const baseline = {};
for (const [name, filename] of [['sensevoice', 'sensevoice.json'], ['deepseek', 'deepseek.json']]) {
  try {
    const data = JSON.parse(await fs.readFile(path.join(root, 'artifacts', 'asr-validation', filename), 'utf8'));
    baseline[name] = { elapsedMs: data.elapsedMs, segments: data.segments?.length || 0, text: data.segments?.map((segment) => segment.text).join(' ') || '' };
  } catch {}
}
output.baseline = baseline;
output.ok = output.runs.length > 0 && output.runs.every((run) => run.text && run.elapsedMs > 0);
await fs.writeFile(path.join(outputDir, 'report.json'), JSON.stringify(output, null, 2));
console.log(JSON.stringify({ ok: output.ok, outputDir, baseline: Object.fromEntries(Object.entries(baseline).map(([key, value]) => [key, value.elapsedMs])) }));
if (!output.ok) process.exitCode = 1;
