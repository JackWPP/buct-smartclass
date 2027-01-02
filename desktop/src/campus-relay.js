'use strict';

const { execFile } = require('node:child_process');
const { constants, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { DEFAULT_BASE_URL, NetworkError, openRequest, rawRequest } = require('./core');

const PORT = 47653;
const ENDPOINT = '/v1/smartclass';
const CONTROL_ENDPOINT = '/v2/control';
const MEDIA_PREFIX = '/v2/media/';
const AI_RESULT_PREFIX = '/v2/ai-result/';
const MEDIA_ORIGIN = 'https://paired-media.invalid';
const SAFE_JOB_ID = /^[a-f0-9]{32}$/;
const SAFE_RESULT_FILE = /^(?:manifest\.json|[a-zA-Z0-9:_-]{1,96}\.(?:png|jpeg|jpg|webp))$/i;
const IDENTITY = 'buct-smartclass-relay-v1';
const MAX_BODY = 256 * 1024;
const MAX_RESULT = 64 * 1024 * 1024;
const TLS_OPTIONS = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  // Only a PSK cipher is offered. A certificate cannot authenticate this connection.
  ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
  secureOptions: constants.SSL_OP_NO_RENEGOTIATION | constants.SSL_OP_NO_TICKET,
};
const METHODS = new Set(['GET', 'HEAD', 'POST']);
const RETRYABLE_SOCKET_ERRORS = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE']);
const REPLAYABLE_CONTROL = new Set(['state', 'qr-start', 'qr-poll', 'courses', 'semesters', 'video',
  'ai-submit', 'ai-status', 'ai-cancel', 'ai-result', 'ai-catalog', 'ai-changes']);
const UPSTREAM_HEADERS = [
  'accept', 'cache-control', 'content-type', 'cookie', 'expires', 'if-match', 'if-modified-since',
  'if-none-match', 'if-range', 'if-unmodified-since', 'pragma', 'range', 'referer', 'user-agent',
  'x-requested-with',
];
const DOWNSTREAM_HEADERS = [
  'accept-ranges', 'cache-control', 'content-disposition', 'content-encoding', 'content-length',
  'content-range', 'content-type', 'date', 'etag', 'expires', 'last-modified', 'location', 'retry-after', 'set-cookie', 'vary',
];
const MEDIA_HEADERS = [
  'accept', 'cache-control', 'if-match', 'if-modified-since', 'if-none-match', 'if-range', 'if-unmodified-since', 'range',
];
const exec = promisify(execFile);

function relayError(message, code = 'CAMPUS_RELAY_ERROR') {
  return new NetworkError(message, code);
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

function tailscaleCandidates() {
  // GUI 启动的 macOS 应用 PATH 不含 /usr/local/bin 与 Homebrew 目录；
  // 各发行变体（官网 pkg / 独立版 / App Store / brew）的 CLI 位置不同，逐个尝试绝对路径。
  if (process.platform === 'win32') {
    const base = process.env.ProgramFiles || 'C:/Program Files';
    return ['tailscale', path.join(base, 'Tailscale', 'tailscale.exe')];
  }
  if (process.platform === 'darwin') {
    return [
      'tailscale',
      '/usr/local/bin/tailscale',
      '/opt/homebrew/bin/tailscale',
      '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
      path.join(os.homedir(), 'Applications/Tailscale.app/Contents/MacOS/Tailscale'),
    ];
  }
  return ['tailscale', '/usr/bin/tailscale', '/usr/local/bin/tailscale'];
}

async function runTailscale(args) {
  const options = { timeout: 10000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 };
  let firstFailure = null;
  let sawCommand = false;
  for (const command of tailscaleCandidates()) {
    if (path.isAbsolute(command) && !fs.existsSync(command)) continue;
    sawCommand = true;
    try {
      return (await exec(command, args, options)).stdout;
    } catch (error) {
      if (!firstFailure) firstFailure = error;
    }
  }
  if (firstFailure) {
    // 附上 CLI 的真实报错（如未运行/未登录），便于面板直接定位。
    const detail = String(firstFailure.stderr || firstFailure.message || '').trim().split(/\r?\n/)[0].slice(0, 160);
    if (detail) firstFailure.detail = detail;
    throw firstFailure;
  }
  const missing = new Error(sawCommand ? 'tailscale command failed' : 'tailscale not found');
  missing.code = 'ENOENT';
  throw missing;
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

function downstreamSignal(res) {
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableFinished) controller.abort(); });
  return controller.signal;
}

