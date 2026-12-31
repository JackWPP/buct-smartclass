'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { deriveCourseName, courseKey, groupCourses } = require('../src/aggregation');
const { MediaLibrary, resolveLocalDownloadSource } = require('../src/media-library');
const { LocalMediaServer, parseRangeHeader } = require('../src/media-server');
const { ProgressivePlaybackService } = require('../src/progressive-stream');
const { playbackRequest, previewCacheKey } = require('../renderer/player-view-model');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

test('deriveCourseName falls back to the title when CourseName is empty', () => {
  assert.equal(deriveCourseName({ CourseName: ' 线性代数B ', Title: 'whatever' }), '线性代数B');
  assert.equal(
    deriveCourseName({ CourseName: '', Title: '概率论与数理统计B 姜冬青 A阶-204 2026-12-28 16:05:00-16:50:00', Teachers: '姜冬青' }),
    '概率论与数理统计B',
  );
  assert.equal(courseKey({ CourseName: '线性 代数B', Teachers: '崔丽鸿' }), '线性 代数b::崔丽鸿');
});

test('groupCourses aggregates lectures by course name and teacher with media stats', () => {
  const courses = [
    { NewID: 'a1', CourseName: '概率论', Teachers: '姜老师', StartTime: '2026-12-01 08:00:00', Duration: 1000, Cover: 'cover-a1' },
    { NewID: 'a2', CourseName: '概率论', Teachers: '姜老师', StartTime: '2026-12-08 08:00:00', Duration: 2000, Cover: 'cover-a2' },
    { NewID: 'b1', CourseName: '线性代数', Teachers: '崔老师', StartTime: '2026-12-02 10:00:00', Duration: 1500 },
  ];
  const media = [
    { newId: 'a1', local: true, cached: false, localSize: 100, cacheSize: 0, duration: 1000, position: 500, completed: false, lastPlayedAt: '2026-12-20T10:00:00.000Z', tags: [] },
    { newId: 'a2', local: false, cached: true, localSize: 0, cacheSize: 200, duration: 2000, position: 2000, completed: true, tags: ['重点'] },
  ];
  const groups = groupCourses(courses, {
    media,
    favorites: [{ NewID: 'a2' }],
    tags: { a1: ['复习'], a2: ['重点', '复习'] },
  });
  assert.equal(groups.length, 2);
  const probability = groups.find((group) => group.name === '概率论');
  assert.ok(probability);
  assert.equal(probability.lectureCount, 2);
  assert.equal(probability.teacher, '姜老师');
  assert.equal(probability.mediaCount, 2);
  assert.equal(probability.downloadCount, 1);
  assert.equal(probability.cacheCount, 1);
  assert.equal(probability.favoriteCount, 1);
  assert.equal(probability.watchedCount, 1);
  assert.deepEqual(probability.tags, ['复习', '重点']);
  assert.equal(probability.cover, 'cover-a2');
  assert.equal(probability.lectures[0].NewID, 'a2');
  assert.equal(probability.lectures[0].favorite, true);
  assert.ok(probability.progress > 0.7 && probability.progress < 0.8);
});

