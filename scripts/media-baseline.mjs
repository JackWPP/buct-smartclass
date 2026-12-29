#!/usr/bin/env node
/**
 * Deterministic media-delivery baseline.
 *
 * The defaults exercise the v1 playback proxy. `--engine v2` is intentionally
 * rejected until the unified engine exposes the same scenario interface, so a
 * comparison can never accidentally report v1 numbers as v2 results.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createUpstreamFixture } = require(path.join(root, 'desktop/tests/helpers/upstream-fixture.js'));
const { LocalMediaServer } = require(path.join(root, 'desktop/src/media-server.js'));
const { ProgressivePlaybackService } = require(path.join(root, 'desktop/src/progressive-stream.js'));

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

async function readRange(url, start, end) {
  const response = await fetch(url, {
    headers: end == null ? {} : { Range: `bytes=${start}-${end}` },
  });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    chunks.push(chunk);
    bytes += chunk.length;
  }
  return { status: response.status, bytes, body: Buffer.concat(chunks) };
}

async function run() {
  const engine = arg('--engine', 'v1');
  if (engine !== 'v1') {
    throw new Error(`暂不支持 engine=${engine}；统一媒体引擎接入后会实现同一基准接口。`);
  }
  const size = Number(arg('--size', 4 * 1024 * 1024));
  const upstream = await createUpstreamFixture({ size });
  const mediaServer = new LocalMediaServer({});
  const progressive = new ProgressivePlaybackService({
    server: mediaServer,
    createClient: () => { throw new Error('基准不会访问真实认证接口。'); },
  });
  let exitCode = 0;
  try {
    await mediaServer.start();
    const token = 'a'.repeat(48);
    const streamUrl = mediaServer.urlFor(`/stream/${token}/0`);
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
    if (full.status !== 206 || full.bytes !== size) {
      throw new Error(`完整播放失败：status=${full.status} bytes=${full.bytes}/${size}`);
    }
    const originAfterFull = upstream.fixture.bytesSent;

    const beforeBackwardSeek = upstream.fixture.bytesSent;
    const seek = await readRange(streamUrl, 0, 256 * 1024 - 1);
    const seekOriginBytes = upstream.fixture.bytesSent - beforeBackwardSeek;
    if (seek.status !== 206 || seek.bytes !== 256 * 1024) {
      throw new Error(`回退读取失败：status=${seek.status} bytes=${seek.bytes}`);
    }

    const result = {
      engine,
      generatedAt: new Date().toISOString(),
      fixture: { size, mode: 'range' },
      fullPlayback: {
        elapsedMs: Math.round(fullMs),
        originBytes: originAfterFull,
        originAmplification: Number((originAfterFull / size).toFixed(3)),
        upstreamRequests: upstream.fixture.requests.length,
      },
      rewatchFirst256KiB: {
        originBytes: seekOriginBytes,
        expectedWithSharedCache: 0,
      },
    };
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
    await mediaServer.stop();
    await upstream.close();
  }
  process.exitCode = exitCode;
}

await run();