async function openCampusOrigin(target, options, upstream = openRequest) {
  let request;
  const start = Date.now();
  const timeout = options.timeout ?? 30000;
  const requestOptions = {
    ...options, timeout, keepAlive: true,
    onRequest(value) {
      request = value;
      options.onRequest?.(value);
    },
  };
  try {
    return await upstream(target, requestOptions);
  } catch (error) {
    const remaining = timeout - (Date.now() - start);
    if (options.method === 'POST' || options.signal?.aborted || !request?.reusedSocket
        || remaining <= 0 || !RETRYABLE_SOCKET_ERRORS.has(error.transportCode || error.code)) throw error;
    return upstream(target, { ...requestOptions, timeout: remaining, agent: false, keepAlive: false });
  }
}

async function forward(req, res, upstream, diagnostic) {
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
  const phase = target.pathname === '/Scan/ScanLogin/CreateGuid' ? 'CreateGuid'
    : target.pathname === '/Scan/ScanLogin/GetStatus' ? 'GetStatus' : 'upstream';
  const started = Date.now();
  const { response } = await openCampusOrigin(target, {
    method: req.method,
    headers,
    body: length ? Buffer.concat(chunks, length) : null,
    signal: downstreamSignal(res),
  }, upstream).catch(error => {
    diagnostic?.({ phase, code: error.transportCode || error.code, elapsedMs: Date.now() - started, status: 502 });
    throw error;
  });
  if (response.statusCode >= 400 && phase !== 'upstream') {
    diagnostic?.({ phase, status: response.statusCode, elapsedMs: Date.now() - started });
  }
  res.writeHead(response.statusCode, selectHeaders(response.headers, DOWNSTREAM_HEADERS));
  await pipeline(response, res);
}

function writeJson(res, value, status = 200) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

async function forwardControl(req, res, control) {
  const length = Number(req.headers['content-length']);
  if (req.method !== 'POST' || req.headers['transfer-encoding'] || !Number.isSafeInteger(length) || length <= 0 || length > MAX_BODY) {
    writeFailure(res, 400, 'body');
    return;
  }
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { operation, params } = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
    const data = await control.call(operation, params);
    if (res.destroyed) return;
    writeJson(res, { ok: true, data });
  } catch (error) {
    if (res.destroyed) return;
    const code = error instanceof NetworkError || error.code === 'AUTH_REQUIRED' || error.code === 'QR_EXPIRED'
      ? error.code : 'CAMPUS_RELAY_REMOTE_ERROR';
    writeJson(res, { ok: false, code }, code === 'AUTH_REQUIRED' ? 401 : 400);
  }
}

async function forwardMedia(req, res, control) {
  if (!['HEAD', 'GET'].includes(req.method)) {
    writeFailure(res, 405, 'method');
    return;
  }
  const { response } = await control.media(req.url.slice(MEDIA_PREFIX.length), {
    method: req.method,
    headers: selectHeaders(req.headers, MEDIA_HEADERS),
    signal: downstreamSignal(res),
  });
  const headers = selectHeaders(response.headers, DOWNSTREAM_HEADERS);
  delete headers.location;
  delete headers['set-cookie'];
  res.writeHead(response.statusCode, headers);
  await pipeline(response, res);
}

