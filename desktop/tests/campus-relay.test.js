'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const test = require('node:test');
const { CampusRelay, RelayClient, startRelay, parsePingRoute, MEDIA_ORIGIN, openCampusOrigin } = require('../src/campus-relay');
const { CampusSession, IDLE_INTERVAL } = require('../src/campus-session');
const { CampusAiHost, CampusAiClient } = require('../src/campus-ai');
const { openRequest, rawRequest, SessionExpired } = require('../src/core');
const { createContentRepository } = require('../src/content-repository');
const { CredentialStore, SecureJsonStore } = require('../src/store');
const { mkdtemp, rm } = require('node:fs/promises');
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
