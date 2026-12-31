'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {
  WebVpnAuthError,
  WebVpnExpired,
  NetworkError,
  rawRequest,
} = require('../src/core');
const {
  webvpnTokenForHost,
  sidportalToken,
  encryptSsoPassword,
  webvpnUrlForTarget,
  isPortalLoginUrl,
  rewriteWebVpnLocation,
  htmlField,
  CookieJar,
  WebVpnManager,
} = require('../src/webvpn');
const { DownloadManager } = require('../src/download-manager');
const { SecureJsonStore, CredentialStore } = require('../src/store');

class MemoryStore {
  constructor() {
    this.data = null;
    this.saves = 0;
  }

  load() {
    return this.data ? JSON.parse(JSON.stringify(this.data)) : null;
  }

  save(data) {
    this.data = JSON.parse(JSON.stringify(data));
    this.saves += 1;
  }

  clear() {
    this.data = null;
  }
}

class FakeBrowser {
  constructor(cookieDump = []) {
    this.jar = { dump: () => cookieDump };
    this.followResponses = [];
    this.postResponses = [];
    this.followCalls = [];
    this.jsonCalls = [];
  }

  async follow(url, options = {}) {
    this.followCalls.push({ url, options });
    if (!this.followResponses.length) throw new Error('unexpected follow call');
    const next = this.followResponses.shift();
    if (next instanceof Error) throw next;
    return next;
  }

  async postJson(url, payload) {
    this.jsonCalls.push({ url, payload });
    if (!this.postResponses.length) throw new Error('unexpected postJson call');
    return this.postResponses.shift();
  }
}

const SSO_COOKIE = [{ name: 'SESSION', value: 'sso-1', domain: 'sidportal.buct.edu.cn', path: '/', hostOnly: true }];
const ZERO_KEY = Buffer.alloc(16).toString('base64');

test('wengine AES-CFB host token matches protocol vectors', () => {
  assert.equal(
    webvpnTokenForHost('portal.neu.edu.cn'),
    '77726476706e69737468656265737421e0f85388263c265e7b1dc7a99c406d369a',
  );
  assert.equal(
    webvpnTokenForHost('gmis.buct.edu.cn'),
    '77726476706e69737468656265737421f7fa488f69327d536a468ca88d1b203b',
  );
  assert.equal(
    sidportalToken(),
    '77726476706e69737468656265737421e3fe458c28227c5172468bb99b416d304cb31fd449',
  );
  assert.match(sidportalToken(), /^[0-9a-f]+$/);
});

test('SSO password uses AES-128-ECB with PKCS7 and Base64', () => {
  assert.equal(encryptSsoPassword(ZERO_KEY, 'secret'), 'HWqEqL2vZ3XK4bXvH3zRWA==');
  assert.equal(encryptSsoPassword(ZERO_KEY, ''), 'AUPbY+5msM3/n2mRdoAVHg==');
  assert.throws(() => encryptSsoPassword('AAAA', 'secret'), WebVpnAuthError);
});

test('target URL rewrite handles port, query, and already wrapped URLs', () => {
  const url = webvpnUrlForTarget('https://2qbuct4.smartclass.cn:8010/vod/a.mp4?x=1');
  assert.match(url, /^https:\/\/w\.buct\.edu\.cn\/https-8010\/[0-9a-f]+\/vod\/a\.mp4\?x=1$/);
  assert.equal(webvpnUrlForTarget(url), url);
  assert.throws(() => webvpnUrlForTarget('ftp://example.com/a'), /不支持的目标协议/);
});