async function forwardAiResult(req, res, control) {
  if (!['HEAD', 'GET'].includes(req.method) || typeof control.aiResultStream !== 'function') {
    writeFailure(res, 405, 'method');
    return;
  }
  const tail = req.url.slice(AI_RESULT_PREFIX.length);
  const slash = tail.indexOf('/');
  if (slash <= 0 || tail.includes('?') || tail.indexOf('/', slash + 1) !== -1) {
    writeFailure(res, 400, 'path');
    return;
  }
  const jobId = tail.slice(0, slash);
  let file;
  try {
    file = decodeURIComponent(tail.slice(slash + 1));
  } catch {
    writeFailure(res, 400, 'path');
    return;
  }
  if (!SAFE_JOB_ID.test(jobId) || !SAFE_RESULT_FILE.test(file)) {
    writeFailure(res, 400, 'path');
    return;
  }
  try {
    const result = await control.aiResultStream(jobId, file, {
      method: req.method,
      range: req.headers.range,
      signal: downstreamSignal(res),
    });
    if (res.destroyed) {
      result.stream?.destroy?.();
      return;
    }
    const statusCode = result.statusCode || 200;
    const headers = {
      'content-type': result.contentType || 'application/octet-stream',
      'accept-ranges': 'bytes',
    };
    const length = result.length ?? result.size;
    if (length != null) headers['content-length'] = String(length);
    if (result.contentRange) headers['content-range'] = result.contentRange;
    if (result.sha256) {
      headers.etag = `"sha256-${result.sha256}"`;
      headers['x-buct-sha256'] = result.sha256;
    }
    res.writeHead(statusCode, headers);
    if (req.method === 'HEAD' || !result.stream) {
      result.stream?.destroy?.();
      res.end();
      return;
    }
    await pipeline(result.stream, res);
  } catch (error) {
    if (res.destroyed) return;
    if (error?.code === 'AUTH_REQUIRED') {
      res.writeHead(401, { 'content-length': '0' });
      res.end();
      return;
    }
    if (error?.code === 'CAMPUS_AI_NOT_FOUND' || error?.code === 'ENOENT') {
      res.writeHead(404, { 'content-length': '0' });
      res.end();
      return;
    }
    if (error?.code === 'RANGE_NOT_SATISFIABLE') {
      const headers = { 'content-length': '0' };
      if (Number.isFinite(error.totalSize)) headers['content-range'] = `bytes */${error.totalSize}`;
      res.writeHead(416, headers);
      res.end();
      return;
    }
    throw error;
  }
}

