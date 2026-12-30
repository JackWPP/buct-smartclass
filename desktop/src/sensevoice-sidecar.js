'use strict';

const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');

function unpackedPath(target) {
  return String(target || '').replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function setChildPriority(pid) {
  const childPid = Number(pid);
  if (!Number.isInteger(childPid) || childPid <= 0) return;
  try {
    os.setPriority(childPid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // Process priority is best-effort; each engine enforces its own thread limit.
  }
}

function cancelledError() {
  const error = new Error('已取消本地语音识别。');
  error.code = 'AI_CANCELLED';
  return error;
}

function defaultSenseVoiceThreads(cpuCount = os.cpus().length) {
  const count = Math.max(1, Number(cpuCount) || 1);
  return Math.max(1, Math.min(4, count >= 4 ? Math.max(2, Math.floor(count / 2)) : count));
}

function resolveSenseVoiceThreads(numThreads, cpuCount = os.cpus().length) {
  const requested = Number(numThreads);
  if (Number.isFinite(requested) && requested > 0) {
    return Math.max(1, Math.min(8, Math.trunc(requested)));
  }
  return defaultSenseVoiceThreads(cpuCount);
}

class SenseVoiceSidecar {
  constructor({ modelPath, tokensPath, vadPath, numThreads = null, setPriority = setChildPriority } = {}) {
    this.options = { modelPath, tokensPath, vadPath, numThreads: resolveSenseVoiceThreads(numThreads) };
    this.setPriority = setPriority;
  }

  transcribe(inputPath, { signal = null, onProgress = null } = {}) {
    if (signal?.aborted) return Promise.reject(cancelledError());
    const workerPath = unpackedPath(this.workerPath || path.join(__dirname, 'sensevoice-worker.js'));
    return new Promise((resolve, reject) => {
      const child = fork(workerPath, [JSON.stringify(this.options)], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      this.setPriority(child.pid);
      let settled = false;
      let exited = false;
      let stderr = '';
      child.once('exit', () => { exited = true; });
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        const settle = () => {
          if (error) reject(error);
          else resolve(result);
        };
        if (exited) {
          settle();
          return;
        }
        let exitHandled = false;
        const done = () => {
          if (exitHandled) return;
          exitHandled = true;
          clearTimeout(timer);
          settle();
        };
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
          done();
        }, 2000);
        child.once('exit', done);
        try { child.kill(); } catch { /* ignore */ }
      };
      const onAbort = () => finish(cancelledError());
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

module.exports = { SenseVoiceSidecar, setChildPriority, unpackedPath, defaultSenseVoiceThreads, resolveSenseVoiceThreads };
