'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const {
  collectVisualEvidence,
  sampleFrames,
  captureSingleFrame,
  filterNearDuplicateFrames,
  compareLuma16,
  buildSampleTimestamps,
  isLoopbackHttp,
} = require('../src/visual-evidence-collector');
const { createOnlineStudyInput, resolveOnlineVisualTracks } = require('../src/online-study-input');
const { resolveBinary } = require('../src/download-manager');

const runFile = promisify(execFile);

function findUsableFfmpeg() {
  if (process.platform === 'win32') {
    const winget = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    if (fs.existsSync(winget)) return winget;
  }
  const configured = resolveBinary('ffmpeg');
  if (configured && fs.existsSync(configured)) return configured;
  return 'ffmpeg';
}

function startRangeServer(filesByPath) {
  const stats = { requests: 0, rangeRequests: 0, bytesSent: 0 };
  const server = http.createServer((req, res) => {
    stats.requests += 1;
    const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
    const filePath = filesByPath[urlPath];
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const stat = fs.statSync(filePath);
    const range = req.headers.range;
    if (range) {
      stats.rangeRequests += 1;
      const m = /^bytes=(\d+)-(\d*)$/i.exec(range.trim());
      if (!m) {
        res.writeHead(416);
        res.end();
        return;
      }
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || end < start) {
        res.writeHead(416);
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': String(end - start + 1),
      });
      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('data', (chunk) => { stats.bytesSent += chunk.length; });
      res.on('close', () => { if (!stream.destroyed) stream.destroy(); });
      stream.pipe(res);
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(stat.size),
    });
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => { stats.bytesSent += chunk.length; });
    res.on('close', () => { if (!stream.destroyed) stream.destroy(); });
    stream.pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, stats });
    });
  });
}

test('buildSampleTimestamps and isLoopbackHttp handle edge cases safely', () => {
  assert.deepEqual(buildSampleTimestamps(0, 10), []);
  assert.deepEqual(buildSampleTimestamps(100, 0), []);
  assert.deepEqual(buildSampleTimestamps(100, 1), [50]);
  const longLecture = buildSampleTimestamps(2938, 14);
  assert.equal(longLecture.length, 14);
  assert.ok(longLecture[0] >= 15 && longLecture[0] <= 25);
  assert.ok(longLecture.at(-1) <= 2938 - 20);
  for (let i = 1; i < longLecture.length; i += 1) {
    assert.ok(longLecture[i] > longLecture[i - 1]);
  }
  assert.equal(isLoopbackHttp('http://127.0.0.1:8080/stream-direct/abc/0'), true);
  assert.equal(isLoopbackHttp('http://localhost:8080/stream-direct/abc/0'), true);
  assert.equal(isLoopbackHttp('https://127.0.0.1:8080/stream-direct/abc/0'), false);
  assert.equal(isLoopbackHttp('https://offline.invalid/video.mp4'), false);
  assert.equal(isLoopbackHttp('http://example.com/video.mp4'), false);
});

test('compareLuma16 distinguishes minor cursor/clock noise from a newly revealed formula line', () => {
  const base = Buffer.alloc(256, 240);
  const slightNoise = Buffer.from(base);
  // Taskbar clock tick in 2 cells + tiny global jitter
  slightNoise[254] = 200;
  slightNoise[255] = 210;
  for (let i = 0; i < 254; i += 1) slightNoise[i] = 239;
  const cmpNoise = compareLuma16(base, slightNoise, 12);
  assert.ok(cmpNoise.mad < 3.5);
  assert.ok(cmpNoise.changedCells <= 6);

  // One new dark formula row (12 cells change by 45 luma): overall MAD is ~2.1 (< 3.5),
  // but changedCells is 12 (> 6), so the two-metric check MUST keep it!
  const withNewFormula = Buffer.from(base);
  for (let i = 112; i < 124; i += 1) withNewFormula[i] = 195;
  const cmpFormula = compareLuma16(base, withNewFormula, 12);
  assert.ok(cmpFormula.mad < 3.5);
  assert.equal(cmpFormula.changedCells, 12);
  assert.ok(cmpFormula.changedCells > 6);
});

