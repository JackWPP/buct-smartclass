#!/usr/bin/env node
// 通过仅回环的 CDP 验证最终 renderer 与 IPC bootstrap，而不只检查窗口进程。
import process from 'node:process';

const args = process.argv.slice(2);
const quit = args.includes('--quit');
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 0;
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error('用法：node scripts/verify-windows-renderer.mjs --port <CDP 端口>');
}

const timeout = (promise, milliseconds, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}超时`)), milliseconds)),
]);

if (quit) {
  const version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
  const browser = new WebSocket(version.webSocketDebuggerUrl);
  await timeout(new Promise((resolve, reject) => {
    browser.addEventListener('open', resolve, { once: true });
    browser.addEventListener('error', reject, { once: true });
  }), 5000, '连接浏览器以退出应用');
  const closed = new Promise(resolve => browser.addEventListener('close', resolve, { once: true }));
  browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await timeout(closed, 5000, '等待应用关闭浏览器连接');
  process.exit(0);
}

const targets = await timeout(fetch(`http://127.0.0.1:${port}/json/list`).then((response) => {
  if (!response.ok) throw new Error(`CDP /json/list HTTP ${response.status}`);
  return response.json();
}), 10000, '连接 CDP');
const page = targets.find((target) => target.type === 'page' && target.url.includes('/renderer/course-library/index.html')) ||
  targets.find((target) => target.type === 'page' && target.url.includes('/renderer/index.html')) ||
  targets.find((target) => target.type === 'page' && target.url.startsWith('file:'));
if (!page?.webSocketDebuggerUrl) throw new Error('CDP 中找不到应用 renderer 页面。');

const socket = new WebSocket(page.webSocketDebuggerUrl);
await timeout(new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败。')), { once: true });
}), 10000, '连接 renderer');

const expression = `(async () => {
  const startedAt = Date.now();
  while (document.readyState !== 'complete' && Date.now() - startedAt < 12000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (document.readyState !== 'complete') {
    return { ok: false, ready: document.readyState, title: document.title, url: location.href, error: 'renderer 在 12 秒内未完成加载' };
  }
  if (!window.smartclass || typeof window.smartclass.bootstrap !== 'function') {
    return { ok: false, error: 'window.smartclass.bootstrap 不存在' };
  }
  try {
    const data = await window.smartclass.bootstrap();
    return {
      ok: Boolean(data && typeof data === 'object'),
      ready: document.readyState,
      title: document.title,
      url: location.href,
      error: data ? '' : 'app:bootstrap 返回空值',
    };
  } catch (error) {
    return { ok: false, error: String(error && error.message || error) };
  }
})()`;
const result = await timeout(new Promise((resolve, reject) => {
  const onMessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id !== 1) return;
    socket.removeEventListener('message', onMessage);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  socket.addEventListener('message', onMessage);
  socket.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: { expression, awaitPromise: true, returnByValue: true },
  }));
}), 20000, '执行 app:bootstrap');
socket.close();

const evaluation = result?.result?.value;
if (result?.exceptionDetails || !evaluation) {
  throw new Error(`无法读取 bootstrap 结果：${result?.exceptionDetails?.text || '空响应'}`);
}
const report = {
  ok: evaluation.ok === true && evaluation.ready === 'complete' && !evaluation.error,
  bootstrapOk: evaluation.ok === true,
  readyState: evaluation.ready,
  title: evaluation.title,
  url: evaluation.url,
  error: evaluation.error || '',
};
// Windows PowerShell 5 的原生 stdout 默认不是 UTF-8；工具间仅传 ASCII 转义 JSON。
const json = JSON.stringify(report, null, 2).replace(/[\u007f-\uffff]/g, (character) =>
  `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
);
console.log(json);
if (!report.ok) process.exit(1);
