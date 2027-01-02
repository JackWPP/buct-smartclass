'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TranscriptionService, runProcess } = require('../src/transcription-service');

function buildPcm16WavBuffer(durationMs = 1000, sampleRate = 16000) {
  const numSamples = Math.max(1, Math.round((durationMs / 1000) * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test('long alignment uses bounded batches and isolates invalid batch results', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-alignment-batches-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, Buffer.alloc(16));
  const originals = Array.from({ length: 50 }, (_, index) => ({
    id: `T${String(index + 1).padStart(3, '0')}`,
    startMs: index * 1000, endMs: index * 1000 + 800,
    start: index, end: index + 0.8, text: `原始${index + 1}`,
  }));
  let calls = 0;
  const gateway = {
    transcribe: async () => ({ text: '云端参考', segments: [] }),
    chat: async (_config, options) => {
      calls += 1;
      const content = options.messages[1].content.split('\n\n云端参考：')[0];
      const ids = [...new Set(content.match(/T\d{3}/g) || [])];
      if (calls === 2) throw new Error('暂时无法校订');
      if (calls === 3) {
        return { text: JSON.stringify({ segments: [{ id: 'T999', text: '无效编号' }] }) };
      }
      return { text: JSON.stringify({ segments: ids.map((id) => ({ id, text: `校订${id}` })) }) };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway });
  service._transcribeSenseVoice = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', segments: originals,
  });
  service._transcribeCloud = async () => ({
    used: true, complete: true, engine: 'deepseek', model: 'deepseek-asr',
    timePrecision: 'chunk', segments: [],
  });
  try {
    const result = await service.transcribe({
      inputPath, workDir: root, duration: 30, force: true,
      config: { provider: 'deepseek-aligned', alignmentProvider: 'deepseek', alignmentModel: 'deepseek-chat' },
    });
    assert.equal(calls, 3);
    assert.equal(result.segments.length, 50);
    assert.equal(result.segments[0].text, '校订T001');
    assert.equal(result.segments[24].text, '原始25');
    assert.equal(result.segments[48].text, '原始49');
    assert.ok(result.segments.every((segment, index) => (
      segment.id === originals[index].id && segment.startMs === originals[index].startMs && segment.endMs === originals[index].endMs
    )));
    assert.equal(result.complete, true);
    assert.equal(result.timePrecision, 'segment');
    assert.match(result.reason, /26 个句段/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('aligned transcription persists local-transcript.json, skips LLM alignment when cloud is incomplete, and reuses local ASR on retry', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-align-local-cache-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, buildPcm16WavBuffer(2000));
  let localCalls = 0;
  let cloudAttempt = 0;
  let alignCalls = 0;
  const gateway = {
    chat: async () => {
      alignCalls += 1;
      return {
        text: JSON.stringify({
          segments: [
            { id: 'T001', text: '高等数学第一章' },
            { id: 'T002', text: '极限与连续' },
          ],
        }),
      };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway });
  service._transcribeSenseVoice = async () => {
    localCalls += 1;
    return {
      used: true,
      complete: true,
      engine: 'sensevoice-small',
      model: 'sensevoice-small-int8',
      timePrecision: 'segment',
      segments: [
        { id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '高数第一章' },
        { id: 'T002', startMs: 1000, endMs: 2000, start: 1, end: 2, text: '极限和连续' },
      ],
    };
  };
  service._transcribeCloud = async () => {
    cloudAttempt += 1;
    if (cloudAttempt === 1) {
      return {
        used: true,
        complete: false,
        reason: '第 1 块转写失败：timeout',
        engine: 'deepseek',
        model: 'deepseek-asr',
        timePrecision: 'chunk',
        segments: [{ id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '高等数学第一章' }],
      };
    }
    return {
      used: true,
      complete: true,
      engine: 'deepseek',
      model: 'deepseek-asr',
      timePrecision: 'chunk',
      segments: [
        { id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '高等数学第一章' },
        { id: 'T002', startMs: 1000, endMs: 2000, start: 1, end: 2, text: '极限与连续' },
      ],
    };
  };
  const workDir = path.join(root, 'work');
  const config = { provider: 'deepseek-aligned', alignmentProvider: 'deepseek', alignmentModel: 'deepseek-chat' };
  try {
    // 1st run: local ASR runs and saves local-transcript.json; cloud incomplete -> skips LLM alignment
    const first = await service.transcribe({ inputPath, workDir, duration: 2, config });
    assert.equal(first.complete, false);
    assert.equal(localCalls, 1);
    assert.equal(alignCalls, 0, 'LLM alignment must be skipped when cloud.complete === false');
    const localCachePath = path.join(workDir, 'local-transcript.json');
    assert.equal(fs.existsSync(localCachePath), true, 'local-transcript.json must be persisted');
    const saved = JSON.parse(fs.readFileSync(localCachePath, 'utf8'));
    assert.equal(saved.model, 'sensevoice-small-int8');
    assert.equal(saved.segments.length, 2);

    // 2nd run: reuses local-transcript.json without re-running local ASR, aligns successfully
    const second = await service.transcribe({ inputPath, workDir, duration: 2, config });
    assert.equal(second.complete, true);
    assert.equal(localCalls, 1, 'retry must reuse local-transcript.json instead of re-running local ASR');
    assert.equal(alignCalls, 1);
    assert.equal(second.segments[0].text, '高等数学第一章');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('alignment-batches.json does not cache batches with rejected length ratios so retries can re-align them', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-align-ratio-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, buildPcm16WavBuffer(2000));
  let attempt = 0;
  const gateway = {
    chat: async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          text: JSON.stringify({
            segments: [
              // ratio > 3: rejected!
              { id: 'T001', text: '这是一段被模型严重幻觉扩写得非常非常长的校订文本远远超出三倍长度限制' },
              { id: 'T002', text: '正常校订内容' },
            ],
          }),
        };
      }
      return {
        text: JSON.stringify({
          segments: [
            { id: 'T001', text: '精准校订句一' },
            { id: 'T002', text: '精准校订句二' },
          ],
        }),
      };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway });
  service._transcribeSenseVoice = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8', timePrecision: 'segment',
    segments: [
      { id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '原始句一内容' },
      { id: 'T002', startMs: 1000, endMs: 2000, start: 1, end: 2, text: '原始句二内容' },
    ],
  });
  service._transcribeCloud = async () => ({
    used: true, complete: true, engine: 'deepseek', model: 'deepseek-asr', timePrecision: 'chunk',
    segments: [{ id: 'T001', startMs: 0, endMs: 2000, start: 0, end: 2, text: '精准校订句一 精准校订句二' }],
  });
  const workDir = path.join(root, 'work');
  const config = { provider: 'deepseek-aligned', alignmentProvider: 'deepseek', alignmentModel: 'deepseek-chat' };
  const cacheDir = service._cacheDir(workDir, config);
  try {
    // Call _transcribeDeepSeekAligned directly so transcript.json isn't written between retry attempts
    const first = await service._transcribeDeepSeekAligned(inputPath, cacheDir, config, 2000, null, null, false, workDir);
    assert.equal(first.segments[0].text, '原始句一内容', 'rejected segment must fall back to local text');
    assert.equal(first.segments[1].text, '正常校订内容');
    const batchCachePath = path.join(cacheDir, 'alignment-batches.json');
    if (fs.existsSync(batchCachePath)) {
      const saved = JSON.parse(fs.readFileSync(batchCachePath, 'utf8'));
      assert.equal(saved.batches['0'], undefined, 'batch with rejected ratio must not be cached');
    }

    // Retry should re-align batch 0 because it was not cached
    const second = await service._transcribeDeepSeekAligned(inputPath, cacheDir, config, 2000, null, null, false, workDir);
    assert.equal(attempt, 2);
    assert.equal(second.segments[0].text, '精准校订句一');
    assert.equal(second.segments[1].text, '精准校订句二');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('_extractWholeWav validates .meta.json and WAV header data length before reusing cached WAV', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-wav-meta-'));
  const target = path.join(root, 'shared-audio', 'pcm16-16k-mono.wav');
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {} });
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const fullWav = buildPcm16WavBuffer(2000, 16000);
    fs.writeFileSync(target, fullWav);

    // Without .meta.json -> not considered complete
    assert.equal(service._isCachedWavComplete(target, 2000), false);

    // With matching .meta.json -> valid & reusable
    fs.writeFileSync(`${target}.meta.json`, JSON.stringify({
      bytes: fullWav.length,
      durationMs: 2000,
      sourcePath: 'input.mp4',
    }));
    assert.equal(service._isCachedWavComplete(target, 2000), true);
    assert.equal(await service._extractWholeWav('input.mp4', target, null, { durationMs: 2000 }), target);

    // Truncated WAV file -> rejected
    fs.writeFileSync(target, fullWav.subarray(0, 1000));
    assert.equal(service._isCachedWavComplete(target, 2000), false);

    // Valid WAV but much shorter than expected durationMs -> rejected
    const shortWav = buildPcm16WavBuffer(200, 16000);
    fs.writeFileSync(target, shortWav);
    fs.writeFileSync(`${target}.meta.json`, JSON.stringify({
      bytes: shortWav.length,
      durationMs: 200,
      sourcePath: 'input.mp4',
    }));
    assert.equal(service._isCachedWavComplete(target, 5000), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runProcess stall watchdog kills stalled child with FFMPEG_STALL_TIMEOUT and resets on output', async () => {
  // Stalled process (no output)
  await assert.rejects(
    runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stallTimeoutMs: 120 }),
    (err) => err && err.code === 'FFMPEG_STALL_TIMEOUT',
  );

  // Active process emitting stdout faster than stallTimeoutMs succeeds
  const res = await runProcess(
    process.execPath,
    ['-e', 'let n = 0; const t = setInterval(() => { console.log("tick " + (++n)); if (n >= 4) { clearInterval(t); process.exit(0); } }, 40);'],
    { stallTimeoutMs: 150, onStdout: () => {} },
  );
  assert.equal(typeof res.stderr, 'string');
});

