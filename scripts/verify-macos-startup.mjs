#!/usr/bin/env node
// 对已打包的 macOS .app 执行真实运行时与 GUI 启动验收（不含任何凭据或私有数据）。
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireFromDesktop = createRequire(path.join(repoRoot, 'desktop', 'package.json'));
const desktopPackage = requireFromDesktop('./package.json');
const expectedVersion = String(desktopPackage.version || '');

function option(args, name) {
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === name && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(`${name}=`)) return args[i].slice(name.length + 1);
  }
  return '';
}

function baseEnv(extra = {}) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DYLD_LIBRARY_PATH;
  return { ...env, ...extra };
}

function parseLastJson(text, label) {
  const lines = String(text || '').trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      // ignore non-JSON diagnostic lines
    }
  }
  throw new Error(`${label} 未返回有效 JSON：${String(text || '').slice(0, 400)}`);
}

function runInBundleNode(executablePath, script, scriptArgs, { timeoutMs = 30000, label = 'in-bundle node' } = {}) {
  const result = spawnSync(
    executablePath,
    ['-e', script, ...scriptArgs],
    {
      env: baseEnv({ ELECTRON_RUN_AS_NODE: '1' }),
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.error) {
    throw new Error(`${label} 启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim().slice(-1500);
    throw new Error(`${label} 失败（退出码 ${result.status}，信号 ${result.signal || 'none'}）：${detail}`);
  }
  return parseLastJson(result.stdout, label);
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else if (!port) reject(new Error('无法分配空闲 CDP 端口。'));
        else resolve(port);
      });
    });
  });
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时（${ms}ms）`)), ms);
    }),
  ]);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appendTail(current, chunk, maxChars = 4000) {
  const next = `${current}${chunk.toString('utf8')}`;
  return next.length > maxChars ? next.slice(-maxChars) : next;
}

async function checkSherpaOnnx(executablePath, unpackedRoot) {
  const sherpaNodePath = path.join(unpackedRoot, 'node_modules', 'sherpa-onnx-node');
  const script = `
    const path = require('node:path');
    const sherpa = require(process.argv[1]);
    if (typeof sherpa.OfflineRecognizer !== 'function') {
      throw new Error('sherpa-onnx-node OfflineRecognizer is not a function');
    }
    const pkg = require(path.join(process.argv[1], 'package.json'));
    console.log(JSON.stringify({
      ok: true,
      hasOfflineRecognizer: true,
      packageVersion: String(pkg.version || ''),
    }));
  `;
  return runInBundleNode(executablePath, script, [sherpaNodePath], { label: 'sherpa-onnx-node 检查' });
}

