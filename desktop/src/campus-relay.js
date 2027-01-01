'use strict';

const { execFile } = require('node:child_process');
const { constants, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { DEFAULT_BASE_URL, NetworkError, openRequest, rawRequest } = require('./core');

const PORT = 47653;
const ENDPOINT = '/v1/smartclass';
const IDENTITY = 'buct-smartclass-relay-v1';
const MAX_BODY = 256 * 1024;
const TLS_OPTIONS = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  // Only a PSK cipher is offered. A certificate cannot authenticate this connection.
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
  secureOptions: constants.SSL_OP_NO_RENEGOTIATION | constants.SSL_OP_NO_TICKET,
};
const METHODS = new Set(['GET', 'HEAD', 'POST']);
const UPSTREAM_HEADERS = [
  'accept', 'cache-control', 'content-type', 'cookie', 'expires', 'if-match', 'if-modified-since',
  'if-none-match', 'if-range', 'if-unmodified-since', 'pragma', 'range', 'referer', 'user-agent',
  'x-requested-with',
];
const DOWNSTREAM_HEADERS = [
  'accept-ranges', 'cache-control', 'content-disposition', 'content-encoding', 'content-length',
  'content-range', 'content-type', 'date', 'etag', 'last-modified', 'location', 'set-cookie',
];
const exec = promisify(execFile);

function relayError(message) {
  return new NetworkError(message, 'CAMPUS_RELAY_ERROR');
}

function isTailnetIPv4(ip) {
  if (!net.isIPv4(ip)) return false;
  const [first, second] = ip.split('.').map(Number);
  return first === 100 && second >= 64 && second < 128;
}

function validateTarget(value) {
  let target;
  try {
    target = new URL(value);
  } catch {
    throw relayError('中转目标地址无效。');
  }
  const host = target.hostname;
  if (!['http:', 'https:'].includes(target.protocol)
      || target.username || target.password || target.hash
      || !(host === 'smartclass.cn' || host.endsWith('.smartclass.cn'))
      || !['', '8010', '4430'].includes(target.port)) {
    throw relayError('双机绑定仅支持智慧课堂站点和录播服务。');
  }
  return target;
}

function selectHeaders(headers, names) {
  return Object.fromEntries(names.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]]));
}