test('MediaLibrary persists tags, playback, catalog and merges download/cache sources', () => {
  const root = tempDir('buct-library-');
  try {
    const dataDir = path.join(root, 'data');
    const cacheDir = path.join(root, 'cache');
    const downloadDir = path.join(root, 'downloads');
    const downloadFile = writeFile(path.join(downloadDir, 'lecture.mp4'), Buffer.alloc(2048, 1));
    const cacheFile = writeFile(path.join(cacheDir, 'lecture-cache', 'lecture.mp4'), Buffer.alloc(1024, 2));
    const outside = writeFile(path.join(root, 'outside.mp4'), Buffer.alloc(12, 3));
    let favorites = [{ NewID: 'n1' }];
    const library = new MediaLibrary({ dataDir, cacheDir, getFavorites: () => favorites });

    library.setCatalog([{ NewID: 'n1', CourseName: '概率论', Title: '第 1 讲', Teachers: '姜老师', Cover: 'c', Secret: 'drop' }]);
    library.recordCourse({ NewID: 'n2', CourseName: '线性代数', Title: '第 2 讲', Teachers: '崔老师' });
    assert.equal(library.getCatalog().length, 1);
    assert.equal('Secret' in library.getCatalog()[0], false);
    assert.equal(library.getCourse('n1').CourseName, '概率论');
    assert.equal(library.getCourse('n2').CourseName, '线性代数');

    assert.deepEqual(library.addTag('n1', ' # 重点 '), ['重点']);
    assert.deepEqual(library.addTag('n1', '重点'), ['重点']);
    assert.deepEqual(library.addTag('n1', '复习'), ['重点', '复习']);
    assert.deepEqual(library.removeTag('n1', '重点'), ['复习']);
    assert.deepEqual(library.getAllTags(), ['复习']);
    assert.throws(() => library.addTag('n1', '   '), /不能为空/);
    assert.throws(() => library.addTag('n1', 'x'.repeat(25)), /24/);

    const playback = library.updatePlayback({ newId: 'n1', position: 400, duration: 1000, playbackRate: 1.5 });
    assert.equal(playback.position, 400);
    assert.equal(playback.completed, false);
    const done = library.updatePlayback({ newId: 'n1', position: 990, duration: 1000 });
    assert.equal(done.completed, true);
    assert.equal(done.position, 1000);

    const downloadTask = {
      id: 't1', newId: 'n1', state: 'completed', primary: downloadFile, workDir: downloadDir,
      files: [downloadFile], size: 2048, duration: 1000, mode: 'auto', title: '第 1 讲', teacher: '姜老师',
      completedAt: '2026-12-20T10:00:00.000Z', course: { NewID: 'n1', CourseName: '概率论' },
    };
    const cacheTask = {
      id: 't2', newId: 'n1', state: 'completed', primary: cacheFile, workDir: path.dirname(cacheFile),
      files: [cacheFile], size: 1024, duration: 1000, mode: 'VGA', title: '第 1 讲', teacher: '姜老师',
      completedAt: '2026-12-21T10:00:00.000Z', course: { NewID: 'n1' },
    };
    const items = library.listMedia([downloadTask], [cacheTask]);
    assert.equal(items.length, 1);
    const item = items[0];
    assert.equal(item.newId, 'n1');
    assert.equal(item.courseName, '概率论');
    assert.equal(item.local, true);
    assert.equal(item.cached, true);
    assert.equal(item.filePath, downloadFile);
    assert.equal(item.cacheTaskId, 't2');
    assert.equal(item.favorite, true);
    assert.deepEqual(item.tags, ['复习']);
    assert.equal(item.completed, true);
    assert.equal(library.cacheStats([cacheTask]).bytes, 1024);

    // 只剩缓存任务时也能播放，并且缓存清理不会触碰缓存目录之外的路径。
    assert.equal(library.listMedia([], [cacheTask])[0].filePath, cacheFile);
    assert.equal(library.removeCacheTask({ primary: outside, workDir: root }), false);
    assert.equal(fs.existsSync(outside), true);
    assert.equal(library.removeCacheTask(cacheTask), true);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.equal(fs.existsSync(downloadFile), true);

    const reloaded = new MediaLibrary({ dataDir, cacheDir, getFavorites: () => [] });
    assert.deepEqual(reloaded.getTags('n1'), ['复习']);
    assert.equal(reloaded.getPlayback('n1').completed, true);
    assert.equal(reloaded.getCatalog()[0].NewID, 'n1');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('download playback and frame requests use the selected task for a lecture with two tracks', async (t) => {
  const root = tempDir('buct-download-play-');
  const library = new MediaLibrary({ dataDir: root, cacheDir: path.join(root, 'cache') });
  const tasks = ['auto', 'VGA'].map((mode) => ({
    id: mode, newId: 'lecture', state: 'completed', mode,
    files: [writeFile(path.join(root, mode + '.mp4'), mode)],
  }));
  const server = new LocalMediaServer({
    getSource: (newId) => library.getPlayableSource(newId, tasks),
  });
  t.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await server.start();
  const autoRequest = playbackRequest({ downloadTaskId: 'auto' }, null, 'lecture', 5000);
  const vgaRequest = playbackRequest({ downloadTaskId: 'VGA' }, null, 'lecture', 5000);
  assert.notEqual(previewCacheKey(autoRequest), previewCacheKey(vgaRequest));

  const auto = resolveLocalDownloadSource(library, autoRequest.downloadTaskId, autoRequest.newId, tasks);
  const vga = resolveLocalDownloadSource(library, vgaRequest.downloadTaskId, vgaRequest.newId, tasks);
  assert.equal(auto.source.filePath, tasks[0].files[0]);
  assert.equal(vga.source.filePath, tasks[1].files[0]);
  assert.equal(auto.assetKey, 'download:auto');
  assert.equal(vga.assetKey, 'download:VGA');
  assert.equal(vga.source.localTaskId, 'VGA');
  const local = server.registerLocalSource(vga.source);
  assert.equal(await (await fetch(local.url)).text(), 'VGA');
  assert.equal(library.getPlayableSource('lecture', tasks).mode, 'auto');
  assert.throws(() => resolveLocalDownloadSource(library, 'VGA', 'other-lecture', tasks), /下载任务与录播不匹配/);
  assert.equal(library.getDownloadSource('unknown', tasks), null);
  tasks[1].state = 'paused';
  assert.equal(library.getDownloadSource('VGA', tasks), null);
  tasks[1].state = 'completed';
  fs.unlinkSync(tasks[1].files[0]);
  assert.equal(library.getDownloadSource('VGA', tasks), null);
  assert.throws(() => resolveLocalDownloadSource(library, 'VGA', 'lecture', tasks), /找不到对应的下载任务媒体文件/);
});

test('LocalMediaServer serves tokenized files with Range and HEAD support', async () => {
  const root = tempDir('buct-media-');
  const data = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
  const filePath = writeFile(path.join(root, 'sample.mp4'), data);
  const server = new LocalMediaServer({ getSource: () => ({ filePath, duration: 12 }) });
  try {
    await server.start();
    assert.match(server.urlFor('/'), /^http:\/\/127\.0\.0\.1:\d+/);
    const local = server.registerLocal('sample');
    assert.equal(local.size, data.length);
    const full = await fetch(local.url);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(Buffer.from(await full.arrayBuffer()).toString(), data.toString());

    const partial = await fetch(local.url, { headers: { Range: 'bytes=5-9' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 5-9/${data.length}`);
    assert.equal(Buffer.from(await partial.arrayBuffer()).toString(), '56789');

    const suffix = await fetch(local.url, { headers: { Range: 'bytes=-4' } });
    assert.equal(suffix.status, 206);
    assert.equal(Buffer.from(await suffix.arrayBuffer()).toString(), 'wxyz');

    const bad = await fetch(local.url, { headers: { Range: 'bytes=999-' } });
    assert.equal(bad.status, 416);
    assert.equal(bad.headers.get('content-range'), `bytes */${data.length}`);

    const head = await fetch(local.url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(data.length));
    assert.equal((await head.arrayBuffer()).byteLength, 0);

    const missing = await fetch(server.urlFor('/media/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'));
    assert.equal(missing.status, 404);
    assert.equal(parseRangeHeader('bytes=1-3', 10).partial, true);
    assert.equal(parseRangeHeader('bytes=3-1', 10).invalid, true);
  } finally {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ProgressivePlaybackService proxies ranges, refreshes expired URLs, and hides remote URLs', async () => {
  const root = tempDir('buct-stream-');
  const buf = Buffer.alloc(8192);
  for (let i = 0; i < buf.length; i += 1) buf[i] = i % 251;
  let upstream;
  let expiredRequests = 0;
  let goodRequests = 0;
  upstream = http.createServer((req, res) => {
    if (req.url === '/expired.mp4') {
      expiredRequests += 1;
      res.writeHead(403);
      res.end('expired');
      return;
    }
    goodRequests += 1;
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]);
      const end = Math.min(buf.length - 1, Number(range[2]));
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes ${start}-${end}/${buf.length}`,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes',
      });
      res.end(buf.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(buf.length), 'Accept-Ranges': 'bytes' });
    res.end(buf);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = upstream.address().port;
  const server = new LocalMediaServer({ getSource: () => null });
  let resolveCalls = 0;
  const fakeClientFactory = () => ({
    baseUrl: `http://127.0.0.1:${upstreamPort}`,
    timeout: 10000,
    webvpn: null,
    async syncClock() {},
    async getVideoInfo() {
      resolveCalls += 1;
      return { Title: '测试课程', Duration: 50 };
    },
    async discoverSegments() {
      return [
        {
          index: 1,
          duration: 20,
          resourceMode: 'local',
          tracks: [{
            name: 'Video1',
            src: 'src',
            width: 1920,
            height: 1080,
            startTime: 0,
            size: buf.length,
            url: resolveCalls === 1 ? `http://127.0.0.1:${upstreamPort}/expired.mp4` : `http://127.0.0.1:${upstreamPort}/good.mp4`,
          }],
        },
        {
          index: 2,
          duration: 30,
          resourceMode: 'local',
          tracks: [{
            name: 'Video1',
            src: 'src',
            width: 1920,
            height: 1080,
            startTime: 0,
            size: buf.length,
            url: `http://127.0.0.1:${upstreamPort}/good.mp4`,
          }],
        },
      ];
    },
    async probeTrack(track) {
      track.size = buf.length;
      return track;
    },
  });
  let service;
  try {
    await server.start();
    service = new ProgressivePlaybackService({ server, createClient: fakeClientFactory });
    const manifest = await service.start({ newId: 'stream-test', mode: 'auto' });
    assert.equal(manifest.parts.length, 2);
    assert.equal(manifest.duration, 50);
    assert.deepEqual(manifest.parts.map((part) => part.duration), [20, 30]);
    assert.match(manifest.parts[1].url, /\/1$/);
    assert.match(manifest.parts[0].url, /^http:\/\/127\.0\.0\.1:\d+\/stream\//);
    assert.equal(JSON.stringify(manifest).includes('/expired.mp4'), false);
    assert.equal(JSON.stringify(manifest).includes('/good.mp4'), false);
    assert.equal(resolveCalls, 1);

    const response = await fetch(manifest.parts[0].url, { headers: { Range: 'bytes=100-199' } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes 100-199/${buf.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), buf.subarray(100, 200));
    assert.ok(expiredRequests >= 1);
    assert.ok(resolveCalls >= 2);
    assert.ok(goodRequests >= 1);

    const head = await fetch(manifest.parts[0].url, { method: 'HEAD', headers: { Range: 'bytes=0-0' } });
    assert.equal(head.status, 206);
    assert.equal(head.headers.get('content-range'), `bytes 0-0/${buf.length}`);

    const badPart = await fetch(manifest.parts[0].url.replace(/\/0$/, '/9'));
    assert.equal(badPart.status, 404);
  } finally {
    service?.stop?.();
    await server.stop();
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