test('redirect classifier detects portal login and rewrites target-relative redirects', () => {
  const sid = sidportalToken();
  const smartToken = webvpnTokenForHost('buct.smartclass.cn');
  assert.equal(isPortalLoginUrl('https://w.buct.edu.cn/login?x=1'), true);
  assert.equal(isPortalLoginUrl(`https://w.buct.edu.cn/https/${sid}/login?service=x`), true);
  assert.equal(isPortalLoginUrl(`https://w.buct.edu.cn/https/${smartToken}/UserSpace/CourseList.aspx`), false);
  const current = `https://w.buct.edu.cn/https/${smartToken}/UserSpace/CourseList.aspx`;
  assert.equal(
    rewriteWebVpnLocation(current, 'Login.aspx'),
    `https://w.buct.edu.cn/https/${smartToken}/UserSpace/Login.aspx`,
  );
  assert.equal(
    rewriteWebVpnLocation(current, '/UserSpace/Index.aspx'),
    `https://w.buct.edu.cn/https/${smartToken}/UserSpace/Index.aspx`,
  );
  assert.equal(
    rewriteWebVpnLocation(current, 'https://other.smartclass.cn:8010/a.mp4'),
    webvpnUrlForTarget('https://other.smartclass.cn:8010/a.mp4'),
  );
  assert.equal(
    rewriteWebVpnLocation(current, 'https://w.buct.edu.cn/portal/home'),
    'https://w.buct.edu.cn/portal/home',
  );
  assert.throws(() => rewriteWebVpnLocation(current, 'https://w.buct.edu.cn/login'), WebVpnExpired);
  assert.throws(() => rewriteWebVpnLocation(current, 'https://evil.example.com/x'), /不受信任/);
});

test('cookie jar scopes cookies by host/path and excludes tickets from SSO dump', () => {
  const jar = new CookieJar();
  jar.setFromResponse('https://sidportal.buct.edu.cn/login?service=x', [
    'SESSION=abc; Path=/; HttpOnly',
    'lang=zh; Path=/login',
    'wengine_vpn_ticketw_buct_edu_cn=t1; Path=/; Secure',
  ]);
  jar.setFromResponse('https://w.buct.edu.cn/login', ['wengine_vpn_ticketw_buct_edu_cn=t2; Path=/; Secure']);
  assert.match(jar.headerFor('https://sidportal.buct.edu.cn/login?service=x'), /SESSION=abc/);
  assert.match(jar.headerFor('https://sidportal.buct.edu.cn/login?service=x'), /lang=zh/);
  assert.doesNotMatch(jar.headerFor('https://sidportal.buct.edu.cn/api'), /lang=zh/);
  const dump = jar.dump();
  assert.equal(dump.some((cookie) => cookie.name.startsWith('wengine_vpn_ticket')), false);
  assert.equal(dump.some((cookie) => cookie.domain === 'w.buct.edu.cn'), false);
  assert.equal(dump.find((cookie) => cookie.name === 'SESSION').value, 'abc');
});

test('HTML login fields decode values', () => {
  assert.equal(htmlField('<p id="login-page-flowkey">flow-1</p>', 'login-page-flowkey'), 'flow-1');
  assert.equal(htmlField('<p id="phone-number">13800138000</p>', 'phone-number'), '13800138000');
  assert.equal(htmlField('<span id="x">a&amp;b</span>', 'x'), 'a&b');
});

test('manager rejects cookies without a wengine ticket', async () => {
  const manager = new WebVpnManager({ store: new MemoryStore() });
  await assert.rejects(() => manager.importTicket('foo=bar; SESSION=x'), /没有找到 wengine_vpn_ticket/);
  assert.equal(manager.hasTicket, false);
});