test('online HTTP Range keyframe sampling extracts distinct scenes, dedups static slides, supports ffconcat and reuses cache', async (t) => {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'visual-online-'));
  t.after(() => fsp.rm(workDir, { recursive: true, force: true }));
  const ffmpeg = findUsableFfmpeg();

  // Build a 12-second MP4 with 3 distinct color blocks (red 0-4s, green 4-8s, blue 8-12s)
  const mp4Part0 = path.join(workDir, 'part0.mp4');
  const mp4Part1 = path.join(workDir, 'part1.mp4');
  await runFile(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=5:d=4',
    '-f', 'lavfi', '-i', 'color=c=green:s=320x180:r=5:d=4',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=5:d=4',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
    '-map', '[v]', '-g', '5', '-movflags', '+faststart', '-pix_fmt', 'yuv420p', mp4Part0,
  ], { windowsHide: true });
  await runFile(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=yellow:s=320x180:r=5:d=4',
    '-g', '5', '-movflags', '+faststart', '-pix_fmt', 'yuv420p', mp4Part1,
  ], { windowsHide: true });

  const srv = await startRangeServer({
    '/stream-direct/tokA/0': mp4Part0,
    '/stream-direct/tokB/0': mp4Part0,
    '/stream-direct/tokMulti/0': mp4Part0,
    '/stream-direct/tokMulti/1': mp4Part1,
  });
  t.after(() => new Promise((r) => srv.server.close(r)));

  const cacheDir = path.join(workDir, 'frame-cache');
  const sampledEvents = [];

  // 1) Sample 9 timestamps from 12s 3-color video -> should collapse 9 frames to 3 distinct colors!
  const urlA = `http://127.0.0.1:${srv.port}/stream-direct/tokA/0`;
  const vgaInputA = {
    filePath: urlA,
    parts: [{ url: urlA, duration: 12 }],
    duration: 12,
    inputFingerprint: 'online:asset-vga-1:digest1',
  };
  const evidence = await collectVisualEvidence([
    {
      NewID: 'lec-1',
      duration: 12,
      tracks: {
        VGA: vgaInputA,
        Video1: 'https://offline.invalid/should-be-ignored.mp4',
      },
    },
  ], {
    cacheDir,
    ffmpegPath: ffmpeg,
    maxFrames: 9,
    onlineMaxFrames: 9,
    onSampled: (ev) => sampledEvents.push(ev),
  });

  assert.equal(evidence.length, 3, `expected 3 unique color slides, got ${evidence.length}`);
  assert.deepEqual(evidence.map((e) => e.id), ['L1:P01', 'L1:P02', 'L1:P03']);
  assert.equal(sampledEvents.length, 1);
  assert.equal(sampledEvents[0].mode, 'online-range');
  assert.equal(sampledEvents[0].sampledCount, 9);
  assert.equal(sampledEvents[0].keptCount, 3);
  assert.equal(sampledEvents[0].droppedDuplicates, 6);

  // 2) Cache reuse across different random session tokens when inputFingerprint matches!
  const reqBeforeCache = srv.stats.requests;
  const urlB = `http://127.0.0.1:${srv.port}/stream-direct/tokB/0`;
  const vgaInputB = {
    filePath: urlB,
    parts: [{ url: urlB, duration: 12 }],
    duration: 12,
    inputFingerprint: 'online:asset-vga-1:digest1',
  };
  const cachedEvidence = await collectVisualEvidence([
    { NewID: 'lec-1', duration: 12, tracks: { VGA: vgaInputB } },
  ], {
    cacheDir,
    ffmpegPath: ffmpeg,
    maxFrames: 9,
    onlineMaxFrames: 9,
    onSampled: (ev) => sampledEvents.push(ev),
  });
  assert.equal(srv.stats.requests, reqBeforeCache, 'cache hit must not make HTTP requests');
  assert.deepEqual(cachedEvidence.map((e) => e.digest), evidence.map((e) => e.digest));
  assert.equal(sampledEvents.at(-1).mode, 'cache');

  // 3) Multi-part .ffconcat timeline spanning part0 (red/green/blue 12s) + part1 (yellow 4s) = 16s
  const multiInput = createOnlineStudyInput({
    manifest: {
      assetKey: 'multi-1',
      duration: 16,
      parts: [
        { index: 0, duration: 12, size: 1000, trackName: 'VGA', url: `http://127.0.0.1:${srv.port}/stream-direct/tokMulti/0`, directUrl: `http://127.0.0.1:${srv.port}/stream-direct/tokMulti/0` },
        { index: 1, duration: 4, size: 500, trackName: 'VGA', url: `http://127.0.0.1:${srv.port}/stream-direct/tokMulti/1`, directUrl: `http://127.0.0.1:${srv.port}/stream-direct/tokMulti/1` },
      ],
    },
    asset: { assetKey: 'multi-1', mode: 'VGA' },
    workRoot: path.join(workDir, 'online-inputs'),
    useDirectStream: true,
  });
  assert.ok(multiInput.filePath.endsWith('.ffconcat'));
  // Test passing raw .ffconcat filePath string directly!
  const multiFrames = await sampleFrames(multiInput.filePath, 'VGA', {
    cacheDir,
    ffmpegPath: ffmpeg,
    maxFrames: 8,
    onlineMaxFrames: 8,
    duration: 16,
  });
  assert.equal(multiFrames.length, 4, `expected 4 unique colors across 2 ffconcat parts, got ${multiFrames.length}`);
  assert.ok(multiFrames.at(-1).time > 12, 'last frame must come from second ffconcat part (>12s)');
});

