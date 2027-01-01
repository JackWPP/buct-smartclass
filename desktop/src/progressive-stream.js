'use strict';

const crypto = require('node:crypto');
const { USER_AGENT, NetworkError, openStream } = require('./core');
const { resolveMediaPlan } = require('./media-plan');
const { parseRangeHeader, baseHeaders } = require('./media-server');
const { EventEmitter } = require('node:events');

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

function formatHeaders(extra) {
  return baseHeaders(0, extra);
}

class ProgressivePlaybackService extends EventEmitter {
  constructor({ server, createClient, ttlMs = DEFAULT_TTL_MS, maxSessions = 8 }) {
    super();
    if (!server) throw new Error('ProgressivePlaybackService 需要 LocalMediaServer。');
    if (typeof createClient !== 'function') throw new Error('ProgressivePlaybackService 需要 createClient。');
    this.server = server;
    this.createClient = createClient;
    this.ttlMs = ttlMs;
    this.maxSessions = maxSessions;
    this.sessions = new Map();
    this.server.setStreamHandler((req, res, parsed) => this.handleRequest(req, res, parsed));
  }

  _makePart(entry, index) {
    const track = entry.track;
    const segment = entry.segment;
    return {
      index,
      segmentIndex: segment.index,
      trackName: track.name,
      remoteUrl: track.url,
      size: Number(track.size) || 0,
      duration: Number(segment.duration) || 0,
      width: track.width || null,
      height: track.height || null,
    };
  }

  _publicManifest(session) {
    return {
      streamId: session.token,
      newId: session.newId,
      mode: session.mode,
      title: session.title,
      duration: session.duration,
      expiresAt: session.expiresAt,
      parts: session.parts.map((part) => ({
        index: part.index,
        url: this.server.urlFor(`/stream/${session.token}/${part.index}`),
        duration: part.duration,
        trackName: part.trackName,
        size: part.size,
        width: part.width,
        height: part.height,
      })),
    };
  }

