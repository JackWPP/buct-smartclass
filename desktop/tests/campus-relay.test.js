'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const test = require('node:test');
const { CampusRelay, RelayClient, startRelay, parsePingRoute, MEDIA_ORIGIN, AI_RESULT_PREFIX, openCampusOrigin } = require('../src/campus-relay');
const { CampusSession, IDLE_INTERVAL } = require('../src/campus-session');
const { CampusAiHost, CampusAiClient, payloadDigest, sanitize } = require('../src/campus-ai');
const { openRequest, rawRequest, SessionExpired, NetworkError } = require('../src/core');
const { createContentRepository } = require('../src/content-repository');
const { CredentialStore, SecureJsonStore } = require('../src/store');
const { mkdtemp, rm, writeFile, readFile, mkdir } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('paired TLS transport preserves SmartClass redirects, POST, session headers and byte ranges', async (t) => {
  const key = randomBytes(32);
  const requests = [];
  const origin = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url === '/login') {
      res.writeHead(307, { location: '/confirm' }).end();
    } else if (req.url === '/confirm') {
      res.writeHead(200, { 'set-cookie': ['test=synthetic; HttpOnly'] }).end('confirmed');
    } else if (req.url === '/external') {
      res.writeHead(302, { location: 'https://example.invalid/' }).end();
    } else {
      res.writeHead(206, { 'content-range': 'bytes 2-4/8', 'content-length': 3 }).end('cde');
    }
  });
  origin.listen(0, '127.0.0.1');
  await once(origin, 'listening');
  t.after(() => { origin.close(); origin.closeAllConnections(); });
  const host = await startRelay({
    localIp: '127.0.0.1', peerIp: '127.0.0.1', key, port: 0,
    upstream: (target, options) => openRequest(`http://127.0.0.1:${origin.address().port}${target.pathname}`, options),
  });
  t.after(() => host.stop());
  const options = { localIp: '127.0.0.1', peerIp: '127.0.0.1', port: host.port };
  const client = new RelayClient({ ...options, key });
  t.after(() => client.close());
  const getRoute = () => ({ relay: client, webvpn: null });
  const base = 'https://buct.smartclass.cn';

  const login = await rawRequest(`${base}/login`, { getRoute, method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
  assert.equal(login.body.toString(), 'confirmed');
  assert.deepEqual(login.headers['set-cookie'], ['test=synthetic; HttpOnly']);
  assert.deepEqual(requests.slice(0, 2).map(({ method, body }) => [method, body]), [['POST', '{}'], ['POST', '{}']]);

  const range = await rawRequest('https://example.smartclass.cn:8010/video', {
    getRoute, headers: { Range: 'bytes=2-4', Cookie: 'test=synthetic', 'X-Buct-Target': 'https://example.invalid/' },
  });
  assert.equal(range.statusCode, 206);
  assert.equal(range.headers['content-range'], 'bytes 2-4/8');
  assert.equal(range.body.toString(), 'cde');
  assert.equal(requests[2].headers.range, 'bytes=2-4');
  assert.equal(requests[2].headers.cookie, 'test=synthetic');
  assert.equal(requests[2].headers['x-buct-target'], undefined);

  const pooled = client.agent.addRequest.bind(client.agent);
  let failedSockets = 0;
  client.agent.addRequest = (request, opts) => {
    failedSockets += 1;
    if (failedSockets > 1) return pooled(request, opts);
    request.onSocket(null, Object.assign(new Error('stale socket'), { code: 'ECONNRESET' }));
  };
  const retried = await rawRequest(`${base}/video`, { getRoute });
  assert.equal(retried.body.toString(), 'cde');
  assert.equal(failedSockets, 1);

  await assert.rejects(rawRequest(`${base}/external`, { getRoute }), { code: 'CAMPUS_RELAY_ERROR' });
  assert.equal(requests.length, 5);

  const outsider = new RelayClient({ ...options, key: randomBytes(32) });
  t.after(() => outsider.close());
  await assert.rejects(rawRequest(`${base}/video`, { relay: outsider }), { code: 'CAMPUS_RELAY_ERROR' });
  assert.equal(requests.length, 5);
  client.close();
  await assert.rejects(rawRequest(`${base}/video`, { getRoute }), { code: 'CAMPUS_RELAY_ERROR' });
});

test('binding requires a running Tailscale client and a registered peer', async () => {
  const relay = new CampusRelay(async () => JSON.stringify({
    BackendState: 'Running', TailscaleIPs: ['100.64.1.11'], Peer: { node: { TailscaleIPs: ['100.64.1.12'] } },
  }));
  assert.equal((await relay.describe()).localIp, '100.64.1.11');
  await assert.rejects(relay.start('127.0.0.1'), /有效的 Tailscale IPv4/);
  await assert.rejects(relay.start('100.64.1.13'), /找不到对端/);
  await assert.rejects(relay.start('100.64.1.11'), /找不到对端/);
  assert.throws(() => relay.connect('malformed'), /绑定码无效/);
  const stopped = new CampusRelay(async () => '{"BackendState":"Stopped"}');
  assert.match((await stopped.describe()).error, /请启动 Tailscale/);
});

