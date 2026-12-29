'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const ASSET_KEY_RE = /^[a-zA-Z0-9_-]{8,96}$/;

function chunkGeometry(size, chunkSize, chunkIndex) {
  const total = Number(size);
  const width = Number(chunkSize);
  if (!Number.isFinite(total) || total <= 0) throw new Error('媒体分段大小无效。');
  if (!Number.isFinite(width) || width <= 0) throw new Error('分块大小无效。');
  const chunkCount = Math.ceil(total / width);
  const index = Number(chunkIndex);
  if (!Number.isInteger(index) || index < 0 || index >= chunkCount) {
    throw new Error(`分块序号越界：${chunkIndex}/${chunkCount}`);
  }
  const start = index * width;
  const end = Math.min(total, start + width) - 1;
  return {
    index,
    chunkCount,
    start,
    end,
    bytes: end - start + 1,
  };
}

class MediaChunkStore extends EventEmitter {
  constructor({ root, repository, chunkSize = 2 * 1024 * 1024 }) {
    super();
    if (!root) throw new Error('MediaChunkStore 缺少缓存目录。');
    this.root = path.resolve(root);
    this.repository = repository;
    this.chunkSize = Math.max(64 * 1024, Number(chunkSize) || 2 * 1024 * 1024);
  }

  async init() {
    await fsp.mkdir(this.root, { recursive: true });
  }

  validateKey(assetKey) {
    const key = String(assetKey || '');
    if (!ASSET_KEY_RE.test(key)) throw new Error('媒体资源标识无效。');
    return key;
  }

  assetDir(assetKey) {
    const key = this.validateKey(assetKey);
    const target = path.resolve(this.root, key);
    const rel = path.relative(this.root, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('媒体缓存路径越界。');
    return target;
  }

  chunkPath(assetKey, partIndex, chunkIndex) {
    const part = Number(partIndex);
    const chunk = Number(chunkIndex);
    if (!Number.isInteger(part) || part < 0) throw new Error('媒体分段序号无效。');
    if (!Number.isInteger(chunk) || chunk < 0) throw new Error('媒体分块序号无效。');
    return path.join(this.assetDir(assetKey), `p${part}`, `c${chunk}.bin`);
  }

  async statChunk(assetKey, partIndex, chunkIndex) {
    try {
      const stat = await fsp.stat(this.chunkPath(assetKey, partIndex, chunkIndex));
      return stat.isFile() ? stat : null;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async hasChunk(assetKey, partIndex, chunkIndex, expectedBytes = null) {
    const stat = await this.statChunk(assetKey, partIndex, chunkIndex);
    if (!stat || stat.size <= 0) return false;
    if (expectedBytes != null && stat.size !== Number(expectedBytes)) return false;
    return true;
  }

  async readChunk(assetKey, partIndex, chunkIndex) {
    try {
      return await fsp.readFile(this.chunkPath(assetKey, partIndex, chunkIndex));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async writeChunk({ assetKey, partIndex, chunkIndex, buffer }) {
    const target = this.chunkPath(assetKey, partIndex, chunkIndex);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    let handle = null;
    try {
      handle = await fsp.open(tmp, 'wx', 0o600);
      await handle.writeFile(buffer);
      // Commit chunk files durably before storing their completion marker.
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(tmp, target);
    } catch (error) {
      if (handle) {
        try { await handle.close(); } catch { /* ignore */ }
      }
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
    const record = {
      assetKey,
      partIndex: Number(partIndex),
      chunkIndex: Number(chunkIndex),
      bytes: buffer.length,
      sha256,
    };
    if (this.repository && typeof this.repository.markChunkComplete === 'function') {
      await this.repository.markChunkComplete(record);
    }
    this.emit('chunk', record);
    this.emit(`chunk:${assetKey}:${partIndex}:${chunkIndex}`, record);
    return record;
  }

  async removeAsset(assetKey) {
    const dir = this.assetDir(assetKey);
    await fsp.rm(dir, { recursive: true, force: true });
    this.emit('removed', { assetKey });
  }

  async assetBytes(assetKey) {
    const dir = this.assetDir(assetKey);
    const walk = async (current) => {
      let entries;
      try {
        entries = await fsp.readdir(current, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return 0;
        throw error;
      }
      let total = 0;
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) total += await walk(full);
        else if (entry.isFile()) {
          try {
            total += (await fsp.stat(full)).size;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
      }
      return total;
    };
    return walk(dir);
  }
}

module.exports = { MediaChunkStore, chunkGeometry, ASSET_KEY_RE };