async function startRelay({ localIp, peerIp, key, port = PORT, upstream = openRequest, control = null, diagnostic = null }) {
  const server = https.createServer({
    ...TLS_OPTIONS,
    pskCallback: (_socket, identity) => identity === IDENTITY ? key : null,
    handshakeTimeout: 10000,
    headersTimeout: 10000,
    requestTimeout: 60000,
  }, (req, res) => {
    const operation = control && req.url === CONTROL_ENDPOINT ? forwardControl(req, res, control)
      : control && req.url.startsWith(MEDIA_PREFIX) ? forwardMedia(req, res, control)
        : control && req.url.startsWith(AI_RESULT_PREFIX) ? forwardAiResult(req, res, control)
          : forward(req, res, upstream, diagnostic);
    operation.catch((error) => {
      if (res.destroyed) return;
      if (error.code === 'AUTH_REQUIRED' || error.code === 'MEDIA_SIGNED_URL_EXPIRED') {
        res.writeHead(error.code === 'AUTH_REQUIRED' ? 401 : 403);
        res.end();
      } else writeFailure(res, 502, 'upstream');
    });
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
    this.retryCount = 0;
    this.tls = {
      ...TLS_OPTIONS,
      maxCachedSessions: 0,
      rejectUnauthorized: false,
      pskCallback: () => ({ psk: key, identity: IDENTITY }),
    };
    this.agent = new https.Agent({ ...this.tls, keepAlive: true, maxSockets: 16 });
    this.controlAgent = new https.Agent({ ...this.tls, keepAlive: true, maxSockets: 4 });
    this.bulkAgent = new https.Agent({ ...this.tls, keepAlive: true, maxSockets: 2 });
    this.resultAgent = new https.Agent({ ...this.tls, keepAlive: true, maxSockets: 2 });
  }

  async open(value, { method = 'GET', body = null, headers = {}, timeout = 30000, onRequest } = {}) {
    if (this.closed) throw relayError('双机绑定已断开。');
    let mediaTarget;
    try { mediaTarget = new URL(value); } catch { throw relayError('中转目标地址无效。'); }
    const sharedMedia = mediaTarget.origin === MEDIA_ORIGIN && /^\/[a-f0-9]{32}$/.test(mediaTarget.pathname);
    const target = sharedMedia ? mediaTarget : validateTarget(value);
    const length = body === null ? 0 : Buffer.byteLength(body);
    if (!METHODS.has(method) || length > MAX_BODY || (length && method !== 'POST')) {
      throw relayError('此请求超出双机绑定的转发范围。');
    }
    const normalized = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
    const requestOptions = {
      control: !sharedMedia && /^\/(?:Scan\/|Webapi\/|SchoolYear\/|Video\/|UserSpace\/)/.test(target.pathname),
      path: sharedMedia ? MEDIA_PREFIX + target.pathname.slice(1) : ENDPOINT,
      method,
      headers: {
        ...selectHeaders(normalized, UPSTREAM_HEADERS),
        ...(sharedMedia ? {} : { 'x-buct-target': target.href }),
        ...(method === 'POST' ? { 'content-length': length } : {}),
      },
    };
    const response = await this.requestWithRecovery(requestOptions, { body, onRequest, timeout, replay: method !== 'POST' });
    return { ...response, url: target };
  }

  async requestWithRecovery(options, { body, onRequest, timeout, replay }) {
    const remaining = Date.now() + timeout;
    try {
      return await this.request(options, {
        body, onRequest, timeout,
        headerTimeout: replay ? Math.ceil(timeout * 0.65) : timeout,
      });
    } catch (error) {
      const budget = remaining - Date.now();
      if (!replay || this.closed || budget <= 0 || !RETRYABLE_SOCKET_ERRORS.has(error.code)) {
        throw this.connectionError(error);
      }
      this.retryCount += 1;
      this.clearIdleConnections();
      try {
        return await this.request(options, { body, onRequest, timeout, headerTimeout: budget, fresh: true });
      } catch (retryError) {
        throw this.connectionError(retryError);
      }
    }
  }

  connectionError(error) {
    if (error instanceof NetworkError || error.name === 'PauseRequested' || error.code === 'TASK_CANCELLED') return error;
    const failure = error.code === 'ETIMEDOUT'
      ? relayError('校园中转请求超时，请重试。', 'CAMPUS_RELAY_TIMEOUT')
      : relayError('无法连接校园中转，请检查校园电脑和 Tailscale。');
    failure.transportCode = error.code;
    return failure;
  }

  request(options, { body = null, onRequest, timeout = 30000, headerTimeout = timeout, fresh = false } = {}) {
    if (this.closed) throw relayError('双机绑定已断开。', 'CAMPUS_RELAY_DISCONNECTED');
    return new Promise((resolve, reject) => {
      const request = https.request({
        ...this.tls,
        ...options,
        hostname: this.peerIp,
        localAddress: this.localIp,
        port: this.port,
        agent: fresh ? false
          : options.result ? this.resultAgent
            : options.bulk ? this.bulkAgent
              : (options.control || options.path === CONTROL_ENDPOINT) ? this.controlAgent : this.agent,
      }, (response) => {
        const failure = response.headers['x-buct-relay-error'];
        if (failure) {
          response.resume();
          reject((options.path === CONTROL_ENDPOINT || options.path?.startsWith(AI_RESULT_PREFIX)) && failure === 'method'
            ? relayError('校园电脑使用旧版中转。', 'CAMPUS_RELAY_UNSUPPORTED') : failure === 'upstream'
            ? relayError('校园电脑无法连接智慧课堂，请检查校园网络。', 'CAMPUS_RELAY_UPSTREAM')
            : relayError('校园中转拒绝了此请求。'));
          return;
        }
        resolve({ request, response });
      });
      // Also bound time spent waiting for an Agent connection or the initial TLS handshake.
      this.requests.add(request);
      const abort = () => {
        const error = Object.assign(new Error('Relay request timed out'), { code: 'ETIMEDOUT' });
        reject(error);
        request.destroy(error);
      };
      const deadline = setTimeout(abort, headerTimeout);
      request.once('response', () => clearTimeout(deadline));
      request.once('close', () => {
        clearTimeout(deadline);
        this.requests.delete(request);
      });
      request.once('error', reject);
      request.setTimeout(timeout, abort);
      onRequest?.(request);
      request.end(body);
    });
  }

  async call(operation, params, timeout = 30000) {
    const body = Buffer.from(JSON.stringify({ operation, params }));
    if (body.length > MAX_BODY) throw relayError('双机请求数据过大。');
    const options = {
      path: CONTROL_ENDPOINT, method: 'POST', bulk: ['ai-result', 'ai-submit'].includes(operation),
      headers: { 'content-type': 'application/json', 'content-length': body.length },
    };
    try {
      const { response } = await this.requestWithRecovery(options, { body, timeout, replay: REPLAYABLE_CONTROL.has(operation) });
      const chunks = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > MAX_RESULT) throw relayError('校园电脑返回的数据过大。', 'CAMPUS_RELAY_RESULT_TOO_LARGE');
        chunks.push(chunk);
      }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!value.ok) throw controlError(value.code);
      return value.data;
    } catch (error) {
      throw this.connectionError(error);
    }
  }

  async openAiResult(jobId, file, { method = 'GET', range, timeout = 120000, onRequest } = {}) {
    if (this.closed) throw relayError('双机绑定已断开。', 'CAMPUS_RELAY_DISCONNECTED');
    const headers = {};
    if (range) headers.range = range;
    const options = {
      path: `${AI_RESULT_PREFIX}${encodeURIComponent(String(jobId))}/${encodeURIComponent(String(file))}`,
      method: method === 'HEAD' ? 'HEAD' : 'GET',
      result: true,
      headers,
    };
    return this.requestWithRecovery(options, { body: null, onRequest, timeout, replay: true });
  }

  close() {
    this.closed = true;
    for (const request of this.requests) request.destroy(relayError('双机绑定已断开。'));
    this.agent.destroy();
    this.controlAgent.destroy();
    this.bulkAgent.destroy();
    this.resultAgent.destroy();
  }

  clearIdleConnections() {
    for (const agent of [this.agent, this.controlAgent, this.bulkAgent, this.resultAgent]) {
      for (const sockets of Object.values(agent.freeSockets)) {
        for (const socket of sockets) socket.destroy();
      }
    }
  }
}

