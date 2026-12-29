'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const tar = require('tar-stream');
const unbzip2 = require('unbzip2-stream');

const SENSEVOICE_ARCHIVE = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2',
  sha256: '7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63',
  bytes: 165783878,
};
const SILERO_VAD = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
  sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
  bytes: 643854,
};

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath).on('data', (chunk) => hash.update(chunk)).once('end', () => resolve(hash.digest('hex'))).once('error', reject);
  });
}

class SenseVoiceModelManager {
  constructor({ dataDir, fetchImpl = fetch, onUpdate = null } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.modelDir = path.join(this.dataDir, 'sensevoice-small-int8');
    this.vadDir = path.join(this.dataDir, 'silero-vad');
    this.fetchImpl = fetchImpl;
    this.onUpdate = onUpdate;
    this.state = { status: 'idle', progress: 0, message: '', downloaded: 0, total: 0, error: '' };
    this.controller = null;
  }

  installed() {
    const model = path.join(this.modelDir, 'model.int8.onnx');
    const tokens = path.join(this.modelDir, 'tokens.txt');
    const vad = path.join(this.vadDir, 'silero_vad.onnx');
    const ready = [model, tokens, vad].every((target) => fs.existsSync(target) && fs.statSync(target).size > 0);
    return {
      ready,
      modelDir: this.modelDir,
      vadDir: this.vadDir,
      bytes: ready ? [model, tokens, vad].reduce((sum, target) => sum + fs.statSync(target).size, 0) : 0,
      partial: fs.existsSync(path.join(this.dataDir, 'sensevoice.tar.bz2.part')),
    };
  }

  getStatus() {
    return { ...this.state, ...this.installed(), canCancel: this.state.status === 'downloading' && Boolean(this.controller) };
  }

  _update(patch) {
    this.state = { ...this.state, ...patch };
    this.onUpdate?.(this.getStatus());
  }

  async _download(url, destination, expected, signal) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const partial = `${destination}.part`;
    let offset = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
    if (expected.bytes && offset > expected.bytes) {
      fs.rmSync(partial, { force: true });
      offset = 0;
    }
    const response = await this.fetchImpl(url, {
      headers: offset ? { Range: `bytes=${offset}-` } : {},
      signal,
    });
    if (response.status === 416) {
      fs.rmSync(partial, { force: true });
      offset = 0;
      throw new Error('模型下载断点已失效，请重试。');
    }
    if (!response.ok || !response.body) throw new Error(`模型下载失败（HTTP ${response.status}）。`);
    if (offset && response.status !== 206) {
      fs.rmSync(partial, { force: true });
      offset = 0;
    }
    const total = Number(response.headers.get('content-length')) + offset || expected.bytes || 0;
    this._update({ downloaded: offset, total, progress: total ? offset / total : 0 });
    const reader = response.body.getReader();
    const handle = fs.createWriteStream(partial, { flags: offset ? 'a' : 'w', mode: 0o600 });
    let lastEvent = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!handle.write(Buffer.from(value))) await new Promise((resolve) => handle.once('drain', resolve));
        offset += value.byteLength;
        if (Date.now() - lastEvent > 250) {
          lastEvent = Date.now();
          this._update({ downloaded: offset, total, progress: total ? Math.min(0.99, offset / total) : 0 });
        }
      }
    } finally {
      handle.end();
      await new Promise((resolve) => handle.once('close', resolve));
    }
    if (expected.bytes && offset !== expected.bytes) throw new Error(`模型文件大小不一致（${offset}/${expected.bytes}），已保留断点。`);
    const digest = await sha256File(partial);
    if (digest !== expected.sha256) {
      fs.rmSync(partial, { force: true });
      throw new Error('模型 SHA-256 校验失败，已删除损坏的下载文件。');
    }
    fs.renameSync(partial, destination);
    return { path: destination, bytes: offset };
  }

  async _extract(archive) {
    const extract = tar.extract();
    const wanted = new Map([
      ['model.int8.onnx', path.join(this.modelDir, 'model.int8.onnx')],
      ['tokens.txt', path.join(this.modelDir, 'tokens.txt')],
    ]);
    const found = new Set();
    extract.on('entry', (header, stream, next) => {
      const name = path.basename(header.name);
      if (!wanted.has(name)) {
        stream.resume();
        stream.once('end', next);
        return;
      }
      const target = wanted.get(name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const output = fs.createWriteStream(target, { mode: 0o600 });
      stream.pipe(output);
      stream.once('error', next);
      output.once('error', next);
      output.once('finish', () => {
        found.add(name);
        next();
      });
    });
    await pipeline(fs.createReadStream(archive), unbzip2(), extract);
    for (const name of wanted.keys()) {
      if (!found.has(name)) throw new Error(`模型归档中缺少 ${name}。`);
    }
  }

  async download() {
    if (this.installed().ready) {
      this._update({ status: 'complete', progress: 1, message: '本地 SenseVoice 模型已就绪。', error: '' });
      return this.getStatus();
    }
    if (this.controller) return this.getStatus();
    this.controller = new AbortController();
    const { signal } = this.controller;
    this._update({ status: 'downloading', progress: 0, downloaded: 0, total: SENSEVOICE_ARCHIVE.bytes + SILERO_VAD.bytes, message: '正在下载本地模型…', error: '' });
    try {
      const archive = path.join(this.dataDir, 'sensevoice.tar.bz2');
      if (!fs.existsSync(archive)) {
        this._update({ message: '正在下载 SenseVoice Small int8（约 158 MiB）…' });
        await this._download(SENSEVOICE_ARCHIVE.url, archive, SENSEVOICE_ARCHIVE, signal);
      }
      this._update({ message: '正在安全解压识别模型…', progress: 0.96 });
      await this._extract(archive);
      const vad = path.join(this.vadDir, 'silero_vad.onnx');
      if (!fs.existsSync(vad)) {
        this._update({ message: '正在下载 Silero VAD…' });
        await this._download(SILERO_VAD.url, vad, SILERO_VAD, signal);
      }
      fs.rmSync(archive, { force: true });
      if (!this.installed().ready) throw new Error('模型安装后检查未通过。');
      this._update({ status: 'complete', progress: 1, downloaded: SENSEVOICE_ARCHIVE.bytes + SILERO_VAD.bytes, total: SENSEVOICE_ARCHIVE.bytes + SILERO_VAD.bytes, message: '本地 SenseVoice 模型已就绪。', error: '' });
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

  cancel() {
    if (!this.controller) return false;
    this.controller.abort();
    return true;
  }
}

module.exports = { SenseVoiceModelManager, SENSEVOICE_ARCHIVE, SILERO_VAD, sha256File };