async function checkNodeSqlite(executablePath) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'buct-mac-sqlite-'));
  const dbPath = path.join(tempDir, 'startup-check.sqlite');
  try {
    const script = `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(process.argv[1]);
      try {
        const mode = db.prepare('PRAGMA journal_mode = WAL;').get();
        const journalMode = String(mode && mode.journal_mode || '').toLowerCase();
        if (journalMode !== 'wal') {
          throw new Error('Expected WAL journal_mode, got ' + journalMode);
        }
        db.exec('CREATE TABLE startup_check (id INTEGER PRIMARY KEY, val TEXT);');
        db.prepare('INSERT INTO startup_check (val) VALUES (?)').run('ok');
        const row = db.prepare('SELECT val FROM startup_check WHERE id = 1').get();
        if (!row || row.val !== 'ok') {
          throw new Error('SQLite round-trip assertion failed');
        }
        console.log(JSON.stringify({ ok: true, journalMode, roundTrip: true }));
      } finally {
        db.close();
      }
    `;
    return runInBundleNode(executablePath, script, [dbPath], { label: 'node:sqlite 检查' });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

async function checkTinyAsr(executablePath, unpackedRoot) {
  const runtimeDir = path.join(unpackedRoot, 'vendor', 'tinyasr');
  const workerPath = path.join(unpackedRoot, 'src', 'tinyasr-worker.js');
  const sourceJsonPath = path.join(runtimeDir, 'source.json');
  const singlePath = path.join(runtimeDir, 'tinyasr-relaxed.wasm');
  const threadedPath = path.join(runtimeDir, 'tinyasr-mt-relaxed.wasm');

  const checksums = {};
  if (existsSync(sourceJsonPath)) {
    const provenance = JSON.parse(readFileSync(sourceJsonPath, 'utf8'));
    if (provenance?.wasm?.single) {
      const actualSingle = sha256File(singlePath);
      if (actualSingle !== provenance.wasm.single) {
        throw new Error(`tinyasr-relaxed.wasm SHA-256 不匹配：expected ${provenance.wasm.single}, got ${actualSingle}`);
      }
      checksums.single = actualSingle;
    }
    if (provenance?.wasm?.threaded) {
      const actualThreaded = sha256File(threadedPath);
      if (actualThreaded !== provenance.wasm.threaded) {
        throw new Error(`tinyasr-mt-relaxed.wasm SHA-256 不匹配：expected ${provenance.wasm.threaded}, got ${actualThreaded}`);
      }
      checksums.threaded = actualThreaded;
    }
  }

  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const { createUpstreamRuntime, readVerifiedWasm } = require(process.argv[1]);
    const runtimeDir = process.argv[2];
    const sourceJsonPath = path.join(runtimeDir, 'source.json');
    const singlePath = path.join(runtimeDir, 'tinyasr-relaxed.wasm');
    const threadedPath = path.join(runtimeDir, 'tinyasr-mt-relaxed.wasm');
    let single;
    let threaded;
    if (fs.existsSync(sourceJsonPath)) {
      const provenance = JSON.parse(fs.readFileSync(sourceJsonPath, 'utf8'));
      single = readVerifiedWasm(singlePath, provenance.wasm.single);
      threaded = readVerifiedWasm(threadedPath, provenance.wasm.threaded);
    } else {
      single = fs.readFileSync(singlePath);
      threaded = fs.readFileSync(threadedPath);
    }
    const threadedValid = WebAssembly.validate(threaded);
    if (!threadedValid) {
      throw new Error('tinyasr-mt-relaxed.wasm failed WebAssembly.validate');
    }
    const sources = {
      threads: fs.readFileSync(path.join(runtimeDir, 'threads.js'), 'utf8'),
      recognition: fs.readFileSync(path.join(runtimeDir, 'worker.js'), 'utf8'),
      helper: fs.readFileSync(path.join(runtimeDir, 'helper.js'), 'utf8'),
    };
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        console.error('TinyASR runtime init timeout');
        process.exit(1);
      }
    }, 20000);
    const runtime = createUpstreamRuntime(sources, () => {});
    runtime.onReady = (message) => {
      if (settled) return;
      if (message && message.type === 'ready') {
        settled = true;
        clearTimeout(timer);
        console.log(JSON.stringify({ ok: true, threads: message.threads, threadedValid }));
        process.exit(0);
      }
      if (message && message.type === 'error') {
        settled = true;
        clearTimeout(timer);
        console.error(message.text || 'TinyASR init error');
        process.exit(1);
      }
    };
    // Initialize single-threaded WASM so helper threads do not block process exit.
    runtime.postMessage({
      type: 'init',
      wasm: single,
      vad: Buffer.alloc(0),
      para: null,
      mt: threaded,
      threads: 1,
      helper: sources.helper,
    });
  `;
  const initResult = runInBundleNode(executablePath, script, [workerPath, runtimeDir], {
    timeoutMs: 30000,
    label: 'tinyasr-worker.js 检查',
  });
  return { ...initResult, sourceJsonVerified: Object.keys(checksums).length > 0, checksums };
}

async function terminateChild(child, exitPromise) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return { exitCode: child.exitCode, signal: child.signalCode, forcedKill: false };
  }
  let forcedKill = false;
  try {
    child.kill('SIGTERM');
  } catch {
    // ignore if already exited
  }
  const exitedGracefully = await Promise.race([
    exitPromise.then(() => true),
    sleep(8000).then(() => false),
  ]);
  if (!exitedGracefully && child.exitCode === null && child.signalCode === null) {
    forcedKill = true;
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore if already exited
    }
    await Promise.race([exitPromise, sleep(3000)]);
  }
  return { exitCode: child.exitCode, signal: child.signalCode, forcedKill };
}

async function checkGuiStartup(executablePath) {
  const port = await getFreePort();
  const tempDataDir = mkdtempSync(path.join(os.tmpdir(), 'buct-mac-startup-'));
  let stdoutTail = '';
  let stderrTail = '';
  let stderr = '';
  const child = spawn(
    executablePath,
    [
      '--data-dir',
      tempDataDir,
      '--use-mock-keychain',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
    ],
    {
      env: baseEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout?.on('data', (chunk) => { stdoutTail = appendTail(stdoutTail, chunk); });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    stderrTail = appendTail(stderrTail, chunk);
  });
  const stderrClosed = new Promise((resolve) => child.stderr.once('close', resolve));

  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });

  let socket = null;
  let exitInfo = null;
  try {
    const deadline = Date.now() + 25000;
    let target = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`应用在打开 CDP 页面前提前退出（code=${child.exitCode}, signal=${child.signalCode}）：${stderrTail.trim() || stdoutTail.trim()}`);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
          signal: AbortSignal.timeout(2000),
        });
        if (response.ok) {
          const targets = await response.json();
          if (Array.isArray(targets)) {
            target = targets.find((entry) => entry.type === 'page' && String(entry.url || '').includes('/renderer/course-library/index.html'))
              || targets.find((entry) => entry.type === 'page' && String(entry.url || '').includes('/renderer/index.html'))
              || targets.find((entry) => entry.type === 'page' && String(entry.url || '').startsWith('file:'));
            if (target?.webSocketDebuggerUrl) break;
          }
        }
      } catch {
        // retry until deadline
      }
      await sleep(250);
    }
    if (!target?.webSocketDebuggerUrl) {
      throw new Error(`25 秒内未发现应用渲染页 CDP 目标（port=${port}）：${stderrTail.trim() || stdoutTail.trim()}`);
    }

    socket = new WebSocket(target.webSocketDebuggerUrl);
    await withTimeout(new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败。')), { once: true });
    }), 10000, '连接 CDP WebSocket');

    const expression = `(async () => {
      const startedAt = Date.now();
      while (Date.now() - startedAt < 15000) {
        const appNode = document.querySelector('#app');
        if (
          document.readyState === 'complete' &&
          window.smartclass &&
          typeof window.smartclass.bootstrap === 'function' &&
          appNode &&
          appNode.innerHTML.trim().length > 0
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const appNode = document.querySelector('#app');
      if (document.readyState !== 'complete') {
        return { ok: false, readyState: document.readyState, error: 'renderer readyState is not complete' };
      }
      if (!window.smartclass || typeof window.smartclass.bootstrap !== 'function') {
        return { ok: false, readyState: document.readyState, error: 'window.smartclass.bootstrap missing' };
      }
      const data = await window.smartclass.bootstrap();
      return {
        ok: Boolean(data && typeof data === 'object'),
        readyState: document.readyState,
        title: document.title || '',
        hasAppContent: Boolean(appNode && appNode.innerHTML.trim().length > 0),
        appTextLength: appNode ? (appNode.textContent || '').trim().length : 0,
        platform: data ? data.platform : null,
        version: data ? data.version : null,
        startupError: data ? (data.startupError || null) : 'bootstrap returned empty',
      };
    })()`;

    const cdpResult = await withTimeout(new Promise((resolve, reject) => {
      const onMessage = (event) => {
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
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
    }), 25000, '执行 renderer bootstrap 检查');

    const evaluation = cdpResult?.result?.value;
    if (cdpResult?.exceptionDetails || !evaluation) {
      throw new Error(`CDP evaluate 失败：${cdpResult?.exceptionDetails?.text || '空响应'}`);
    }
    if (!evaluation.ok) {
      throw new Error(`bootstrap 失败：${evaluation.error || 'unknown error'}`);
    }
    if (!evaluation.hasAppContent) {
      throw new Error('#app 容器为空，课程库 UI 未完成挂载。');
    }
    if (evaluation.platform !== 'darwin') {
      throw new Error(`bootstrap platform 应为 darwin，实际为 ${evaluation.platform}。`);
    }
    if (evaluation.version !== expectedVersion) {
      throw new Error(`bootstrap version (${evaluation.version}) 与 desktop/package.json (${expectedVersion}) 不一致。`);
    }
    if (evaluation.startupError) {
      throw new Error(`应用启动存在 startupError：${evaluation.startupError}`);
    }

    socket.close();
    socket = null;
    exitInfo = await terminateChild(child, exitPromise);
    await withTimeout(stderrClosed, 3000, '读取应用 stderr');
    const deprecatedSafeStorage = /isEncryptionAvailable.*deprecated|encryptString.*deprecated|decryptString.*deprecated/i;
    if (deprecatedSafeStorage.test(stderrTail) || deprecatedSafeStorage.test(stderr)) {
      throw new Error('应用启动时调用了已弃用的 Electron safeStorage API。');
    }

    return {
      ok: true,
      readyState: evaluation.readyState,
      title: evaluation.title,
      hasAppContent: evaluation.hasAppContent,
      appTextLength: evaluation.appTextLength,
      platform: evaluation.platform,
      version: evaluation.version,
      startupError: evaluation.startupError,
      exitCode: exitInfo.exitCode,
      signal: exitInfo.signal,
      forcedKill: exitInfo.forcedKill,
    };
  } finally {
    if (socket) {
      try { socket.close(); } catch { /* ignore */ }
    }
    if (!exitInfo) {
      await terminateChild(child, exitPromise);
    }
    rmSync(tempDataDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const appPath = option(args, '--app');
  const receiptPath = option(args, '--receipt');
  if (!appPath) {
    throw new Error('用法：node scripts/verify-macos-startup.mjs --app <BUCT SmartClass.app> [--receipt <path.json>]');
  }

  const appRoot = path.resolve(appPath);
  const executablePath = path.join(appRoot, 'Contents', 'MacOS', 'BUCT SmartClass');
  const unpackedRoot = path.join(appRoot, 'Contents', 'Resources', 'app.asar.unpacked');
  if (!existsSync(executablePath) || !statSync(executablePath).isFile()) {
    throw new Error(`macOS 可执行文件不存在：${executablePath}`);
  }
  if (!existsSync(unpackedRoot) || !statSync(unpackedRoot).isDirectory()) {
    throw new Error(`macOS app.asar.unpacked 目录不存在：${unpackedRoot}`);
  }

  const checks = {};
  const errors = [];
  const tasks = [
    ['sherpaOnnx', () => checkSherpaOnnx(executablePath, unpackedRoot)],
    ['nodeSqlite', () => checkNodeSqlite(executablePath)],
    ['tinyAsr', () => checkTinyAsr(executablePath, unpackedRoot)],
    ['guiStartup', () => checkGuiStartup(executablePath)],
  ];
  for (const [name, runCheck] of tasks) {
    try {
      checks[name] = await runCheck();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      checks[name] = { ok: false, error: message };
      errors.push(`${name}: ${message}`);
    }
  }

  const report = {
    app: appRoot,
    version: expectedVersion,
    checks,
    ok: errors.length === 0,
  };
  const json = JSON.stringify(report, null, 2);
  if (receiptPath) {
    const resolvedReceipt = path.resolve(receiptPath);
    mkdirSync(path.dirname(resolvedReceipt), { recursive: true });
    writeFileSync(resolvedReceipt, `${json}\n`, 'utf8');
  }
  console.log(json);
  if (!report.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
