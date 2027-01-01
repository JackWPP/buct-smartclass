'use strict';

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');
const { URL } = require('node:url');

const DEFAULT_BASE_URL = 'https://buct.smartclass.cn';
const DEFAULT_CSRF_KEY = 's0k6e5a1t3i46kgl';
const QR_PAYLOAD_TEMPLATE = 'https://test1.smartclass.cn:4430/scanLogin?guid={guid}&from=pc';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const TRACK_ORDER = ['Video1', 'Video2', 'Video3', 'VGA'];
const DEFAULT_DNS_SERVERS = ['202.4.130.101', '223.5.5.5', '119.29.29.29'];

class SmartClassError extends Error {
  constructor(message, code = 'SMARTCLASS_ERROR') {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
  }
}

class SessionExpired extends SmartClassError {
  constructor(message = '登录会话已失效，请重新扫码登录。') {
    super(message, 'AUTH_REQUIRED');
  }
}

class ApiError extends SmartClassError {
  constructor(message) {
    super(message, 'API_ERROR');
  }
}

class WebVpnError extends SmartClassError {
  constructor(message, code = 'WEBVPN_ERROR') {
    super(message, code);
  }
}

class WebVpnAuthRequired extends WebVpnError {
  constructor(message = '尚未完成 WebVPN 认证，请先登录 WebVPN。') {
    super(message, 'WEBVPN_AUTH_REQUIRED');
  }
}

class WebVpnExpired extends WebVpnError {
  constructor(message = 'WebVPN 会话已失效，请重新认证。') {
    super(message, 'WEBVPN_EXPIRED');
  }
}

class WebVpnAuthError extends WebVpnError {
  constructor(message = 'WebVPN 认证失败。') {
    super(message, 'WEBVPN_AUTH_FAILED');
  }
}

class NetworkError extends SmartClassError {
  constructor(message, code = 'NETWORK_ERROR') {
    super(message, code);
  }
}

class PauseRequested extends Error {
  constructor() {
    super('用户暂停了下载');
    this.name = 'PauseRequested';
  }
}

function parseDnsServers(spec = process.env.BUCT_DNS_SERVERS) {
  if (spec === undefined || spec === null) return [...DEFAULT_DNS_SERVERS];
  const cleaned = String(spec).trim();
  if (['', 'system', 'off', 'none', '0'].includes(cleaned.toLowerCase())) return [];
  return cleaned.split(/[\s,;]+/).filter(Boolean);
}

function isFakeIp(ip) {
  if (net.isIPv4(ip) === false) return true;
  const parts = ip.split('.').map(Number);
  if (parts[0] === 0 || parts[0] === 127 || parts[0] >= 224) return true;
  // Clash / TUN fake-ip 默认网段 198.18.0.0/15
  return parts[0] === 198 && (parts[1] === 18 || parts[1] === 19);
}

class DirectResolver {
  constructor(servers = null, timeoutMs = 2500) {
    this.servers = Array.isArray(servers) ? [...servers] : parseDnsServers();
    this.timeoutMs = timeoutMs;
    this.cache = new Map();
    this.lastSource = '';
    this.lookup = this.lookup.bind(this);
  }

  _query(host, server) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`DNS 超时（${server}）`));
      }, this.timeoutMs);
      try {
        const resolver = new dns.Resolver({ timeout: this.timeoutMs, tries: 1 });
        resolver.setServers([server]);
        resolver.resolve4(host, (error, addresses) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve(addresses || []);
        });
      } catch (error) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  async resolve(hostname) {
    const host = String(hostname || '').replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (!host) throw new SmartClassError('DNS 查询主机名为空。');
    if (net.isIP(host)) return host;
    const cached = this.cache.get(host);
    if (cached && cached.expiresAt > Date.now()) {
      this.lastSource = 'cache';
      return cached.ip;
    }
    const errors = [];
    for (const server of this.servers) {
      try {
        const addresses = await this._query(host, server);
        const valid = addresses.filter((ip) => !isFakeIp(ip));
        if (valid.length) {
          this.cache.set(host, { ip: valid[0], expiresAt: Date.now() + 300000 });
          this.lastSource = `dns:${server}`;
          return valid[0];
        }
        errors.push(`${server}: 返回伪 IP/无 A 记录 ${JSON.stringify(addresses)}`);
      } catch (error) {
        errors.push(`${server}: ${error.code || error.message}`);
      }
    }
    try {
      const result = await dns.promises.lookup(host, { family: 4, all: true });
      const valid = (result || []).map((item) => item.address).filter((ip) => !isFakeIp(ip));
      if (valid.length) {
        this.cache.set(host, { ip: valid[0], expiresAt: Date.now() + 30000 });
        this.lastSource = 'system';
        return valid[0];
      }
      errors.push(`system: 返回伪 IP ${JSON.stringify(result)}`);
    } catch (error) {
      errors.push(`system: ${error.code || error.message}`);
    }
    throw new SmartClassError(
      `无法直接解析 ${host}（已尝试直连 DNS 与系统解析）。如果使用 Clash，请确认能访问校园 DNS 202.4.130.101，或设置 BUCT_DNS_SERVERS。详情：${errors.slice(-3).join('；')}`,
      'DNS_ERROR',
    );
  }

  lookup(hostname, options, callback) {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    this.resolve(hostname)
      .then((address) => {
        if (opts && opts.all) cb(null, [{ address, family: 4 }]);
        else cb(null, address, 4);
      })
      .catch((error) => cb(error));
  }
}