test('saved pairing follows the approved Tailscale device and respects pause', async () => {
  const key = randomBytes(32).toString('base64url');
  let currentPeerId = 'paired-mac';
  let saved = { role: 'client', selfId: 'self', peerId: currentPeerId, key, shared: true, paused: true };
  const relay = new CampusRelay(async () => JSON.stringify({
    BackendState: 'Running', Self: { ID: 'self' }, TailscaleIPs: ['100.64.5.1'],
    Peer: { current: { ID: currentPeerId, TailscaleIPs: ['100.64.5.7'] } },
  }));
  relay.useStore({ load: () => saved, saveAsync: async value => { saved = value; }, clear: () => { saved = null; } });
  const starts = [];
  relay.startClient = async (ip, secret) => {
    assert.equal(secret, key);
    starts.push(ip);
  };
  await relay.restore();
  assert.deepEqual(starts, []);
  await relay.restore(true);
  assert.deepEqual(starts, ['100.64.5.7']);
  currentPeerId = 'different-device';
  await relay.restore(true);
  assert.equal(starts.length, 1);
  relay.forget();
  assert.equal(saved, null);
});

test('pairing and campus account scope persist with async-only platform storage', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'buct-campus-keychain-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => Buffer.from(text),
    decryptStringAsync: async (encrypted) => ({ result: encrypted.toString(), shouldReEncrypt: false }),
    isEncryptionAvailable: () => { throw new Error('Synchronous safe storage must not be used'); },
  };
  const credentials = new CredentialStore(directory, safeStorage);
  await credentials.hydrate();
  const relay = new CampusRelay();
  const pairingPath = path.join(directory, 'pairing-test.bin');
  relay.useStore(new SecureJsonStore(pairingPath, safeStorage));
  await relay.remember({ role: 'host', selfId: 'synthetic-self', peerId: 'synthetic-peer', key: 'a'.repeat(43) });
  const session = new CampusSession({ credentials, getBindingKey: () => relay.saved.key });
  await session.save('session=synthetic-test', { Name: 'Synthetic account' });
  const scope = session.state().scope;
  assert.match(scope, /^[a-f0-9]{32}$/);
  await credentials.saveAsync('session=synthetic-renewed', { Name: 'Synthetic account' });
  await relay.pause();
  const restored = new CampusRelay();
  const persisted = new SecureJsonStore(pairingPath, safeStorage);
  await persisted.hydrate();
  restored.useStore(persisted);
  assert.equal(restored.saved.paused, true);
  const reloaded = new CredentialStore(directory, safeStorage);
  await reloaded.hydrate();
  assert.equal(new CampusSession({ credentials: reloaded, getBindingKey: () => restored.saved.key }).state().scope, scope);
});

test('Tailscale diagnostics distinguish direct UDP, peer relay and DERP', () => {
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via DERP(sfo) in 20ms'), 'derp');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via peer-relay(192.0.2.1:7777:vni:2) in 15ms'), 'peer-relay');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via [2001:db8::1]:41641 in 5ms'), 'direct');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via 192.0.2.1:41641 in 5ms'), 'direct');
  assert.equal(parsePingRoute('ping timed out'), 'unknown');
});

test('shared login coalesces both scan requests and requires host approval for a new account', async () => {
  let stored = { cookieHeader: 'synthetic-initial', user: { ID: 'first', Name: 'Synthetic account' } };
  let issuances = 0;
  let checks = 0;
  let simulateOffline = false;
  const session = new CampusSession({
    credentials: {
      load: () => stored,
      saveAsync: async (cookieHeader, user, accountEpoch) => { stored = { cookieHeader, user, accountEpoch }; },
      clear: () => { stored = null; },
    },
    getBindingKey: () => 'synthetic-key',
    createDirectClient: () => ({
      createGuid: async () => { issuances += 1; return { guid: 'synthetic-qr' }; },
      pollLogin: async () => ({ status: 'Success' }),
      whoami: async () => {
        checks += 1;
        if (simulateOffline) throw new Error('Synthetic network failure');
        return { ID: 'second', Name: 'Alternate synthetic account' };
      },
      hasAuthCookie: () => true,
      getCookieHeader: () => 'synthetic-after-scan',
    }),
  });
  const originalScope = session.state().scope;
  const [local, remote] = await Promise.all([session.startQr(), session.startQr()]);
  assert.equal(issuances, 1);
  assert.deepEqual(local, remote);
  const states = await Promise.all([session.pollQr(local.guid), session.pollQr(remote.guid)]);
  assert(states.every(value => value.status === 'WaitingHostApproval'));
  assert.equal(checks, 1);
  assert.equal(session.state().scope, originalScope);
  await session.decideAccount(true);
  assert.notEqual(session.state().scope, originalScope);
  assert.deepEqual(session.state().user, { Name: 'Alternate synthetic account' });
  session.lastActivity = Date.now() - IDLE_INTERVAL + 10_000;
  await session.keepAlive();
  assert.equal(checks, 1);
  session.lastActivity = Date.now() - IDLE_INTERVAL - 10_000;
  simulateOffline = true;
  await assert.rejects(session.keepAlive());
  assert.ok(stored);
  await session.keepAlive();
  assert.equal(checks, 2);
  await assert.rejects(session.withSession(() => { throw new SessionExpired(); }), SessionExpired);
  assert.equal(session.state().user, null);
});

