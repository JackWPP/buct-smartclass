'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { resolveBinary } = require('../src/download-manager');
const {
  SummaryService,
  validateBaseUrl,
  extractJsonObject,
  normalizeSummary,
} = require('../src/summarize');

function makeTempVideo(dir) {
  const target = path.join(dir, 'lecture.mp4');
  const result = spawnSync(resolveBinary('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x2255cc:s=320x180:d=12',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-shortest',
    '-movflags', '+faststart', target,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  return target;
}

test('summary helpers validate endpoints and parse structured output', () => {
  assert.equal(validateBaseUrl('http://127.0.0.1:3425/v1/'), 'http://127.0.0.1:3425/v1');
  assert.equal(validateBaseUrl('https://llm.example.com/v1/'), 'https://llm.example.com/v1');
  assert.throws(() => validateBaseUrl('http://llm.example.com/v1'), /必须使用 https/);
  assert.throws(() => validateBaseUrl('file:///tmp/model'), /只支持 http/);
  const parsed = extractJsonObject('```json\n{"overview":"概览","keyPoints":["A"]}\n```');
  assert.equal(parsed.overview, '概览');
  const normalized = normalizeSummary(parsed);
  assert.deepEqual(normalized.keyPoints, ['A']);
  assert.deepEqual(normalized.sections, []);
  assert.equal(normalizeSummary(null, '原始文本').overview, '原始文本');
});

test('SummaryService extracts frames, calls OpenAI-compatible chat, caches results and keeps API key out of renderer settings', async () => {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'test-summary-'));
  const video = makeTempVideo(root);
  let chatCalls = 0;
  let transcribeCalls = 0;
  let authHeaders = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      authHeaders.push(req.headers.authorization || '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-vision', display_name: 'Mock Vision', modalities: { input: ['text', 'image'] } }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      authHeaders.push(req.headers.authorization || '');
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        chatCalls += 1;
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const userText = typeof payload.messages?.[1]?.content === 'string'
          ? payload.messages[1].content
          : JSON.stringify(payload.messages?.[1]?.content || '');
        let content;
        if (payload.messages?.[1]?.content && Array.isArray(payload.messages[1].content)) {
          content = '帧 0:00 画面为蓝色背景，没有可读文字。';
        } else {
          content = JSON.stringify({
            overview: '这是一段蓝色画面的测试课程。',
            keyPointItems: [{ text: '蓝色画面', evidence: ['F001'] }, { text: '测试视频', evidence: ['F001'] }],
            sections: [{ start: '0:00', end: '0:03', title: '测试片段', summary: '画面保持纯蓝色。' }],
            terms: [{ term: '测试', explanation: '用于验证摘要链路。' }],
            questions: ['这段视频的主色调是什么？'],
            limitations: '画面没有可见文字。',
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
      transcribeCalls += 1;
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: '这是一段测试语音转写。' }));
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  let storedKey = '';
  const service = new SummaryService({
    dataDir: path.join(root, 'data'),
    ffmpegPath: resolveBinary('ffmpeg'),
    getApiKey: () => storedKey,
    setApiKey: (key) => { storedKey = key; },
  });
  try {
    service.saveSettings({ baseUrl, chatModel: 'mock-vision', maxFrames: 6, frameIntervalSec: 5, apiKey: 'local-secret' });
    assert.equal(service.getSettings().hasApiKey, true);
    assert.equal('apiKey' in service.getSettings(), false);
    const models = await service.listModels();
    assert.equal(models[0].id, 'mock-vision');
    assert.deepEqual(models[0].input, ['text', 'image']);
    assert.equal(authHeaders[0], 'Bearer local-secret');

    const events = [];
    const result = await service.generate({
      newId: 'summary-test',
      filePath: video,
      title: '测试课程',
      courseName: '测试课程',
      teacher: '测试老师',
      duration: 12,
      onProgress: (event) => events.push(event),
    });
    assert.equal(result.overview, '这是一段蓝色画面的测试课程。');
    assert.deepEqual(result.keyPoints, ['蓝色画面', '测试视频']);
    assert.equal(result.meta.frameCount >= 2, true, JSON.stringify(result.meta));
    assert.equal(result.meta.transcriptUsed, false);
    assert.equal(result.meta.cached, false);
    assert.ok(chatCalls >= 2);
    assert.ok(events.some((event) => event.phase === 'frames'));
    assert.ok(events.some((event) => event.phase === 'vision'));
    assert.ok(events.some((event) => event.phase === 'synthesize'));
    assert.ok(events.some((event) => event.phase === 'complete'));
    assert.ok(result.meta.stageTimings.some((stage) => stage.phase === 'frames' && stage.elapsedMs >= 0));

    const callsBeforeCache = chatCalls;
    const cached = await service.generate({ newId: 'summary-test', filePath: video, duration: 12 });
    assert.equal(cached.meta.cached, true);
    assert.equal(chatCalls, callsBeforeCache);
    assert.equal(cached.overview, result.overview);
    assert.equal(service.getCached('summary-test').meta.cached, true);

    service.saveSettings({ transcribeModel: 'mock-whisper' });
    const withTranscript = await service.generate({
      newId: 'summary-test-asr',
      filePath: video,
      title: '测试课程（含语音）',
      duration: 12,
    });
    assert.equal(transcribeCalls, 1);
    assert.equal(withTranscript.meta.transcriptUsed, true);
    assert.match(withTranscript.meta.transcriptNote, /^$/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