const dnsResolver = new DirectResolver();

const keepAliveHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 10,
  maxFreeSockets: 8,
});

const keepAliveHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 15000,
  maxSockets: 10,
  maxFreeSockets: 8,
});

function csrfToken(key, timestampMs = Date.now()) {
  let t = BigInt(Math.trunc(timestampMs));
  let out = '';
  for (let exp = 12; exp >= 0; exp -= 1) {
    const place = 10n ** BigInt(exp);
    const digit = Number((t / place) % 10n);
    out += key[digit];
    t -= BigInt(digit) * place;
  }
  return out;
}

function humanSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let unit = 'B';
  for (const u of units) {
    if (v < 1024) break;
    v /= 1024;
    unit = u;
  }
  return `${v.toFixed(v >= 100 ? 1 : 2)} ${unit}`;
}

function humanDuration(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return '0:00';
  const total = Math.round(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function safeFilename(name, maxLength = 120) {
  let cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!cleaned) cleaned = 'untitled';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) cleaned = `_${cleaned}`;
  const limit = Math.max(1, Math.floor(Number(maxLength)) || 120);
  let result = '';
  let bytes = 0;
  for (const char of cleaned) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > limit) break;
    result += char;
    bytes += size;
  }
  return result.replace(/[. ]+$/g, '') || 'untitled';
}

function parseIndexJson(text) {
  let stripped = String(text || '').replace(/^\uFEFF/, '').trim().replace(/;+\s*$/, '');
  if (stripped.startsWith('var ')) {
    const eq = stripped.indexOf('=');
    if (eq >= 0) stripped = stripped.slice(eq + 1).trim();
  }
  return JSON.parse(stripped);
}