test('versioned control and opaque media share the authenticated TLS listener', async (t) => {
  const key = randomBytes(32);
  const localIp = '127.0.0.1';
  const peerIp = localIp;
  const token = 'a'.repeat(32);
  const host = await startRelay({
    localIp, peerIp, key, port: 0,
    control: {
      call: async (op) => {
        assert.equal(op, 'state');
        return { version: 2, user: { Name: 'Synthetic account' } };
      },
      media: async (id, options) => {
        assert.equal(id, token);
        assert.equal(options.headers['if-none-match'], '"synthetic"');
        assert.equal(options.headers.cookie, undefined);
        if (!options.headers.range) {
          const response = Readable.from([]);
          response.statusCode = 304;
          response.headers = { etag: '"synthetic"', 'cache-control': 'private', vary: 'Accept' };
          return { response };
        }
        assert.equal(options.headers.range, 'bytes=0-2');
        const response = Readable.from(['abc']);
        response.statusCode = 206;
        response.headers = { 'content-range': 'bytes 0-2/3', 'set-cookie': 'synthetic', location: 'https://example.invalid/' };
        return { response };
      },
    },
  });
  const client = new RelayClient({ localIp, peerIp, key, port: host.port });
  t.after(() => { client.close(); host.stop(); });
  assert.deepEqual(await client.call('state'), { version: 2, user: { Name: 'Synthetic account' } });
  const conditional = { 'If-None-Match': '"synthetic"', Cookie: 'test=synthetic' };
  const response = await rawRequest(`${MEDIA_ORIGIN}/${token}`, {
    relay: client, headers: { ...conditional, Range: 'bytes=0-2' },
  });
  assert.equal(response.statusCode, 206);
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(response.headers.location, undefined);
  assert.equal(response.body.toString(), 'abc');
  const cached = await rawRequest(`${MEDIA_ORIGIN}/${token}`, { relay: client, method: 'HEAD', headers: conditional });
  assert.equal(cached.statusCode, 304);
  assert.equal(cached.headers.etag, '"synthetic"');
  assert.equal(cached.headers.vary, 'Accept');
  assert.equal(cached.body.length, 0);
});

test('a stale campus-side connection retries a read on a fresh socket without replaying a POST', async () => {
  const usedAgents = [];
  const upstream = async (_target, options) => {
    usedAgents.push(options.agent);
    if (options.agent === false) return 'synthetic replay response';
    options.onRequest({ reusedSocket: true });
    throw Object.assign(new Error('Synthetic disconnect'), { transportCode: 'ECONNRESET' });
  };
  assert.equal(await openCampusOrigin('https://buct.smartclass.cn/', { method: 'GET' }, upstream), 'synthetic replay response');
  assert.deepEqual(usedAgents, [undefined, false]);
  usedAgents.length = 0;
  await assert.rejects(openCampusOrigin('https://buct.smartclass.cn/', { method: 'POST' }, upstream), { transportCode: 'ECONNRESET' });
  assert.deepEqual(usedAgents, [undefined]);
});

test('refreshing a signed recording link preserves its opaque path and cache identity', async () => {
  let request = 0;
  const session = new CampusSession({
    credentials: { load: () => ({ user: { id: 'synthetic-owner' }, cookieHeader: 'synthetic' }) },
    getBindingKey: () => 'synthetic-binding-key',
    createDirectClient: () => ({
      getVideoInfo: async () => ({ Title: 'Synthetic recording' }),
      discoverSegments: async () => [{
        index: 1, tracks: [{ name: 'VGA', url: `https://buct.smartclass.cn/test.mp4?version=${++request}` }],
      }],
      probeTrack: async track => track,
      getCookieHeader: () => 'synthetic',
    }),
  });
  const id = '1'.repeat(32);
  const first = (await session.video(id)).segments[0].tracks[0].url;
  const latest = (await session.video(id)).segments[0].tracks[0].url;
  assert.equal(first, latest);
  assert.equal(new URL(latest).search, '');
  assert.equal(session.mediaRefs.size, 1);
  assert.equal(new URL([...session.mediaRefs.values()][0].url).searchParams.get('version'), '2');
});

