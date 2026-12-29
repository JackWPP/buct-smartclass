'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  ModelGateway,
  endpointFor,
  normalizeProviderConfig,
  parseModelList,
  modelSupports,
  validateBaseUrl,
} = require('../src/model-providers');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('provider endpoints and model capabilities remain provider-specific', () => {
  const deepseek = normalizeProviderConfig({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' });
  assert.equal(endpointFor(deepseek, 'asr'), 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(endpointFor(deepseek, 'chat'), 'https://api.deepseek.com/chat/completions');
  assert.equal(validateBaseUrl('http://127.0.0.1:3425/v1/'), 'http://127.0.0.1:3425/v1');
  assert.throws(() => validateBaseUrl('http://api.deepseek.com'), /https/);
  const models = parseModelList({ data: [{ id: 'text', modalities: { input: ['text'] } }, { id: 'vision', modalities: { input: ['text', 'image'] } }] });
  assert.equal(modelSupports(models[0], 'image'), false);
  assert.equal(modelSupports(models[1], 'image'), true);
});

test('gateway handles JSON fallback, truncation and DeepSeek ASR multipart contract', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-provider-'));
  const audio = path.join(root, 'sample.wav');
  fs.writeFileSync(audio, Buffer.from('RIFF-test'));
  let jsonCalls = 0;
  let asrBody = '';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/chat/completions') {
        jsonCalls += 1;
        const payload = JSON.parse(body);
        if (jsonCalls === 1) {
          assert.ok(payload.response_format);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'response_format unsupported' } }));
          return;
        }
        assert.equal(payload.response_format, undefined);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"overview":"ok"}' }, finish_reason: 'stop' }] }));
        return;
      }
      if (req.url === '/v1/tools/asr') {
        asrBody = body;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: '测试转写', duration_ms: 1200, request_id: 'req-1' }));
        return;
      }
      if (req.url === '/truncate/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'partial' }, finish_reason: 'length' }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  const port = await listen(server);
  const baseUrl = `http://127.0.0.1:${port}`;
  const gateway = new ModelGateway({ getApiKey: () => 'test-key', retryLimit: 0 });
  try {
    const result = await gateway.chat({ provider: 'openai-compatible', baseUrl, model: 'mock' }, {
      messages: [{ role: 'user', content: 'test' }], json: true,
    });
    assert.equal(result.text, '{"overview":"ok"}');
    assert.equal(result.jsonMode, false);
    assert.equal(jsonCalls, 2);
    const asr = await gateway.transcribe({ provider: 'deepseek', baseUrl, model: 'deepseek-flash' }, { filePath: audio });
    assert.equal(asr.text, '测试转写');
    assert.equal(asr.durationMs, 1200);
    assert.match(asrBody, /name="file"/);
    assert.doesNotMatch(asrBody, /name="model"/);
    await assert.rejects(gateway.chat({ provider: 'openai-compatible', baseUrl: `${baseUrl}/truncate`, model: 'mock' }, {
      messages: [{ role: 'user', content: 'test' }],
    }), (error) => error.code === 'AI_OUTPUT_TRUNCATED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('usage instrumentation includes reasoning, budget and latency without request contents', async () => {
  const records = [];
  let finishReason = 'stop';
  const gateway = new ModelGateway({
    getApiKey: () => 'not-to-be-recorded',
    onUsage: (record) => records.push(record),
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"overview":"ok"}' }, finish_reason: finishReason }],
      usage: { prompt_tokens: 12, completion_tokens: 90, total_tokens: 102, completion_tokens_details: { reasoning_tokens: 50 } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });
  const config = { provider: 'magpie', baseUrl: 'http://127.0.0.1:3425/v1', model: 'bailian/deepseek-v4.1-flash-1214' };
  const result = await gateway.chat(config, {
    messages: [{ role: 'user', content: 'PRIVATE_TRANSCRIPT' }], phase: 'map', maxTokens: 8192,
  });
  assert.equal(result.text, '{"overview":"ok"}');
  finishReason = 'length';
  await assert.rejects(gateway.chat(config, { messages: [{ role: 'user', content: 'PRIVATE_TRANSCRIPT' }], phase: 'reduce' }), (error) => error.code === 'AI_OUTPUT_TRUNCATED');
  assert.equal(records.length, 2);
  assert.equal(records[0].phase, 'map');
  assert.equal(records[0].maxTokens, 8192);
  assert.equal(records[0].usage.completion_tokens_details.reasoning_tokens, 50);
  assert.equal(records[0].finishReason, 'stop');
  assert.equal(records[1].finishReason, 'length');
  assert.ok(records.every((record) => record.elapsedMs >= 0));
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE_TRANSCRIPT|not-to-be-recorded/);
});