function parseCookieHeader(raw) {
  const map = new Map();
  if (!raw) return map;
  for (const part of String(raw).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  return map;
}

function mergeCookieHeaders(...headers) {
  const merged = new Map();
  for (const header of headers) {
    if (!header) continue;
    for (const part of String(header).split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      merged.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  return [...merged.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
}

function isCampusHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'buct.edu.cn' || host.endsWith('.buct.edu.cn')
    || host === 'smartclass.cn' || host.endsWith('.smartclass.cn');
}

function sanitizeCourse(item) {
  return {
    NewID: String(item.NewID || ''),
    Title: String(item.Title || '未命名录播'),
    Teachers: String(item.Teachers || ''),
    CourseName: String(item.CourseName || ''),
    StartTime: String(item.StartTime || ''),
    StopTime: String(item.StopTime || ''),
    Duration: Number(item.Duration) || 0,
    TeachingBuildingName: String(item.TeachingBuildingName || ''),
    ClassRoomName: String(item.ClassRoomName || ''),
    Cover: String(item.Cover || ''),
    VideoViewTimes: Number(item.VideoViewTimes) || 0,
    CourseID: item.CourseID == null ? null : item.CourseID,
    Tags: String(item.Tags || ''),
  };
}

function deduplicateResourceModeSegments(segments) {
  if (!Array.isArray(segments) || segments.length < 2) return Array.isArray(segments) ? segments : [];
  const groups = new Map();
  for (const seg of segments) {
    const rm = seg?.resourceMode;
    if (rm === null || rm === undefined || rm === '' || !Number.isFinite(Number(rm))) {
      return segments;
    }
    const key = Number(rm);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(seg);
  }
  if (groups.size < 2) return segments;

  const entries = [...groups.entries()].map(([mode, list]) => {
    const totalDuration = list.reduce((sum, s) => sum + (Number(s.duration) > 0 ? Number(s.duration) : 0), 0);
    const hasAllDurations = list.every((s) => Number(s.duration) > 0);
    const maxTracks = Math.max(0, ...list.map((s) => (Array.isArray(s.tracks) ? s.tracks.length : 0)));
    const totalTracks = list.reduce((sum, s) => sum + (Array.isArray(s.tracks) ? s.tracks.length : 0), 0);
    const hasVga = list.some((s) => Array.isArray(s.tracks) && s.tracks.some((t) => t.name === 'VGA'));
    return { mode, list, totalDuration, hasAllDurations, maxTracks, totalTracks, hasVga };
  });

  if (!entries.every((e) => e.hasAllDurations && e.totalDuration > 0)) return segments;
  const maxDur = Math.max(...entries.map((e) => e.totalDuration));
  const minDur = Math.min(...entries.map((e) => e.totalDuration));
  const tolerance = Math.max(60, maxDur * 0.15);
  if (maxDur - minDur > tolerance) return segments;

  entries.sort((a, b) => (
    (b.totalTracks > 0 ? 1 : 0) - (a.totalTracks > 0 ? 1 : 0)
    || (b.hasVga ? 1 : 0) - (a.hasVga ? 1 : 0)
    || b.maxTracks - a.maxTracks
    || (b.mode === 1 ? 1 : 0) - (a.mode === 1 ? 1 : 0)
    || b.totalTracks - a.totalTracks
  ));
  return entries[0].list.map((seg, i) => ({ ...seg, index: i + 1 }));
}

function chooseTracks(segments, mode = 'auto') {
  const normalized = String(mode || 'auto').trim().toLowerCase();
  let prefs;
  if (normalized === 'all') {
    return { groups: segments.map((segment) => [...segment.tracks]), labels: ['all'] };
  }
  if (normalized === 'auto' || normalized === 'primary') prefs = ['Video1', 'Video2', 'Video3', 'VGA'];
  else if (normalized === 'vga' || normalized === 'screen') prefs = ['VGA', 'Video1', 'Video2', 'Video3'];
  else prefs = String(mode).split(',').map((part) => part.trim()).filter(Boolean);
  if (!prefs.length) throw new SmartClassError('未指定有效的下载轨道。');
  const groups = [];
  const labels = [];
  for (const segment of segments) {
    let picked = null;
    for (const pref of prefs) {
      picked = segment.tracks.find((track) => track.name === pref) || null;
      if (picked) break;
    }
    if (!picked && segment.tracks.length) picked = segment.tracks[0];
    if (!picked) throw new SmartClassError(`第 ${segment.index} 段没有可下载的视频轨道。`);
    groups.push([picked]);
    labels.push(picked.name);
  }
  return { groups, labels };
}

function normalizeNetworkError(error) {
  if (error instanceof SmartClassError || (error && error.name === 'PauseRequested')) return error;
  const failure = new NetworkError(`网络请求失败：${error.message}`);
  failure.transportCode = error.code;
  return failure;
}

function openRequest(target, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body = null,
    timeout = 30000,
  } = options;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      reject(new SmartClassError(`无效的 URL：${target}`));
      return;
    }
    const transport = parsed.protocol === 'http:' ? http : https;
    const agent = options.agent !== undefined
      ? options.agent
      : (options.keepAlive ? (parsed.protocol === 'http:' ? keepAliveHttpAgent : keepAliveHttpsAgent) : undefined);
    let settled = false;
    let request;
    try {
      request = transport.request(
        parsed,
        {
          method,
          signal: options.signal,
          ...(agent !== undefined ? { agent } : {}),
          rejectUnauthorized: !isCampusHost(parsed.hostname),
          lookup: dnsResolver.lookup,
          headers: {
            'User-Agent': USER_AGENT,
            Accept: '*/*',
            ...headers,
          },
        },
        (response) => {
          settled = true;
          resolve({ request, response, url: parsed });
        },
      );
    } catch (error) {
      reject(normalizeNetworkError(error));
      return;
    }
    if (typeof options.onRequest === 'function') options.onRequest(request);
    request.setTimeout(timeout, () => request.destroy(new NetworkError('网络请求超时，请检查网络后重试。', 'NETWORK_TIMEOUT')));
    request.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(normalizeNetworkError(error));
      }
    });
    if (body !== null && body !== undefined) request.write(body);
    request.end();
  });
}

function absorbWebVpnCookies(response, webvpn) {
  if (!webvpn) return;
  const raw = response.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const kept = typeof webvpn.absorbSetCookies === 'function' ? webvpn.absorbSetCookies(list) : list;
  if (kept && kept.length) response.headers['set-cookie'] = kept;
  else delete response.headers['set-cookie'];
}