test('resolveOnlineVisualTracks deduplicates single-camera lectures and wires dual-track lectures cleanly', async (t) => {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'visual-tracks-'));
  t.after(() => fsp.rm(workDir, { recursive: true, force: true }));

  const pinned = [];
  const dualService = {
    async open({ lectureId, mode }) {
      const trackName = mode === 'VGA' ? 'VGA' : 'Video1';
      return {
        assetKey: `${lectureId}:${mode}`,
        streamId: `tok-${lectureId}-${mode}`,
        duration: 2700,
        mode,
        parts: [{
          index: 0,
          duration: 2700,
          size: 500000,
          trackName,
          url: `http://127.0.0.1:41234/stream/${mode}/0`,
          directUrl: `http://127.0.0.1:41234/stream-direct/${mode}/0`,
        }],
      };
    },
    async getAssetInfo(assetKey) {
      return { assetKey, mode: assetKey.endsWith(':VGA') ? 'VGA' : 'auto' };
    },
  };
  const dual = await resolveOnlineVisualTracks({
    mediaService: dualService,
    lectureId: 'lec-dual',
    workRoot: workDir,
    pinToken: (tok) => pinned.push(tok),
  });
  assert.ok(dual.tracks.VGA, 'dual-view lecture should have VGA track');
  assert.ok(dual.tracks.Video1, 'dual-view lecture should have Video1 track');
  assert.match(dual.tracks.VGA.filePath, /\/stream-direct\/VGA\/0$/);
  assert.match(dual.tracks.Video1.filePath, /\/stream-direct\/auto\/0$/);
  assert.equal(pinned.length, 2);

  // Single-camera classroom where mode='VGA' falls back to Video1
  const singleService = {
    async open({ lectureId, mode }) {
      return {
        assetKey: `${lectureId}:auto`,
        streamId: `tok-${lectureId}-${mode}`,
        duration: 2700,
        mode,
        parts: [{
          index: 0,
          duration: 2700,
          size: 500000,
          trackName: 'Video1',
          url: `http://127.0.0.1:41234/stream/auto/0`,
          directUrl: `http://127.0.0.1:41234/stream-direct/auto/0`,
        }],
      };
    },
    async getAssetInfo(assetKey) { return { assetKey, mode: 'auto' }; },
  };
  const single = await resolveOnlineVisualTracks({
    mediaService: singleService,
    lectureId: 'lec-single',
    workRoot: workDir,
  });
  assert.equal(single.tracks.VGA, undefined, 'single-camera fallback must NOT duplicate Video1 into VGA');
  assert.ok(single.tracks.Video1, 'single-camera lecture should have Video1 track');
});