test('cacheFree retains audio chunks on transient error by default and deletes when keepChunksOnError is false', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-keep-chunks-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, buildPcm16WavBuffer(1000));
  const service = new TranscriptionService({
    dataDir: root,
    ffmpegPath: 'fake',
    gateway: {},
    senseVoice: {
      async transcribe() {
        throw new Error('transient decode error');
      },
    },
  });
  service._extractWholeWav = async (_in, target) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buildPcm16WavBuffer(1000));
    return target;
  };
  const workDir = path.join(root, 'work');
  const sharedAudioDir = path.join(workDir, 'shared-audio');
  const config = { provider: 'sensevoice', model: 'sensevoice-small-int8' };
  try {
    await assert.rejects(
      () => service.transcribe({ inputPath, workDir, duration: 1, config, cacheFree: true }),
      /transient decode error/,
    );
    assert.equal(fs.existsSync(sharedAudioDir), true, 'shared-audio retained on transient error by default');

    await assert.rejects(
      () => service.transcribe({ inputPath, workDir, duration: 1, config, cacheFree: true, keepChunksOnError: false }),
      /transient decode error/,
    );
    assert.equal(fs.existsSync(sharedAudioDir), false, 'shared-audio deleted when keepChunksOnError === false');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('_extractCloudChunks emits per-chunk progress callbacks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-chunk-progress-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, buildPcm16WavBuffer(2000));
  const workDir = path.join(root, 'work');
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {} });
  service._speechIntervals = async () => [
    { startMs: 0, endMs: 100000 },
    { startMs: 120000, endMs: 220000 },
  ];
  const cacheDir = service._cacheDir(workDir, { provider: 'deepseek' });
  const audioDir = path.join(cacheDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  // Pre-seed encoded chunk files so FFmpeg spawn is skipped while progress callbacks still fire
  fs.writeFileSync(path.join(audioDir, 'chunk-0000.wav'), buildPcm16WavBuffer(100));
  fs.writeFileSync(path.join(audioDir, 'chunk-0001.wav'), buildPcm16WavBuffer(100));
  const progressEvents = [];
  try {
    const chunks = await service._extractCloudChunks(inputPath, cacheDir, 220000, null, {
      onProgress: (ev) => progressEvents.push(ev),
    });
    assert.equal(chunks.length, 2);
    assert.equal(progressEvents.length, 2);
    assert.equal(progressEvents[0].chunkIndex, 1);
    assert.equal(progressEvents[0].totalChunks, 2);
    assert.equal(progressEvents[1].chunkIndex, 2);
    assert.equal(progressEvents[1].totalChunks, 2);
    assert.ok(progressEvents[1].progress >= progressEvents[0].progress);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