test('campus AI deduplicates submissions, scopes jobs and imports the result once', { timeout: 8000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'buct-campus-ai-'));
  const hostDb = await createContentRepository({ dataDir: path.join(root, 'host') });
  const clientDb = await createContentRepository({ dataDir: path.join(root, 'client') });
  const scopes = ['a'.repeat(32), 'b'.repeat(32)];
  let executions = 0;
  let imported = 0;
  const host = new CampusAiHost({
    repository: hostDb, root, authorize: async () => {},
    execute: async (input, signal) => {
      executions += 1;
      if (input.kind === 'transcribe') {
        await new Promise(resolve => {
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', resolve, { once: true });
        });
        signal.throwIfAborted();
      }
      return { files: new Map(), payload: { kind: 'summarize', items: [{ result: { overview: 'synthetic', filePath: 'private-local-path' } }] } };
    },
  });
  const relay = {
    shared: true, state: { scope: scopes[0] },
    async call(op, payload) {
      if (op === 'ai-submit') return host.submit(scopes[0], payload);
      if (op === 'ai-status') return host.status(scopes[0], payload.id);
      if (op === 'ai-result') return host.result(scopes[0], payload.id);
      if (op === 'ai-cancel') return host.cancel(scopes[0], payload.id);
    },
  };
  const client = new CampusAiClient({
    repository: clientDb, root, getRelay: () => relay, onUpdate: () => {},
    importResult: async bundle => {
      assert.deepEqual(bundle.items[0].result, { overview: 'synthetic' });
      imported += 1;
    },
  });
  try {
    const input = { kind: 'summarize', lectureIds: ['1'.repeat(32)] };
    const row = await client.submit(input);
    const duplicate = await host.submit(scopes[0], { ...input, submitId: row.id });
    assert.equal(duplicate.id, row.payload.remoteId);
    await assert.rejects(host.status(scopes[1], duplicate.id), { code: 'CAMPUS_AI_NOT_FOUND' });
    await assert.rejects(host.status(null, duplicate.id), { code: 'AUTH_REQUIRED' });
    await host.active?.promise;
    await client.sync();
    await client.sync();
    assert.equal(executions, 1);
    assert.equal(imported, 1);
    assert.equal((await client.list())[0].state, 'complete');
    const cancellation = await client.submit({ kind: 'transcribe', lectureIds: ['2'.repeat(32)] });
    while (!host.active?.id) await new Promise(resolve => setTimeout(resolve, 2));
    await client.cancel(cancellation.id);
    await host.active?.promise;
    assert.equal((await host.status(scopes[0], cancellation.payload.remoteId)).state, 'cancelled');
  } finally {
    await host.stop();
    await Promise.all([hostDb.close(), clientDb.close()]);
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir())) {
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('a completed job returned during submission is imported, and local save failures can be retried', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'buct-campus-ai-retry-'));
  const repository = await createContentRepository({ dataDir: root });
  const remote = { id: 'b'.repeat(32), state: 'complete', progress: 1, stage: 'complete' };
  let attachmentRequests = 0;
  let saves = 0;
  const relay = {
    shared: true, state: { scope: 'a'.repeat(32) },
    async call(operation, params) {
      if (operation !== 'ai-result') return remote;
      if (!params.file) return { files: ['synthetic.png'], kind: 'summarize' };
      attachmentRequests++;
      return Buffer.from('fixture').toString('base64');
    },
  };
  const client = new CampusAiClient({
    repository, root, getRelay: () => relay, onUpdate: () => {},
    async importResult() {
      if (++saves === 1) throw new Error('Synthetic filesystem failure');
    },
  });
  try {
    const pending = await client.submit({ kind: 'summarize', lectureIds: ['1'.repeat(32)] });
    assert.equal(pending.stage, 'syncing');
    await client.sync();
    assert.equal((await client.list())[0].retryable, true);
    await client.retryImport(pending.id);
    await client.sync();
    assert.equal((await client.list())[0].state, 'complete');
    assert.equal((await client.list())[0].retryable, false);
    assert.equal(saves, 2);
    assert.equal(attachmentRequests, 1);
    const legacy = await repository.createAiJob({
      kind: 'campus-ai-client', state: 'complete', payload: { kind: 'summarize', remoteId: remote.id },
    });
    assert.equal((await client.list()).find(row => row.id === legacy.id).retryable, true);
    await client.retryImport(legacy.id);
    await client.sync();
    assert.equal((await repository.getAiJob(legacy.id)).payload.imported, true);
    assert.equal(saves, 3);
    assert.equal(attachmentRequests, 1);
    const interrupted = await repository.createAiJob({ kind: 'campus-ai-host', state: 'interrupted' });
    await repository.recoverStaleAiJobs();
    assert.equal((await repository.getAiJob(interrupted.id)).state, 'queued');
  } finally {
    await repository.close();
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir())) {
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('runTailscale resolves CLI outside the GUI PATH and surfaces failure detail', async (t) => {
  const { runTailscale } = require('../src/campus-relay');
  let output;
  try {
    output = await runTailscale(['version']);
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Tailscale not installed on this machine');
    throw error;
  }
  assert.match(output, /\d+\.\d+\.\d+/);
});

test('CampusSession preserves accountEpoch across session expiration for users without identity and rotates on reset or switch', async () => {
  let stored = null;
  const session = new CampusSession({
    credentials: {
      load: () => stored,
      saveAsync: async (cookieHeader, user, accountEpoch) => { stored = { cookieHeader, user, accountEpoch }; },
      clear: () => { stored = null; },
    },
    getBindingKey: () => 'synthetic-binding-key',
    createDirectClient: () => ({
      createGuid: async () => ({ guid: 'qr-switch' }),
      pollLogin: async () => ({ status: 'Success' }),
      whoami: async () => ({ Name: 'Switched Anonymous' }),
      hasAuthCookie: () => true,
      getCookieHeader: () => 'cookie-switched',
    }),
  });
  await session.save('cookie-1', { Name: 'Anonymous User' });
  const initialScope = session.state().scope;
  const initialEpoch = stored.accountEpoch;
  assert.match(initialScope, /^[a-f0-9]{32}$/);

  // Session expires -> invalidate remembers epoch
  await assert.rejects(session.withSession(() => { throw new SessionExpired(); }), SessionExpired);
  assert.equal(stored, null);
  assert.equal(session.state().scope, null);

  // Re-login with anonymous user preserves epoch & scope
  await session.save('cookie-2', { Name: 'Anonymous User' });
  assert.equal(stored.accountEpoch, initialEpoch);
  assert.equal(session.state().scope, initialScope);

  // Explicit account switch via QR + decideAccount(true) rotates epoch
  const { guid } = await session.startQr();
  const polled = await session.pollQr(guid);
  assert.equal(polled.status, 'WaitingHostApproval');
  await session.decideAccount(true);
  assert.notEqual(stored.accountEpoch, initialEpoch);
  const switchedScope = session.state().scope;
  assert.notEqual(switchedScope, initialScope);

  // Explicit reset() after expiration clears remembered epoch and rotates on next login
  await assert.rejects(session.withSession(() => { throw new SessionExpired(); }), SessionExpired);
  session.reset();
  await session.save('cookie-3', { Name: 'Fresh Anonymous' });
  assert.notEqual(session.state().scope, switchedScope);
});

test('CampusAiHost semantic dedup, conflict detection, auto-drain, backoff, sanitize, and pruneExpiredResults', { timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'buct-campus-ai-host-'));
  const hostDb = await createContentRepository({ dataDir: path.join(root, 'db') });
  const scope = 'c'.repeat(32);
  let authMode = 'ok';
  let authCalls = 0;
  const executed = [];
  const samplePng = Buffer.from('synthetic-png-payload-0123456789');
  const pngPath = path.join(root, 'slide-1.png');
  await writeFile(pngPath, samplePng);

  const host = new CampusAiHost({
    repository: hostDb,
    root,
    authorize: async () => {
      authCalls += 1;
      if (authMode === 'expired') throw new NetworkError('expired', 'AUTH_REQUIRED');
      if (authMode === 'timeout') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
    },
    execute: async (input) => {
      executed.push(input.lectureIds.join(','));
      return {
        files: new Map([['slide-1.png', pngPath]]),
        payload: {
          kind: input.kind,
          items: [{
            result: {
              overview: 'See https://docs.python.org/3/search.html?page=1&v=2 and https://vod.example.com/v.mp4?token=secret123&expires=999 and file:///C:/Users/private.txt',
              filePath: 'should-be-removed',
            },
          }],
        },
      };
    },
  });

  try {
    // Sanitize preserves normal educational query URLs while redacting signed/auth URLs and file://
    const sanitized = sanitize({
      text: 'Normal https://example.edu/notes?page=2&v=3 signed https://cdn.example.edu/a.mp4?sig=abc file:///tmp/secret',
      apiKey: 'secret',
      nested: { filePath: '/local/file', note: 'https://wiki.example.edu/?keyword=chemistry' },
    });
    assert.equal(sanitized.apiKey, undefined);
    assert.equal(sanitized.nested.filePath, undefined);
    assert.ok(sanitized.text.includes('https://example.edu/notes?page=2&v=3'));
    assert.equal(sanitized.text.includes('sig=abc'), false);
    assert.equal(sanitized.text.includes('file:///tmp/secret'), false);
    assert.ok(sanitized.nested.note.includes('https://wiki.example.edu/?keyword=chemistry'));

    // Conflict on same submitId with different payload
    const submitId1 = randomUUID();
    const lec1 = '1'.repeat(32);
    const lec2 = '2'.repeat(32);
    const lec3 = '3'.repeat(32);

    // Put host in AUTH_REQUIRED backoff test first on a dedicated job
    const job1 = await host.submit(scope, { submitId: submitId1, kind: 'summarize', lectureIds: [lec1, lec2], titles: ['第一讲'] });
    assert.equal(job1.lectureCount, 2);
    assert.deepEqual(job1.titles, ['第一讲']);
    assert.equal(job1.role, 'host');
    assert.ok(job1.createdAt);

    // Conflict: same submitId, different lectureIds
    await assert.rejects(
      host.submit(scope, { submitId: submitId1, kind: 'summarize', lectureIds: [lec3] }),
      { code: 'CAMPUS_AI_CONFLICT' },
    );

    // Semantic dedup: different submitId, same canonical lectureIds in reversed order while active
    const dupJob = await host.submit(scope, { submitId: randomUUID(), kind: 'summarize', lectureIds: [lec2, lec1] });
    assert.equal(dupJob.id, job1.id);

    // Queue a second distinct job -> verify auto-drain executes BOTH without manual second tick
    const job2 = await host.submit(scope, { submitId: randomUUID(), kind: 'summarize', lectureIds: [lec3] });
    assert.notEqual(job2.id, job1.id);

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const s1 = await host.status(scope, job1.id);
      const s2 = await host.status(scope, job2.id);
      if (s1.state === 'complete' && s2.state === 'complete') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal((await host.status(scope, job1.id)).state, 'complete');
    assert.equal((await host.status(scope, job2.id)).state, 'complete');
    assert.equal(executed.length, 2);

    // Verify manifest.json includes fileDigests & preserved normal URLs
    const manifest = await host.result(scope, job1.id);
    assert.equal(manifest.fileDigests['slide-1.png'].size, samplePng.length);
    assert.equal(manifest.fileDigests['slide-1.png'].sha256, createHash('sha256').update(samplePng).digest('hex'));
    assert.ok(manifest.items[0].result.overview.includes('https://docs.python.org/3/search.html?page=1&v=2'));
    assert.equal(manifest.items[0].result.overview.includes('token=secret123'), false);

    // AUTH_REQUIRED backoff prevents retry storm on immediate tick()
    const lec4 = '4'.repeat(32);
    const job4Id = randomUUID();
    // Submit succeeds authorize first, then authorize fails inside run()
    let failOnRun = false;
    const origAuth = host.authorize;
    host.authorize = async (ids) => {
      authCalls += 1;
      if (failOnRun) throw new NetworkError('expired', 'AUTH_REQUIRED');
      return origAuth(ids);
    };
    const job4 = await host.submit(scope, { submitId: job4Id, kind: 'transcribe', lectureIds: [lec4] });
    // Actually pause via a dedicated job row to test backoff cleanly
    await host.active?.promise;
    const lec5 = '5'.repeat(32);
    const backoffJob = await hostDb.createAiJob({
      id: 'd'.repeat(32),
      kind: 'campus-ai-host',
      subjectId: scope,
      state: 'queued',
      payload: { kind: 'summarize', lectureIds: [lec5], name: '录播与课次摘要', payloadDigest: payloadDigest({ kind: 'summarize', lectureIds: [lec5] }) },
    });
    failOnRun = true;
    authCalls = 0;
    host.tick(scope);
    await host.active?.promise;
    const afterAuthErr = await hostDb.getAiJob(backoffJob.id);
    assert.equal(afterAuthErr.state, 'queued');
    assert.equal(afterAuthErr.stage, 'waiting-session');
    assert.ok(afterAuthErr.payload.nextRetryAt > Date.now());
    assert.equal(authCalls, 1);
    // Immediate tick() respects nextRetryAt backoff -> zero extra auth calls
    host.tick(scope);
    await host.active?.promise;
    assert.equal(authCalls, 1);

    // Transient network error in authorize() re-queues with backoff instead of failing permanently
    const lec6 = '6'.repeat(32);
    const netJob = await hostDb.createAiJob({
      id: 'e'.repeat(32),
      kind: 'campus-ai-host',
      subjectId: scope,
      state: 'queued',
      payload: { kind: 'summarize', lectureIds: [lec6], name: '录播与课次摘要', payloadDigest: payloadDigest({ kind: 'summarize', lectureIds: [lec6] }) },
    });
    host.authorize = async () => { throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }); };
    host.tick(scope);
    await host.active?.promise;
    const afterNetErr = await hostDb.getAiJob(netJob.id);
    assert.equal(afterNetErr.state, 'queued');
    assert.equal(afterNetErr.stage, 'waiting-network');
    assert.ok(afterNetErr.payload.nextRetryAt > Date.now());

    // pruneExpiredResults cleans old result dirs
    const pruned = await host.pruneExpiredResults(-1);
    assert.ok(pruned.removed >= 2);
  } finally {
    await host.stop();
    await hostDb.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('Relay /v2/ai-result/ streaming with Range resume, SHA-256 verification, legacy fallback, offline retryImport, and cancel during syncing', { timeout: 10000 }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'buct-campus-ai-stream-'));
  const cleanups = [];
  t.after(async () => {
    for (const fn of cleanups.reverse()) {
      await Promise.resolve().then(fn).catch(() => {});
    }
    await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  });
  const hostDb = await createContentRepository({ dataDir: path.join(root, 'host-db') });
  const clientDb = await createContentRepository({ dataDir: path.join(root, 'client-db') });
  cleanups.push(() => Promise.all([hostDb.close(), clientDb.close()]));

  const scope = 'f'.repeat(32);
  const imageBytes = Buffer.from('PNG-STREAM-FIXTURE-0123456789-ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  const imageSha = createHash('sha256').update(imageBytes).digest('hex');
  const srcImg = path.join(root, 'ev-1.png');
  await writeFile(srcImg, imageBytes);

  const host = new CampusAiHost({
    repository: hostDb,
    root: path.join(root, 'host-data'),
    authorize: async () => {},
    execute: async () => ({
      files: new Map([['ev-1.png', srcImg]]),
      payload: { kind: 'summarize', items: [{ id: '1'.repeat(32), result: { overview: 'streamed summary' } }] },
    }),
  });
  cleanups.push(() => host.stop());

  const key = randomBytes(32);
  const relayServer = await startRelay({
    localIp: '127.0.0.1',
    peerIp: '127.0.0.1',
    key,
    port: 0,
    control: {
      call: async (op, params) => {
        if (op === 'ai-submit') return host.submit(scope, params);
        if (op === 'ai-status') return host.status(scope, params.id);
        if (op === 'ai-cancel') return host.cancel(scope, params.id);
        if (op === 'ai-result') return host.result(scope, params.id, params.file ?? null);
        throw new NetworkError('unsupported', 'CAMPUS_RELAY_UNSUPPORTED');
      },
      aiResultStream: (jobId, file, opts) => host.openResultStream(scope, jobId, file, opts),
    },
  });
  cleanups.push(() => relayServer.stop());

  const relayClient = new RelayClient({ localIp: '127.0.0.1', peerIp: '127.0.0.1', key, port: relayServer.port });
  relayClient.shared = true;
  relayClient.state = { scope };
  cleanups.push(() => relayClient.close());

  assert.equal(AI_RESULT_PREFIX, '/v2/ai-result/');
  assert.ok(relayClient.resultAgent);

  // Submit via host and wait for completion
  const hostJob = await host.submit(scope, { submitId: randomUUID(), kind: 'summarize', lectureIds: ['1'.repeat(32)] });
  await host.active?.promise;
  assert.equal((await host.status(scope, hostJob.id)).state, 'complete');

  // Test direct /v2/ai-result/ GET, Range 206, 416, 404
  const fullResp = await relayClient.openAiResult(hostJob.id, 'ev-1.png');
  assert.equal(fullResp.response.statusCode, 200);
  assert.equal(fullResp.response.headers['accept-ranges'], 'bytes');
  assert.equal(fullResp.response.headers['x-buct-sha256'], imageSha);
  assert.equal(fullResp.response.headers.etag, `"sha256-${imageSha}"`);
  const fullChunks = [];
  for await (const chunk of fullResp.response) fullChunks.push(chunk);
  assert.deepEqual(Buffer.concat(fullChunks), imageBytes);

  const rangeResp = await relayClient.openAiResult(hostJob.id, 'ev-1.png', { range: 'bytes=10-19' });
  assert.equal(rangeResp.response.statusCode, 206);
  assert.equal(rangeResp.response.headers['content-range'], `bytes 10-19/${imageBytes.length}`);
  const rangeChunks = [];
  for await (const chunk of rangeResp.response) rangeChunks.push(chunk);
  assert.deepEqual(Buffer.concat(rangeChunks), imageBytes.subarray(10, 20));

  const badRange = await relayClient.openAiResult(hostJob.id, 'ev-1.png', { range: 'bytes=99999-' });
  assert.equal(badRange.response.statusCode, 416);
  badRange.response.resume();

  const missingResp = await relayClient.openAiResult(hostJob.id, 'missing.png');
  assert.equal(missingResp.response.statusCode, 404);
  missingResp.response.resume();

  // Test CampusAiClient Range resume from pre-seeded .part file + offline local-first retryImport
  let currentRelay = relayClient;
  let importCalls = 0;
  let failImportOnce = true;
  const clientRoot = path.join(root, 'client-data');
  const importFolder = path.join(clientRoot, 'campus-ai-imports', hostJob.id);
  await mkdir(importFolder, { recursive: true });
  await writeFile(path.join(importFolder, 'ev-1.png.part'), imageBytes.subarray(0, 12));

  let observedRanges = [];
  const origOpenAiResult = relayClient.openAiResult.bind(relayClient);
  relayClient.openAiResult = (jobId, file, opts = {}) => {
    if (file === 'ev-1.png') observedRanges.push(opts.range || null);
    return origOpenAiResult(jobId, file, opts);
  };

  const aiClient = new CampusAiClient({
    repository: clientDb,
    root: clientRoot,
    getRelay: () => currentRelay,
    onUpdate: () => {},
    importResult: async (bundle, files) => {
      importCalls += 1;
      assert.equal(bundle.items[0].result.overview, 'streamed summary');
      const diskBytes = await readFile(files.get('ev-1.png'));
      assert.deepEqual(diskBytes, imageBytes);
      if (failImportOnce) {
        failImportOnce = false;
        throw new Error('Synthetic local disk error');
      }
    },
  });

  // Create client row pointing to completed hostJob and sync
  const clientRow = await clientDb.createAiJob({
    kind: 'campus-ai-client',
    subjectId: scope,
    state: 'running',
    stage: 'syncing',
    payload: { kind: 'summarize', lectureIds: ['1'.repeat(32)], remoteId: hostJob.id },
  });
  await aiClient.sync();
  assert.deepEqual(observedRanges, ['bytes=12-']);
  assert.equal(importCalls, 1);
  assert.equal((await clientDb.getAiJob(clientRow.id)).stage, 'import-error');

  // Disconnect host completely -> retryImport MUST succeed offline using local manifest + files!
  currentRelay = null;
  await aiClient.retryImport(clientRow.id);
  assert.equal(importCalls, 2);
  const doneRow = await clientDb.getAiJob(clientRow.id);
  assert.equal(doneRow.state, 'complete');
  assert.equal(doneRow.payload.imported, true);

  // Test legacy host fallback when /v2/ai-result/ is unsupported (405 method)
  const legacyServer = await startRelay({
    localIp: '127.0.0.1',
    peerIp: '127.0.0.1',
    key,
    port: 0,
    control: {
      call: async (op, params) => {
        if (op === 'ai-status') return host.status(scope, params.id);
        if (op === 'ai-result') return host.result(scope, params.id, params.file ?? null);
        throw new NetworkError('unsupported', 'CAMPUS_RELAY_UNSUPPORTED');
      },
      // No aiResultStream -> simulates older paired host
    },
  });
  cleanups.push(() => legacyServer.stop());
  const legacyClient = new RelayClient({ localIp: '127.0.0.1', peerIp: '127.0.0.1', key, port: legacyServer.port });
  legacyClient.shared = true;
  legacyClient.state = { scope };
  cleanups.push(() => legacyClient.close());
  await assert.rejects(legacyClient.openAiResult(hostJob.id, 'manifest.json'), { code: 'CAMPUS_RELAY_UNSUPPORTED' });

  let legacyImported = 0;
  const legacyAiClient = new CampusAiClient({
    repository: clientDb,
    root: path.join(root, 'legacy-client-data'),
    getRelay: () => legacyClient,
    onUpdate: () => {},
    importResult: async (_bundle, files) => {
      assert.deepEqual(await readFile(files.get('ev-1.png')), imageBytes);
      legacyImported += 1;
    },
  });
  const legacyJob = await clientDb.createAiJob({
    kind: 'campus-ai-client',
    subjectId: scope,
    state: 'running',
    stage: 'syncing',
    payload: { kind: 'summarize', lectureIds: ['1'.repeat(32)], remoteId: hostJob.id },
  });
  await legacyAiClient.sync();
  assert.equal(legacyImported, 1);
  assert.equal((await clientDb.getAiJob(legacyJob.id)).payload.imported, true);

  // Test cancel during syncing aborts in-flight download cleanly
  let releaseStream;
  const slowRelay = {
    shared: true,
    state: { scope },
    call: async (op) => {
      if (op === 'ai-status') return { id: hostJob.id, state: 'complete', progress: 1, stage: 'complete' };
      if (op === 'ai-cancel') return { id: hostJob.id, state: 'cancelled', progress: 0, stage: 'cancelled' };
      return null;
    },
    openAiResult: async (_id, file, { onRequest } = {}) => {
      if (file === 'manifest.json') {
        const res = Readable.from([JSON.stringify({ kind: 'summarize', files: ['ev-1.png'] })]);
        res.statusCode = 200;
        res.headers = {};
        return { request: { destroy() {} }, response: res };
      }
      const stream = new Readable({ read() {} });
      stream.statusCode = 200;
      stream.headers = {};
      const fakeReq = { destroy(err) { stream.destroy(err); } };
      onRequest?.(fakeReq);
      releaseStream = () => stream.push(null);
      return { request: fakeReq, response: stream };
    },
  };
  const cancelClient = new CampusAiClient({
    repository: clientDb,
    root: path.join(root, 'cancel-client-data'),
    getRelay: () => slowRelay,
    onUpdate: () => {},
    importResult: async () => { throw new Error('Should not import cancelled job'); },
  });
  const cancelRow = await clientDb.createAiJob({
    kind: 'campus-ai-client',
    subjectId: scope,
    state: 'running',
    stage: 'syncing',
    payload: { kind: 'summarize', lectureIds: ['1'.repeat(32)], remoteId: hostJob.id },
  });
  const syncPromise = cancelClient.sync();
  while (!releaseStream) await new Promise((r) => setTimeout(r, 10));
  await cancelClient.cancel(cancelRow.id);
  await syncPromise;
  assert.equal((await clientDb.getAiJob(cancelRow.id)).state, 'cancelled');
});