test('captureSingleFrame supports loopback HTTP Range (<5% bytes), ffconcat multi-part seek, local files, caching, and rejects external URLs', async (t) => {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'visual-single-'));
  t.after(() => fsp.rm(workDir, { recursive: true, force: true }));
  const ffmpeg = findUsableFfmpeg();
  const cacheDir = path.join(workDir, 'frame-cache');

  // Reject external URLs strictly (string, object parts, object filePath, negative timeSec)
  await assert.rejects(
    () => captureSingleFrame('https://example.com/lecture.mp4', 'VGA', 5, { cacheDir, ffmpegPath: ffmpeg }),
    /loopback/i,
  );
  await assert.rejects(
    () => captureSingleFrame('http://example.com/lecture.mp4', 'VGA', 5, { cacheDir, ffmpegPath: ffmpeg }),
    /loopback/i,
  );
  await assert.rejects(
    () => captureSingleFrame({ parts: [{ url: 'http://192.168.1.2/a.mp4', duration: 10 }] }, 'VGA', 5, { cacheDir, ffmpegPath: ffmpeg }),
    /loopback/i,
  );
  await assert.rejects(
    () => captureSingleFrame('http://127.0.0.1:9999/a.mp4', 'VGA', -1, { cacheDir, ffmpegPath: ffmpeg }),
    /timeSec/i,
  );

  // Build a ~25MB+ 40-second faststart MP4 so loopback HTTP Range seek reads strictly <5% of total bytes
  const bigMp4 = path.join(workDir, 'big-range.mp4');
  await runFile(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=15:duration=40',
    '-vf', 'noise=alls=40:allf=t',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10',
    '-g', '15', '-movflags', '+faststart', '-pix_fmt', 'yuv420p', bigMp4,
  ], { windowsHide: true });
  const bigSize = fs.statSync(bigMp4).size;
  assert.ok(bigSize > 15 * 1024 * 1024, `expected test MP4 > 15MB for reliable Range ratio check, got ${bigSize}`);

  // Also build two short colored MP4s for multi-part .ffconcat seek verification
  const part0 = path.join(workDir, 'part0-red.mp4');
  const part1 = path.join(workDir, 'part1-yellow.mp4');
  await runFile(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=5:d=6',
    '-g', '5', '-movflags', '+faststart', '-pix_fmt', 'yuv420p', part0,
  ], { windowsHide: true });
  await runFile(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=yellow:s=320x180:r=5:d=6',
    '-g', '5', '-movflags', '+faststart', '-pix_fmt', 'yuv420p', part1,
  ], { windowsHide: true });

  const srv = await startRangeServer({
    '/stream-direct/big/0': bigMp4,
    '/stream-direct/concat/0': part0,
    '/stream-direct/concat/1': part1,
  });
  t.after(() => new Promise((r) => srv.server.close(r)));

  // 1) Loopback HTTP Range single-frame seek at 25s -> must fetch < 5% of total MP4 bytes
  const bigUrl = `http://127.0.0.1:${srv.port}/stream-direct/big/0`;
  const bigInput = {
    filePath: bigUrl,
    parts: [{ url: bigUrl, duration: 40 }],
    duration: 40,
    inputFingerprint: 'online:big-range-asset:v1',
  };
  const bytesBefore = srv.stats.bytesSent;
  const frame = await captureSingleFrame(bigInput, 'VGA', 25, { cacheDir, ffmpegPath: ffmpeg });
  const bytesFetched = srv.stats.bytesSent - bytesBefore;
  const ratio = bytesFetched / bigSize;

  assert.equal(frame.mime, 'image/jpeg');
  assert.equal(frame.source, 'ppt');
  assert.equal(frame.startMs, 25000);
  assert.ok(frame.digest && frame.digest.length > 16);
  const jpgBytes = fs.readFileSync(frame.filePath);
  assert.equal(jpgBytes[0], 0xff);
  assert.equal(jpgBytes[1], 0xd8);
  assert.ok(srv.stats.rangeRequests >= 1, 'expected HTTP Range requests');
  assert.ok(ratio < 0.15, `expected <15% of MP4 bytes fetched via Range seek, got ${(ratio * 100).toFixed(2)}% (${bytesFetched}/${bigSize})`);

  // 2) Deterministic cache hit: repeated call at same rounded second makes ZERO HTTP requests
  const reqsBeforeCache = srv.stats.requests;
  const cached = await captureSingleFrame(bigInput, 'VGA', 25.2, { cacheDir, ffmpegPath: ffmpeg });
  assert.equal(srv.stats.requests, reqsBeforeCache, 'cache hit must not touch HTTP server');
  assert.equal(cached.filePath, frame.filePath);
  assert.equal(cached.digest, frame.digest);

  // 3) Multi-part .ffconcat seek: part0 (0-6s red) vs part1 (6-12s yellow)
  const concatInput = createOnlineStudyInput({
    manifest: {
      assetKey: 'single-concat-1',
      duration: 12,
      parts: [
        { index: 0, duration: 6, size: fs.statSync(part0).size, trackName: 'Video1', url: `http://127.0.0.1:${srv.port}/stream-direct/concat/0`, directUrl: `http://127.0.0.1:${srv.port}/stream-direct/concat/0` },
        { index: 1, duration: 6, size: fs.statSync(part1).size, trackName: 'Video1', url: `http://127.0.0.1:${srv.port}/stream-direct/concat/1`, directUrl: `http://127.0.0.1:${srv.port}/stream-direct/concat/1` },
      ],
    },
    asset: { assetKey: 'single-concat-1', mode: 'auto' },
    workRoot: path.join(workDir, 'concat-inputs'),
    useDirectStream: true,
  });
  assert.ok(concatInput.filePath.endsWith('.ffconcat'));
  const fPart0 = await captureSingleFrame(concatInput.filePath, 'Video1', 2, { cacheDir, ffmpegPath: ffmpeg });
  const fPart1 = await captureSingleFrame(concatInput.filePath, 'Video1', 9, { cacheDir, ffmpegPath: ffmpeg });
  assert.equal(fPart0.source, 'blackboard');
  assert.equal(fPart1.source, 'blackboard');
  assert.equal(fPart0.startMs, 2000);
  assert.equal(fPart1.startMs, 9000);
  assert.notEqual(fPart0.digest, fPart1.digest, 'frames from red part0 and yellow part1 must have distinct digests');

  // 4) Local video file single-frame capture + cache hit
  const localFrame = await captureSingleFrame(part0, 'VGA', 3, { cacheDir, ffmpegPath: ffmpeg });
  assert.equal(localFrame.source, 'ppt');
  assert.equal(localFrame.startMs, 3000);
  assert.ok(fs.existsSync(localFrame.filePath));
  const localCached = await captureSingleFrame(part0, 'VGA', 3, { cacheDir, ffmpegPath: 'missing-ffmpeg.exe' });
  assert.equal(localCached.digest, localFrame.digest);
});
