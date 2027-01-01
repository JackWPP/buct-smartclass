'use strict';

const crypto = require('node:crypto');
const { URL } = require('node:url');
const {
  SmartClassError,
  WebVpnError,
  WebVpnAuthRequired,
  WebVpnExpired,
  WebVpnAuthError,
  NetworkError,
  USER_AGENT,
  rawRequest,
  mergeCookieHeaders,
} = require('./core');

const WEBVPN_HOST = 'w.buct.edu.cn';
const SSO_HOST = 'sidportal.buct.edu.cn';
const WEBVPN_SERVICE = 'https://w.buct.edu.cn/login?cas_login=true';
const WEBVPN_KEY = Buffer.from('wrdvpnisthebest!', 'utf8');
const WEBVPN_TICKET_PREFIX = 'wengine_vpn_ticket';

function webvpnTokenForHost(host) {
  const target = String(host || '').trim().toLowerCase();
  if (!target) throw new WebVpnError('WebVPN 目标主机名为空。');
  const cipher = crypto.createCipheriv('aes-128-cfb', WEBVPN_KEY, WEBVPN_KEY);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(target, 'utf8'), cipher.final()]);
  return Buffer.concat([WEBVPN_KEY, encrypted]).toString('hex');
}

let cachedSidPortalToken = null;
function sidportalToken() {
  if (!cachedSidPortalToken) cachedSidPortalToken = webvpnTokenForHost(SSO_HOST);
  return cachedSidPortalToken;
}

function encryptSsoPassword(croyptoBase64, password) {
  let key;
  try {
    key = Buffer.from(String(croyptoBase64 || ''), 'base64');
  } catch {
    throw new WebVpnAuthError('统一身份认证加密参数无效（croypto 无法解码）。');
  }
  if (key.length !== 16) throw new WebVpnAuthError('统一身份认证加密参数无效（croypto 不是 16 字节密钥）。');
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(String(password), 'utf8'), cipher.final()]).toString('base64');
}

function webvpnUrlForTarget(target) {
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    throw new WebVpnError('WebVPN 目标 URL 无效。');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new WebVpnError(`WebVPN 不支持的目标协议：${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (host === WEBVPN_HOST) return parsed.toString();
  const scheme = parsed.protocol.slice(0, -1);
  let protocol = scheme;
  if (parsed.port && !((scheme === 'http' && parsed.port === '80') || (scheme === 'https' && parsed.port === '443'))) {
    protocol = `${scheme}-${parsed.port}`;
  }
  const path = parsed.pathname && parsed.pathname.startsWith('/') ? parsed.pathname : `/${parsed.pathname || ''}`;
  const token = webvpnTokenForHost(host);
  return `https://${WEBVPN_HOST}/${protocol}/${token}${path}${parsed.search}`;
}

function isPortalLoginUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = (parsed.hostname || '').toLowerCase();
  const path = parsed.pathname || '';
  if (host === WEBVPN_HOST) {
    if (path === '/login' || path.startsWith('/login/')) return true;
    const wrapped = `/https/${sidportalToken()}/login`;
    if (path === wrapped || path.startsWith(`${wrapped}/`)) return true;
  }
  if (host === SSO_HOST && (path === '/login' || path.startsWith('/login/'))) return true;
  return false;
}