async function requestWithRedirects(target, options = {}) {
  const redirects = options.redirects === undefined ? 5 : Number(options.redirects);
  const webvpn = options.webvpn || null;
  let current = target;
  let method = options.method || 'GET';
  let body = options.body === undefined ? null : options.body;
  for (let hop = 0; hop <= redirects; hop += 1) {
    let requestTarget = current;
    if (webvpn) requestTarget = webvpn.wrapUrl(current);
    const headers = { ...(options.headers || {}) };
    if (webvpn) {
      const ticket = webvpn.cookieHeader();
      if (ticket) headers.Cookie = mergeCookieHeaders(headers.Cookie, ticket);
    }
    const send = options.relay ? options.relay.open.bind(options.relay) : openRequest;
    const { request, response, url } = await send(requestTarget, { ...options, method, body, headers });
    absorbWebVpnCookies(response, webvpn);
    const status = response.statusCode || 0;
    const location = response.headers.location;
    if ([301, 302, 303, 307, 308].includes(status) && location && hop < redirects) {
      response.resume();
      let next;
      if (webvpn) next = webvpn.rewriteLocation(url.toString(), location);
      else next = new URL(location, url).toString();
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        method = 'GET';
        body = null;
      }
      current = next;
      continue;
    }
    return { request, response, url };
  }
  throw new NetworkError('重定向次数过多。', 'TOO_MANY_REDIRECTS');
}

async function withWebVpnRetry(webvpn, operation) {
  try {
    if (webvpn) await webvpn.ensureTicket();
    return await operation();
  } catch (error) {
    if (!webvpn || !error || error.code !== 'WEBVPN_EXPIRED') throw error;
    let renewed = false;
    try {
      renewed = await webvpn.renewSilently();
    } catch {
      renewed = false;
    }
    if (!renewed) throw new WebVpnAuthRequired('WebVPN 会话已失效或无法续签，请重新登录 WebVPN。');
    return operation();
  }
}

function resolveRoute(options) {
  return options.getRoute ? { ...options, ...options.getRoute() } : options;
}

async function rawRequest(target, options = {}) {
  options = resolveRoute(options);
  const webvpn = options.webvpn || null;
  const {
    maxBytes = 64 * 1024 * 1024,
  } = options;
  return withWebVpnRetry(webvpn, async () => {
    const { request, response } = await requestWithRedirects(target, options);
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(normalizeNetworkError(error));
      };
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          fail(new SmartClassError('响应内容超过允许大小。', 'RESPONSE_TOO_LARGE'));
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          statusCode: response.statusCode || 0,
          headers: response.headers,
          body: Buffer.concat(chunks),
        });
      });
      response.on('error', fail);
      response.on('aborted', () => {
        if (!settled) {
          try {
            request.destroy();
          } catch {
            // ignore
          }
          fail(new NetworkError('响应连接被中断。', 'RESPONSE_ABORTED'));
        }
      });
    });
  });
}

async function openStream(target, options = {}) {
  options = resolveRoute(options);
  const webvpn = options.webvpn || null;
  return withWebVpnRetry(webvpn, () => requestWithRedirects(target, options));
}

class SmartClassClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, cookieHeader = '', csrfKey = DEFAULT_CSRF_KEY, timeout = 30000, webvpn = null, getRoute = null } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.csrfKey = csrfKey;
    this.timeout = timeout;
    this.clockOffset = 0;
    this.cookies = parseCookieHeader(cookieHeader);
    this.webvpn = webvpn || null;
    this.getRoute = getRoute;
  }

  setCookieHeader(raw) {
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const header of list) {
      const first = String(header).split(';')[0];
      const idx = first.indexOf('=');
      if (idx <= 0) continue;
      const name = first.slice(0, idx).trim();
      const value = first.slice(idx + 1).trim();
      if (!value || /max-age=0/i.test(header)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  getCookieHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  hasAuthCookie() {
    return Boolean(this.cookies.get('PowerCreatorCMSAuthenticationID'));
  }

  _url(pathOrUrl, params = null, csrf = false) {
    const url = new URL(pathOrUrl, `${this.baseUrl}/`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
    }
    if (csrf) url.searchParams.set('csrkToken', csrfToken(this.csrfKey, Date.now() + this.clockOffset));
    return url;
  }

  async syncClock() {
    // WebVPN 回源站点的 Date 可能严重偏差，CSRF 在透传模式下统一使用本机时间。
    if (resolveRoute(this).webvpn) {
      this.clockOffset = 0;
      return;
    }
    try {
      const response = await rawRequest(this._url('/UserSpace/CourseList.aspx').toString(), {
        headers: {
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
          Expires: '0',
        },
        timeout: this.timeout,
        webvpn: this.webvpn,
        getRoute: this.getRoute,
      });
      const serverMs = Date.parse(response.headers.date || '');
      if (Number.isFinite(serverMs)) {
        const diff = serverMs - Date.now();
        if (Math.abs(diff) > 1500) this.clockOffset = diff;
      }
    } catch {
      // 时钟同步是锦上添花，失败时继续使用本地时间。
    }
  }

  _headers(referer = '') {
    const headers = {
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
    };
    const cookie = this.getCookieHeader();
    if (cookie) headers.Cookie = cookie;
    if (referer) headers.Referer = referer;
    return headers;
  }

  async _json(path, { params = null, csrf = true, referer = '', method = 'GET', body = null } = {}) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const url = this._url(path, params, csrf).toString();
      const headers = this._headers(referer || this.baseUrl + '/');
      let payload = body;
      if (body && typeof body === 'object') {
        payload = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }
      const response = await rawRequest(url, {
        method,
        headers,
        body: payload,
        timeout: this.timeout,
        webvpn: this.webvpn,
        getRoute: this.getRoute,
      });
      this.setCookieHeader(response.headers['set-cookie']);
      const contentType = String(response.headers['content-type'] || '').toLowerCase();
      const text = response.body.toString('utf8').replace(/^\uFEFF/, '').trim();
      if (contentType.includes('text/html') || /^<!doctype html|^<html/i.test(text)) {
        throw new SessionExpired();
      }
      if (response.statusCode >= 400) {
        throw new SmartClassError(`站点返回 HTTP ${response.statusCode}：${path}`);
      }
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new SmartClassError(`接口返回了无法解析的内容（${path}）。`);
      }
      if (data && String(data.status) === '302' && /login\.aspx/i.test(String(data.localtion || data.location || ''))) {
        throw new SessionExpired();
      }
      if (data && data.Success === false) {
        const message = String(data.Message || '接口请求失败');
        if (attempt === 0 && csrf && message.includes('验证')) {
          await this.syncClock();
          continue;
        }
        throw new ApiError(message);
      }
      return data;
    }
    throw new SmartClassError('接口校验失败，请稍后重试。');
  }

  async createGuid() {
    const data = await this._json('/Scan/ScanLogin/CreateGuid', {
      params: { hber: Math.random() },
      csrf: false,
      referer: `${this.baseUrl}/Login.aspx`,
    });
    if (!data.Value || !data.Value.guid) throw new SmartClassError('无法创建登录二维码。');
    return data.Value;
  }

  async pollLogin(guid) {
    const data = await this._json('/Scan/ScanLogin/GetStatus', {
      params: { guid, hber: Math.random() },
      csrf: false,
      referer: `${this.baseUrl}/Login.aspx`,
    });
    if (!data.Value) throw new SmartClassError('登录状态响应异常。');
    return data.Value;
  }

  async whoami() {
    if (!this.hasAuthCookie()) return null;
    const data = await this._json('/Webapi/V1/User/GetCurrentUser', {
      referer: `${this.baseUrl}/Default.aspx`,
    });
    return data.Value || null;
  }

  async getSchoolYears() {
    const data = await this._json('/SchoolYear/Select', {
      csrf: true,
      referer: `${this.baseUrl}/UserSpace/CourseCenter.aspx`,
    });
    return normalizeSemesters(data.Value ?? data.Data ?? data);
  }

  async getMyVideos({ sort = 'StartTime', order = 1, pageSize = 50 } = {}) {
    if (!this.hasAuthCookie()) throw new SessionExpired();
    const items = [];
    const seen = new Set();
    let total = 0;
    for (let page = 1; page <= 100; page += 1) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const data = await this._json('/Webapi/V1/Video/GetMyVideoList', {
          params: { PageSize: pageSize, PageNumber: page, Sort: sort, Order: order },
          referer: `${this.baseUrl}/UserSpace/CourseList.aspx`,
        });
        const value = data.Value;
        if (!value || !Array.isArray(value.Data)) throw new SmartClassError('课程列表响应异常。');
        total = Number(value.TotalCount) || 0;
        let fresh = 0;
        for (const row of value.Data) {
          const key = String(row.NewID || row.VideoID || '');
          if (key && seen.has(key)) continue;
          if (key) seen.add(key);
          items.push(sanitizeCourse(row));
          fresh += 1;
        }
        if (!value.Data.length || fresh === 0 || items.length >= total) return items;
        break;
      }
    }
    return items;
  }

  async getVideoInfo(newId) {
    const data = await this._json('/Video/GetVideoInfoDtoByID', {
      params: { NewId: newId, isGetLink: 'true', isloadstudent: 'true' },
      referer: `${this.baseUrl}/PlayPages/Video.aspx?NewID=${newId}`,
    });
    const info = data.Value;
    if (!info) throw new SmartClassError('没有找到这条录播，可能已被删除。');
    if (info.HasVideoPassword) throw new SmartClassError('这条录播启用了播放密码，桌面版暂未支持密码/答题流程。');
    return info;
  }

  async discoverSegments(info) {
    const rawSegments = Array.isArray(info.VideoSegmentInfo) ? info.VideoSegmentInfo : [];
    const segments = [];
    let notFoundCount = 0;
    let firstNotFoundPos = -1;
    for (let pos = 0; pos < rawSegments.length; pos += 1) {
      const segment = rawSegments[pos];
      const indexUrl = segment.IndexJsonFileUri;
      if (!indexUrl) continue;
      const response = await rawRequest(indexUrl, {
        headers: { Referer: `${this.baseUrl}/` },
        timeout: this.timeout,
        webvpn: this.webvpn,
        getRoute: this.getRoute,
      });
      if (response.statusCode === 404) {
        notFoundCount += 1;
        if (firstNotFoundPos < 0) firstNotFoundPos = pos + 1;
        continue;
      }
      if (response.statusCode !== 200) throw new SmartClassError(`读取第 ${pos + 1} 段清单失败（HTTP ${response.statusCode}）。`);
      const idx = parseIndexJson(response.body.toString('utf8'));
      const parsed = new URL(indexUrl);
      const dir = parsed.pathname.replace(/[^/]*$/, '');
      const names = [...TRACK_ORDER, ...Object.keys(idx).filter((key) => !TRACK_ORDER.includes(key))];
      const tracks = [];
      for (const name of names) {
        const obj = idx[name];
        if (!obj || typeof obj !== 'object') continue;
        const src = String(obj.Src || '').trim();
        if (!src) continue;
        const encoded = src.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
        const url = `${parsed.origin}${dir}${encoded}${parsed.search}`;
        tracks.push({
          name,
          src,
          url,
          width: Number(obj.Width) || 0,
          height: Number(obj.Height) || 0,
          startTime: Number(obj.StartTime) || 0,
          size: null,
        });
      }
      segments.push({
        index: pos + 1,
        segId: String(segment.ID || ''),
        duration: segment.Duration == null ? null : Number(segment.Duration),
        resourceMode: segment.ResourceMode ?? null,
        indexUrl: indexUrl.split('?')[0],
        tracks,
      });
    }
    if (!segments.length && notFoundCount > 0) {
      throw new SmartClassError(`该录播第 ${firstNotFoundPos} 段清单返回 HTTP 404，视频文件可能已被学校服务器清理或下架。`);
    }
    return deduplicateResourceModeSegments(segments);
  }

  async probeTrack(track) {
    try {
      const response = await rawRequest(track.url, {
        method: 'HEAD',
        headers: { Referer: `${this.baseUrl}/` },
        timeout: 20000,
        webvpn: this.webvpn,
        getRoute: this.getRoute,
      });
      const length = Number(response.headers['content-length']);
      if (response.statusCode >= 200 && response.statusCode < 400 && Number.isFinite(length) && length > 0) {
        track.size = length;
      }
    } catch {
      // 某些 CDN 不允许 HEAD；下载开始时仍可从 GET 响应取得长度。
    }
    return track;
  }
}

