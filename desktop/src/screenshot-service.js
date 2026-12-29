'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

function safeId(value) {
  return String(value || 'lecture').replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 80) || 'lecture';
}

function isLoopbackHttp(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname);
  } catch {
    return false;
  }
}

class ScreenshotService {
  constructor({
    dataDir,
    ffmpegPath,
    spawnImpl = spawn,
    timeoutMs = 45000,
    queue = null,
  }) {
    if (!dataDir) throw new Error('截图服务缺少数据目录。');
    if (!ffmpegPath) throw new Error('截图服务缺少 FFmpeg 路径。');
    this.root = path.join(path.resolve(dataDir), 'screenshots');
    this.ffmpegPath = ffmpegPath;
    this.spawnImpl = spawnImpl;
    this.timeoutMs = timeoutMs;
    this.queue = queue;
  }

  async init() {
    await fsp.mkdir(this.root, { recursive: true });
  }

  buildArgs({ input, timeMs, outputPath }) {
    const seconds = Math.max(0, Number(timeMs) || 0) / 1000;
    return [
      '-hide_banner',
      '-threads', '1',
      '-filter_threads', '1',
      '-loglevel', 'error',
      '-nostdin',
      '-y',
      '-ss', Math.max(0, seconds - 2).toFixed(3),
      '-accurate_seek',
      '-i', input,
      '-ss', Math.min(2, seconds).toFixed(3),
      '-map', '0:v:0',
      '-frames:v', '1',
      '-c:v', 'png',
      '-compression_level', '4',
      outputPath,
    ];
  }

  validateInput(input) {
    const value = String(input || '');
    if (/^https?:\/\//i.test(value)) {
      if (!isLoopbackHttp(value)) throw new Error('截图只允许读取已接入媒体的本机地址。');
      return value;
    }
    if (value.startsWith('file://')) {
      throw new Error('截图输入不接受远程文件 URL。');
    }
    const resolved = path.resolve(value);
    if (!fs.existsSync(resolved)) throw new Error('当前播放内容还没有可供截图的本地媒体。');
    return resolved;
  }

  capture(options = {}) {
    if (!this.queue) return this._capture(options);
    return this.queue.run(() => this._capture(options), {
      signal: options.signal || null,
      cancelMessage: '已取消截图。',
    });
  }

  async _capture({
    lectureId,
    assetKey = 'default',
    trackId = null,
    view = null,
    positionMs = 0,
    globalPositionMs = null,
    partIndex = null,
    sourceKey = null,
    input,
    signal = null,
  }) {
    if (signal?.aborted) throw new Error('已取消截图。');
    const mediaInput = this.validateInput(input);
    const directory = path.join(this.root, safeId(lectureId));
    await fsp.mkdir(directory, { recursive: true });
    if (signal?.aborted) throw new Error('已取消截图。');
    const timeMs = Math.max(0, Math.round(Number(positionMs) || 0));
    const base = `${String(timeMs).padStart(9, '0')}-${crypto.randomBytes(6).toString('hex')}`;
    const outputPath = path.join(directory, `${base}.png`);
    const args = this.buildArgs({ input: mediaInput, timeMs, outputPath });

    await new Promise((resolve, reject) => {
      let child;
      try {
        child = this.spawnImpl(this.ffmpegPath, args, {
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'pipe'],
        });
      } catch (error) {
        reject(new Error(`无法启动 FFmpeg 截图：${error.message}`));
        return;
      }
      let stderr = '';
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const fail = (message) => {
        try { child.kill(); } catch { /* ignore */ }
        finish(new Error(message));
      };
      const onAbort = () => fail('已取消截图。');
      const timer = setTimeout(() => fail('截图超时，请稍后重试。'), this.timeoutMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
      child.stderr?.on('data', (chunk) => {
        stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000);
      });
      child.once('error', (error) => finish(new Error(`无法启动 FFmpeg 截图：${error.message}`)));
      child.once('close', (code) => {
        if (settled) return;
        if (code !== 0) {
          const detail = stderr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
          finish(new Error(`FFmpeg 截图失败：${detail}`));
          return;
        }
        try {
          const stat = fs.statSync(outputPath);
          if (!stat.isFile() || stat.size <= 0) throw new Error('empty screenshot');
          finish();
        } catch {
          finish(new Error('FFmpeg 没有生成有效的截图文件。'));
        }
      });
    });

    const stat = await fsp.stat(outputPath);
    const resolvedTrackId = String(trackId || assetKey || 'default');
    const overallMs = globalPositionMs == null || !Number.isFinite(Number(globalPositionMs))
      ? timeMs
      : Math.max(0, Math.round(Number(globalPositionMs)));
    const resolvedPartIndex = Number.isInteger(partIndex) && partIndex >= 0 ? partIndex : null;
    const metadata = {
      trackId: resolvedTrackId,
      view: view == null ? null : String(view),
      sourceKey: sourceKey == null ? null : String(sourceKey),
      globalPositionMs: overallMs,
      partIndex: resolvedPartIndex,
      partPositionMs: timeMs,
      seekAccuracy: 'accurate',
    };
    return {
      lectureId: String(lectureId),
      assetKey: String(assetKey || 'default'),
      trackId: resolvedTrackId,
      view: metadata.view,
      positionMs: timeMs,
      globalPositionMs: overallMs,
      partIndex: resolvedPartIndex,
      partPositionMs: timeMs,
      sourceKey: metadata.sourceKey,
      filePath: outputPath,
      size: stat.size,
      format: 'png',
      metadata,
      createdAt: new Date().toISOString(),
    };
  }
}

module.exports = { ScreenshotService, safeId, isLoopbackHttp };