function controlError(code) {
  const messages = {
    AUTH_REQUIRED: '校园端会话已过期，请重新扫码。',
    QR_EXPIRED: '二维码已过期，请刷新。',
    CAMPUS_ACCOUNT_CONFIRM: '请在校园端确认是否更换共享账号。',
    CAMPUS_AI_UNAVAILABLE: '校园端 AI 当前不可用或未配置。',
    CAMPUS_AI_NOT_FOUND: '找不到此配对提交的 AI 任务。',
    CAMPUS_AI_CONFLICT: '相同任务编号的请求参数不一致。',
    CAMPUS_AI_INPUT: '校园端无法访问这些资料，请在本机处理。',
    CAMPUS_RELAY_UPSTREAM: '校园电脑无法连接智慧课堂，请检查校园网络。',
    CAMPUS_RELAY_TIMEOUT: '校园中转请求超时，请刷新重试。',
    NETWORK_TIMEOUT: '校园端访问智慧课堂超时。',
    DNS_ERROR: '校园端暂时无法解析智慧课堂地址。',
  };
  return relayError(messages[code] || '校园电脑无法完成此操作。', messages[code] ? code : 'CAMPUS_RELAY_REMOTE_ERROR');
}

class CampusRelay {
  constructor(run = runTailscale, { control = null, onChange = () => {}, diagnostic = null } = {}) {
    this.run = run;
    this.host = null;
    this.client = null;
    this.pendingClient = null;
    this.busy = false;
    this.closed = false;
    this.control = control;
    this.onChange = onChange;
    this.diagnostic = diagnostic;
    this.generation = 0;
    this.store = null;
    this.saved = null;
    this.persistenceError = '';
    this.restoreError = '';
  }

