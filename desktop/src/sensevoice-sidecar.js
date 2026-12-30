'use strict';

const os = require('node:os');
const path = require('node:path');
const { fork, spawn } = require('node:child_process');

function unpackedPath(target) {
  return String(target || '').replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function setChildPriority(pid) {
  const childPid = Number(pid);
  if (!Number.isInteger(childPid)) return;
  if (process.platform === 'win32') {
    try {
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `try { (Get-Process -Id ${childPid}).PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal } catch {}`,
      ], { windowsHide: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
    } catch {
      // Process priority is best-effort; each engine enforces its own thread limit.
    }
    return;
  }
  try {
    os.setPriority(childPid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // macOS/Linux priority is best-effort; workers also lower their own priority.
  }
}

class SenseVoiceSidecar {
  constructor({ modelPath, tokensPath, vadPath, numThreads = 1, setPriority = setChildPriority } = {}) {
    this.options = { modelPath, tokensPath, vadPath, numThreads: Math.max(1, Math.min(2, Number(numThreads) || 1)) };
    this.setPriority = setPriority;
  }

  transcribe(inputPath, { signal = null, onProgress = null } = {}) {
    const workerPath = unpackedPath(this.workerPath || path.join(__dirname, 'sensevoice-worker.js'));
    return new Promise((resolve, reject) => {
      const child = fork(workerPath, [JSON.stringify(this.options)], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      this.setPriority(child.pid);
      let settled = false;
      let stderr = '';
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        const timer = setTimeout(() => {
          if (error) reject(error);
          else resolve(result);
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve(result);
        });
        try { child.kill(); } catch { /* ignore */ }
      };
      const onAbort = () => finish(new Error('已取消本地语音识别。'));
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000); });
      child.on('message', (message) => {
        if (message?.type === 'progress') onProgress?.(message);
        else if (message?.type === 'result') finish(null, message.result);
        else if (message?.type === 'error') {
          const error = new Error(message.error || stderr || '本地语音识别失败。');
          if (message.stack) error.stack = message.stack;
          finish(error);
        }
      });
      child.once('error', (error) => finish(new Error(`无法启动本地语音识别：${error.message}`)));
      child.once('exit', (code) => {
        if (!settled) finish(new Error(`本地语音识别进程提前退出（${code}）：${stderr.trim().split(/\r?\n/).slice(-6).join(' | ') || '未知错误'}`));
      });
      child.send({ type: 'transcribe', inputPath });
    });
  }
}

module.exports = { SenseVoiceSidecar, setChildPriority, unpackedPath };
