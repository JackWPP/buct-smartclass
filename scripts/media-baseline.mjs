#!/usr/bin/env node
/**
 * Deterministic media-delivery baseline.
 *
 * Use --engine v2 for the unified media cache over a real loopback TLS relay.
 * --delay adds fixture latency and lets both runs use identical network conditions.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createUpstreamFixture } = require(path.join(root, 'desktop/tests/helpers/upstream-fixture.js'));
const { LocalMediaServer } = require(path.join(root, 'desktop/src/media-server.js'));
const { ProgressivePlaybackService } = require(path.join(root, 'desktop/src/progressive-stream.js'));
const { RelayClient, startRelay } = require(path.join(root, 'desktop/src/campus-relay.js'));
const { SmartClassClient, openRequest } = require(path.join(root, 'desktop/src/core.js'));
const { UnifiedMediaCacheService } = require(path.join(root, 'desktop/src/media-cache-service.js'));
const { createContentRepository } = require(path.join(root, 'desktop/src/content-repository.js'));
const { resolveBinary } = require(path.join(root, 'desktop/src/download-manager.js'));

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

async function readRange(url, start, end) {
  const started = performance.now();
  const response = await fetch(url, {
    headers: end == null ? {} : { Range: `bytes=${start}-${end}` },
  });
  const chunks = [];
  let bytes = 0;
  let firstByteMs = null;
  for await (const chunk of response.body) {
    firstByteMs ??= Math.round(performance.now() - started);
    chunks.push(chunk);
    bytes += chunk.length;
  }
  return { status: response.status, bytes, body: Buffer.concat(chunks), firstByteMs };
}

function makeVideoFixture() {
  const media = spawnSync(resolveBinary('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
    '-t', '20', '-an', '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ], { timeout: 20000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  if (media.error || media.status !== 0 || media.stdout.length < 256 * 1024) {
    throw new Error('无法生成合成 MP4，请检查 FFmpeg。');
  }
  return media.stdout;
}

function decodeFrame(url, seek = 0) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const decoder = spawn(resolveBinary('ffmpeg'), [
      '-hide_banner', '-loglevel', 'error', ...(seek ? ['-ss', String(seek)] : []),
      '-i', url, '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let first = null;
    const timer = setTimeout(() => decoder.kill(), 20000);
    decoder.stdout.on('data', () => { first ??= Math.round(performance.now() - start); });
    decoder.once('error', reject);
    decoder.once('close', code => {
      clearTimeout(timer);
      if (code !== 0 || first === null) reject(new Error('合成录播未解码出视频帧。'));
      else resolve(first);
    });
  });
}

async function unified(server, upstream, temporary) {
  const key = randomBytes(32);
  const localIp = '127.0.0.1';
  const host = await startRelay({
    localIp, peerIp: localIp, key, port: 0,
    upstream(target, options) {
      if (target.pathname !== '/Scan/ScanLogin/CreateGuid') return openRequest(upstream.url('/range'), options);
      const response = Readable.from([JSON.stringify({ Value: { guid: 'fixture-qr' } })]);
      response.statusCode = 200;
      response.headers = { 'content-type': 'application/json' };
      return { response };
    },
  });
  const relay = new RelayClient({ localIp, peerIp: localIp, key, port: host.port });
  let repository;
  let engine;
  try {
    repository = await createContentRepository({ dataDir: temporary });
    const client = new SmartClassClient({ getRoute: () => ({ relay }) });
    engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(temporary, 'chunks'), repository, createClient: () => client,
      resolvePlan: async () => ({
        title: 'benchmark fixture', duration: 60,
        ordered: [{
          segment: { index: 1, segId: 'benchmark', duration: 60 },
          track: { name: 'Video1', src: 'fixture.mp4', url: 'https://buct.smartclass.cn/range', size: upstream.fixture.payload.length },
        }],
      }),
    });
    await engine.init();
    engine.setMediaServer(server);
    server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
    const qrStarted = performance.now();
    await client.createGuid();
    const qrMs = Math.round(performance.now() - qrStarted);
    const manifest = await engine.open({ lectureId: 'benchmark-lecture' });
    return {
      url: manifest.parts[0].url, qrMs,
      async decoded() {
        const cold = await engine.open({ lectureId: 'benchmark-decode' });
        const url = cold.parts[0].url;
        return { coldFirstFrameMs: await decodeFrame(url), seekTo12sFrameMs: await decodeFrame(url, 12) };
      },
      retries: () => relay.retryCount,
      async close() {
        await engine.dispose();
        relay.close();
        host.stop();
        await repository.close();
      },
    };
  } catch (error) {
    await engine?.dispose();
    relay.close();
    host.stop();
    await repository?.close();
    throw error;
  }
}

async function run() {
  const engine = arg('--engine', 'v1');
  if (!['v1', 'v2'].includes(engine)) throw new Error('请选择 --engine v1 或 v2。');
  const decode = process.argv.includes('--decode');
  if (decode && engine !== 'v2') throw new Error('--decode 需要 --engine v2。');
  const payload = decode ? makeVideoFixture() : undefined;
  const size = payload?.length || Number(arg('--size', 4 * 1024 * 1024));
  const delay = Number(arg('--delay', 0));
  if (!Number.isSafeInteger(size) || size < 256 * 1024 || !Number.isFinite(delay) || delay < 0) throw new Error('基准参数无效。');
  const upstream = await createUpstreamFixture({ size, delay, payload });
  const mediaServer = new LocalMediaServer({});
  const progressive = new ProgressivePlaybackService({
    server: mediaServer,
    createClient: () => { throw new Error('基准不会访问真实认证接口。'); },
  });
  const tempRoot = path.resolve(os.tmpdir());
  const scratch = engine === 'v2' ? fs.mkdtempSync(path.join(tempRoot, 'buct-media-baseline-')) : null;
  let v2;
  let exitCode = 0;
  try {
    await mediaServer.start();
    const token = 'a'.repeat(48);
    if (scratch) v2 = await unified(mediaServer, upstream, scratch);
    const streamUrl = v2?.url || mediaServer.urlFor(`/stream/${token}/0`);
    progressive.sessions.set(token, {
      token,
      newId: 'benchmark-lecture',
      mode: 'auto',
      title: 'benchmark fixture',
      duration: 60,
      createdAt: Date.now(),
      expiresAt: Date.now() + 60 * 60 * 1000,
      refreshPromise: null,
      client: { baseUrl: upstream.baseUrl, timeout: 5000, webvpn: null },
      parts: [{
        index: 0,
        segmentIndex: 1,
        trackName: 'Video1',
        remoteUrl: upstream.url('/range'),
        size,
        duration: 60,
      }],
    });

    upstream.fixture.resetStats();
    const started = performance.now();
    const full = await readRange(streamUrl, 0, size - 1);
    const fullMs = performance.now() - started;
    if (full.status !== 206 || full.bytes !== size || !full.body.equals(upstream.fixture.payload)) {
      throw new Error(`完整播放失败：status=${full.status} bytes=${full.bytes}/${size}`);
    }
    const originAfterFull = upstream.fixture.bytesSent;

    const beforeBackwardSeek = upstream.fixture.bytesSent;
    const seek = await readRange(streamUrl, 0, 256 * 1024 - 1);
    const seekOriginBytes = upstream.fixture.bytesSent - beforeBackwardSeek;
    if (seek.status !== 206 || seek.bytes !== 256 * 1024 || !seek.body.equals(upstream.fixture.payload.subarray(0, 256 * 1024))) {
      throw new Error(`回退读取失败：status=${seek.status} bytes=${seek.bytes}`);
    }

    const result = {
      engine,
      generatedAt: new Date().toISOString(),
      fixture: { size, mode: 'range', chunkDelayMs: delay },
      ...(v2 ? { qrMs: v2.qrMs, transportRetries: v2.retries() } : {}),
      fullPlayback: {
        elapsedMs: Math.round(fullMs),
        firstByteMs: full.firstByteMs,
        originBytes: originAfterFull,
        originAmplification: Number((originAfterFull / size).toFixed(3)),
        upstreamRequests: upstream.fixture.requests.length,
      },
      rewatchFirst256KiB: {
        firstByteMs: seek.firstByteMs,
        originBytes: seekOriginBytes,
        expectedWithSharedCache: 0,
      },
    };
    if (decode) result.decodedPlayback = await v2.decoded();
    const out = arg('--out');
    if (out) {
      const target = path.resolve(out);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`);
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    exitCode = 1;
    process.stderr.write(`${error.stack || error.message}\n`);
  } finally {
    await Promise.allSettled([v2?.close(), mediaServer.stop(), upstream.close()]);
    if (scratch && path.dirname(path.resolve(scratch)) === tempRoot) {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  process.exitCode = exitCode;
}

await run();
