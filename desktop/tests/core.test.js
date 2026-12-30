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
  deduplicateResourceModeSegments,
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

test('deduplicateResourceModeSegments prefers multi-view ResourceMode=1 over duplicate ResourceMode=0 backup', () => {
  // Building 2 C/D pattern: seg 1 rm=1 [Video1, Video2, VGA] 2698s + seg 2 rm=0 [Video1] 2699s
  const dupSegments = [
    { index: 1, segId: '39010720', duration: 2698, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'Video2' }, { name: 'VGA' }] },
    { index: 2, segId: '39010734', duration: 2699, resourceMode: 0, tracks: [{ name: 'Video1' }] },
  ];
  const deduped = deduplicateResourceModeSegments(dupSegments);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].resourceMode, 1);
  assert.equal(deduped[0].segId, '39010720');
  assert.equal(deduped[0].index, 1);

  // Reversed order still picks rm=1 multi-view and reindexes to 1
  const reversed = deduplicateResourceModeSegments([dupSegments[1], dupSegments[0]]);
  assert.equal(reversed.length, 1);
  assert.equal(reversed[0].resourceMode, 1);
  assert.equal(reversed[0].index, 1);

  // Genuine multi-part continuation with identical ResourceMode MUST NOT be dropped
  const continuation = [
    { index: 1, segId: 'a', duration: 1350, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'VGA' }] },
    { index: 2, segId: 'b', duration: 1348, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'VGA' }] },
  ];
  assert.equal(deduplicateResourceModeSegments(continuation).length, 2);

  // Mixed ResourceMode with non-matching durations (mid-class switch) MUST NOT be dropped
  const midSwitch = [
    { index: 1, segId: 'a', duration: 600, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'VGA' }] },
    { index: 2, segId: 'b', duration: 2100, resourceMode: 0, tracks: [{ name: 'Video1' }] },
  ];
  assert.equal(deduplicateResourceModeSegments(midSwitch).length, 2);

  // Non-numeric / local resourceMode MUST NOT be dropped
  const localSegs = [
    { index: 1, duration: 20, resourceMode: 'local', tracks: [{ name: 'Video1' }] },
    { index: 2, duration: 20, resourceMode: 'local', tracks: [{ name: 'Video1' }] },
  ];
  assert.equal(deduplicateResourceModeSegments(localSegs).length, 2);

  // Two-part rm=1 continuation alongside single-part rm=0 backup of same total duration keeps both rm=1 parts
  const twoPartVsBackup = [
    { index: 1, segId: 'a', duration: 1350, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'VGA' }] },
    { index: 2, segId: 'b', duration: 1348, resourceMode: 1, tracks: [{ name: 'Video1' }, { name: 'VGA' }] },
    { index: 3, segId: 'c', duration: 2699, resourceMode: 0, tracks: [{ name: 'Video1' }] },
  ];
  const keptParts = deduplicateResourceModeSegments(twoPartVsBackup);
  assert.deepEqual(keptParts.map((s) => s.segId), ['a', 'b']);
  assert.deepEqual(keptParts.map((s) => s.index), [1, 2]);
});

test('resolveMediaPlan uses deduplicated segment duration instead of inflated doubled server Duration', async () => {
  const { resolveMediaPlan } = require('../src/media-plan');
  const fakeClient = {
    async getVideoInfo() {
      return {
        Title: '教师补课 二教D-415',
        Duration: 5397,
        VideoSegmentInfo: [],
      };
    },
    async discoverSegments() {
      return [{
        index: 1,
        segId: '39010720',
        duration: 2698,
        resourceMode: 1,
        tracks: [{ name: 'Video1', src: 'Video1.mp4', url: 'https://example/Video1.mp4', size: 1000 }],
      }];
    },
    async probeTrack(track) { return track; },
  };
  const resolved = await resolveMediaPlan(fakeClient, '0925f930', 'auto');
  assert.equal(resolved.duration, 2698);
  assert.equal(resolved.plan.duration, 2698);
});

test('discoverSegments skips 404 ResourceMode variant when another variant is live and reports clear 404 when all are purged', async () => {
  const http = require('node:http');
  const { SmartClassClient } = require('../src/core');
  const server = http.createServer((req, res) => {
    if (req.url === '/ok/Index.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ Video1: { Src: 'Video1.mp4', Width: 1920, Height: 1080 } }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('404');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const client = new SmartClassClient({ baseUrl: base });
    // Partial 404: ResourceMode 1 returns 404, ResourceMode 0 returns 200 -> succeeds with ResourceMode 0!
    const partial = await client.discoverSegments({
      VideoSegmentInfo: [
        { ID: '1', ResourceMode: 1, Duration: 2700, IndexJsonFileUri: `${base}/gone/Index.json` },
        { ID: '2', ResourceMode: 0, Duration: 2700, IndexJsonFileUri: `${base}/ok/Index.json` },
      ],
    });
    assert.equal(partial.length, 1);
    assert.equal(partial[0].segId, '2');
    assert.equal(partial[0].tracks[0].name, 'Video1');

    // All 404: throws clear purged-recording SmartClassError
    await assert.rejects(
      client.discoverSegments({
        VideoSegmentInfo: [
          { ID: '1', ResourceMode: 1, Duration: 2700, IndexJsonFileUri: `${base}/gone1/Index.json` },
          { ID: '2', ResourceMode: 0, Duration: 2700, IndexJsonFileUri: `${base}/gone2/Index.json` },
        ],
      }),
      /HTTP 404.*清理或下架/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