function rewriteWebVpnLocation(currentUrl, rawLocation) {
  let raw = String(rawLocation || '').trim();
  if (!raw) return raw;
  if (raw.startsWith('//')) raw = `https:${raw}`;
  let parsed = null;
  try {
    parsed = new URL(raw);
  } catch {
    parsed = null;
  }
  if (parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    const host = parsed.hostname.toLowerCase();
    if (host === WEBVPN_HOST) {
      if (isPortalLoginUrl(parsed.toString())) throw new WebVpnExpired();
      return parsed.toString();
    }
    if (host === SSO_HOST) throw new WebVpnExpired('WebVPN 会话已失效，需要重新认证。');
    if (host === 'smartclass.cn' || host.endsWith('.smartclass.cn')) return webvpnUrlForTarget(parsed.toString());
    throw new NetworkError(`站点跳转到了不受信任的地址：${host}`, 'UNTRUSTED_REDIRECT');
  }
  const current = new URL(currentUrl);
  if ((current.hostname || '').toLowerCase() !== WEBVPN_HOST) return raw;
  if (raw.startsWith('?')) return new URL(raw, currentUrl).toString();
  if (raw.startsWith('/')) {
    let full;
    if (raw.startsWith('/https/') || raw.startsWith('/https-')) {
      full = `https://${WEBVPN_HOST}${raw}`;
    } else {
      const match = current.pathname.match(/^(\/https(?:-\d+)?\/[0-9a-f]+)/i);
      full = match ? `https://${WEBVPN_HOST}${match[1]}${raw}` : `https://${WEBVPN_HOST}${raw}`;
    }
    if (isPortalLoginUrl(full)) throw new WebVpnExpired();
    return full;
  }
  return new URL(raw, currentUrl).toString();
}

function extractTicketCookies(setCookies) {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  const tickets = [];
  for (const raw of list) {
    const first = String(raw).split(';')[0].trim();
    const idx = first.indexOf('=');
    if (idx <= 0) continue;
    const name = first.slice(0, idx).trim();
    const value = first.slice(idx + 1).trim();
    if (name.startsWith(WEBVPN_TICKET_PREFIX) && value) tickets.push([name, value]);
  }
  return tickets;
}

function decodeHtml(value) {
  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    if (lower.startsWith('#x')) return String.fromCharCode(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCharCode(Number.parseInt(lower.slice(1), 10));
    return match;
  });
}

function htmlField(body, fieldId) {
  const escaped = String(fieldId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`id=["']${escaped}["'][^>]*>([^<]*)<`, 'i').exec(String(body || ''));
  return match ? decodeHtml(match[1]).trim() : null;
}

function defaultCookiePath(pathname) {
  const path = pathname || '/';
  if (!path.startsWith('/')) return '/';
  const idx = path.lastIndexOf('/');
  return idx <= 0 ? '/' : path.slice(0, idx);
}