  _cleanupExpired() {
    const now = Date.now();
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token);
    }
  }

  async start({ newId, mode = 'auto' }) {
    if (!newId) throw new Error('缺少录播 NewID。');
    if (!['auto', 'VGA', 'all'].includes(mode)) throw new Error('无效的播放轨道。');
    this._cleanupExpired();
    const client = this.createClient();
    await client.syncClock();
    const resolved = await resolveMediaPlan(client, newId, mode);
    const parts = resolved.ordered.map((entry, index) => this._makePart(entry, index));
    if (!parts.length) throw new Error('这条录播没有可流式播放的分段。');
    const token = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    const session = {
      token,
      newId: String(newId),
      mode,
      title: resolved.title,
      duration: Number(resolved.duration) || parts.reduce((sum, part) => sum + (part.duration || 0), 0),
      createdAt: now,
      expiresAt: now + this.ttlMs,
      parts,
      client,
      refreshPromise: null,
    };
    this.sessions.set(token, session);
    while (this.sessions.size > this.maxSessions) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!oldest) break;
      this.sessions.delete(oldest.token);
    }
    this.emit('session', { streamId: token, newId: session.newId, title: session.title, parts: parts.length });
    return this._publicManifest(session);
  }

  async refresh(streamId) {
    const session = this.sessions.get(String(streamId || ''));
    if (!session) throw new Error('流播放会话已失效，请重新点击播放。');
    if (session.refreshPromise) return session.refreshPromise;
    session.refreshPromise = (async () => {
      const client = this.createClient();
      await client.syncClock();
      const resolved = await resolveMediaPlan(client, session.newId, session.mode);
      session.parts = resolved.ordered.map((entry, index) => this._makePart(entry, index));
      session.title = resolved.title || session.title;
      session.duration = Number(resolved.duration) || session.duration;
      session.client = client;
      session.expiresAt = Date.now() + this.ttlMs;
      return this._publicManifest(session);
    })();
    try {
      return await session.refreshPromise;
    } finally {
      session.refreshPromise = null;
    }
  }

  get(streamId) {
    return this.sessions.get(String(streamId || '')) || null;
  }

  stop() {
    this.sessions.clear();
  }

  _headersForRange(session, range, size) {
    const headers = baseHeaders(range.end - range.start + 1, {
      'Content-Type': 'video/mp4',
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'X-Stream-Session': session.token,
    });
    return headers;
  }

  async _fetchUpstream(session, part, start, end) {
    const headers = {
      'User-Agent': USER_AGENT,
      Referer: `${session.client.baseUrl}/`,
      Accept: '*/*',
    };
    if (start !== null && end !== null) headers.Range = `bytes=${start}-${end}`;
    const { request, response } = await openStream(part.remoteUrl, {
      method: 'GET',
      headers,
      timeout: session.client.timeout || 30000,
      webvpn: session.client.webvpn || null,
      getRoute: session.client.getRoute,
      onRequest: (upstreamRequest) => {
        part.activeRequest = upstreamRequest;
      },
    });
    return { request, response };
  }

  async _serveRequest(req, res, session, part) {
    const size = Number(part.size) || 0;
    if (req.method === 'HEAD') {
      if (size > 0) {
        const range = parseRangeHeader(req.headers.range, size);
        if (range.invalid) {
          res.writeHead(416, formatHeaders({ 'Content-Range': `bytes */${size}` }));
          res.end();
          return;
        }
        res.writeHead(range.partial ? 206 : 200, this._headersForRange(session, range, size));
      } else {
        res.writeHead(200, formatHeaders({ 'Content-Type': 'video/mp4' }));
      }
      res.end();
      return;
    }

    if (size > 0) {
      const range = parseRangeHeader(req.headers.range, size);
      if (range.invalid) {
        res.writeHead(416, formatHeaders({ 'Content-Range': `bytes */${size}` }));
        res.end();
        return;
      }
      let upstream;
      let currentPart = part;
      try {
        upstream = await this._fetchUpstream(session, currentPart, range.start, range.end);
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`upstream fetch failed: ${error.message}`);
        return;
      }
      let { response } = upstream;
      let status = response.statusCode || 0;
      if ([401, 403, 404, 410].includes(status)) {
        response.resume();
        try {
          await this.refresh(session.token);
          currentPart = session.parts[part.index] || part;
          upstream = await this._fetchUpstream(session, currentPart, range.start, range.end);
          response = upstream.response;
          status = response.statusCode || 0;
        } catch {
          // 刷新失败时走统一错误响应
        }
      }
      if (status !== 206 && status !== 200) {
        response.resume();
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`upstream returned HTTP ${status}`);
        return;
      }
      const upstreamRange = String(response.headers['content-range'] || '');
      const upstreamTotal = /^\s*bytes\s+\d+-\d+\/(\d+)\s*$/i.exec(upstreamRange);
      if (upstreamTotal) currentPart.size = Number(upstreamTotal[1]) || currentPart.size;
      const headers = this._headersForRange(session, range, currentPart.size || size);
      res.writeHead(206, headers);
      let skip = status === 200 ? range.start : 0;
      let sent = 0;
      const wanted = range.end - range.start + 1;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (!res.writableEnded) res.end();
      };
      response.on('data', (chunk) => {
        if (finished) return;
        let current = chunk;
        if (skip > 0) {
          if (current.length <= skip) {
            skip -= current.length;
            return;
          }
          current = current.subarray(skip);
          skip = 0;
        }
        const remaining = wanted - sent;
        if (remaining <= 0) return;
        const output = current.length > remaining ? current.subarray(0, remaining) : current;
        sent += output.length;
        if (!res.write(output)) {
          response.pause();
          res.once('drain', () => response.resume());
        }
        if (sent >= wanted) {
          finished = true;
          try { response.destroy(); } catch { /* ignore */ }
          try { upstream.request.destroy(); } catch { /* ignore */ }
          if (!res.writableEnded) res.end();
        }
      });
      response.on('end', finish);
      response.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('upstream stream error');
        } else if (!res.writableEnded) {
          res.destroy();
        }
      });
      req.on('aborted', () => {
        try { response.destroy(); } catch { /* ignore */ }
        try { upstream.request.destroy(); } catch { /* ignore */ }
      });
      res.on('close', () => {
        if (!finished) {
          try { response.destroy(); } catch { /* ignore */ }
          try { upstream.request.destroy(); } catch { /* ignore */ }
        }
      });
      return;
    }

    // 极少数探测不到大小的资源：直接透传上游，不再支持精确 Range。
    const upstream = await this._fetchUpstream(session, part, null, null);
    const status = upstream.response.statusCode || 0;
    if (status !== 200 && status !== 206) {
      upstream.response.resume();
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`upstream returned HTTP ${status}`);
      return;
    }
    res.writeHead(status, formatHeaders({ 'Content-Type': 'video/mp4' }));
    upstream.response.pipe(res);
    res.on('close', () => {
      try { upstream.response.destroy(); } catch { /* ignore */ }
      try { upstream.request.destroy(); } catch { /* ignore */ }
    });
  }

  async handleRequest(req, res, parsed) {
    const match = /^\/stream\/([a-f0-9]{32,64})\/(\d+)$/.exec(parsed.pathname);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream not found');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, OPTIONS' });
      res.end('Method not allowed');
      return;
    }
    const session = this.sessions.get(match[1]);
    const part = session && session.parts[Number(match[2])];
    if (!session || !part) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream session not found or expired');
      return;
    }
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(session.token);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Stream session expired');
      return;
    }
    try {
      await this._serveRequest(req, res, session, part);
    } catch (error) {
      if (!res.headersSent) {
        const status = error instanceof NetworkError ? 502 : 500;
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(error.message || 'stream error');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  }
}

module.exports = { ProgressivePlaybackService, formatHeaders };