  useStore(store) {
    this.store = store;
    const value = store.load();
    if (value && ['host', 'client'].includes(value.role)
        && typeof value.peerId === 'string' && typeof value.selfId === 'string'
        && /^[\w-]{43}$/.test(value.key || '')) this.saved = value;
  }

  async remember(saved) {
    this.saved = saved;
    this.persistenceError = '';
    try {
      if (saved.selfId && saved.peerId) await this.store?.saveAsync(saved);
    } catch {
      if (saved !== this.saved) return;
      this.persistenceError = '系统安全存储不可用，这次绑定无法在重启后恢复。';
      // A previous saved pairing must never take precedence over a newly chosen pairing.
      this.store?.clear();
    }
  }

  async tailnet() {
    let status;
    try {
      status = JSON.parse(await this.run(['status', '--json']));
    } catch (error) {
      if (error.code === 'ENOENT') throw relayError('找不到 Tailscale。请先安装并登录 Tailscale。');
      throw relayError(`无法读取 Tailscale 状态，请确认 Tailscale 已启动并登录。${error.detail ? `（${error.detail}）` : ''}`);
    }
    const localIp = status.TailscaleIPs?.find(isTailnetIPv4);
    if (status.BackendState !== 'Running' || !localIp) {
      throw relayError('请启动 Tailscale，并确认本机已获得 Tailscale IPv4 地址。');
    }
    const devices = Object.values(status.Peer || {}).flatMap((peer) =>
      (peer.TailscaleIPs || []).filter(isTailnetIPv4).map(ip => ({
        ip, id: String(peer.ID || ''),
        route: peer.CurAddr ? 'direct' : peer.PeerRelay ? 'peer-relay' : peer.Relay ? 'derp' : 'unknown',
      })));
    return { localIp, peers: devices.map(peer => peer.ip), devices, selfId: String(status.Self?.ID || '') };
  }

  async describe() {
    const state = {
      mode: this.host ? 'host' : this.client ? 'client' : 'idle', port: PORT,
      savedRole: this.saved?.role || '', paused: Boolean(this.saved?.paused),
      persistenceError: this.persistenceError, restoreError: this.restoreError,
      shared: Boolean(this.client?.shared || (this.host && this.control)),
      reconnecting: Boolean(this.client?.reconnecting),
    };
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
    const generation = this.generation;
    try {
      const { localIp, devices, selfId } = await this.tailnet();
      if (this.closed || generation !== this.generation) throw relayError('双机绑定已关闭。');
      const peer = devices.find(device => device.ip === peerIp);
      if (localIp === peerIp || !peer) {
        throw relayError('在本机 Tailscale 中找不到对端设备，请检查地址和 Tailnet 权限。');
      }
      await setup(localIp, { selfId, peerId: peer.id }, generation);
      return this.describe();
    } finally {
      this.busy = false;
    }
  }

  start(value) {
    const peerIp = String(value || '').trim();
    return this.startHost(peerIp);
  }

  startHost(peerIp, saved = null) {
    return this.configure(peerIp, async (localIp, identity, generation) => {
      const key = saved ? Buffer.from(saved.key, 'base64url') : randomBytes(32);
      let relay;
      try {
        relay = await startRelay({ localIp, peerIp, key, control: this.control, diagnostic: this.diagnostic });
      } catch {
        throw relayError(`无法在 Tailscale 地址上启动中转，请确认 TCP ${PORT} 端口可用。`);
      }
      if (this.closed || this.generation !== generation) {
        relay.stop();
        throw relayError('双机绑定已关闭。');
      }
      this.host = { ...relay, localIp, peerIp, code: `${IDENTITY}:${localIp}:${key.toString('base64url')}` };
      await this.remember({ ...saved, ...identity, role: 'host', key: key.toString('base64url'), paused: false });
      if (this.closed || this.generation !== generation) throw relayError('双机绑定已关闭。');
      this.restoreError = '';
      this.onChange();
    });
  }

