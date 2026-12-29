'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { SenseVoiceModelManager, sha256File } = require('./sensevoice-model-manager');

function mirror(url) {
  return url.replace('https://huggingface.co/', 'https://hf-mirror.com/');
}

const TINYASR_MODEL = {
  url: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz',
  mirrors: [mirror('https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz')],
  bytes: 49852403,
  sha256: '77e634e6b16298862169df056b9f279dc9d4fd13f982eccc4f690c86a35e1bdd',
  archive: { bytes: 37248428, sha256: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59' },
};
const TINYASR_VAD = {
  url: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz',
  mirrors: [mirror('https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz')],
  bytes: 2204103,
  sha256: 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31',
  archive: { bytes: 1936861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' },
};

class TinyAsrModelManager extends SenseVoiceModelManager {
  constructor(options = {}) {
    super(options);
    this.modelDir = path.join(this.dataDir, 'tinyasr-zh');
    this.vadDir = this.modelDir;
    this.completedBytes = 0;
    this.totalBytes = 0;
  }

  _update(patch) {
    const next = { ...patch };
    if (typeof next.downloaded === 'number') {
      next.downloaded += this.completedBytes;
      next.total = this.totalBytes || next.total;
      next.progress = next.total ? Math.min(0.99, next.downloaded / next.total) : next.progress;
    }
    super._update(next);
  }

  installed() {
    const model = path.join(this.modelDir, 'zh.tzf');
    const vad = path.join(this.vadDir, 'silero_vad.onnx');
    const files = [[model, TINYASR_MODEL.bytes], [vad, TINYASR_VAD.bytes]];
    const ready = files.every(([target, bytes]) => fs.existsSync(target) && fs.statSync(target).size === bytes);
    return {
      ready,
      modelDir: this.modelDir,
      vadDir: this.vadDir,
      bytes: ready ? files.reduce((sum, [, bytes]) => sum + bytes, 0) : 0,
      partial: files.some(([target]) => [`${target}.part`, `${target}.gz`, `${target}.gz.part`].some((file) => fs.existsSync(file))),
    };
  }

  async _decompress(archive, destination, expected, signal) {
    const partial = `${destination}.part`;
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > expected.bytes) callback(new Error('模型解压后的文件大小异常。'));
        else callback(null, chunk);
      },
    });
    try {
      await pipeline(fs.createReadStream(archive), zlib.createGunzip(), limit, fs.createWriteStream(partial, { mode: 0o600 }), { signal });
      if (bytes !== expected.bytes || await sha256File(partial) !== expected.sha256) throw new Error('模型解压后的 SHA-256 校验失败。');
      fs.renameSync(partial, destination);
      fs.rmSync(archive, { force: true });
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw error;
    }
  }

  async _install(descriptor, destination, signal) {
    const archive = `${destination}.gz`;
    if (fs.existsSync(archive)) {
      const valid = fs.statSync(archive).size === descriptor.archive.bytes
        && await sha256File(archive) === descriptor.archive.sha256;
      if (!valid) fs.rmSync(archive, { force: true });
    }
    if (!fs.existsSync(archive)) {
      let lastError;
      for (const [index, url] of [descriptor.url, ...descriptor.mirrors].entries()) {
        if (index) this._update({ message: '官方源连接失败，正在尝试模型镜像…' });
        try {
          await this._download(url, archive, descriptor.archive, signal);
          lastError = null;
          break;
        } catch (error) {
          if (signal.aborted || error.name === 'AbortError') throw error;
          lastError = error;
        }
      }
      if (lastError) throw lastError;
    }
    await this._decompress(archive, destination, descriptor, signal);
    this.completedBytes += descriptor.archive.bytes;
  }

  async download() {
    if (this.installed().ready) {
      this._update({ status: 'complete', progress: 1, message: '本地 TinyASR 中文模型已就绪。', error: '' });
      return this.getStatus();
    }
    if (this.controller) return this.getStatus();
    this.controller = new AbortController();
    const { signal } = this.controller;
    const model = path.join(this.modelDir, 'zh.tzf');
    const vad = path.join(this.vadDir, 'silero_vad.onnx');
    this.completedBytes = 0;
    this.totalBytes = TINYASR_MODEL.archive.bytes + TINYASR_VAD.archive.bytes;
    this._update({ status: 'downloading', progress: 0, downloaded: 0, total: this.totalBytes, message: '正在下载 TinyASR 中文模型…', error: '' });
    try {
      if (!fs.existsSync(model)) await this._install(TINYASR_MODEL, model, signal);
      else this.completedBytes += TINYASR_MODEL.archive.bytes;
      this._update({ message: '正在下载 TinyASR 配套的 Silero VAD…' });
      if (!fs.existsSync(vad)) await this._install(TINYASR_VAD, vad, signal);
      else this.completedBytes += TINYASR_VAD.archive.bytes;
      if (!this.installed().ready) throw new Error('模型安装后检查未通过。');
      this._update({ status: 'complete', progress: 1, message: '本地 TinyASR 中文模型已就绪。', error: '' });
      return this.getStatus();
    } catch (error) {
      const cancelled = signal.aborted || error.name === 'AbortError';
      this._update({ status: cancelled ? 'cancelled' : 'error', message: cancelled ? '已取消模型下载，断点已保留。' : error.message, error: cancelled ? '' : error.message });
      throw new Error(cancelled ? '已取消模型下载，断点已保留。' : error.message);
    } finally {
      this.controller = null;
      this.onUpdate?.(this.getStatus());
    }
  }
}

module.exports = { TinyAsrModelManager, TINYASR_MODEL, TINYASR_VAD };