async function runTailscale(args) {
  const fallback = process.platform === 'win32'
    ? path.join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe')
    : process.platform === 'darwin' ? '/Applications/Tailscale.app/Contents/MacOS/Tailscale' : null;
  const options = { timeout: 10000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
  try {
    return (await exec('tailscale', args, options)).stdout;
  } catch (error) {
    if (error.code !== 'ENOENT' || !fallback) throw error;
    return (await exec(fallback, args, options)).stdout;
  }
}

function parsePingRoute(output) {
  const line = output.split(/\r?\n/).filter((entry) => entry.startsWith('pong from ')).at(-1) || '';
  if (/ via DERP\(/i.test(line)) return 'derp';
  if (/ via peer-relay\(/i.test(line)) return 'peer-relay';
  if (/ via (?:\d+\.\d+\.\d+\.\d+|\[[\da-f:%._-]+\]):\d+ in /i.test(line)) return 'direct';
  return 'unknown';
}

function writeFailure(res, status, reason) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, { 'x-buct-relay-error': reason, 'content-length': '0', connection: 'close' });
  res.end();
}

async function forward(req, res, upstream) {
  if (req.url !== ENDPOINT || !METHODS.has(req.method)) {
    writeFailure(res, 405, 'method');
    return;
  }
  let target;
  try {
    target = validateTarget(req.headers['x-buct-target']);
  } catch {
    writeFailure(res, 400, 'target');
    return;
  }
  const length = Number(req.headers['content-length'] || 0);
  if (req.headers['transfer-encoding'] || !Number.isSafeInteger(length)
      || length < 0 || length > MAX_BODY || (length && req.method !== 'POST')) {
    writeFailure(res, 413, 'body');
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (res.destroyed) return;
  const headers = selectHeaders(req.headers, UPSTREAM_HEADERS);
  if (length || req.method === 'POST') headers['content-length'] = length;
  const { response } = await upstream(target, {
    method: req.method,
    headers,
    body: length ? Buffer.concat(chunks, length) : null,
    keepAlive: true,
    onRequest(request) {
      res.once('close', () => {
        if (!res.writableFinished) request.destroy();
      });
    },
  });
  res.writeHead(response.statusCode, selectHeaders(response.headers, DOWNSTREAM_HEADERS));
  await pipeline(response, res);
}

async function startRelay({ localIp, peerIp, key, port = PORT, upstream = openRequest }) {
  const server = https.createServer({
    ...TLS_OPTIONS,
    pskCallback: (_socket, identity) => identity === IDENTITY ? key : null,
    handshakeTimeout: 10000,
    headersTimeout: 10000,
    requestTimeout: 15000,
  }, (req, res) => {
    forward(req, res, upstream).catch(() => writeFailure(res, 502, 'upstream'));
  });
  const sockets = new Set();
  server.maxConnections = 32;
  server.prependListener('connection', (socket) => {
    if (socket.remoteAddress !== peerIp) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('checkContinue', (_req, res) => writeFailure(res, 417, 'body'));
  server.listen(port, localIp);
  await once(server, 'listening');
  return {
    port: server.address().port,
    stop() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

class RelayClient {
  constructor({ localIp, peerIp, key, port = PORT }) {
    this.localIp = localIp;
    this.peerIp = peerIp;
    this.port = port;
    this.closed = false;
    this.requests = new Set();
    this.agent = new https.Agent({
      ...TLS_OPTIONS,
      keepAlive: true,
      maxSockets: 16,
      maxCachedSessions: 0,
      rejectUnauthorized: false,
      pskCallback: () => ({ psk: key, identity: IDENTITY }),
    });
  }

  open(value, { method = 'GET', body = null, headers = {}, timeout = 30000, onRequest } = {}) {
    if (this.closed) throw relayError('双机绑定已断开。');
    const target = validateTarget(value);
    const length = body === null ? 0 : Buffer.byteLength(body);
    if (!METHODS.has(method) || length > MAX_BODY || (length && method !== 'POST')) {
      throw relayError('此请求超出双机绑定的转发范围。');
    }
    const normalized = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    return new Promise((resolve, reject) => {
      const request = https.request({
        hostname: this.peerIp,
        localAddress: this.localIp,
        port: this.port,
        path: ENDPOINT,
        method,
        agent: this.agent,
        headers: {
          ...selectHeaders(normalized, UPSTREAM_HEADERS),
          'x-buct-target': target.href,
          ...(method === 'POST' ? { 'content-length': length } : {}),
        },
      }, (response) => {
        const failure = response.headers['x-buct-relay-error'];
        if (failure) {
          response.resume();
          reject(relayError(failure === 'upstream' ? '校园电脑无法连接智慧课堂，请检查校园网络。' : '校园中转拒绝了此请求。'));
          return;
        }
        resolve({ request, response, url: target });
      });
      // Also bound time spent waiting for an Agent connection or the initial TLS handshake.
      this.requests.add(request);
      const abort = () => request.destroy(relayError('校园中转请求超时。'));
      const deadline = setTimeout(abort, timeout);
      request.once('response', () => clearTimeout(deadline));
      request.once('close', () => {
        clearTimeout(deadline);
        this.requests.delete(request);
      });
      request.once('error', (error) => reject(error.code === 'CAMPUS_RELAY_ERROR'
        ? error : relayError('无法连接校园中转，请检查绑定码、Tailscale 和校园电脑的防火墙。')));
      request.setTimeout(timeout, abort);
      onRequest?.(request);
      request.end(body);
    });
  }

  close() {
    this.closed = true;
    for (const request of this.requests) request.destroy(relayError('双机绑定已断开。'));
    this.agent.destroy();
  }
}

class CampusRelay {
  constructor(run = runTailscale) {
    this.run = run;
    this.host = null;
    this.client = null;
    this.pendingClient = null;
    this.busy = false;
    this.closed = false;
  }

  async tailnet() {
    let status;
    try {
      status = JSON.parse(await this.run(['status', '--json']));
    } catch (error) {
      if (error.code === 'ENOENT') throw relayError('找不到 Tailscale。请先安装并登录 Tailscale。');
      throw relayError('无法读取 Tailscale 状态，请确认 Tailscale 已启动并登录。');
    }
    const localIp = status.TailscaleIPs?.find(isTailnetIPv4);
    if (status.BackendState !== 'Running' || !localIp) {
      throw relayError('请启动 Tailscale，并确认本机已获得 Tailscale IPv4 地址。');
    }
    const peers = Object.values(status.Peer || {}).flatMap((peer) => peer.TailscaleIPs || []);
    return { localIp, peers };
  }

  async describe() {
    const state = { mode: this.host ? 'host' : this.client ? 'client' : 'idle', port: PORT };
    const current = this.host || this.client;
    if (current) return { ...state, localIp: current.localIp, peerIp: current.peerIp };
    try {
      return { ...state, localIp: (await this.tailnet()).localIp };
    } catch (error) {
      return { ...state, error: error.message };
    }
  }

  async configure(peerIp, setup) {
    if (!isTailnetIPv4(peerIp)) throw relayError('请输入有效的 Tailscale IPv4 地址。');
    if (this.host || this.client || this.busy || this.closed) throw relayError('请先断开当前绑定。');
    this.busy = true;
    try {
      const { localIp, peers } = await this.tailnet();
      if (this.closed) throw relayError('双机绑定已关闭。');
      if (localIp === peerIp || !peers.includes(peerIp)) {
        throw relayError('在本机 Tailscale 中找不到对端设备，请检查地址和 Tailnet 权限。');
      }
      await setup(localIp);
      return this.describe();
    } finally {
      this.busy = false;
    }
  }

  start(value) {
    const peerIp = String(value || '').trim();
    return this.configure(peerIp, async (localIp) => {
      const key = randomBytes(32);
      let relay;
      try {
        relay = await startRelay({ localIp, peerIp, key });
      } catch {
        throw relayError(`无法在 Tailscale 地址上启动中转，请确认 TCP ${PORT} 端口可用。`);
      }
      if (this.closed) {
        relay.stop();
        throw relayError('双机绑定已关闭。');
      }
      this.host = { ...relay, localIp, peerIp, code: `${IDENTITY}:${localIp}:${key.toString('base64url')}` };
    });
  }

  connect(value) {
    const [version, peerIp, secret, ...extra] = String(value || '').trim().split(':');
    if (version !== IDENTITY || !/^[\w-]{43}$/.test(secret || '') || extra.length) {
      throw relayError('绑定码无效，请从校园电脑重新复制。');
    }
    return this.configure(peerIp, async (localIp) => {
      const relay = new RelayClient({ localIp, peerIp, key: Buffer.from(secret, 'base64url') });
      this.pendingClient = relay;
      try {
        const response = await rawRequest(DEFAULT_BASE_URL, {
          relay, method: 'HEAD', timeout: 8000, redirects: 0, maxBytes: 1024,
        });
        if (response.statusCode >= 500) throw relayError('校园电脑访问智慧课堂时，站点返回了服务器错误。');
        if (this.closed) throw relayError('双机绑定已关闭。');
        this.client = relay;
      } catch (error) {
        relay.close();
        throw error;
      } finally {
        this.pendingClient = null;
      }
    });
  }

  async probe() {
    const current = this.host || this.client;
    if (!current) throw relayError('请先启动中转或连接校园电脑。');
    try {
      const output = await this.run(['ping', '--c=5', '--timeout=1s', current.peerIp]);
      return { route: parsePingRoute(output) };
    } catch {
      return { route: 'unknown' };
    }
  }

  stop() {
    this.host?.stop();
    this.client?.close();
    this.pendingClient?.close();
    this.host = null;
    this.client = null;
  }

  close() {
    this.closed = true;
    this.stop();
  }
}

module.exports = { CampusRelay, RelayClient, startRelay, parsePingRoute };