test('manager logs in with encrypted password and stores ticket + SSO cookie', async () => {
  const store = new MemoryStore();
  const browser = new FakeBrowser(SSO_COOKIE);
  browser.followResponses.push(
    {
      status: 200,
      text: `<p id="login-croypto">${ZERO_KEY}</p><p id="login-page-flowkey">flow-1</p>`,
      tickets: [],
    },
    {
      status: 302,
      text: '',
      tickets: [['wengine_vpn_ticketw_buct_edu_cn', 'ticket-1']],
    },
  );
  const manager = new WebVpnManager({ store, browserFactory: () => browser });
  manager.validateTicket = async (name, value) => ({ valid: name.endsWith('w_buct_edu_cn') && value === 'ticket-1', rotatedName: null, rotatedValue: null });
  const result = await manager.login('2026000001', 'secret');
  assert.equal(result.needsSms, false);
  assert.equal(manager.hasTicket, true);
  assert.equal(manager.cookieHeader(), 'wengine_vpn_ticketw_buct_edu_cn=ticket-1');
  assert.equal(manager.ssoCookies[0].name, 'SESSION');
  assert.equal(browser.followCalls.length, 2);
  const form = browser.followCalls[1].options.form;
  assert.equal(form.type, 'UsernamePassword');
  assert.equal(form.execution, 'flow-1');
  assert.equal(form.username, '2026000001');
  assert.equal(form.password, 'HWqEqL2vZ3XK4bXvH3zRWA==');
  assert.notEqual(form.password, 'secret');
  assert.equal(store.data.ticketValue, 'ticket-1');
  assert.equal(JSON.stringify(manager.describe()).includes('ticket-1'), false);
  assert.equal(store.data.ssoCookies[0].name, 'SESSION');
});

test('manager completes SMS second-factor challenge and validates code', async () => {
  const store = new MemoryStore();
  const browser = new FakeBrowser(SSO_COOKIE);
  browser.followResponses.push(
    {
      status: 200,
      text: `<p id="login-croypto">${ZERO_KEY}</p><p id="login-page-flowkey">flow-1</p>`,
      tickets: [],
    },
    {
      status: 200,
      text: '<p id="current-login-type">smsLogin</p><p id="sso-second">true</p><p id="second-auth-user-id">2026000001</p><p id="phone-number">13800138000</p><p id="login-page-flowkey">flow-2</p>',
      tickets: [],
    },
    {
      status: 302,
      text: '',
      tickets: [['wengine_vpn_ticketw_buct_edu_cn', 'ticket-2']],
    },
  );
  browser.postResponses.push(
    { status: 200, data: { code: 200, message: 'OK' } },
    { status: 200, data: { code: 200 } },
  );
  const manager = new WebVpnManager({ store, browserFactory: () => browser });
  manager.validateTicket = async (_name, value) => ({ valid: value === 'ticket-2', rotatedName: null, rotatedValue: null });
  const first = await manager.login('2026000001', 'secret');
  assert.equal(first.needsSms, true);
  assert.equal(first.maskedPhone, '138****8000');
  assert.equal(manager.hasTicket, false);
  assert.equal(browser.jsonCalls[0].url.endsWith('/sendSmsCode'), true);
  assert.deepEqual(browser.jsonCalls[0].payload, { phone: '13800138000', businessNo: '0008' });
  const second = await manager.submitSms('123456');
  assert.equal(second.needsSms, false);
  assert.equal(manager.hasTicket, true);
  assert.equal(browser.jsonCalls[1].url.endsWith('/checkToken'), true);
  assert.equal(browser.followCalls[2].options.form.type, 'smsLogin');
  assert.equal(browser.followCalls[2].options.form.password, '123456');
  assert.equal(store.data.ticketValue, 'ticket-2');
});

test('SMS login preserves the pending challenge when the WebVPN portal resets', async () => {
  const store = new MemoryStore();
  const browser = new FakeBrowser(SSO_COOKIE);
  browser.followResponses.push(
    {
      status: 200,
      text: `<p id="login-croypto">${ZERO_KEY}</p><p id="login-page-flowkey">flow-1</p>`,
      tickets: [],
    },
    {
      status: 200,
      text: '<p id="current-login-type">smsLogin</p><p id="second-auth-user-id">2026000001</p><p id="phone-number">13800138000</p><p id="login-page-flowkey">flow-2</p>',
      tickets: [],
    },
    new NetworkError('网络请求失败：socket hang up'),
  );
  browser.postResponses.push(
    { status: 200, data: { code: 200, message: 'OK' } },
    { status: 200, data: { code: 200 } },
  );
  const manager = new WebVpnManager({ store, browserFactory: () => browser });
  await manager.login('2026000001', 'secret');
  await assert.rejects(
    () => manager.submitSms('123456'),
    /WebVPN 门户连接失败.*短信认证会话已保留.*无需重新输入学号密码/,
  );
  assert.ok(manager.pendingSms);
  assert.equal(manager.pendingSms.execution, 'flow-2');
  assert.equal(manager.hasTicket, false);
  assert.equal(browser.followCalls.length, 3);
});

