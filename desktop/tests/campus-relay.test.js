'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const test = require('node:test');
const { CampusRelay, RelayClient, startRelay, parsePingRoute } = require('../src/campus-relay');
const { openRequest, rawRequest } = require('../src/core');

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

  await assert.rejects(rawRequest(`${base}/external`, { getRoute }), { code: 'CAMPUS_RELAY_ERROR' });
  assert.equal(requests.length, 4);

  const outsider = new RelayClient({ ...options, key: randomBytes(32) });
  t.after(() => outsider.close());
  await assert.rejects(rawRequest(`${base}/video`, { relay: outsider }), { code: 'CAMPUS_RELAY_ERROR' });
  assert.equal(requests.length, 4);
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

test('Tailscale diagnostics distinguish direct UDP, peer relay and DERP', () => {
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via DERP(sfo) in 20ms'), 'derp');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via peer-relay(192.0.2.1:7777:vni:2) in 15ms'), 'peer-relay');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via [2001:db8::1]:41641 in 5ms'), 'direct');
  assert.equal(parsePingRoute('pong from host (100.64.1.1) via 192.0.2.1:41641 in 5ms'), 'direct');
  assert.equal(parsePingRoute('ping timed out'), 'unknown');
});