async function inspectVideo(client, newId) {
  const info = await client.getVideoInfo(newId);
  const segments = await client.discoverSegments(info);
  if (!segments.length) throw new SmartClassError('这条录播没有可解析的本地视频分段（可能是云端点播或尚未转码完成）。');
  await Promise.all(segments.flatMap((segment) => segment.tracks).map((track) => client.probeTrack(track)));
  const modes = {};
  for (const mode of ['auto', 'VGA', 'all']) {
    const { groups, labels } = chooseTracks(segments, mode);
    modes[mode] = {
      files: groups.reduce((sum, group) => sum + group.length, 0),
      bytes: groups.flat().reduce((sum, track) => sum + (track.size || 0), 0),
      labels,
    };
  }
  return { info, segments, modes };
}

function publicInfo(info) {
  return {
    NewID: info.NewID || info.NewId || '',
    Title: String(info.Title || '录播'),
    StartTime: String(info.StartTime || ''),
    StopTime: String(info.StopTime || ''),
    Duration: Number(info.Duration) || 0,
    Teachers: Array.isArray(info.TeacherList) ? info.TeacherList.map((t) => t.Name).filter(Boolean) : [],
    TeachingBuildingName: String(info.TeachingBuildingName || ''),
    ClassRoomName: String(info.ClassRoomName || ''),
    IsPublic: Boolean(info.IsPublic),
  };
}