function cookiePathMatches(requestPath, cookiePath) {
  if (!cookiePath || cookiePath === '/') return true;
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

class CookieJar {
  constructor(cookies = []) {
    this.cookies = new Map();
    for (const cookie of cookies) {
      if (!cookie || !cookie.name || !cookie.value || !cookie.domain) continue;
      this._put({
        name: String(cookie.name),
        value: String(cookie.value),
        domain: String(cookie.domain).toLowerCase().replace(/^\./, ''),
        path: String(cookie.path || '/'),
        hostOnly: Boolean(cookie.hostOnly),
        secure: Boolean(cookie.secure),
        expiresAt: cookie.expiresAt == null ? null : Number(cookie.expiresAt),
      });
    }
  }

  _key(cookie) {
    return `${cookie.name}\u0000${cookie.domain}\u0000${cookie.path}`;
  }

  _put(cookie) {
    this.cookies.set(this._key(cookie), cookie);
  }

  setFromResponse(url, setCookies) {
    const parsedUrl = new URL(url);
    const host = parsedUrl.hostname.toLowerCase();
    const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    for (const raw of list) {
      const parts = String(raw).split(';');
      const first = parts.shift() || '';
      const idx = first.indexOf('=');
      if (idx <= 0) continue;
      const name = first.slice(0, idx).trim();
      const value = first.slice(idx + 1).trim();
      const attrs = {};
      for (const part of parts) {
        const eq = part.indexOf('=');
        const key = (eq >= 0 ? part.slice(0, eq) : part).trim().toLowerCase();
        attrs[key] = eq >= 0 ? part.slice(eq + 1).trim() : '';
      }
      const domain = attrs.domain ? attrs.domain.toLowerCase().replace(/^\./, '') : host;
      if (!(host === domain || host.endsWith(`.${domain}`))) continue;
      const path = attrs.path || defaultCookiePath(parsedUrl.pathname);
      const cookie = { name, domain, path, value, hostOnly: !attrs.domain, secure: 'secure' in attrs, expiresAt: null };
      if (attrs.expires) {
        const time = Date.parse(attrs.expires);
        if (Number.isFinite(time)) cookie.expiresAt = time;
      }
      if (attrs['max-age'] !== undefined) {
        const seconds = Number(attrs['max-age']);
        if (Number.isFinite(seconds)) cookie.expiresAt = Date.now() + seconds * 1000;
      }
      if (!value || (cookie.expiresAt != null && cookie.expiresAt <= Date.now())) {
        for (const [key, existing] of this.cookies.entries()) {
          if (existing.name === name && existing.domain === domain && existing.path === path) this.cookies.delete(key);
        }
        continue;
      }
      this._put(cookie);
    }
  }

  headerFor(url) {
    const parsedUrl = new URL(url);
    const host = parsedUrl.hostname.toLowerCase();
    const path = parsedUrl.pathname || '/';
    const now = Date.now();
    return [...this.cookies.values()]
      .filter((cookie) => {
        if (cookie.expiresAt != null && cookie.expiresAt <= now) return false;
        const domainMatches = cookie.hostOnly
          ? host === cookie.domain
          : host === cookie.domain || host.endsWith(`.${cookie.domain}`);
        return domainMatches && cookiePathMatches(path, cookie.path);
      })
      .sort((a, b) => b.path.length - a.path.length)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ');
  }

  dump() {
    return [...this.cookies.values()]
      .filter((cookie) => {
        if (cookie.name.startsWith(WEBVPN_TICKET_PREFIX)) return false;
        if (cookie.domain === WEBVPN_HOST || cookie.domain.endsWith(`.${WEBVPN_HOST}`)) return false;
        return cookie.domain === 'buct.edu.cn' || cookie.domain.endsWith('.buct.edu.cn');
      })
      .map((cookie) => ({ ...cookie }));
  }
}

function assertAllowedSsoUrl(url) {
  const host = new URL(url).hostname.toLowerCase();
  if (host !== SSO_HOST && host !== WEBVPN_HOST) {
    throw new WebVpnAuthError(`统一身份认证跳转到了不受信任的地址：${host}`);
  }
}

class SsoBrowser {
  constructor(manager, cookies = []) {
    this.manager = manager;
    this.jar = new CookieJar(cookies);
  }

  async raw(url, { method = 'GET', headers = {}, form = null, jsonBody = null } = {}) {
    assertAllowedSsoUrl(url);
    const requestHeaders = {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...headers,
    };
    let body = null;
    if (form) {
      body = new URLSearchParams(form).toString();
      requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (jsonBody) {
      body = JSON.stringify(jsonBody);
      requestHeaders['Content-Type'] = 'application/json';
    }
    const cookie = this.jar.headerFor(url);
    if (cookie) requestHeaders.Cookie = mergeCookieHeaders(requestHeaders.Cookie, cookie);
    const response = await rawRequest(url, {
      method,
      headers: requestHeaders,
      body,
      timeout: this.manager.timeout,
      redirects: 0,
    });
    const setCookies = Array.isArray(response.headers['set-cookie'])
      ? response.headers['set-cookie']
      : response.headers['set-cookie'] ? [response.headers['set-cookie']] : [];
    this.jar.setFromResponse(url, setCookies);
    return {
      status: response.statusCode,
      headers: response.headers,
      body: response.body,
      text: response.body.toString('utf8'),
      tickets: extractTicketCookies(setCookies),
    };
  }

  async follow(startUrl, { method = 'GET', form = null, headers = {}, maxHops = 10 } = {}) {
    let url = startUrl;
    let currentMethod = method;
    let currentForm = form;
    const tickets = [];
    for (let hop = 0; hop < maxHops; hop += 1) {
      const result = await this.raw(url, { method: currentMethod, form: currentForm, headers });
      tickets.push(...result.tickets);
      const location = result.headers.location;
      if (result.status >= 300 && result.status < 400 && location) {
        url = new URL(location, url).toString();
        assertAllowedSsoUrl(url);
        currentMethod = 'GET';
        currentForm = null;
        continue;
      }
      return { ...result, url, tickets };
    }
    throw new WebVpnAuthError('统一身份认证跳转次数过多。');
  }

  async postJson(url, payload) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const random = crypto.randomBytes(32);
    let key = '';
    for (let i = 0; i < 32; i += 1) key += alphabet[random[i] % alphabet.length];
    const encoded = Buffer.from(key, 'ascii').toString('base64');
    const half = Math.floor(encoded.length / 2);
    const csrfValue = encoded.slice(0, half) + encoded + encoded.slice(half);
    const headers = {
      Accept: 'application/json, text/plain, */*',
      Referer: `https://${SSO_HOST}/login`,
      'sid-language': 'zh_CN',
      'Csrf-Key': key,
      'Csrf-Value': crypto.createHash('md5').update(csrfValue, 'ascii').digest('hex'),
    };
    const response = await this.raw(url, { method: 'POST', headers, jsonBody: payload });
    let data = {};
    try {
      const parsed = JSON.parse(response.text);
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch {
      // 保留空对象，由调用方报告错误。
    }
    return { status: response.status, data };
  }
}

class WebVpnManager {
  constructor({ store = null, timeout = 25000, verbose = false, browserFactory = null, deferLoad = false } = {}) {
    this.store = store;
    this.timeout = timeout;
    this.verbose = verbose;
    this.browserFactory = browserFactory;
    this.ticketName = null;
    this.ticketValue = null;
    this.ssoCookies = [];
    this.lastValidatedAt = null;
    this.lastState = 'missing';
    this.lastDetail = '尚未保存 WebVPN ticket';
    this.pendingSms = null;
    this._persistQueue = null;
    if (!deferLoad) this._load(store?.load());
  }

  async hydrate() {
    const pending = this._persistQueue;
    const data = typeof this.store?.loadAsync === 'function' ? await this.store.loadAsync() : this.store?.load();
    if (pending === this._persistQueue) this._load(data);
  }

  _load(data) {
    if (!data) return;
    const name = typeof data.ticketName === 'string' ? data.ticketName : '';
    const value = typeof data.ticketValue === 'string' ? data.ticketValue : '';
    if (name.startsWith(WEBVPN_TICKET_PREFIX) && value) {
      this.ticketName = name;
      this.ticketValue = value;
    }
    if (Array.isArray(data.ssoCookies)) {
      this.ssoCookies = data.ssoCookies.filter((cookie) => cookie && cookie.name && cookie.value && cookie.domain);
    }
    this.lastValidatedAt = data.lastValidatedAt || null;
    this.lastState = this.hasTicket ? (data.lastState || 'unchecked') : 'missing';
    this.lastDetail = data.lastDetail || (this.hasTicket ? '已保存 WebVPN 凭据，尚未验证。' : '尚未保存 WebVPN ticket');
  }

  _createBrowser(cookies = []) {
    return this.browserFactory ? this.browserFactory(cookies) : new SsoBrowser(this, cookies);
  }

  _persist() {
    if (!this.store) return;
    const data = this.hasTicket || this.ssoCookies.length ? {
      version: 1,
      portalHost: WEBVPN_HOST,
      ticketName: this.ticketName,
      ticketValue: this.ticketValue,
      ssoCookies: this.ssoCookies,
      lastState: this.lastState,
      lastDetail: this.lastDetail,
      lastValidatedAt: this.lastValidatedAt,
      updatedAt: new Date().toISOString(),
    } : null;
    if (typeof this.store.saveAsync === 'function') return this._persistAsync(data);
    if (data) this.store.save(data);
    else this.store.clear();
  }

  _persistAsync(data) {
    const write = () => data ? this.store.saveAsync(data) : this.store.clear();
    this._persistQueue = (this._persistQueue || Promise.resolve()).then(write, write);
    return this._persistQueue;
  }

  flushPersist() {
    return this._persistQueue || Promise.resolve();
  }

  get hasTicket() {
    return Boolean(this.ticketName && this.ticketValue);
  }

  cookieHeader() {
    return this.hasTicket ? `${this.ticketName}=${this.ticketValue}` : '';
  }

  wrapUrl(url) {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() === WEBVPN_HOST) return parsed.toString();
    return webvpnUrlForTarget(url);
  }

  rewriteLocation(currentUrl, rawLocation) {
    return rewriteWebVpnLocation(currentUrl, rawLocation);
  }

  describe() {
    const state = this.hasTicket
      ? (this.lastState && this.lastState !== 'missing' ? this.lastState : 'unchecked')
      : 'missing';
    return {
      state,
      detail: this.lastDetail,
      hasTicket: this.hasTicket,
      configured: this.hasTicket,
      ssoSaved: this.ssoCookies.length > 0,
      lastValidatedAt: this.lastValidatedAt || null,
    };
  }

  clear() {
    this.ticketName = null;
    this.ticketValue = null;
    this.ssoCookies = [];
    this.lastValidatedAt = null;
    this.lastState = 'missing';
    this.lastDetail = '尚未保存 WebVPN ticket';
    this.pendingSms = null;
    return this._persist();
  }

  cancelPendingSms() {
    this.pendingSms = null;
  }

  adoptTicket(name, value, { keepSso = true, detail = 'WebVPN ticket 有效' } = {}) {
    if (!String(name).startsWith(WEBVPN_TICKET_PREFIX) || !String(value || '').trim()) {
      throw new WebVpnAuthError('无效的 WebVPN ticket。');
    }
    this.ticketName = String(name).trim();
    this.ticketValue = String(value).trim();
    if (!keepSso) this.ssoCookies = [];
    this.lastValidatedAt = new Date().toISOString();
    this.lastState = 'valid';
    this.lastDetail = detail;
    return this._persist();
  }

  absorbSetCookies(setCookies) {
    const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
    const kept = [];
    const warnPersist = () => console.warn('[BUCT] 无法保存更新后的 WebVPN 凭据。');
    for (const raw of list) {
      const first = String(raw).split(';')[0].trim();
      const idx = first.indexOf('=');
      if (idx <= 0) {
        kept.push(raw);
        continue;
      }
      const name = first.slice(0, idx).trim();
      const value = first.slice(idx + 1).trim();
      if (!name.startsWith(WEBVPN_TICKET_PREFIX)) {
        kept.push(raw);
        continue;
      }
      if (value) {
        if (name !== this.ticketName || value !== this.ticketValue) {
          this.adoptTicket(name, value, { keepSso: true })?.catch(warnPersist);
        }
      } else if (name === this.ticketName) {
        this.ticketName = null;
        this.ticketValue = null;
        this.lastState = 'expired';
        this.lastDetail = 'WebVPN ticket 已失效，需要重新认证。';
        this._persist()?.catch(warnPersist);
      }
    }
    return kept;
  }

  async ensureTicket() {
    if (this.hasTicket) return;
    if (this.ssoCookies.length) {
      let renewed = false;
      try {
        renewed = await this.renewSilently();
      } catch {
        renewed = false;
      }
      if (renewed) return;
    }
    throw new WebVpnAuthRequired('尚未完成 WebVPN 认证，请先登录 WebVPN 统一身份认证或导入 ticket。');
  }

  async validateTicket(name, value) {
    const url = webvpnUrlForTarget('https://buct.smartclass.cn/UserSpace/CourseList.aspx');
    let response;
    try {
      response = await rawRequest(url, {
        headers: { Cookie: `${name}=${value}`, Accept: 'text/html,*/*' },
        timeout: Math.min(this.timeout, 15000),
        redirects: 0,
      });
    } catch (error) {
      return { valid: false, offline: true, error };
    }
    const tickets = extractTicketCookies(response.headers['set-cookie']);
    const rotated = tickets.length ? tickets[tickets.length - 1] : [null, null];
    const status = response.statusCode || 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      let resolved;
      try {
        resolved = new URL(location, url).toString();
      } catch {
        return { valid: false, rotatedName: null, rotatedValue: null };
      }
      if (isPortalLoginUrl(resolved)) return { valid: false, rotatedName: null, rotatedValue: null };
      return { valid: true, rotatedName: rotated[0], rotatedValue: rotated[1] };
    }
    if (status >= 200 && status < 300) {
      const text = response.body.toString('utf8');
      const lowered = text.toLowerCase();
      if (text.includes('统一身份认证平台') || (lowered.includes('cas_login') && !text.includes('录播课堂'))) {
        return { valid: false, rotatedName: null, rotatedValue: null };
      }
      if (text.includes('录播课堂') || lowered.includes('smartclass') || text.includes('PowerCreator') || lowered.includes('login.aspx')) {
        return { valid: true, rotatedName: rotated[0], rotatedValue: rotated[1] };
      }
      return { valid: false, rotatedName: null, rotatedValue: null };
    }
    return { valid: false, rotatedName: null, rotatedValue: null };
  }

  async _setState(state, detail) {
    this.lastState = state;
    this.lastDetail = detail;
    // A missing in-memory ticket can also mean the saved file is still locked.
    if (state !== 'missing' || this.hasTicket || this.ssoCookies.length) await this._persist();
    return { state, detail };
  }

  async validateSaved() {
    const hadTicket = this.hasTicket;
    const check = hadTicket ? await this.validateTicket(this.ticketName, this.ticketValue) : null;
    if (check?.valid) {
      if (check.rotatedName && check.rotatedValue
        && (check.rotatedName !== this.ticketName || check.rotatedValue !== this.ticketValue)) {
        await this.adoptTicket(check.rotatedName, check.rotatedValue, { keepSso: true });
      } else {
        this.lastValidatedAt = new Date().toISOString();
        this.lastState = 'valid';
        this.lastDetail = 'WebVPN ticket 有效。';
        await this._persist();
      }
      return { state: 'valid', detail: 'WebVPN ticket 有效。' };
    }
    let session;
    try {
      session = await this._findRenewedSession();
    } catch (error) {
      if (!hadTicket) return this._setState('missing', '尚未保存 WebVPN ticket。');
      if (check.offline || (error && (error.code === 'NETWORK_ERROR' || error.code === 'NETWORK_TIMEOUT'))) {
        return this._setState('offline', '无法验证 WebVPN ticket（网络不可用）。');
      }
      return this._setState('expired', `WebVPN ticket 已失效：${error.message}`);
    }
    if (session) {
      const detail = 'WebVPN ticket 已通过 SSO 会话静默续签。';
      await this._adoptSession(session, detail);
      return { state: 'valid', detail };
    }
    if (!hadTicket) return this._setState('missing', '尚未保存 WebVPN ticket。');
    if (check.offline) return this._setState('offline', '无法验证 WebVPN ticket（网络不可用）。');
    return this._setState('expired', 'WebVPN ticket 已失效，请重新执行 WebVPN 认证。');
  }

  async importTicket(cookieText) {
    let raw = String(cookieText || '').trim();
    if (raw.toLowerCase().startsWith('cookie:')) raw = raw.slice(7).trim();
    let found = null;
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name.startsWith(WEBVPN_TICKET_PREFIX) && value) {
        found = [name, value];
        break;
      }
    }
    if (!found) throw new WebVpnAuthError('Cookie 中没有找到 wengine_vpn_ticket* 条目。');
    const check = await this.validateTicket(found[0], found[1]);
    if (check.offline) throw new NetworkError('无法连接 WebVPN 验证 ticket，请检查网络后重试。');
    if (!check.valid) throw new WebVpnAuthError('导入的 WebVPN ticket 无效或已过期，请先在浏览器/统一身份认证中登录。');
    await this.adoptTicket(check.rotatedName || found[0], check.rotatedValue || found[1], { keepSso: false });
    return this.describe();
  }

  async _sessionFromCandidates(browser, tickets) {
    const seen = new Set();
    for (let i = tickets.length - 1; i >= 0; i -= 1) {
      const [name, value] = tickets[i];
      const key = `${name}\u0000${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const check = await this.validateTicket(name, value);
      if (check.valid) {
        return { name: check.rotatedName || name, value: check.rotatedValue || value, cookies: browser.jar.dump() };
      }
    }
    return null;
  }

  _adoptSession(session, detail) {
    this.ssoCookies = session.cookies;
    return this.adoptTicket(session.name, session.value, { detail });
  }

  _ssoLoginUrl() {
    return `https://${SSO_HOST}/login?${new URLSearchParams({ service: WEBVPN_SERVICE }).toString()}`;
  }

  async _sendSmsCode(browser, phone) {
    const { status, data } = await browser.postJson(
      `https://${SSO_HOST}/api/protected/sms/publicNoToken/sendSmsCode`,
      { phone, businessNo: '0008' },
    );
    const code = data.code;
    let message = String(data.message || '');
    if (status !== 200 || (code !== undefined && String(code) !== '200')) {
      if (String(code) !== '412') {
        throw new WebVpnAuthError(message || `短信验证码发送失败（HTTP ${status}）。`);
      }
      if (!message) message = '验证码仍在有效期内，请直接输入已收到的验证码。';
    }
    return message || '短信验证码已发送，请查看手机短信。';
  }

  async resendSms() {
    if (!this.pendingSms) throw new WebVpnAuthError('短信认证会话已过期，请重新登录。');
    const message = await this._sendSmsCode(this.pendingSms.browser, this.pendingSms.phone);
    return { maskedPhone: this.pendingSms.maskedPhone, message };
  }

  async login(username, password) {
    const userId = String(username || '').trim();
    if (!userId || !password) throw new WebVpnAuthError('需要提供学号和统一身份认证密码。');
    this.pendingSms = null;
    const browser = this._createBrowser();
    const loginUrl = this._ssoLoginUrl();
    let page = await browser.follow(loginUrl, { headers: { Referer: `https://${SSO_HOST}/login` } });
    let session = await this._sessionFromCandidates(browser, page.tickets);
    if (session) {
      await this._adoptSession(session);
      return { needsSms: false, status: this.describe() };
    }
    if (page.status !== 200) throw new WebVpnAuthError(`统一身份认证页面加载失败（HTTP ${page.status}）。`);
    let body = page.text;
    const croypto = htmlField(body, 'login-croypto');
    const flowKey = htmlField(body, 'login-page-flowkey');
    if (!croypto || !flowKey) throw new WebVpnAuthError('统一身份认证页面结构已变化，请稍后重试或导入浏览器 ticket。');
    const form = {
      type: 'UsernamePassword',
      _eventId: 'submit',
      geolocation: '',
      execution: flowKey,
      croypto,
      username: userId,
      password: encryptSsoPassword(croypto, password),
    };
    page = await browser.follow(loginUrl, {
      method: 'POST',
      form,
      headers: {
        Referer: loginUrl,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    session = await this._sessionFromCandidates(browser, page.tickets);
    if (session) {
      await this._adoptSession(session);
      return { needsSms: false, status: this.describe() };
    }
    if (page.tickets.length) throw new WebVpnAuthError('统一身份认证完成，但网页版 VPN 没有生效，请重试或导入浏览器 ticket。');
    body = page.text;
    const loginType = htmlField(body, 'current-login-type') || '';
    const second = htmlField(body, 'sso-second') || '';
    if (loginType.toLowerCase() === 'smslogin' || second.toLowerCase() === 'true') {
      const phone = htmlField(body, 'phone-number') || '';
      const smsUserId = htmlField(body, 'second-auth-user-id') || userId;
      const execution = htmlField(body, 'login-page-flowkey') || '';
      if (!phone || !execution) throw new WebVpnAuthError('短信二次认证页面结构已变化，请稍后再试。');
      const maskedPhone = phone.length <= 7 ? phone : `${phone.slice(0, 3)}****${phone.slice(-4)}`;
      const message = await this._sendSmsCode(browser, phone);
      this.pendingSms = { browser, loginUrl, phone, smsUserId, execution, maskedPhone };
      return { needsSms: true, maskedPhone, message };
    }
    const errorCode = htmlField(body, 'login-error-code') || htmlField(body, 'login-error-msg');
    if (errorCode) {
      if (errorCode.includes('1030028') || errorCode.includes('密码') || errorCode.includes('用户名')) {
        throw new WebVpnAuthError('学号或密码不正确。');
      }
      throw new WebVpnAuthError(`统一身份认证失败（${errorCode}）。`);
    }
    if (page.status === 401) throw new WebVpnAuthError('学号或密码不正确。');
    throw new WebVpnAuthError(`统一身份认证没有返回 ticket（HTTP ${page.status}）。`);
  }

  async submitSms(code) {
    if (!this.pendingSms) throw new WebVpnAuthError('短信认证会话已过期，请重新登录。');
    const smsCode = String(code || '').trim();
    if (!smsCode) throw new WebVpnAuthError('请输入短信验证码。');
    const pending = this.pendingSms;
    const { status, data } = await pending.browser.postJson(
      `https://${SSO_HOST}/api/protected/sms/checkToken`,
      { phone: pending.phone, token: smsCode, delete: false, trustDevice: false },
    );
    const checkCode = data.code;
    if (status !== 200 || (checkCode !== undefined && String(checkCode) !== '200')) {
      throw new WebVpnAuthError('短信验证码不正确或已过期。');
    }
    const form = {
      username: pending.smsUserId,
      password: smsCode,
      type: 'smsLogin',
      _eventId: 'submit',
      geolocation: '',
      execution: pending.execution,
    };
    let page;
    try {
      page = await pending.browser.follow(pending.loginUrl, {
        method: 'POST',
        form,
        headers: { Referer: pending.loginUrl },
      });
    } catch (error) {
      if (error instanceof NetworkError) {
        throw new NetworkError(
          `WebVPN 门户连接失败：${error.message}。短信认证会话已保留，请稍后直接重试，无需重新输入学号密码。`,
          error.code,
        );
      }
      throw error;
    }
    const session = await this._sessionFromCandidates(pending.browser, page.tickets);
    if (!session) throw new WebVpnAuthError('短信验证完成，但网页版 VPN 没有生效，请重试或导入浏览器 ticket。');
    await this._adoptSession(session);
    this.pendingSms = null;
    return { needsSms: false, status: this.describe() };
  }

  async _findRenewedSession() {
    if (!this.ssoCookies.length) return null;
    const browser = this._createBrowser(this.ssoCookies);
    const page = await browser.follow(this._ssoLoginUrl());
    return this._sessionFromCandidates(browser, page.tickets);
  }

  async renewSilently() {
    const session = await this._findRenewedSession();
    if (!session) return false;
    await this._adoptSession(session);
    return true;
  }
}

module.exports = {
  WEBVPN_HOST,
  SSO_HOST,
  WEBVPN_TICKET_PREFIX,
  webvpnTokenForHost,
  sidportalToken,
  encryptSsoPassword,
  webvpnUrlForTarget,
  isPortalLoginUrl,
  rewriteWebVpnLocation,
  extractTicketCookies,
  htmlField,
  CookieJar,
  WebVpnManager,
};
