'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const JSZip = require('jszip');

const { asarUnpackedPath, ffprobeDuration, resolveBinary } = require('../src/download-manager');
const {
  ModelGateway,
  DASHSCOPE_ASR_MODELS,
  isDashScopeAsrModel,
  getDashScopeAsrPreset,
  retryDelayMs,
} = require('../src/model-providers');
const {
  TranscriptionService,
  selectOverlappingCloudSegments,
  isLoopbackHttpUrl,
} = require('../src/transcription-service');
const { SummaryService } = require('../src/summarize');
const { exportStudyToDirectory } = require('../src/study-export');
const { readVerifiedWasm } = require('../src/tinyasr-worker');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('asarUnpackedPath anchors replacement and never double-unpacks', () => {
  const sep = path.sep;
  const packed = ['', 'Applications', 'App.app', 'Contents', 'Resources', 'app.asar', 'node_modules', 'ffmpeg'].join(sep);
  const unpacked = asarUnpackedPath(packed);
  assert.equal(unpacked, packed.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`));
  assert.equal(asarUnpackedPath(unpacked), unpacked);
  const falseMatch = ['', 'tmp', 'my-app.asar-backup', 'bin', 'ffmpeg'].join(sep);
  assert.equal(asarUnpackedPath(falseMatch), falseMatch);
});

test('ffprobeDuration honors provided ffprobePath and uses ffconcat flags', async () => {
  const { spawnSync } = require('node:child_process');
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'buct-ffprobe-arg-'));
  const clip = path.join(root, 'clip.wav');
  const concatFile = path.join(root, 'online.ffconcat');
  const ffmpeg = resolveBinary('ffmpeg');
  const ffprobe = resolveBinary('ffprobe');
  try {
    const gen = spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
      '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', clip,
    ], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    assert.equal(gen.status, 0, gen.stderr);
    const clipUrl = clip.replace(/\\/g, '/').replace(/'/g, "'\\''");
    fs.writeFileSync(concatFile, `ffconcat version 1.0\nfile '${clipUrl}'\nduration 1.500\nfile '${clipUrl}'\nduration 1.500\n`, 'utf8');

    const badDuration = await ffprobeDuration(clip, path.join(root, 'does-not-exist-ffprobe'));
    assert.equal(badDuration, null);

    const goodDuration = await ffprobeDuration(concatFile, ffprobe);
    assert.ok(goodDuration !== null && Math.abs(goodDuration - 3) < 0.5, `expected ~3s, got ${goodDuration}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ModelGateway retries transient network errors, clamps max_tokens, supports verbose_json fallback and DashScope presets', async () => {
  assert.equal(new ModelGateway().retryLimit, 4);
  assert.equal(DASHSCOPE_ASR_MODELS.some((m) => m.id === 'paraformer-v2'), true);
  assert.equal(isDashScopeAsrModel('bailian/sensevoice-v1'), true);
  assert.equal(isDashScopeAsrModel('qwen-audio-asr'), true);
  assert.equal(getDashScopeAsrPreset('paraformer-v2')?.id, 'paraformer-v2');
  assert.equal(retryDelayMs(0, '999'), 60000);
  const jittered = retryDelayMs(0);
  assert.ok(jittered >= 450 && jittered <= 900);

  let netCalls = 0;
  const netGateway = new ModelGateway({
    retryLimit: 2,
    fetchImpl: async () => {
      netCalls += 1;
      if (netCalls === 1) throw new TypeError('temporary ECONNRESET');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
    },
  });
  const netResult = await netGateway.chat({ provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1', model: 'm' }, {
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(netResult.text, 'ok');
  assert.equal(netCalls, 2);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-gw-opts-'));
  const audio = path.join(root, 'sample.mp3');
  fs.writeFileSync(audio, Buffer.from('ID3-test'));
  const seenMaxTokens = [];
  const seenFormats = [];
  let seenLanguage = '';
  let seenPrompt = '';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/v1/chat/completions') {
        const parsed = JSON.parse(body);
        seenMaxTokens.push(parsed.max_tokens);
        if (parsed.max_tokens > 16384) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'max_tokens too large, exceeds limit' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'clamped-ok' }, finish_reason: 'stop' }] }));
        return;
      }
      if (req.url === '/v1/audio/transcriptions') {
        const fmtMatch = /name="response_format"\r\n\r\n([^\r\n]+)/.exec(body);
        const fmt = fmtMatch ? fmtMatch[1] : '';
        seenFormats.push(fmt);
        const langMatch = /name="language"\r\n\r\n([^\r\n]+)/.exec(body);
        if (langMatch) seenLanguage = langMatch[1];
        const promptMatch = /name="prompt"\r\n\r\n([^\r\n]+)/.exec(body);
        if (promptMatch) seenPrompt = promptMatch[1];
        if (fmt === 'verbose_json') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'verbose_json not supported' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: '转写结果', duration: 2.5, segments: [{ start: 0, end: 2.5, text: '转写结果' }] }));
        return;
      }
      res.writeHead(404).end();
    });
  });
  const port = await listen(server);
  try {
    const gateway = new ModelGateway({ retryLimit: 0 });
    const chatRes = await gateway.chat({ provider: 'openai-compatible', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'm' }, {
      messages: [{ role: 'user', content: 'hi' }],
      maxTokens: 32768,
    });
    assert.equal(chatRes.text, 'clamped-ok');
    assert.deepEqual(seenMaxTokens, [32768, 16384]);

    const asrRes = await gateway.transcribe({ provider: 'openai-compatible', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'paraformer-v2' }, {
      filePath: audio,
      language: 'zh',
      prompt: '拉普拉斯变换',
    });
    assert.equal(asrRes.text, '转写结果');
    assert.equal(asrRes.durationMs, 2500);
    assert.deepEqual(seenFormats, ['verbose_json', 'json']);
    assert.equal(seenLanguage, 'zh');
    assert.equal(seenPrompt, '拉普拉斯变换');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('alignment slices overlapping cloud segments, checkpoints batches atomically, and resumes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-align-resume-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, Buffer.alloc(16));
  const localSegments = Array.from({ length: 30 }, (_, i) => ({
    id: `T${String(i + 1).padStart(3, '0')}`,
    startMs: i < 24 ? i * 1000 : 120000 + (i - 24) * 1000,
    endMs: i < 24 ? i * 1000 + 800 : 120000 + (i - 24) * 1000 + 800,
    start: i < 24 ? i : 120 + (i - 24),
    end: i < 24 ? i + 0.8 : 120 + (i - 24) + 0.8,
    text: `本地${i + 1}`,
  }));
  const cloudSegments = [
    { id: 'T001', startMs: 0, endMs: 25000, text: '早段参考' },
    { id: 'T002', startMs: 118000, endMs: 130000, text: '晚段参考' },
    { id: 'T003', startMs: 500000, endMs: 510000, text: '远段无关' },
  ];
  const overlap = selectOverlappingCloudSegments(cloudSegments, 0, 23800, 15000);
  assert.deepEqual(overlap.map((s) => s.id), ['T001']);
  assert.equal(isLoopbackHttpUrl('http://localhost:8080/a'), true);
  assert.equal(isLoopbackHttpUrl('http://[::1]:8080/a'), true);
  assert.equal(isLoopbackHttpUrl('http://127.0.0.1:8080/a'), true);
  assert.equal(isLoopbackHttpUrl('http://example.com/a'), false);

  const prompts = [];
  let failSecondBatch = true;
  const controller = new AbortController();
  const gateway = {
    async chat(_cfg, opts) {
      prompts.push(opts.messages[1].content);
      const localPart = opts.messages[1].content.split('\n\n云端参考：')[0];
      const ids = [...new Set(localPart.match(/T\d{3}/g) || [])];
      if (ids.includes('T025') && failSecondBatch) {
        failSecondBatch = false;
        controller.abort();
        const err = new Error('cancelled');
        err.code = 'AI_CANCELLED';
        throw err;
      }
      return { text: JSON.stringify({ segments: ids.map((id) => ({ id, text: `校订${id}` })) }) };
    },
  };
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway });
  service._transcribeSenseVoice = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', segments: localSegments,
  });
  service._transcribeCloud = async () => ({
    used: true, complete: true, engine: 'deepseek', model: 'deepseek-asr',
    timePrecision: 'chunk', segments: cloudSegments,
  });
  try {
    const config = { provider: 'deepseek-aligned', alignmentProvider: 'deepseek', alignmentModel: 'deepseek-chat' };
    await assert.rejects(service.transcribe({ inputPath, workDir: root, duration: 150, config, signal: controller.signal }), (err) => err.code === 'AI_CANCELLED');
    assert.match(prompts[0], /早段参考/);
    assert.doesNotMatch(prompts[0], /晚段参考|远段无关/);

    prompts.length = 0;
    const resumed = await service.transcribe({ inputPath, workDir: root, duration: 150, config });
    assert.equal(resumed.complete, true);
    assert.equal(prompts.length, 1); // batch 0 was resumed from disk checkpoint!
    assert.match(prompts[0], /晚段参考/);
    assert.doesNotMatch(prompts[0], /早段参考|远段无关/);
    assert.equal(resumed.segments[0].text, '校订T001');
    assert.equal(resumed.segments[24].text, '校订T025');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('TranscriptionService cleans shared-audio by default, honors keepSharedAudio, and retries via onStreamExpired', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-ts-cleanup-'));
  const inputPath = path.join(root, 'input.wav');
  fs.writeFileSync(inputPath, Buffer.alloc(100));
  const service = new TranscriptionService({ dataDir: root, ffmpegPath: 'fake', gateway: {} });
  let expiredCalls = 0;
  service._transcribeSenseVoice = async (inPath, cacheDir) => {
    if (inPath === inputPath && expiredCalls === 0) throw new Error('HTTP error 404 Not Found');
    const shared = service._sharedAudioPath(cacheDir);
    fs.mkdirSync(path.dirname(shared), { recursive: true });
    fs.writeFileSync(shared, Buffer.alloc(64));
    return { used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8', timePrecision: 'segment', segments: [{ startMs: 0, endMs: 1000, text: '你好' }] };
  };
  try {
    const workA = path.join(root, 'work-a');
    const res = await service.transcribe({
      inputPath, workDir: workA, duration: 1, config: { provider: 'sensevoice' },
      onStreamExpired: async () => { expiredCalls += 1; return inputPath; },
    });
    assert.equal(expiredCalls, 1);
    assert.equal(res.used, true);
    assert.equal(fs.existsSync(path.join(workA, 'shared-audio')), false);

    const workB = path.join(root, 'work-b');
    await service.transcribe({
      inputPath, workDir: workB, duration: 1, config: { provider: 'sensevoice' }, keepSharedAudio: true,
    });
    assert.equal(fs.existsSync(path.join(workB, 'shared-audio')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SenseVoice sidecar sets AI_CANCELLED on abort and escalates to SIGKILL after grace period', async (context) => {
  const childProcess = require('node:child_process');
  const originalFork = childProcess.fork;
  const sidecarPath = require.resolve('../src/sensevoice-sidecar');
  const originalCached = require.cache[sidecarPath];
  const signals = [];
  const child = new EventEmitter();
  child.pid = 9999;
  child.stderr = new EventEmitter();
  child.kill = (sig) => { signals.push(sig || 'SIGTERM'); };
  child.send = () => {};
  childProcess.fork = () => child;
  delete require.cache[sidecarPath];
  context.after(() => {
    childProcess.fork = originalFork;
    if (originalCached) require.cache[sidecarPath] = originalCached;
    else delete require.cache[sidecarPath];
  });
  const { SenseVoiceSidecar } = require('../src/sensevoice-sidecar');
  const sidecar = new SenseVoiceSidecar({ setPriority: () => {} });
  const controller = new AbortController();
  const promise = sidecar.transcribe('lesson.wav', { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(promise, (err) => err.code === 'AI_CANCELLED');
  assert.ok(signals.includes('SIGTERM'));
  assert.ok(signals.includes('SIGKILL'));
});

test('readVerifiedWasm caches SHA-256 verification keyed by path, size, and mtime', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-wasm-cache-'));
  const file = path.join(root, 'test.wasm');
  const data = Buffer.from('wasm-binary-content');
  fs.writeFileSync(file, data);
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  try {
    const first = readVerifiedWasm(file, hash);
    assert.deepEqual(first, data);
    const second = readVerifiedWasm(file, hash);
    assert.deepEqual(second, data);
    assert.throws(() => readVerifiedWasm(file, 'deadbeef'), /完整性校验失败/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SummaryService skips frame extraction when visionEnabled is false and avoids double frame headers', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-sum-rel-'));
  const video = path.join(root, 'video.mp4');
  fs.writeFileSync(video, Buffer.from('video'));
  const framePath = path.join(root, 'f1.jpg');
  fs.writeFileSync(framePath, Buffer.from('jpeg'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', probeDuration: async () => 60 });
  service.saveSettings({ visionEnabled: false, asrProvider: 'sensevoice', textProvider: 'openai-compatible', textBaseUrl: 'http://127.0.0.1:1234/v1', textModel: 'mock' });
  let extracted = false;
  service._extractFrames = async () => { extracted = true; return { frames: [], interval: 10 }; };
  service._transcribe = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', text: '[T001 0:00] 测试讲解',
    segments: [{ id: 'T001', startMs: 0, endMs: 5000, start: 0, end: 5, text: '测试讲解' }],
  });
  service._synthesizeStudy = async () => ({
    overview: '概览', keyPointItems: [], sections: [], terms: [], questionItems: [], limitations: '',
  });
  try {
    const result = await service.generate({ newId: 'no-vision', filePath: video, duration: 60 });
    assert.equal(extracted, false);
    assert.equal(result.meta.frameCount, 0);

    service.saveSettings({ visionEnabled: true, visionProvider: 'openai-compatible', visionBaseUrl: 'http://127.0.0.1:1234/v1', visionModel: 'mock' });
    service._chat = async () => '课件标题';
    const notes = await service._describeFrames([{ id: 'F001', time: 10, path: framePath }], { title: '课程' }, null, null, root, { force: true });
    assert.equal(notes.length, 1);
    assert.equal((notes[0].match(/【画面 /g) || []).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('exportStudyToDirectory writes sanitized Course/Date/Title layout atomically', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-export-dir-'));
  const document = {
    overview: '课程概览',
    keyPointItems: [],
    sections: [{ title: '第一讲', summary: '内容', start: '0:00', end: '1:00', evidence: ['T001'] }],
    terms: [],
    questionItems: [],
    transcript: { segments: [{ id: 'T001', startMs: 0, endMs: 1000, start: 0, end: 1, text: '测试' }], timePrecision: 'segment' },
    meta: { generatedAt: '2026-12-30T08:00:00.000Z' },
  };
  try {
    const md = await exportStudyToDirectory({
      document, format: 'markdown', outDir: root,
      courseName: '信号/与:系统', date: '2026-12-30', title: '第1讲*复习?',
    });
    assert.ok(fs.existsSync(md.path));
    assert.match(md.relativePath.replace(/\\/g, '/'), /^信号_与_系统\/2026-12-30\/第1讲_复习_\.md$/);
    const zipOut = await exportStudyToDirectory({
      document, format: 'zip', outDir: root,
      courseName: '信号与系统', date: '2026-12-30', title: '完整包',
    });
    const zip = await JSZip.loadAsync(fs.readFileSync(zipOut.path));
    assert.ok(zip.file('study-document.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SummaryService.generate marks incompleteTranscript and visionFailed as degraded and skips healthy cache hit', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-sum-degraded-'));
  const video = path.join(root, 'video.mp4');
  fs.writeFileSync(video, Buffer.from('video'));
  const framePath = path.join(root, 'f1.jpg');
  fs.writeFileSync(framePath, Buffer.from('jpeg'));
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', probeDuration: async () => 120 });
  service.saveSettings({
    visionEnabled: true,
    asrProvider: 'sensevoice',
    textProvider: 'openai-compatible',
    textBaseUrl: 'http://127.0.0.1:1234/v1',
    textModel: 'mock',
    visionProvider: 'openai-compatible',
    visionBaseUrl: 'http://127.0.0.1:1234/v1',
    visionModel: 'mock',
  });
  let synthCalls = 0;
  let completeFlag = false;
  let failVision = false;
  service._extractFrames = async () => ({ frames: [{ id: 'F001', time: 5, end: 10, path: framePath }], interval: 10 });
  service._transcribe = async () => ({
    used: true, complete: completeFlag, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', reason: completeFlag ? '' : '部分转写失败',
    text: '[T001 0:00] 测试',
    segments: [{ id: 'T001', startMs: 0, endMs: 5000, start: 0, end: 5, text: '测试' }],
  });
  service._describeFrames = async () => {
    if (failVision) throw new Error('vision 500');
    return ['【画面 0:05｜证据 F001】\n板书'];
  };
  service._synthesizeStudy = async () => {
    synthCalls += 1;
    return { overview: '概览', keyPointItems: [], sections: [], terms: [], questionItems: [], limitations: '' };
  };
  try {
    // 1) Incomplete transcript -> degraded = true, incompleteTranscript = true, visionFailed = false
    const r1 = await service.generate({ newId: 'deg-1', filePath: video, duration: 120 });
    assert.equal(r1.meta.incompleteTranscript, true);
    assert.equal(r1.meta.visionFailed, false);
    assert.equal(r1.meta.degraded, true);
    assert.equal(synthCalls, 1);

    // Next generate must NOT serve degraded cache hit; now transcript is complete but vision fails
    completeFlag = true;
    failVision = true;
    const r2 = await service.generate({ newId: 'deg-1', filePath: video, duration: 120 });
    assert.equal(synthCalls, 2);
    assert.equal(r2.meta.cached, false);
    assert.equal(r2.meta.incompleteTranscript, false);
    assert.equal(r2.meta.visionFailed, true);
    assert.equal(r2.meta.degraded, true);

    // Next generate must still re-run because r2 was degraded; now both succeed -> healthy cache
    failVision = false;
    const r3 = await service.generate({ newId: 'deg-1', filePath: video, duration: 120 });
    assert.equal(synthCalls, 3);
    assert.equal(r3.meta.degraded, false);
    assert.equal(r3.meta.incompleteTranscript, false);
    assert.equal(r3.meta.visionFailed, false);

    // Healthy run IS served from cache
    const r4 = await service.generate({ newId: 'deg-1', filePath: video, duration: 120 });
    assert.equal(synthCalls, 3);
    assert.equal(r4.meta.cached, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SummaryService.generate derives duration from transcript instead of clamping to 600s and throws MEDIA_DURATION_UNKNOWN when unavailable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-sum-duration-'));
  const video = path.join(root, 'lecture.mp4');
  fs.writeFileSync(video, Buffer.from('video'));
  const service = new SummaryService({
    dataDir: root,
    ffmpegPath: 'fake',
    probeDuration: async () => 0,
  });
  service.saveSettings({
    visionEnabled: false,
    asrProvider: 'sensevoice',
    textProvider: 'openai-compatible',
    textBaseUrl: 'http://127.0.0.1:1234/v1',
    textModel: 'mock',
  });
  let capturedDuration = 0;
  service._transcribe = async () => ({
    used: true, complete: true, engine: 'sensevoice-small', model: 'sensevoice-small-int8',
    timePrecision: 'segment', text: '[T001 1:59:50] 结尾',
    segments: [{ id: 'T001', startMs: 7190000, endMs: 7200000, start: 7190, end: 7200, text: '结尾' }],
  });
  service._synthesizeStudy = async (input) => {
    capturedDuration = input.duration;
    return { overview: '长课', keyPointItems: [], sections: [], terms: [], questionItems: [], limitations: '' };
  };
  try {
    const res = await service.generate({ newId: 'long-dur', filePath: video, duration: 0 });
    assert.ok(res.meta.duration >= 7200, `expected >= 7200s, got ${res.meta.duration}`);
    assert.ok(capturedDuration >= 7200);

    // Without probe duration AND without transcript duration -> structured MEDIA_DURATION_UNKNOWN error
    service._transcribe = async () => ({
      used: false, complete: false, reason: '无音频', segments: [], chunks: [],
    });
    await assert.rejects(
      () => service.generate({ newId: 'unknown-dur', filePath: video, duration: 0 }),
      (err) => err.code === 'MEDIA_DURATION_UNKNOWN' && err.retryable === true,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runFfmpeg and runWhisperCli set AI_CANCELLED/AbortError on abort, escalate SIGTERM to SIGKILL, and wait for exit', async (context) => {
  const childProcess = require('node:child_process');
  const originalSpawn = childProcess.spawn;
  const summarizePath = require.resolve('../src/summarize');
  const originalCached = require.cache[summarizePath];
  const created = [];
  childProcess.spawn = () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    child.signals = [];
    child.kill = (sig) => {
      child.signals.push(sig || 'SIGTERM');
      if (sig === 'SIGKILL') {
        setTimeout(() => child.emit('exit', null, 'SIGKILL'), 10);
      }
    };
    created.push(child);
    return child;
  };
  delete require.cache[summarizePath];
  context.after(() => {
    childProcess.spawn = originalSpawn;
    if (originalCached) require.cache[summarizePath] = originalCached;
    else delete require.cache[summarizePath];
  });
  const { runFfmpeg, runWhisperCli } = require('../src/summarize');

  const ac1 = new AbortController();
  const p1 = runFfmpeg('ffmpeg', ['-i', 'in.mp4'], ac1.signal);
  setTimeout(() => ac1.abort(), 20);
  await assert.rejects(p1, (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError');
  assert.ok(created[0].signals.includes('SIGTERM'));
  assert.ok(created[0].signals.includes('SIGKILL'));

  const ac2 = new AbortController();
  const p2 = runWhisperCli('whisper-cli', ['-f', 'in.wav'], ac2.signal);
  setTimeout(() => ac2.abort(), 20);
  await assert.rejects(p2, (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError');
  assert.ok(created[1].signals.includes('SIGTERM'));
  assert.ok(created[1].signals.includes('SIGKILL'));
});
