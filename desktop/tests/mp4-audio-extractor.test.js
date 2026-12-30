'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  parseMp4Boxes,
  locateMp4Moov,
  buildVirtualAudioMp4Plan,
  parseMultipartByteranges,
  createAudioRangeFetcher,
  coalesceFetchSpans,
  selectSingleRangeSpans,
} = require('../src/mp4-audio-extractor');
const { resolveBinary } = require('../src/download-manager');

function tempDir(prefix) {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  return fs.mkdtempSync(path.join(artifacts, prefix));
}

function runFfmpeg(args) {
  const result = spawnSync(resolveBinary('ffmpeg'), args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
  });
  assert.equal(result.status, 0, `ffmpeg failed: ${result.stderr}`);
}

function decodeToPcm16(inputPathOrUrl, outPath) {
  runFfmpeg([
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', inputPathOrUrl,
    '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-c:a', 'pcm_s16le',
    outPath,
  ]);
  return fs.readFileSync(outPath);
}

/**
 * Generates an MP4 whose video track dominates the file size (>95% video, <3% audio)
 * so audio-only virtual streaming transfers well under 5% of total bytes.
 */
function makeHeavyVideoLightAudioMp4(filePath, { faststart = false, fragmented = false, videoOnly = false, durationSec = 5 } = {}) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=gray:s=640x480:r=25:d=${durationSec},noise=alls=80:allf=t`,
  ];
  if (!videoOnly) {
    args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${durationSec}`);
  }
  args.push(
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18',
    '-pix_fmt', 'yuv420p',
  );
  if (!videoOnly) {
    args.push('-c:a', 'aac', '-b:a', '32k', '-ac', '1');
  } else {
    args.push('-an');
  }
  if (fragmented) {
    args.push('-movflags', 'frag_keyframe+empty_moov');
  } else if (faststart) {
    args.push('-movflags', '+faststart');
  }
  args.push('-shortest', filePath);
  runFfmpeg(args);
  return fs.readFileSync(filePath);
}

/**
 * Converts every `stco` box inside a tail-moov MP4 into a 64-bit `co64` box
 * (updating all enclosing box sizes) to mirror real BUCT tail-moov + co64 MP4s.
 */
function upgradeMp4StcoToCo64(mp4Buf) {
  function transformContainer(buf, start, end) {
    const boxes = parseMp4Boxes(buf, start, end);
    const outParts = [];
    const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
    for (const box of boxes) {
      if (containers.has(box.type)) {
        const inner = transformContainer(buf, box.dataStart, box.end);
        const hdr = Buffer.alloc(8);
        hdr.writeUInt32BE(8 + inner.length, 0);
        hdr.write(box.type, 4, 4, 'latin1');
        outParts.push(hdr, inner);
      } else if (box.type === 'stco') {
        const versionFlags = buf.subarray(box.dataStart, box.dataStart + 4);
        const count = buf.readUInt32BE(box.dataStart + 4);
        const co64 = Buffer.alloc(8 + 4 + 4 + count * 8);
        co64.writeUInt32BE(co64.length, 0);
        co64.write('co64', 4, 4, 'latin1');
        versionFlags.copy(co64, 8);
        co64.writeUInt32BE(count, 12);
        for (let i = 0; i < count; i += 1) {
          const off32 = buf.readUInt32BE(box.dataStart + 8 + i * 4);
          co64.writeBigUInt64BE(BigInt(off32), 16 + i * 8);
        }
        outParts.push(co64);
      } else {
        outParts.push(Buffer.from(buf.subarray(box.offset, box.end)));
      }
    }
    return Buffer.concat(outParts);
  }
  return transformContainer(mp4Buf, 0, mp4Buf.length);
}

