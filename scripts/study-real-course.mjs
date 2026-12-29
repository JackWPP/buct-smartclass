#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const { resolveBinary } = require('../desktop/src/download-manager');
const { ModelGateway } = require('../desktop/src/model-providers');
const { TranscriptionService } = require('../desktop/src/transcription-service');
const { SummaryService } = require('../desktop/src/summarize');
const { writeStudyExport } = require('../desktop/src/study-export');

const args = process.argv.slice(2);
function option(name, fallback = '') {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}
const stage = option('stage', 'summary');
const video = path.resolve(option('video'));
const work = path.resolve(option('work', path.join('artifacts', 'real-course-eval')));
const dataDir = path.join(work, 'data');
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(video)) throw new Error('请用 --video 指定真实课程文件。');
const provider = option('asr', 'sensevoice');
const textProvider = option('text-provider', 'deepseek');
const visionProvider = option('vision-provider', 'none');
const force = args.includes('--force');
const resultBase = path.join(work, option('name', `${stage}-${provider}-${textProvider}-${visionProvider}`));
fs.mkdirSync(path.dirname(resultBase), { recursive: true });
const getApiKey = () => process.env.DEEPSEEK_API_KEY || '';
const gateway = new ModelGateway({ getApiKey });
const started = performance.now();
let lastProgress = -1;
const onProgress = (event) => {
  const percent = Math.round((Number(event.progress) || 0) * 100);
  if (percent >= lastProgress + 10 || percent >= 100) {
    lastProgress = percent;
    console.log(`[${percent}%] ${event.message || event.phase || ''}`);
  }
};
const title = path.basename(video, path.extname(video));

if (stage === 'asr') {
  const service = new TranscriptionService({
    dataDir,
    ffmpegPath: resolveBinary('ffmpeg'),
    ffprobePath: resolveBinary('ffprobe'),
    gateway,
    whisperCli: process.env.BUCT_WHISPER_CLI || '',
    whisperModel: process.env.BUCT_WHISPER_MODEL || '',
  });
  const config = {
    provider,
    baseUrl: ['deepseek', 'deepseek-aligned'].includes(provider) ? 'https://api.deepseek.com' : 'http://127.0.0.1:3425/v1',
    model: provider === 'sensevoice' ? 'sensevoice-small-int8' : option('asr-model', ''),
    capability: 'asr',
  };
  const result = await service.transcribe({ inputPath: video, workDir: path.join(work, 'asr-work'), config, signal: null, onProgress, force });
  const elapsedMs = Math.round(performance.now() - started);
  const durationMs = result.segments.at(-1)?.endMs || 201280;
  const report = {
    provider, elapsedMs, rtf: elapsedMs / durationMs, segmentCount: result.segments.length,
    characters: result.text.length, timePrecision: result.timePrecision, complete: result.complete,
  };
  fs.writeFileSync(`${resultBase}.json`, JSON.stringify({ report, result }, null, 2), 'utf8');
  console.log(JSON.stringify({ ok: result.used && result.complete, report, output: `${resultBase}.json` }, null, 2));
  if (!result.used || !result.complete) process.exitCode = 1;
} else if (stage === 'summary') {
  const service = new SummaryService({
    dataDir,
    ffmpegPath: resolveBinary('ffmpeg'),
    ffprobePath: resolveBinary('ffprobe'),
    getApiKey,
    setApiKey: () => {},
  });
  service.saveSettings({
    textProvider,
    textBaseUrl: textProvider === 'deepseek' ? 'https://api.deepseek.com' : 'http://127.0.0.1:3425/v1',
    textModel: option('text-model', textProvider === 'deepseek' ? 'deepseek-flash' : 'bailian/deepseek-v4.1-flash-1214'),
    visionProvider: visionProvider === 'none' ? 'magpie' : visionProvider,
    visionBaseUrl: visionProvider === 'deepseek' ? 'https://api.deepseek.com' : 'http://127.0.0.1:3425/v1',
    visionModel: option('vision-model', visionProvider === 'deepseek' ? 'deepseek-flash' : 'bailian/deepseek-v4.1-flash-1214'),
    visionEnabled: visionProvider !== 'none',
    asrProvider: provider,
    asrBaseUrl: ['deepseek', 'deepseek-aligned'].includes(provider) ? 'https://api.deepseek.com' : 'http://127.0.0.1:3425/v1',
    asrModel: provider === 'sensevoice' ? 'sensevoice-small-int8' : option('asr-model', ''),
    maxFrames: Number(option('frames', '12')),
    frameIntervalSec: Number(option('frame-interval', '20')),
  });
  const result = await service.generate({
    newId: option('course-id', 'real-course-eval'), filePath: video, title,
    courseName: option('course-name', '真实课程评测'), teacher: '', force, onProgress,
  });
  const evidenceFiles = service.getExportEntry(option('course-id', 'real-course-eval'))?.evidenceFiles || {};
  const md = await writeStudyExport({ result, evidenceFiles, format: 'zip', destination: `${resultBase}.zip`, context: { title, courseName: '真实课程评测' } });
  fs.writeFileSync(`${resultBase}.json`, JSON.stringify(result, null, 2), 'utf8');
  const report = {
    elapsedMs: Math.round(performance.now() - started),
    keyPoints: result.keyPoints.length,
    sections: result.sections.length,
    questions: result.questionItems.length,
    transcriptSegments: result.transcript?.segments?.length || 0,
    citationsValid: result.sections.every((section) => section.verified && section.evidence.length > 0),
    transcriptTimePrecision: result.transcript?.timePrecision,
  };
  fs.writeFileSync(`${resultBase}.report.json`, JSON.stringify(report, null, 2), 'utf8');
  const question = option('question');
  if (question) {
    const answer = await service.answerQuestion({ newId: option('course-id', 'real-course-eval'), question });
    fs.writeFileSync(`${resultBase}.answer.json`, JSON.stringify(answer, null, 2), 'utf8');
    console.log(JSON.stringify({ answer }, null, 2));
  }
  console.log(JSON.stringify({ ok: report.citationsValid, report, json: `${resultBase}.json`, zip: md.path }, null, 2));
  if (!report.citationsValid) process.exitCode = 1;
} else {
  throw new Error('--stage 只支持 asr 或 summary。');
}