test('manager reports wrong credentials without storing a ticket', async () => {
  const store = new MemoryStore();
  const browser = new FakeBrowser();
  browser.followResponses.push(
    { status: 200, text: `<p id="login-croypto">${ZERO_KEY}</p><p id="login-page-flowkey">flow-1</p>`, tickets: [] },
    { status: 401, text: '<p id="login-error-msg">1030028</p>', tickets: [] },
  );
  const manager = new WebVpnManager({ store, browserFactory: () => browser });
  await assert.rejects(() => manager.login('2026000001', 'wrong'), /学号或密码不正确/);
  assert.equal(manager.hasTicket, false);
  assert.equal(store.data, null);
});

test('manager silently renews with stored SSO cookies', async () => {
  const store = new MemoryStore();
  store.data = {
    ticketName: 'wengine_vpn_ticketw_buct_edu_cn',
    ticketValue: 'stale',
    ssoCookies: SSO_COOKIE,
    lastState: 'expired',
  };
  const browser = new FakeBrowser(SSO_COOKIE);
  browser.followResponses.push({
    status: 302,
    text: '',
    tickets: [['wengine_vpn_ticketw_buct_edu_cn', 'fresh']],
  });
  const manager = new WebVpnManager({ store, browserFactory: () => browser });
  manager.validateTicket = async (_name, value) => ({
    valid: value === 'fresh',
    rotatedName: null,
    rotatedValue: null,
  });
  assert.equal(await manager.renewSilently(), true);
  assert.equal(store.data.ticketValue, 'fresh');
  assert.equal(store.data.lastState, 'valid');
});

