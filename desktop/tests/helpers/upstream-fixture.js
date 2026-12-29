'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

function createTestPayload(size = 2 * 1024 * 1024, seed = 'buct-smartclass-fixture') {
  // Deterministic bytes make range assertions reproducible without shipping a large binary fixture.
  const blocks = [];
  let written = 0;
  let counter = 0;
  while (written < size) {
    const block = crypto.createHash('sha256').update(`${seed}:${counter}`).digest();
    blocks.push(block);
    written += block.length;
    counter += 1;
  }
  return Buffer.concat(blocks).subarray(0, size);
}

function parseSingleRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(header).trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1, partial: true };
  }
  const start = Number(match[1]);
  let end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || end < start) return null;
  end = Math.min(end, size - 1);
  return { start, end, partial: true };
}

function sleep(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/**
 * A deterministic stand-in for the campus media origin.
 *
 * Paths:
 *   /range      normal RFC 7233 range support
 *   /no-range   ignores Range and always returns 200
 *   /drop       sends only `after` bytes once, then destroys the connection
 *   /expire     returns 403 while `fixture.expired` is true
 *   /slow       range support with `delay` ms between chunks
 */
async function createUpstreamFixture(options = {}) {
  const payload = options.payload || createTestPayload(options.size);
  const fixture = {
    payload,
    expired: Boolean(options.expired),
    requests: [],
    bytesSent: 0,
    completedResponses: 0,
    abortedResponses: 0,
    droppedPaths: new Set(),
    resetStats() {
      this.requests = [];
      this.bytesSent = 0;
      this.completedResponses = 0;
      this.abortedResponses = 0;
      this.droppedPaths.clear();
    },
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathName = url.pathname.replace(/\/+$/, '') || '/';
    const kind = pathName.split('/')[1] || 'range';
    const size = payload.length;
    const range = parseSingleRange(req.headers.range, size);
    const noRange = kind === 'no-range';
    const effectiveRange = noRange || !range ? { start: 0, end: size - 1, partial: false } : range;
    const status = fixture.expired && kind === 'expire'
      ? 403
      : (!noRange && range?.partial ? 206 : 200);

    fixture.requests.push({
      method: req.method,
      path: pathName,
      range: req.headers.range || null,
      status,
      at: Date.now(),
    });

    if (status === 403) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('signed url expired');
      return;
    }
    if (!range && !noRange) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }

    const start = effectiveRange.start;
    const end = effectiveRange.end;
    const length = end - start + 1;
    const headers = {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': noRange ? 'none' : 'bytes',
      'Content-Length': String(length),
      'Cache-Control': 'no-store',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const chunkSize = Math.max(1024, Number(url.searchParams.get('chunk') || options.chunkSize || 64 * 1024));
    const delay = Math.max(0, Number(url.searchParams.get('delay') || options.delay || 0));
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const drop = kind === 'drop' && !fixture.droppedPaths.has(pathName);
    const dropAfter = Math.max(1, Math.min(length - 1, Number(url.searchParams.get('after') || options.dropAfter || Math.floor(length / 2))));
    if (drop) fixture.droppedPaths.add(pathName);
    let offset = start;
    let sent = 0;
    while (offset <= end && !res.destroyed && !abort.signal.aborted) {
      if (delay) await sleep(delay, abort.signal);
      if (abort.signal.aborted || res.destroyed) break;
      let bytes = Math.min(chunkSize, end - offset + 1);
      if (drop && sent + bytes > dropAfter) bytes = Math.max(0, dropAfter - sent);
      if (bytes <= 0) break;
      const chunk = payload.subarray(offset, offset + bytes);
      offset += bytes;
      sent += bytes;
      fixture.bytesSent += bytes;
      if (!res.write(chunk)) {
        await new Promise((resolve) => {
          const done = () => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.once('drain', done);
          res.once('close', done);
        });
      }
    }
    if (drop && !abort.signal.aborted) {
      fixture.abortedResponses += 1;
      res.destroy();
      return;
    }
    if (!res.destroyed) {
      fixture.completedResponses += 1;
      res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    fixture,
    baseUrl: `http://127.0.0.1:${port}`,
    url(pathName, params = {}) {
      const url = new URL(pathName, `http://127.0.0.1:${port}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      return url.toString();
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

module.exports = { createTestPayload, createUpstreamFixture, parseSingleRange };