function normalizeSemesters(payload) {
  const list = value => {
    if (Array.isArray(value)) return value;
    const rows = value?.Value || value?.Data || value?.Rows || value?.SchoolYears || value?.SchoolYearList;
    return Array.isArray(rows) ? rows : [];
  };
  const date = value => {
    const match = String(value || '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!match) return '';
    const iso = [match[1], ...match.slice(2).map(n => n.padStart(2, '0'))].join('-');
    const day = new Date(iso + 'T00:00Z');
    return Number.isFinite(day.getTime()) && day.toISOString().startsWith(iso) ? iso : '';
  };
  const semesters = new Map();
  for (const year of list(payload)) {
    if (!year) continue;
    const children = year.ChildList || year.Semesters || year.SemesterList || year.SemesterInfos || year.SemesterDtos || year.Semester || year.Children;
    for (const item of Array.isArray(children) ? children : [year]) {
      if (!item) continue;
      const startDate = date(item.StartDate || item.StartTime || item.BeginDate || item.BeginTime || item.startDate);
      const stopDate = date(item.StopDate || item.EndDate || item.EndTime || item.StopTime || item.stopDate || item.endDate);
      if (!startDate || stopDate < startDate) continue;
      const schoolYearName = String(item.SchoolYearName || year.SchoolYearName || year.SchoolYear || year.Name || year.schoolYearName || '');
      const rawSemName = String(item.SemeSterName || item.SemesterName || item.semesterName || item.ShowName || item.Name || '');
      const semesterName = /^\d+$/.test(rawSemName) ? `第 ${rawSemName} 学期` : rawSemName;
      const semesterId = String(item.SemeSterID ?? item.SemesterId ?? item.SemesterID ?? item.semesterId ?? item.ID ?? item.Id ?? item.Value ?? startDate);
      semesters.set(startDate, { schoolYearName, semesterId, semesterName, startDate, stopDate });
    }
  }
  return [...semesters.values()].sort((a, b) => b.startDate.localeCompare(a.startDate));
}

function catalogSemesters(catalog) {
  const { sessionDate } = require('./aggregation');
  const dates = [...new Set(catalog.map(item => sessionDate(item)))].filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort();
  const terms = [];
  for (const date of dates) {
    const prior = terms.at(-1);
    if (!prior || Date.parse(date) - Date.parse(prior.stopDate) > 35 * 86400000) {
      terms.push({ schoolYearName: '', semesterId: date, semesterName: '本机录播 · ' + date,
        startDate: date, stopDate: date, inferred: true });
    } else prior.stopDate = date;
  }
  return terms.reverse();
}

function campusMeetings(catalog, { semesterStartDate, semesterStopDate, week, semesters = [] } = {}) {
  const { groupByMeeting, teachingWeek } = require('./weekly-synthesis-service');
  const { deriveCourseName } = require('./aggregation');
  const meetings = groupByMeeting(catalog, { semesterStartDate });
  return meetings.flatMap(meeting => {
    const { date, periods, lectures, block, classroom, stopTime } = meeting;
    const term = semesters.find(s => s.startDate <= date && date <= s.stopDate);
    const teaching = meeting.teachingWeek || teachingWeek(date, term?.startDate);
    if ((semesterStartDate && date < semesterStartDate) || (semesterStopDate && date > semesterStopDate)
      || (week && teaching !== Number(week))) return [];
    const first = lectures[0];
    const contiguous = periods.every((n, i) => n && n === periods[0] + i);
    const periodRange = contiguous ? (periods.length > 1 ? periods[0] + '-' + periods.at(-1) : String(periods[0])) : '';
    const seconds = lecture => Math.max(0, Number(lecture.Duration || lecture.media?.duration) || 0);
    const totalDuration = lectures.reduce((sum, lecture) => sum + seconds(lecture), 0);
    const played = lectures.reduce((sum, l) => {
      const duration = seconds(l);
      return sum + (l.media?.completed ? duration : Math.min(duration, Number(l.media?.position) || 0));
    }, 0);
    return [{
      ...meeting, teachingWeek: teaching, courseName: deriveCourseName(first), teacher: first.Teachers || '',
      room: [first.TeachingBuildingName, classroom].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' '),
      timeBand: ({ 上午: 'morning', 下午: 'afternoon', 晚上: 'evening' })[block] || 'morning',
      periodRange, stopTime, totalDuration, progress: totalDuration ? Math.max(0, played / totalDuration) : 0,
    }];
  });
}