test('rawRequest injects ticket, rewrites redirects, and rotates ticket cookies', async () => {
  const seenCookies = [];
  const server = http.createServer((req, res) => {
    seenCookies.push(req.headers.cookie || '');
    if (req.url === '/start') {
      res.writeHead(302, {
        Location: '/next',
        'Set-Cookie': ['wengine_vpn_tickettest=rotated; Path=/', 'app=1; Path=/'],
      });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Set-Cookie': ['final=1; Path=/'] });
    res.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let ticket = 'old';
  let ensured = 0;
  const fake = {
    ensureTicket: async () => { ensured += 1; },
    wrapUrl: (url) => url,
    cookieHeader: () => `wengine_vpn_tickettest=${ticket}`,
    absorbSetCookies(list) {
      const kept = [];
      for (const raw of list) {
        const first = raw.split(';')[0];
        const idx = first.indexOf('=');
        const name = idx > 0 ? first.slice(0, idx) : '';
        const value = idx > 0 ? first.slice(idx + 1) : '';
        if (name.startsWith('wengine_vpn_ticket')) ticket = value;
        else kept.push(raw);
      }
      return kept;
    },
    rewriteLocation: (current, location) => new URL(location, current).toString(),
  };
  try {
    const response = await rawRequest(`${base}/start`, {
      webvpn: fake,
      headers: { Cookie: 'app=original' },
      redirects: 2,
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.toString(), 'ok');
    assert.equal(ensured, 1);
    assert.match(seenCookies[0], /app=original/);
    assert.match(seenCookies[0], /wengine_vpn_tickettest=old/);
    assert.match(seenCookies[1], /wengine_vpn_tickettest=rotated/);
    assert.equal(ticket, 'rotated');
    assert.deepEqual(response.headers['set-cookie'], ['final=1; Path=/']);
    assert.equal(response.headers['set-cookie'].some((value) => value.includes('wengine_vpn_ticket')), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('rawRequest renews once when WebVPN redirect reports session expiry', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(302, { Location: '/next' });
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let renewals = 0;
  let checks = 0;
  let expiredOnce = true;
  const fake = {
    ensureTicket: async () => { checks += 1; },
    wrapUrl: (url) => url,
    cookieHeader: () => 'wengine_vpn_tickettest=x',
    absorbSetCookies: (list) => list,
    rewriteLocation: (current, location) => {
      if (expiredOnce) {
        expiredOnce = false;
        throw new WebVpnExpired();
      }
      return new URL(location, current).toString();
    },
    renewSilently: async () => { renewals += 1; return true; },
  };
  try {
    const response = await rawRequest(`${base}/start`, { webvpn: fake, redirects: 2 });
    // 第一次命中 WebVPN 过期并续签；重试后假服务器持续 302，达到上限时返回最后一个响应。
    assert.equal(response.statusCode, 302);
    assert.equal(checks, 1);
    assert.equal(renewals, 1);
    assert.equal(seen.length, 4);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('download manager resumes media through WebVPN redirects with rotated ticket', async () => {
  const payload = Buffer.alloc(200000, 0x5a);
  let ticket = 'old-ticket';
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, cookie: req.headers.cookie || '', range: req.headers.range || '' });
    if (req.url === '/media') {
      res.writeHead(302, {
        Location: '/video.mp4',
        'Set-Cookie': ['wengine_vpn_tickettest=rotated-ticket; Path=/'],
      });
      res.end();
      return;
    }
    const match = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    const start = match ? Number(match[1]) : 0;
    const body = payload.subarray(start);
    res.writeHead(start > 0 ? 206 : 200, {
      'Content-Length': String(body.length),
      ...(start > 0 ? { 'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}` } : {}),
      'Content-Type': 'video/mp4',
    });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-webvpn-dl-'));
  const fake = {
    ensureTicket: async () => {},
    wrapUrl: (url) => url,
    cookieHeader: () => `wengine_vpn_tickettest=${ticket}`,
    absorbSetCookies(list) {
      const kept = [];
      for (const raw of list) {
        const first = raw.split(';')[0];
        const idx = first.indexOf('=');
        const name = idx > 0 ? first.slice(0, idx) : '';
        const value = idx > 0 ? first.slice(idx + 1) : '';
        if (name.startsWith('wengine_vpn_ticket')) ticket = value;
        else kept.push(raw);
      }
      return kept;
    },
    rewriteLocation: (current, location) => new URL(location, current).toString(),
  };
  try {
    const partPath = path.join(temp, 'video.mp4.part');
    const destination = path.join(temp, 'video.mp4');
    fs.writeFileSync(partPath, payload.subarray(0, 100000));
    const manager = new DownloadManager({ storePath: path.join(temp, 'downloads.json'), getCookieHeader: () => '' });
    const task = { id: 'task-1', progress: {}, state: 'downloading', updatedAt: '' };
    const client = { baseUrl: base, timeout: 10000, webvpn: fake };
    const track = { name: 'Video1' };
    const actual = await manager._downloadAttempt(
      client, task, track, `${base}/media`, partPath, destination,
      100000, payload.length, 0, payload.length, 1, 1,
    );
    assert.equal(actual, payload.length);
    assert.deepEqual(fs.readFileSync(destination), payload);
    assert.equal(seen.length, 2);
    assert.match(seen[0].cookie, /wengine_vpn_tickettest=old-ticket/);
    assert.match(seen[1].cookie, /wengine_vpn_tickettest=rotated-ticket/);
    assert.equal(seen[1].range, 'bytes=100000-');
    assert.equal(ticket, 'rotated-ticket');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('credential stores refuse plaintext when secure storage is unavailable', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-insecure-store-'));
  try {
    const unavailable = { isEncryptionAvailable: () => false };
    const webFile = path.join(temp, 'webvpn.bin');
    const webStore = new SecureJsonStore(webFile, unavailable);
    assert.throws(() => webStore.save({ ticketValue: 'synthetic-secret' }), /系统安全存储不可用/);
    assert.equal(fs.existsSync(webFile), false);

    const credentials = new CredentialStore(temp, unavailable);
    assert.throws(() => credentials.save('session=synthetic', { Name: 'Smoke' }), /系统安全存储不可用/);
    assert.equal(fs.existsSync(path.join(temp, 'session.bin')), false);

    fs.writeFileSync(webFile, `plain:${Buffer.from('{"ticketValue":"synthetic"}').toString('base64')}`);
    assert.equal(webStore.load(), null);
    fs.writeFileSync(webFile, '{"ticketValue":"synthetic"}');
    assert.equal(webStore.load(), null);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('SecureJsonStore encrypts WebVPN credentials at rest and clears them', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-secure-store-'));
  try {
    const file = path.join(temp, 'webvpn.bin');
    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(`vault:${text}`),
      decryptString: (buffer) => buffer.toString().slice('vault:'.length),
    };
    const store = new SecureJsonStore(file, fakeSafeStorage);
    const secret = {
      ticketName: 'wengine_vpn_ticketw_buct_edu_cn',
      ticketValue: 'secret-ticket-value',
      ssoCookies: [{ name: 'SESSION', value: 'secret-sso' }],
    };
    store.save(secret);
    const raw = fs.readFileSync(file, 'utf8');
    assert.match(raw, /^enc:/);
    assert.equal(raw.includes('secret-ticket-value'), false);
    assert.deepEqual(store.load(), secret);
    store.clear();
    assert.equal(fs.existsSync(file), false);
    assert.equal(store.load(), null);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

function asyncStoreFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-async-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const encrypted = new Map();
  const policy = { available: true, rotate: false };
  const requireAsync = () => assert.fail('deprecated synchronous safeStorage call');
  const safeStorage = {
    isEncryptionAvailable: requireAsync,
    encryptString: requireAsync,
    decryptString: requireAsync,
    async isAsyncEncryptionAvailable() {
      calls.push('available');
      return policy.available;
    },
    async encryptStringAsync(text) {
      calls.push('encrypt');
      const token = `synthetic-ciphertext-${encrypted.size + 1}`;
      encrypted.set(token, text);
      return Buffer.from(token);
    },
    async decryptStringAsync(buffer) {
      calls.push('decrypt');
      const result = encrypted.get(buffer.toString());
      assert.equal(typeof result, 'string');
      return { result, shouldReEncrypt: policy.rotate };
    },
  };
  return { directory, calls, policy, safeStorage };
}

test('async credential stores reject writes when system secure storage is unavailable', async (t) => {
  const { directory, calls, policy, safeStorage } = asyncStoreFixture(t);
  const webStore = new SecureJsonStore(path.join(directory, 'webvpn.bin'), safeStorage);
  const credentials = new CredentialStore(directory, safeStorage);
  policy.available = false;
  await assert.rejects(webStore.saveAsync({ ticketValue: 'synthetic-secret' }), /系统安全存储不可用/);
  await assert.rejects(credentials.saveAsync('session=synthetic', null), /系统安全存储不可用/);
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.deepEqual(calls, ['available', 'available']);
});

test('async loads skip secure storage for absent, plaintext-prefixed and raw JSON files', async (t) => {
  const { directory, calls, safeStorage } = asyncStoreFixture(t);
  const stores = [new SecureJsonStore(path.join(directory, 'webvpn.bin'), safeStorage), new CredentialStore(directory, safeStorage)];
  for (const store of stores) {
    assert.equal(await store.loadAsync(), null);
    assert.equal(store.load(), null);
    for (const raw of ['plain:c3ludGhldGlj', '{"cookieHeader":"synthetic"}']) {
      fs.writeFileSync(store.filePath, raw);
      assert.equal(await store.loadAsync(), null);
      assert.equal(store.load(), null);
    }
  }
  assert.deepEqual(calls, []);
});

test('async stores round-trip encrypted files, rotate ciphertext and clear their cache', async (t) => {
  const { directory, calls, policy, safeStorage } = asyncStoreFixture(t);
  const webFile = path.join(directory, 'webvpn.bin');
  const webStore = new SecureJsonStore(webFile, safeStorage);
  const credentials = new CredentialStore(directory, safeStorage);
  const ticket = { ticketValue: 'synthetic-secret' };
  await webStore.saveAsync(ticket);
  await credentials.saveAsync('session=synthetic-secret', null);
  const loadedWeb = new SecureJsonStore(webFile, safeStorage);
  const loadedCredentials = new CredentialStore(directory, safeStorage);
  policy.rotate = true;
  assert.deepEqual(await loadedWeb.hydrate(), ticket);
  assert.equal((await loadedCredentials.hydrate()).cookieHeader, 'session=synthetic-secret');
  assert.deepEqual(calls, [
    'available', 'encrypt', 'available', 'encrypt',
    'available', 'decrypt', 'encrypt', 'available', 'decrypt', 'encrypt',
  ]);
  for (const [store, token] of [[loadedWeb, 'synthetic-ciphertext-3'], [loadedCredentials, 'synthetic-ciphertext-4']]) {
    const raw = fs.readFileSync(store.filePath, 'utf8');
    assert.match(raw, /^enc:/);
    assert.equal(raw.includes('synthetic-secret'), false);
    assert.equal(Buffer.from(raw.slice(4), 'base64').toString(), token);
    if (process.platform !== 'win32') assert.equal(fs.statSync(store.filePath).mode & 0o777, 0o600);
    assert.ok(store.load());
    store.clear();
    assert.equal(fs.existsSync(store.filePath), false);
    assert.equal(store.load(), null);
  }
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('a failed key rotation keeps the existing encrypted file and returns the decrypted value', async (t) => {
  const { directory, policy, safeStorage } = asyncStoreFixture(t);
  const file = path.join(directory, 'webvpn.bin');
  const ticket = { ticketValue: 'synthetic-secret' };
  await new SecureJsonStore(file, safeStorage).saveAsync(ticket);
  const before = fs.readFileSync(file, 'utf8');
  policy.rotate = true;
  safeStorage.encryptStringAsync = async () => { throw new Error('rotation failed'); };
  const store = new SecureJsonStore(file, safeStorage);
  assert.deepEqual(await store.hydrate(), ticket);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('async hydration handles string results and logs decrypt failures without error details', async (t) => {
  const { directory, safeStorage } = asyncStoreFixture(t);
  const file = path.join(directory, 'webvpn.bin');
  const ticket = { ticketValue: 'synthetic-secret' };
  await new SecureJsonStore(file, safeStorage).saveAsync(ticket);
  const decrypt = safeStorage.decryptStringAsync;
  safeStorage.decryptStringAsync = async (buffer) => (await decrypt(buffer)).result;
  assert.deepEqual(await new SecureJsonStore(file, safeStorage).loadAsync(), ticket);
  const warn = t.mock.method(console, 'warn', () => {});
  safeStorage.decryptStringAsync = async () => { throw new Error('synthetic-secret'); };
  const store = new SecureJsonStore(file, safeStorage);
  assert.equal(await store.hydrate(), null);
  assert.equal(store.load(), null);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(' '), /synthetic-secret/);
  assert.equal(fs.existsSync(file), true);
});

test('clearing a credential store invalidates an in-flight async save', async (t) => {
  const { directory, safeStorage } = asyncStoreFixture(t);
  const credentials = new CredentialStore(directory, safeStorage);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const encrypt = safeStorage.encryptStringAsync;
  safeStorage.encryptStringAsync = async (text) => {
    started.resolve();
    await finish.promise;
    return encrypt(text);
  };
  const pending = credentials.saveAsync('session=synthetic', null);
  await started.promise;
  credentials.clear();
  finish.resolve();
  await assert.rejects(pending, /安全存储写入已取消/);
  assert.equal(credentials.load(), null);
  assert.equal(fs.existsSync(credentials.filePath), false);
});

test('WebVPN hydrates lazily and reports fail-closed persistence errors', async (t) => {
  const { directory, calls, policy, safeStorage } = asyncStoreFixture(t);
  const file = path.join(directory, 'webvpn.bin');
  const ticketName = 'wengine_vpn_ticketw_buct_edu_cn';
  await new SecureJsonStore(file, safeStorage).saveAsync({ ticketName, ticketValue: 'saved' });
  const manager = new WebVpnManager({ store: new SecureJsonStore(file, safeStorage), deferLoad: true });
  assert.equal(manager.hasTicket, false);
  assert.deepEqual(calls, ['available', 'encrypt']);
  await manager.hydrate();
  assert.equal(manager.cookieHeader(), `${ticketName}=saved`);
  manager.validateTicket = async () => ({ valid: true });
  policy.available = false;
  const locked = new WebVpnManager({ store: new SecureJsonStore(file, safeStorage), deferLoad: true });
  await locked.hydrate();
  assert.equal((await locked.validateSaved()).state, 'missing');
  assert.equal(fs.existsSync(file), true);
  await assert.rejects(manager.importTicket(`${ticketName}=denied`), /系统安全存储不可用/);
  await assert.rejects(manager.validateSaved(), /系统安全存储不可用/);
  policy.available = true;
  assert.equal((await new SecureJsonStore(file, safeStorage).loadAsync()).ticketValue, 'saved');
  await manager.importTicket(`${ticketName}=fresh`);
  assert.equal((await new SecureJsonStore(file, safeStorage).loadAsync()).ticketValue, 'fresh');
  await manager.clear();
  assert.equal(fs.existsSync(file), false);
});

test('WebVPN response hooks queue rotations in order and handle rejection', async (t) => {
  const { directory, policy, safeStorage } = asyncStoreFixture(t);
  const store = new SecureJsonStore(path.join(directory, 'webvpn.bin'), safeStorage);
  const manager = new WebVpnManager({ store, deferLoad: true });
  await manager.hydrate();
  const ticketName = 'wengine_vpn_ticketw_buct_edu_cn';
  manager.absorbSetCookies([`${ticketName}=first`, `${ticketName}=second`]);
  await manager.flushPersist();
  assert.equal(store.load().ticketValue, 'second');
  const warn = t.mock.method(console, 'warn', () => {});
  policy.available = false;
  assert.deepEqual(manager.absorbSetCookies([`${ticketName}=denied`, 'other=kept']), ['other=kept']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warn.mock.callCount(), 1);
  await assert.rejects(manager.flushPersist(), /系统安全存储不可用/);
  assert.equal(store.load().ticketValue, 'second');
});

test('WebVPN validation propagates secure storage denial after successful SSO renewal', async (t) => {
  const { directory, policy, safeStorage } = asyncStoreFixture(t);
  const store = new SecureJsonStore(path.join(directory, 'webvpn.bin'), safeStorage);
  const ticketName = 'wengine_vpn_ticketw_buct_edu_cn';
  await store.saveAsync({ ssoCookies: SSO_COOKIE });
  const browser = new FakeBrowser(SSO_COOKIE);
  browser.followResponses.push({ status: 302, text: '', tickets: [[ticketName, 'renewed']] });
  const manager = new WebVpnManager({ store, deferLoad: true, browserFactory: () => browser });
  await manager.hydrate();
  manager.validateTicket = async () => ({ valid: true });
  policy.available = false;
  await assert.rejects(manager.validateSaved(), /系统安全存储不可用/);
  assert.equal(store.load().ticketValue, undefined);
});