function makeRangeFetchers(mp4Buf, { supportMultiRange = true, ignoreRange = false } = {}) {
  const stats = { requests: 0, multiRequests: 0, bytesRead: 0 };
  const fetchRange = async (start, end) => {
    stats.requests += 1;
    if (ignoreRange) {
      stats.bytesRead += mp4Buf.length;
      return { status: 200, headers: { 'content-type': 'video/mp4' }, body: mp4Buf };
    }
    const clampedEnd = Math.min(mp4Buf.length - 1, end);
    const slice = Buffer.from(mp4Buf.subarray(start, clampedEnd + 1));
    stats.bytesRead += slice.length;
    return {
      status: 206,
      headers: {
        'content-type': 'video/mp4',
        'content-range': `bytes ${start}-${clampedEnd}/${mp4Buf.length}`,
      },
      body: slice,
    };
  };
  const fetchMultiRange = async (ranges) => {
    stats.requests += 1;
    stats.multiRequests += 1;
    if (!supportMultiRange) {
      // Simulate a proxy that collapses multi-range into 200 or non-multipart 206
      const first = ranges[0];
      const slice = Buffer.from(mp4Buf.subarray(first.start, first.end + 1));
      stats.bytesRead += slice.length;
      return {
        status: 206,
        headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${first.start}-${first.end}/${mp4Buf.length}` },
        body: slice,
      };
    }
    const boundary = 'buct_test_boundary_9110';
    const chunks = [];
    for (const r of ranges) {
      const clampedEnd = Math.min(mp4Buf.length - 1, r.end);
      const data = mp4Buf.subarray(r.start, clampedEnd + 1);
      chunks.push(Buffer.from(
        `--${boundary}\r\nContent-Type: video/mp4\r\nContent-Range: bytes ${r.start}-${clampedEnd}/${mp4Buf.length}\r\n\r\n`,
        'latin1',
      ));
      chunks.push(data);
      chunks.push(Buffer.from('\r\n', 'latin1'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'latin1'));
    const body = Buffer.concat(chunks);
    stats.bytesRead += body.length;
    return {
      status: 206,
      headers: { 'content-type': `multipart/byteranges; boundary=${boundary}` },
      body,
    };
  };
  return { fetchRange, fetchMultiRange, stats };
}

test('faststart MP4: virtual audio MP4 matches full-file FFmpeg PCM16 bit-exact and transfers < 5% bytes', async () => {
  const dir = tempDir('buct-mp4-faststart-');
  try {
    const srcPath = path.join(dir, 'faststart.mp4');
    const mp4Buf = makeHeavyVideoLightAudioMp4(srcPath, { faststart: true, durationSec: 4 });
    const { fetchRange, fetchMultiRange, stats } = makeRangeFetchers(mp4Buf, { supportMultiRange: true });

    const located = await locateMp4Moov(fetchRange, mp4Buf.length);
    assert.ok(located, 'should locate moov in faststart MP4');
    const plan = buildVirtualAudioMp4Plan(located);
    assert.equal(plan.ok, true, `plan failed: ${plan.reason}`);
    assert.equal(plan.codecTag, 'mp4a');
    assert.ok(plan.totalAudioBytes < mp4Buf.length * 0.05);

    const fetcher = createAudioRangeFetcher({ fetchRange, fetchMultiRange, plan });
    const outParts = [];
    for await (const chunk of fetcher.streamRange(0, plan.virtualSize - 1)) {
      outParts.push(chunk);
    }
    const virtualMp4 = Buffer.concat(outParts);
    assert.equal(virtualMp4.length, plan.virtualSize);

    const ratio = stats.bytesRead / mp4Buf.length;
    assert.ok(ratio < 0.05, `expected < 5% bytes transferred, got ${(ratio * 100).toFixed(2)}%`);

    const virtualPath = path.join(dir, 'virtual.m4a');
    fs.writeFileSync(virtualPath, virtualMp4);
    const fullPcm = decodeToPcm16(srcPath, path.join(dir, 'full.pcm'));
    const virtualPcm = decodeToPcm16(virtualPath, path.join(dir, 'virtual.pcm'));
    assert.equal(virtualPcm.length, fullPcm.length);
    assert.equal(
      crypto.createHash('sha256').update(virtualPcm).digest('hex'),
      crypto.createHash('sha256').update(fullPcm).digest('hex'),
      'decoded PCM16 must match bit-exact',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tail-moov + co64 MP4: locates moov in 2 Range requests, bit-exact PCM16, transfers < 5% bytes', async () => {
  const dir = tempDir('buct-mp4-tailco64-');
  try {
    const rawPath = path.join(dir, 'tail-raw.mp4');
    const rawBuf = makeHeavyVideoLightAudioMp4(rawPath, { faststart: false, durationSec: 4 });
    const co64Buf = upgradeMp4StcoToCo64(rawBuf);
    const co64Path = path.join(dir, 'tail-co64.mp4');
    fs.writeFileSync(co64Path, co64Buf);

    // Verify co64 is actually present and moov is at the tail
    const topBoxes = parseMp4Boxes(co64Buf);
    assert.equal(topBoxes[topBoxes.length - 1].type, 'moov');
    assert.ok(co64Buf.includes(Buffer.from('co64', 'latin1')));

    const { fetchRange, fetchMultiRange, stats } = makeRangeFetchers(co64Buf, { supportMultiRange: true });
    const located = await locateMp4Moov(fetchRange, co64Buf.length);
    assert.ok(located, 'should locate tail moov');
    assert.equal(stats.requests, 2, 'tail-moov probe should take exactly 2 Range requests');

    const plan = buildVirtualAudioMp4Plan(located);
    assert.equal(plan.ok, true, `plan failed: ${plan.reason}`);
    assert.ok(plan.chunks.length > 0);
    assert.ok(plan.fetchSpans.length > 0);

    const fetcher = createAudioRangeFetcher({ fetchRange, fetchMultiRange, plan });
    const outParts = [];
    for await (const chunk of fetcher.streamRange(0, plan.virtualSize - 1)) {
      outParts.push(chunk);
    }
    const virtualMp4 = Buffer.concat(outParts);
    assert.equal(virtualMp4.length, plan.virtualSize);

    const ratio = stats.bytesRead / co64Buf.length;
    assert.ok(ratio < 0.05, `expected < 5% bytes transferred, got ${(ratio * 100).toFixed(2)}%`);

    const virtualPath = path.join(dir, 'virtual-co64.m4a');
    fs.writeFileSync(virtualPath, virtualMp4);
    const fullPcm = decodeToPcm16(co64Path, path.join(dir, 'full.pcm'));
    const virtualPcm = decodeToPcm16(virtualPath, path.join(dir, 'virtual.pcm'));
    assert.deepEqual(virtualPcm, fullPcm);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fragmented MP4, video-only MP4, and 200-only server fall back cleanly', async () => {
  const dir = tempDir('buct-mp4-fallback-');
  try {
    // 1. Fragmented MP4 -> { ok: false, reason: 'fragmented' }
    const fragPath = path.join(dir, 'frag.mp4');
    const fragBuf = makeHeavyVideoLightAudioMp4(fragPath, { fragmented: true, durationSec: 2 });
    const fragFetchers = makeRangeFetchers(fragBuf);
    const fragLoc = await locateMp4Moov(fragFetchers.fetchRange, fragBuf.length);
    assert.ok(fragLoc);
    const fragPlan = buildVirtualAudioMp4Plan(fragLoc);
    assert.equal(fragPlan.ok, false);
    assert.equal(fragPlan.reason, 'fragmented');

    // 2. Video-only MP4 -> { ok: false, reason: 'no_audio_track' }
    const noAudioPath = path.join(dir, 'noaudio.mp4');
    const noAudioBuf = makeHeavyVideoLightAudioMp4(noAudioPath, { faststart: true, videoOnly: true, durationSec: 2 });
    const noAudioFetchers = makeRangeFetchers(noAudioBuf);
    const noAudioLoc = await locateMp4Moov(noAudioFetchers.fetchRange, noAudioBuf.length);
    assert.ok(noAudioLoc);
    const noAudioPlan = buildVirtualAudioMp4Plan(noAudioLoc);
    assert.equal(noAudioPlan.ok, false);
    assert.equal(noAudioPlan.reason, 'no_audio_track');

    // 3. 200-only server -> locateMp4Moov returns null cleanly
    const ignoreFetchers = makeRangeFetchers(noAudioBuf, { ignoreRange: true });
    const ignoredLoc = await locateMp4Moov(ignoreFetchers.fetchRange, noAudioBuf.length);
    assert.equal(ignoredLoc, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseMultipartByteranges handles RFC 9110 parts and fetcher falls back to single-range automatically', async () => {
  const boundary = 'BOUNDARY_XYZ';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\nContent-Range: bytes 10-14/100\r\n\r\nhello\r\n`, 'latin1'),
    Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\nContent-Range: bytes 50-54/100\r\n\r\nworld\r\n`, 'latin1'),
    Buffer.from(`--${boundary}--\r\n`, 'latin1'),
  ]);
  const parts = parseMultipartByteranges(body, boundary);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].start, 10);
  assert.equal(parts[0].end, 14);
  assert.equal(parts[0].body.toString('latin1'), 'hello');
  assert.equal(parts[1].start, 50);
  assert.equal(parts[1].end, 54);
  assert.equal(parts[1].body.toString('latin1'), 'world');

  // Verify automatic fallback from multi-range to concurrent single-range
  const dir = tempDir('buct-mp4-multifallback-');
  try {
    const srcPath = path.join(dir, 'src.mp4');
    const mp4Buf = makeHeavyVideoLightAudioMp4(srcPath, { faststart: true, durationSec: 3 });
    const { fetchRange, fetchMultiRange } = makeRangeFetchers(mp4Buf, { supportMultiRange: false });
    const located = await locateMp4Moov(fetchRange, mp4Buf.length);
    const plan = buildVirtualAudioMp4Plan(located);
    assert.equal(plan.ok, true);

    const fetcher = createAudioRangeFetcher({ fetchRange, fetchMultiRange, plan, concurrency: 4 });
    const outParts = [];
    for await (const chunk of fetcher.streamRange(0, plan.virtualSize - 1)) {
      outParts.push(chunk);
    }
    const virtualMp4 = Buffer.concat(outParts);
    assert.equal(virtualMp4.length, plan.virtualSize);
    assert.equal(fetcher.isMultiRangeEnabled(), false, 'should have fallen back to single-range');
    assert.ok(fetcher.stats.multiRangeFallbacks >= 1);
    assert.ok(fetcher.stats.singleRangeCalls >= 1);

    // Still bit-exact PCM16
    const virtualPath = path.join(dir, 'v.m4a');
    fs.writeFileSync(virtualPath, virtualMp4);
    assert.deepEqual(
      decodeToPcm16(virtualPath, path.join(dir, 'v.pcm')),
      decodeToPcm16(srcPath, path.join(dir, 's.pcm')),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parseMp4Boxes handles 64-bit extended size (size === 1) and size === 0 (to EOF)', () => {
  const buf = Buffer.alloc(32);
  // Box 1: 64-bit extended size = 20 bytes
  buf.writeUInt32BE(1, 0);
  buf.write('mdat', 4, 4, 'latin1');
  buf.writeBigUInt64BE(20n, 8);
  // Box 2: size === 0 (extends to EOF = 12 bytes)
  buf.writeUInt32BE(0, 20);
  buf.write('free', 24, 4, 'latin1');

  const boxes = parseMp4Boxes(buf);
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].type, 'mdat');
  assert.equal(boxes[0].headerSize, 16);
  assert.equal(boxes[0].size, 20);
  assert.equal(boxes[0].end, 20);
  assert.equal(boxes[1].type, 'free');
  assert.equal(boxes[1].toEof, true);
  assert.equal(boxes[1].size, 12);
});

test('fetcher detects silently corrupted multipart/byteranges (part 1+ byte shift) and falls back to bit-exact single-range', async () => {
  const dir = tempDir('buct-mp4-corrupt-multi-');
  try {
    const srcPath = path.join(dir, 'corrupt-multi.mp4');
    const mp4Buf = makeHeavyVideoLightAudioMp4(srcPath, { faststart: true, durationSec: 3 });
    const { fetchRange, fetchMultiRange: cleanMulti } = makeRangeFetchers(mp4Buf, { supportMultiRange: true });
    // Simulate BUCT VOD nginx bug: part 0 matches, part 1+ has valid headers/length but shifted/corrupted payload bytes.
    const corruptMultiRange = async (ranges) => {
      const boundary = 'corrupt_multi_boundary';
      const chunks = [];
      for (let i = 0; i < ranges.length; i += 1) {
        const r = ranges[i];
        const clampedEnd = Math.min(mp4Buf.length - 1, r.end);
        const data = Buffer.from(mp4Buf.subarray(r.start, clampedEnd + 1));
        if (i >= 1 && data.length > 0) {
          for (let j = 0; j < data.length; j += 1) data[j] ^= 0x5a;
        }
        chunks.push(Buffer.from(
          `--${boundary}\r\nContent-Type: video/mp4\r\nContent-Range: bytes ${r.start}-${clampedEnd}/${mp4Buf.length}\r\n\r\n`,
          'latin1',
        ));
        chunks.push(data);
        chunks.push(Buffer.from('\r\n', 'latin1'));
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`, 'latin1'));
      return {
        status: 206,
        headers: { 'content-type': `multipart/byteranges; boundary=${boundary}` },
        body: Buffer.concat(chunks),
      };
    };
    assert.ok(typeof cleanMulti === 'function');
    const located = await locateMp4Moov(fetchRange, mp4Buf.length);
    const plan = buildVirtualAudioMp4Plan(located);
    assert.equal(plan.ok, true);
    assert.ok(plan.fetchSpans.length >= 2, 'need at least 2 spans to test part-1 integrity probe');

    const fetcher = createAudioRangeFetcher({ fetchRange, fetchMultiRange: corruptMultiRange, plan, concurrency: 4 });
    const outParts = [];
    for await (const chunk of fetcher.streamRange(0, plan.virtualSize - 1)) {
      outParts.push(chunk);
    }
    const virtualMp4 = Buffer.concat(outParts);
    assert.equal(virtualMp4.length, plan.virtualSize);
    assert.equal(fetcher.isMultiRangeEnabled(), false, 'must disable broken multi-range');
    assert.ok(fetcher.stats.multiRangeFallbacks >= 1);

    const virtualPath = path.join(dir, 'v.m4a');
    fs.writeFileSync(virtualPath, virtualMp4);
    assert.deepEqual(
      decodeToPcm16(virtualPath, path.join(dir, 'v.pcm')),
      decodeToPcm16(srcPath, path.join(dir, 's.pcm')),
      'must still produce bit-exact PCM16 via single-range fallback',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('selectSingleRangeSpans promotes tiny-chunk interleaved MP4s to 4 MiB macro-spans while leaving normal 6 KiB chunk MP4s untouched', async () => {
  // 1. Normal MP4 (2600 chunks of 6 KiB separated by 250 KiB video gaps -> 2.3% coverage, 1.0x waste): MUST NOT adapt.
  const normalChunks = [];
  let srcOff = 1024;
  let virtOff = 0;
  for (let i = 0; i < 2600; i += 1) {
    normalChunks.push({ index: i, sourceOffset: srcOff, length: 6000, virtualOffset: virtOff });
    srcOff += 6000 + 250 * 1024;
    virtOff += 6000;
  }
  const normalPlan = {
    ok: true,
    headerBuf: Buffer.alloc(64),
    fileSize: srcOff + 1024,
    totalAudioBytes: virtOff,
    virtualSize: 64 + virtOff,
    chunks: normalChunks,
    fetchSpans: coalesceFetchSpans(normalChunks),
  };
  const normalSel = selectSingleRangeSpans(normalPlan);
  assert.equal(normalSel.adapted, false);
  assert.equal(normalSel.spans.length, normalPlan.fetchSpans.length);

  // 2. Building 2 D tiny-chunk interleaved MP4 (500 GOPs x 16 tiny 377B audio chunks with 9 KiB P-gaps & 120 KiB I-gaps)
  const tinyChunks = [];
  srcOff = 2048;
  virtOff = 0;
  let chunkIdx = 0;
  for (let gop = 0; gop < 500; gop += 1) {
    for (let f = 0; f < 16; f += 1) {
      tinyChunks.push({ index: chunkIdx++, sourceOffset: srcOff, length: 377, virtualOffset: virtOff });
      virtOff += 377;
      srcOff += 377 + (f === 15 ? 120 * 1024 : 9 * 1024);
    }
  }
  const fakeFileSize = srcOff + 4096;
  const headerBuf = Buffer.from('HDR_TEST_1234567');
  const tinyPlan = {
    ok: true,
    headerBuf,
    fileSize: fakeFileSize,
    totalAudioBytes: virtOff,
    virtualSize: headerBuf.length + virtOff,
    chunks: tinyChunks,
    fetchSpans: coalesceFetchSpans(tinyChunks),
  };
  assert.equal(tinyPlan.fetchSpans.length, 500, 'default 16 KiB coalescing creates 1 span per GOP');
  const adaptedSel = selectSingleRangeSpans(tinyPlan);
  assert.equal(adaptedSel.adapted, true, 'must promote bloated tiny-chunk GOP spans to macro-spans');
  assert.ok(adaptedSel.spans.length < 50, `expected <50 macro-spans, got ${adaptedSel.spans.length}`);

  // 3. Verify createAudioRangeFetcher transitions seamlessly from batch-0 multi-range HTTP 500 -> adaptive macro-spans bit-exact
  // Build deterministic virtual source bytes on demand for each offset.
  const byteAt = (off) => ((off * 31 + 17) & 0xff);
  const fillSlice = (start, end) => {
    const len = end - start + 1;
    const buf = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) buf[i] = byteAt(start + i);
    return buf;
  };
  const expectedAudio = Buffer.allocUnsafe(virtOff);
  for (const ch of tinyChunks) {
    for (let i = 0; i < ch.length; i += 1) expectedAudio[ch.virtualOffset + i] = byteAt(ch.sourceOffset + i);
  }
  const expectedVirtual = Buffer.concat([headerBuf, expectedAudio]);

  const fetcher = createAudioRangeFetcher({
    plan: tinyPlan,
    concurrency: 6,
    prefetchSpans: 16,
    fetchRange: async (start, end) => ({
      status: 206,
      headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${fakeFileSize}` },
      body: fillSlice(start, end),
    }),
    fetchMultiRange: async () => ({
      status: 500,
      headers: { 'content-type': 'text/plain' },
      body: Buffer.from('500'),
    }),
  });
  const out = [];
  for await (const part of fetcher.streamRange(0, tinyPlan.virtualSize - 1)) out.push(part);
  const actual = Buffer.concat(out);
  assert.equal(actual.length, expectedVirtual.length);
  assert.equal(
    crypto.createHash('sha256').update(actual).digest('hex'),
    crypto.createHash('sha256').update(expectedVirtual).digest('hex'),
    'adaptive macro-span fallback after batch-0 multi-range 500 must be 100% bit-exact',
  );
  assert.equal(fetcher.stats.adaptiveCoalesced, true);
  assert.equal(fetcher.stats.multiRangeFallbacks, 1);
  assert.ok(fetcher.stats.singleRangeCalls < 100, `expected <100 single-range calls (got ${fetcher.stats.singleRangeCalls} vs 500 default spans)`);
});