function searchCampus(query, { catalog, notes, studies, documents }) {
  const { deriveCourseName, courseKey } = require('./aggregation');
  const term = query.trim().toLowerCase();
  if (!term) return [];
  const byId = new Map(catalog.map(l => [String(l.NewID), l]));
  const hits = [];
  const matches = text => String(text || '').toLowerCase().includes(term);
  function hit(kind, id, title, body, positionMs = 0, docId = null) {
    const lectureId = String(id || '');
    const lecture = byId.get(lectureId);
    const text = String(body || '').replace(/\s+/g, ' ');
    const start = Math.max(0, text.toLowerCase().indexOf(term) - 30);
    hits.push({ kind, lectureId, courseKey: lecture ? courseKey(lecture) : '', title,
      snippet: (start ? '…' : '') + text.slice(start, start + 110),
      positionMs: Math.max(0, Math.round(positionMs) || 0), docId });
  }
  const seen = new Set();
  for (const lecture of catalog) {
    const title = deriveCourseName(lecture);
    const key = courseKey(lecture);
    const detail = [lecture.Teachers, lecture.Title, lecture.StartTime, lecture.ClassRoomName, lecture.Tags].join(' ');
    if (seen.has(key) || !matches(title + ' ' + detail)) continue;
    hit('course', lecture.NewID, title, detail);
    seen.add(key);
    if (seen.size >= 20) break;
  }
  for (const note of notes.filter(n => matches(n.body)).slice(0, 20)) {
    hit('note', note.lectureId, deriveCourseName(byId.get(note.lectureId)) || '课堂笔记', note.body, note.positionMs);
  }
  let count = 0;
  for (const [id, result] of studies) {
    const title = deriveCourseName(byId.get(id));
    const segments = result.transcript?.segments || result.transcript?.chunks || [];
    for (const item of segments) {
      if (!matches(item.text || item.body)) continue;
      hit('transcript', id, title, item.text || item.body, item.startMs ?? item.start * 1000);
      if (++count >= 24) break;
    }
    const section = result.sections?.find(s => matches([s.title, s.summary, s.body].join(' ')));
    if (section || matches(result.overview)) {
      const ref = result.evidence?.find(e => section?.evidence?.includes(e.id));
      count++;
      hit('summary', id, title, section ? [section.title, section.summary, section.body].join(' ') : result.overview,
        section?.startMs ?? ref?.startMs ?? section?.start * 1000);
    }
    if (count >= 24) break;
  }
  for (const row of documents) {
    const doc = row.doc || {};
    const item = doc.evidence?.find(e => matches(e.text || e.caption));
    const section = doc.sections?.find(s => matches(s.title + ' ' + s.body));
    const match = section || [doc.glossary, doc.derivations, doc.conceptGraph, doc.quiz]
      .flat().find(entry => entry && Object.values(entry).some(text => typeof text === 'string' && matches(text)));
    const ref = item || doc.evidence?.find(e => match?.evidence?.includes(e.id)) || doc.evidence?.[0];
    const passage = item ? item.text || item.caption : match && Object.values(match).filter(v => typeof v === 'string').join(' ');
    hit('knowledge', ref?.lectureId || row.lectureIds[0], row.title, passage || doc.overview, ref?.startMs, row.id);
    hits.at(-1).courseKey = row.courseKey;
  }
  return hits;
}

module.exports = {
  catalogSemesters,
  normalizeSemesters,
  campusMeetings,
  searchCampus,
  DEFAULT_BASE_URL,
  DEFAULT_CSRF_KEY,
  QR_PAYLOAD_TEMPLATE,
  USER_AGENT,
  TRACK_ORDER,
  DEFAULT_DNS_SERVERS,
  SmartClassError,
  SessionExpired,
  ApiError,
  WebVpnError,
  WebVpnAuthRequired,
  WebVpnExpired,
  WebVpnAuthError,
  NetworkError,
  PauseRequested,
  parseDnsServers,
  isFakeIp,
  DirectResolver,
  dnsResolver,
  keepAliveHttpAgent,
  keepAliveHttpsAgent,
  csrfToken,
  humanSize,
  humanDuration,
  safeFilename,
  parseIndexJson,
  parseCookieHeader,
  mergeCookieHeaders,
  isCampusHost,
  sanitizeCourse,
  deduplicateResourceModeSegments,
  chooseTracks,
  openRequest,
  requestWithRedirects,
  openStream,
  rawRequest,
  SmartClassClient,
  inspectVideo,
  publicInfo,
};