  connect(value) {
    const [version, peerIp, secret, ...extra] = String(value || '').trim().split(':');
    if (version !== IDENTITY || !/^[\w-]{43}$/.test(secret || '') || extra.length) {
      throw relayError('绑定码无效，请从校园电脑重新复制。');
    }
    return this.startClient(peerIp, secret);
  }

  startClient(peerIp, secret) {
    return this.configure(peerIp, async (localIp, identity, generation) => {
      const relay = new RelayClient({ localIp, peerIp, key: Buffer.from(secret, 'base64url') });
      this.pendingClient = relay;
      try {
        const response = await rawRequest(DEFAULT_BASE_URL, {
          relay, method: 'HEAD', timeout: 8000, redirects: 0, maxBytes: 1024,
        });
        if (response.statusCode >= 500) throw relayError('校园电脑访问智慧课堂时，站点返回了服务器错误。');
        try {
          relay.state = await relay.call('state', {}, 4000);
          relay.shared = relay.state?.version === 2;
        } catch (error) {
          if (error.code !== 'CAMPUS_RELAY_UNSUPPORTED') throw error;
        }
        if (this.closed || this.generation !== generation) throw relayError('双机绑定已关闭。');
        this.client = relay;
        const scope = relay.state?.scope || (this.saved?.key === secret ? this.saved.scope : null);
        await this.remember({ ...identity, role: 'client', key: secret, paused: false, shared: relay.shared === true, scope });
        if (this.closed || this.generation !== generation) throw relayError('双机绑定已关闭。');
        this.restoreError = '';
        this.onChange();
      } catch (error) {
        relay.close();
        throw error;
      } finally {
        this.pendingClient = null;
      }
    });
  }

  async restore(includePaused = false) {
    const saved = this.saved;
    if (!saved || this.host || this.client || this.busy || this.closed || (saved.paused && !includePaused)) return;
    try {
      const { selfId, devices } = await this.tailnet();
      const peer = devices.find(device => device.id === saved.peerId);
      if (!peer || selfId !== saved.selfId || saved !== this.saved) throw relayError('已保存的对端设备当前不可用。');
      if (saved.role === 'host') await this.startHost(peer.ip, saved);
      else await this.startClient(peer.ip, saved.key);
    } catch (error) {
      this.restoreError = error instanceof NetworkError ? error.message : '暂时无法恢复配对。';
      this.onChange();
    }
  }

  async pause() {
    const persistence = this.saved && this.remember({ ...this.saved, paused: true });
    this.stop();
    await persistence;
  }

  forget() {
    this.saved = null;
    this.store?.clear();
    this.persistenceError = '';
    this.restoreError = '';
    this.stop();
  }

  async probe() {
    const current = this.host || this.client;
    if (!current) throw relayError('请先启动中转或连接校园电脑。');
    try {
      const output = await this.run(['ping', '--c=5', '--timeout=1s', current.peerIp]);
      const route = parsePingRoute(output);
      current.route = route;
      return { route };
    } catch {
      return { route: 'unknown' };
    }
  }

  async refreshPath() {
    const current = this.client || this.host;
    if (!current) return;
    try {
      const { localIp, devices, selfId } = await this.tailnet();
      if ((this.client || this.host) !== current) return;
      const saved = this.saved;
      const peer = devices.find(device => saved?.peerId ? device.id === saved.peerId : device.ip === current.peerIp);
      if (saved?.selfId && (selfId !== saved.selfId || localIp !== current.localIp || (peer && peer.ip !== current.peerIp))) {
        this.stop();
        return;
      }
      const route = peer?.route || 'unknown';
      if (route !== 'unknown' && current.route && route !== current.route) current.clearIdleConnections?.();
      current.route = route;
    } catch { current.route = 'unknown'; }
  }

  stop() {
    this.generation += 1;
    this.host?.stop();
    this.client?.close();
    this.pendingClient?.close();
    this.host = null;
    this.client = null;
    this.onChange();
  }

  close() {
    this.closed = true;
    this.stop();
  }
}

module.exports = {
  CampusRelay, RelayClient, startRelay, parsePingRoute, runTailscale,
  MEDIA_ORIGIN, AI_RESULT_PREFIX, validateTarget, openCampusOrigin,
};
