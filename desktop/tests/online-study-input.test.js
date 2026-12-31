'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createOnlineStudyInput, mediaInputArguments } = require('../src/online-study-input');
const { resolveBinary } = require('../src/download-manager');
const { SummaryService } = require('../src/summarize');

const concatQuote = (value) => String(value).replace(/'/g, "'\\''");
const ffmpeg = resolveBinary('ffmpeg');
const ffmpegProbe = spawnSync(ffmpeg, ['-version'], {
  encoding: 'utf8', timeout: 10000, windowsHide: true,
});
const ffmpegAvailable = ffmpegProbe.status === 0;

test('online input keeps multi-part timestamps without exporting media', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-online-input-'));
  try {
    const input = createOnlineStudyInput({
      manifest: { title: '连续时间轴', duration: 8, parts: [
        { url: 'http://127.0.0.1:8000/token/0?secret=not-exported', duration: 3, size: 100 },
        { url: 'http://127.0.0.1:8000/token/1', duration: 5, size: 200 },
      ] },
      asset: { assetKey: 'asset-a', mode: 'VGA', state: 'ready' },
      course: { Title: '多段课程', CourseName: '测试', Teachers: '教师' },
      workRoot: root,
    });
    assert.equal(input.multiPart, true);
    assert.equal(input.durationReliable, true);
    assert.equal(input.duration, 8);
    assert.equal(input.trackId, 'VGA');
    assert.match(input.inputFingerprint, /^online:asset-a:/);
    assert.ok(fs.statSync(input.filePath).size < 500);
    const timeline = fs.readFileSync(input.filePath, 'utf8');
    assert.match(timeline, /duration 3\.000/);
    assert.match(timeline, /duration 5\.000/);
    assert.deepEqual(mediaInputArguments(input.filePath).slice(0, 6), [
      '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,http,https,tcp,tls,crypto',
    ]);
    assert.deepEqual(mediaInputArguments('lesson.mp4'), ['-i', 'lesson.mp4']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('online input refuses non-loopback sources and requires part durations', () => {
  const base = {
    asset: { assetKey: 'safe', mode: 'auto' },
    workRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'buct-online-validation-')),
  };
  try {
    assert.throws(() => createOnlineStudyInput({
      ...base, manifest: { parts: [{ url: 'https://example.com/private', duration: 5 }] },
    }), /本机媒体服务/);
    assert.throws(() => createOnlineStudyInput({
      ...base, manifest: { parts: [{ url: 'http://127.0.0.1:8000/stream/0', duration: 0 }] },
    }), /连续时间轴/);
  } finally {
    fs.rmSync(base.workRoot, { recursive: true, force: true });
  }
});

test('FFmpeg concat timeline seeks to the second segment and decodes its frame', { skip: !ffmpegAvailable && !process.env.BUCT_TEST_MEDIA }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buct online's ffmpeg-"));
  try {
    for (const [index, color] of ['red', 'blue'].entries()) {
      const result = spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi',
        '-i', `color=c=${color}:s=64x64:d=2`, '-c:v', 'libx264', '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(root, `part-${index}.mp4`),
      ], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      assert.equal(result.status, 0, result.stderr);
    }
    const input = createOnlineStudyInput({
      manifest: { duration: 4, parts: [0, 1].map((index) => ({ url: `http://127.0.0.1:8000/${index}`, duration: 2 })) },
      asset: { assetKey: 'decode', mode: 'VGA' }, workRoot: root,
    });
    const timeline = fs.readFileSync(input.filePath, 'utf8')
      .replace(/http:\/\/127\.0\.0\.1:8000\/(\d)/g, (_match, index) => concatQuote(path.join(root, `part-${index}.mp4`).replace(/\\/g, '/')));
    fs.writeFileSync(input.filePath, timeline);
    const output = path.join(root, 'second.jpg');
    const result = spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y', ...mediaInputArguments(input.filePath),
      '-ss', '2.5', '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', output,
    ], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    const pixel = fs.readFileSync(output);
    assert.equal(pixel.length, 3);
    assert.ok(pixel[2] > pixel[0] * 2, `expected blue second part, got ${[...pixel]}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('ffconcat cache identity survives local descriptor refreshes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-online-fingerprint-'));
  try {
    const source = createOnlineStudyInput({
      manifest: { duration: 4, parts: [0, 1].map((index) => ({ url: `http://127.0.0.1:8000/${index}`, duration: 2 })) },
      asset: { assetKey: 'stable-source', mode: 'VGA', state: 'ready' }, workRoot: root,
    });
    const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake' });
    service.cache.lesson = {
      signature: source.inputFingerprint,
      configFingerprint: service._configFingerprint(),
      result: { overview: 'cached', sections: [], meta: {} },
    };
    const first = await service.generate({
      newId: 'lesson', filePath: source.filePath, duration: 4, inputFingerprint: source.inputFingerprint,
    });
    assert.equal(first.meta.cached, true);
    const next = new Date(Date.now() + 5000);
    fs.utimesSync(source.filePath, next, next);
    const second = await service.generate({
      newId: 'lesson', filePath: source.filePath, duration: 4, inputFingerprint: source.inputFingerprint,
    });
    assert.equal(second.meta.cached, true);
    assert.equal(service.cache.lesson.signature, source.inputFingerprint);
    assert.equal(service.getCached('lesson').overview, 'cached');
    assert.ok(!service.cache.lesson.signature.includes('online.ffconcat'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
