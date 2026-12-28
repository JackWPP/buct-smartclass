'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  csrfToken,
  humanSize,
  humanDuration,
  safeFilename,
  parseIndexJson,
  parseCookieHeader,
  chooseTracks,
  sanitizeCourse,
  parseDnsServers,
  isFakeIp,
  DirectResolver,
  SmartClassClient,
} = require('../src/core');

test('syncClock uses local time for WebVPN CSRF requests', async () => {
  const client = new SmartClassClient({ webvpn: {} });
  client.clockOffset = 123456;
  await client.syncClock();
  assert.equal(client.clockOffset, 0);
});

test('csrfToken maps each timestamp digit through csrkKey', () => {
  const key = '0123456789abcdefghj';
  assert.equal(csrfToken(key, 1798451612012), '1798451612012');
  assert.equal(csrfToken(key, 1700000000000).length, 13);
});

test('human readable sizes and durations', () => {
  assert.equal(humanSize(1024 * 1024), '1.00 MB');
  assert.equal(humanSize(78577464), '74.94 MB');
  assert.equal(humanDuration(201), '3:21');
  assert.equal(humanDuration(5399), '1:29:59');
});

test('safeFilename removes Windows forbidden characters and reserved names', () => {
  assert.equal(safeFilename('概率论: 第一节?/测试*'), '概率论_ 第一节__测试_');
  assert.equal(safeFilename('CON'), '_CON');
  assert.equal(safeFilename('name...  '), 'name');
  assert.equal(safeFilename(''), 'untitled');
});

test('safeFilename limits UTF-8 bytes without splitting code points', () => {
  const chinese = safeFilename('课'.repeat(200));
  assert.equal(Buffer.byteLength(chinese, 'utf8'), 120);
  assert.equal(chinese, '课'.repeat(40));
  assert.equal(safeFilename('😀'.repeat(40), 10), '😀'.repeat(2));
  const merged = safeFilename(`${'课'.repeat(200)}__Video1-Video2`, 240);
  assert.ok(Buffer.byteLength(merged, 'utf8') <= 240);
  assert.equal(merged.includes('\uFFFD'), false);
});

test('parseIndexJson handles var prefix and BOM', () => {
  const parsed = parseIndexJson('\uFEFFvar Info={"Video1":{"Src":"Video1.mp4","Width":1920}};');
  assert.equal(parsed.Video1.Src, 'Video1.mp4');
  assert.equal(parsed.Video1.Width, 1920);
});

test('cookie header parsing ignores flags', () => {
  const cookies = parseCookieHeader('PowerCreatorCMSAuthenticationID=abc123; OnlineUser=xyz');
  assert.equal(cookies.get('PowerCreatorCMSAuthenticationID'), 'abc123');
  assert.equal(cookies.get('OnlineUser'), 'xyz');
  assert.equal(cookies.has('Path'), false);
});

test('chooseTracks auto prefers Video1, VGA falls back to Video1', () => {
  const segments = [
    { index: 1, tracks: [['Video1', 100], ['Video2', 90], ['VGA', 80]].map(([name, size]) => ({ name, size })) },
    { index: 2, tracks: [{ name: 'Video1', size: 110 }] },
  ];
  assert.deepEqual(chooseTracks(segments, 'auto').labels, ['Video1', 'Video1']);
  assert.deepEqual(chooseTracks(segments, 'VGA').labels, ['VGA', 'Video1']);
  const all = chooseTracks(segments, 'all');
  assert.equal(all.labels[0], 'all');
  assert.deepEqual(all.groups.map((group) => group.length), [3, 1]);
});

test('sanitizeCourse keeps display fields and drops unknown properties', () => {
  const clean = sanitizeCourse({ NewID: 'abc', Title: '课程', Teachers: '老师', Duration: '201', Secret: 'drop', Cover: 'https://x' });
  assert.equal(clean.NewID, 'abc');
  assert.equal(clean.Duration, 201);
  assert.equal('Secret' in clean, false);
  assert.equal(clean.Cover, 'https://x');
});

test('DNS resolver bypasses fake-IP responses and uses next server', async () => {
  assert.deepEqual(parseDnsServers('202.4.130.101, 223.5.5.5'), ['202.4.130.101', '223.5.5.5']);
  assert.deepEqual(parseDnsServers('system'), []);
  assert.equal(isFakeIp('198.18.0.5'), true);
  assert.equal(isFakeIp('198.19.255.1'), true);
  assert.equal(isFakeIp('115.28.139.59'), false);
  const resolver = new DirectResolver(['fake', 'good']);
  resolver._query = async (_host, server) => (server === 'fake' ? ['198.18.0.5'] : ['115.28.139.59']);
  assert.equal(await resolver.resolve('buct.smartclass.cn'), '115.28.139.59');
  assert.equal(resolver.lastSource, 'dns:good');
});
