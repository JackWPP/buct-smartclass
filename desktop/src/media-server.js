'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

function contentTypeFor(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  return 'application/octet-stream';
}

function parseRangeHeader(header, size) {
  const total = Number(size);
  if (!Number.isFinite(total) || total <= 0) return { invalid: true };
  if (!header) return { start: 0, end: total - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(header).trim());
  if (!match) return { invalid: true };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { invalid: true };
  let start;
  let end;
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { invalid: true };
    if (start >= total || end < start) return { invalid: true };
    end = Math.min(end, total - 1);
  }
  return { start, end, partial: true };
}

function baseHeaders(size, extra = {}) {
  return {
    'Accept-Ranges': 'bytes',
    'Content-Type': 'video/mp4',
    'Cache-Control': 'private, no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    ...(size ? { 'Content-Length': String(size) } : {}),
    ...extra,
  };
}

class LocalMediaServer {
  constructor({ getSource, streamHandler = null, directStreamHandler = null, audioStreamHandler = null, mediaEngine = null } = {}) {
    this.getSource = getSource;
    this.streamHandler = streamHandler;
    this.directStreamHandler = directStreamHandler;
    this.audioStreamHandler = audioStreamHandler;
    this.mediaEngine = mediaEngine;
    this.server = null;
    this.port = 0;
    this.localTokens = new Map();
  }

  async start() {
    if (this.server) return this.port;
    this.server = http.createServer((req, res) => {
      this._handle(req, res).catch((error) => {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`media server error: ${error.message}`);
        } else if (!res.writableEnded) {
          res.destroy();
        }
      });
    });
    this.server.keepAliveTimeout = 5000;
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    this.port = this.server.address().port;
    return this.port;
  }

  async stop() {
    const server = this.server;
    this.server = null;
    this.port = 0;
    this.localTokens.clear();
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
  }

  setStreamHandler(handler) {
    this.streamHandler = handler;
  }

  setDirectStreamHandler(handler) {
    this.directStreamHandler = handler;
  }

  setAudioStreamHandler(handler) {
    this.audioStreamHandler = handler;
  }

  setMediaEngine(engine) {
    this.mediaEngine = engine || null;
  }

  urlFor(pathname) {
    if (!this.port) throw new Error('本地媒体服务尚未启动。');
    return `http://127.0.0.1:${this.port}${pathname}`;
  }

  streamUrl(token, partIndex) {
    return this.urlFor(`/stream/${token}/${partIndex}`);
  }

  directStreamUrl(token, partIndex) {
    return this.urlFor(`/stream-direct/${token}/${partIndex}`);
  }

  audioStreamUrl(token, partIndex) {
    return this.urlFor(`/stream-audio/${token}/${partIndex}`);
  }

  registerLocal(newId) {
    if (typeof this.getSource !== 'function') throw new Error('没有配置媒体来源。');
    return this.registerLocalSource(this.getSource(String(newId || '')), String(newId || ''));
  }

  registerLocalSource(source, newId = source && source.newId) {
    if (!source || !source.filePath || !fs.existsSync(source.filePath)) {
      throw new Error('还没有可播放的本地文件，请先下载或缓存这条录播。');
    }
    const token = crypto.randomBytes(24).toString('hex');
    const stat = fs.statSync(source.filePath);
    if (!stat.isFile() || stat.size <= 0) throw new Error('本地媒体文件为空或不可读。');
    this.localTokens.set(token, {
      filePath: source.filePath,
      size: stat.size,
      duration: Number(source.duration) || 0,
      newId: String(newId || source.newId || ''),
    });
    while (this.localTokens.size > 64) {
      const oldest = this.localTokens.keys().next().value;
      this.localTokens.delete(oldest);
    }
    return {
      url: this.urlFor(`/media/${token}`),
      token,
      size: stat.size,
      duration: Number(source.duration) || 0,
    };
  }

  async _handle(req, res) {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, baseHeaders(0));
      res.end();
      return;
    }
    const audioMatch = /^\/stream-audio\/([a-f0-9]{32,64})\/(\d+)$/.exec(parsed.pathname);
    if (audioMatch) {
      const token = audioMatch[1];
      const partIndex = Number(audioMatch[2]);
      if (typeof this.audioStreamHandler === 'function') {
        await this.audioStreamHandler(req, res, token, partIndex, parsed);
        return;
      }
      if (this.mediaEngine && typeof this.mediaEngine.handleAudioStream === 'function') {
        await this.mediaEngine.handleAudioStream(req, res, token, partIndex);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Audio stream not found');
      return;
    }
    const directMatch = /^\/stream-direct\/([a-f0-9]{32,64})\/(\d+)$/.exec(parsed.pathname);
    if (directMatch) {
      const token = directMatch[1];
      const partIndex = Number(directMatch[2]);
      if (typeof this.directStreamHandler === 'function') {
        await this.directStreamHandler(req, res, token, partIndex, parsed);
        return;
      }
      if (this.mediaEngine && typeof this.mediaEngine.handleDirectStream === 'function') {
        await this.mediaEngine.handleDirectStream(req, res, token, partIndex);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Direct stream not found');
      return;
    }
    if (parsed.pathname.startsWith('/stream/') && typeof this.streamHandler === 'function') {
      await this.streamHandler(req, res, parsed);
      return;
    }
    const match = /^\/media\/([a-f0-9]{32,64})$/.exec(parsed.pathname);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const source = this.localTokens.get(match[1]);
    if (!source) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Media token not found');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, OPTIONS' });
      res.end('Method not allowed');
      return;
    }
    let stat;
    try {
      stat = fs.statSync(source.filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Local media is no longer available');
      return;
    }
    const range = parseRangeHeader(req.headers.range, stat.size);
    if (range.invalid) {
      res.writeHead(416, baseHeaders(0, { 'Content-Range': `bytes */${stat.size}` }));
      res.end();
      return;
    }
    const headers = baseHeaders(range.end - range.start + 1, {
      'Content-Type': contentTypeFor(source.filePath),
      ...(range.partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}` } : {}),
    });
    res.writeHead(range.partial ? 206 : 200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(source.filePath, { start: range.start, end: range.end });
    stream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  }
}

module.exports = { LocalMediaServer, parseRangeHeader, contentTypeFor, baseHeaders };
