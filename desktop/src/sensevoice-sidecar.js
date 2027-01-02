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

const DEFAULT_STALL_TIMEOUT_MS = 5 * 60 * 1000;

class SenseVoiceSidecar {
  constructor({
    modelPath,
    tokensPath,
    vadPath,
    numThreads = null,
    setPriority = setChildPriority,
    forkImpl = fork,
    stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS,
  } = {}) {
    this.options = { modelPath, tokensPath, vadPath, numThreads: resolveSenseVoiceThreads(numThreads) };
    this.setPriority = setPriority;
    this.forkImpl = forkImpl;
    this.stallTimeoutMs = Number.isFinite(Number(stallTimeoutMs)) && Number(stallTimeoutMs) > 0
      ? Number(stallTimeoutMs)
      : DEFAULT_STALL_TIMEOUT_MS;
  }

  transcribe(inputPath, {
    signal = null,
    onProgress = null,
    checkpointPath = null,
    stallTimeoutMs = this.stallTimeoutMs,
    workerPath: overrideWorkerPath = null,
    workerOptions = null,
  } = {}) {
    if (signal?.aborted) return Promise.reject(cancelledError());
    const workerPath = unpackedPath(overrideWorkerPath || this.workerPath || path.join(__dirname, 'sensevoice-worker.js'));
    const effectiveOptions = workerOptions || this.options;
    const effectiveStallMs = Number.isFinite(Number(stallTimeoutMs)) && Number(stallTimeoutMs) > 0
      ? Number(stallTimeoutMs)
      : 0;
    return new Promise((resolve, reject) => {
      const child = this.forkImpl(workerPath, [JSON.stringify(effectiveOptions)], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      this.setPriority(child.pid);
      let settled = false;
      let exited = false;
      let stderr = '';
      let stallTimer = null;
      const clearStallTimer = () => {
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
      };
      const resetStallTimer = () => {
        if (!(effectiveStallMs > 0) || settled) return;
        clearStallTimer();
        stallTimer = setTimeout(() => {
          const error = new Error('本地语音识别长时间无进展，已中止。');
          error.code = 'ASR_STALL_TIMEOUT';
          finish(error);
        }, effectiveStallMs);
        if (typeof stallTimer.unref === 'function') stallTimer.unref();
      };
      child.once('exit', () => { exited = true; });
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearStallTimer();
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
        if (typeof timer.unref === 'function') timer.unref();
        child.once('exit', done);
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
      };
      const onAbort = () => finish(cancelledError());
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      resetStallTimer();
      child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000); });
      child.on('message', (message) => {
        if (message?.type === 'progress') {
          resetStallTimer();
          onProgress?.(message);
        } else if (message?.type === 'heartbeat') {
          resetStallTimer();
        } else if (message?.type === 'result') {
          finish(null, message.result);
        } else if (message?.type === 'error') {
          const error = new Error(message.error || stderr || '本地语音识别失败。');
          if (message.stack) error.stack = message.stack;
          finish(error);
        }
      });
      child.once('error', (error) => finish(new Error(`无法启动本地语音识别：${error.message}`)));
      child.once('exit', (code) => {
        if (!settled) finish(new Error(`本地语音识别进程提前退出（${code}）：${stderr.trim().split(/\r?\n/).slice(-6).join(' | ') || '未知错误'}`));
      });
      child.send({
        type: 'transcribe',
        inputPath,
        ...(checkpointPath ? { checkpointPath } : {}),
      });
    });
  }
}

module.exports = {
  SenseVoiceSidecar,
  setChildPriority,
  unpackedPath,
  defaultSenseVoiceThreads,
  resolveSenseVoiceThreads,
  DEFAULT_STALL_TIMEOUT_MS,
};
