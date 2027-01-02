'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SummaryService } = require('../src/summarize');
const { resolveSenseVoiceThreads } = require('../src/sensevoice-sidecar');
const { resolveBinary } = require('../src/download-manager');

function fixture(context) {
  const artifacts = path.join(__dirname, '..', '..', 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  const root = fs.mkdtempSync(path.join(artifacts, 'test-asr-check-'));
  const audio = path.join(root, 'source.wav');
  const result = spawnSync(resolveBinary('ffmpeg'), [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=14',
    '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', audio,
  ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  const previous = process.env.BUCT_ASR_TEST_AUDIO;
  process.env.BUCT_ASR_TEST_AUDIO = audio;
  context.after(() => {
    if (previous === undefined) delete process.env.BUCT_ASR_TEST_AUDIO;
    else process.env.BUCT_ASR_TEST_AUDIO = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const service = new SummaryService({ dataDir: path.join(root, 'data'), ffmpegPath: resolveBinary('ffmpeg') });
  return { service, audio, root };
}

for (const [provider, engine, threads] of [
  ['sensevoice', 'sensevoice-small', resolveSenseVoiceThreads()],
  ['tinyasr', 'tinyasr-zh', 2],
]) {
  test(`${provider} provider check transcribes a real five-second audio clip`, async (context) => {
    const { service, audio, root } = fixture(context);
    service.saveSettings({ asrProvider: provider });
    service.transcription[provider === 'tinyasr' ? 'tinyAsr' : 'senseVoice'] = {};
    let input;
    let workDir;
    service.transcription.transcribe = async (options) => {
      input = options.inputPath;
      workDir = options.workDir;
      assert.notEqual(input, audio);
      assert.ok(fs.statSync(input).size > 44);
      assert.equal(options.duration, 5);
      assert.equal(options.force, true);
      assert.equal(options.config.provider, provider);
      return {
        complete: true, used: true, engine, timePrecision: 'segment', threads,
        segments: [{ text: '私有验收文本', start: 0, end: 2 }],
      };
    };
    const result = await service.testProvider('asr');
    assert.equal(result.ok, true);
    assert.equal(result.engine, engine);
    assert.equal(result.timePrecision, 'segment');
    assert.equal(result.threads, threads);
    assert.equal(result.segmentCount, 1);
    assert.equal(JSON.stringify(result).includes('私有验收文本'), false);
    assert.equal(fs.existsSync(workDir), false);
    assert.equal(fs.existsSync(path.join(root, 'data')), true);
  });
}

test('TinyASR provider check rejects silent single-thread fallback', async (context) => {
  const { service } = fixture(context);
  service.saveSettings({ asrProvider: 'tinyasr' });
  service.transcription.tinyAsr = {};
  service.transcription.transcribe = async () => ({
    complete: true, used: true, engine: 'tinyasr-zh', timePrecision: 'segment', threads: 1,
    segments: [{ text: '有文本', start: 0, end: 2 }],
  });
  await assert.rejects(() => service.testProvider('asr'), /线程数不符合要求/);
});

test('SenseVoice provider check uses resolveSenseVoiceThreads and rejects mismatched thread count', async (context) => {
  const { service } = fixture(context);
  service.saveSettings({ asrProvider: 'sensevoice' });
  service.transcription.senseVoice = {};
  const expected = resolveSenseVoiceThreads();
  service.transcription.transcribe = async () => ({
    complete: true, used: true, engine: 'sensevoice-small', timePrecision: 'segment', threads: expected + 1,
    segments: [{ text: '有文本', start: 0, end: 2 }],
  });
  await assert.rejects(() => service.testProvider('asr'), new RegExp(`预期 ${expected}`));
});

test('ordinary provider check does not load a local model without an explicit audio fixture', async (context) => {
  const { service } = fixture(context);
  delete process.env.BUCT_ASR_TEST_AUDIO;
  service.saveSettings({ asrProvider: 'tinyasr' });
  service.transcription.tinyAsr = {};
  service.transcription.transcribe = async () => { throw new Error('不应开始识别'); };
  const result = await service.testProvider('asr');
  assert.equal(result.ok, true);
  assert.equal(result.engine, undefined);
});
