#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TranscriptionService } = require('../desktop/src/transcription-service.js');
const { ModelGateway } = require('../desktop/src/model-providers.js');
const { resolveBinary } = require('../desktop/src/download-manager.js');
function defaultAppDataDir() {
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'buct-smartclass-desktop');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'buct-smartclass-desktop');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'buct-smartclass-desktop');
}
const dataDir = process.env.BUCT_APP_DATA_DIR || defaultAppDataDir();
const audioPath = path.resolve(process.env.BUCT_ASR_AUDIO || 'artifacts/asr-validation/real-course-audio.wav');
const outputDir = path.resolve(process.env.BUCT_ASR_OUTPUT_DIR || 'artifacts/asr-validation');
const original = JSON.parse(await fs.readFile(path.join(outputDir, 'sensevoice.json'), 'utf8'));
const gateway = new ModelGateway({ getApiKey: (_provider, config) => (
  config.provider === 'deepseek' ? process.env.DEEPSEEK_API_KEY || '' : ''
) });
const service = new TranscriptionService({
  dataDir, gateway,
  ffmpegPath: resolveBinary('ffmpeg'), ffprobePath: resolveBinary('ffprobe'),
});
const startedAt = Date.now();
const result = await service.transcribe({
  inputPath: audioPath,
  workDir: path.join(outputDir, 'aligned-work'),
  config: {
    provider: 'deepseek-aligned', baseUrl: 'https://api.deepseek.com', model: 'sensevoice-small-int8',
    alignmentProvider: 'deepseek', alignmentBaseUrl: 'https://api.deepseek.com', alignmentModel: 'deepseek-chat',
    numThreads: 1,
  },
  duration: 90,
  force: true,
});
const timeMatches = original.segments.length === result.segments.length && original.segments.every((segment, index) => (
  segment.id === result.segments[index].id
  && segment.startMs === result.segments[index].startMs
  && segment.endMs === result.segments[index].endMs
));
const output = {
  engine: result.engine, model: result.model, used: result.used, complete: result.complete,
  timePrecision: result.timePrecision, elapsedMs: Date.now() - startedAt,
  timeMatches, segments: result.segments, reason: result.reason,
};
await fs.writeFile(path.join(outputDir, 'deepseek-aligned.json'), JSON.stringify(output, null, 2));
const originalThird = original.segments[2];
const alignedThird = result.segments[2];
console.log(JSON.stringify({
  ok: result.used && timeMatches && alignedThird?.text.includes('留置权'),
  used: result.used, timeMatches, elapsedMs: output.elapsedMs,
  before: originalThird, after: alignedThird,
  reason: result.reason,
  output: path.join(outputDir, 'deepseek-aligned.json'),
}, null, 2));
if (!result.used || !timeMatches || !alignedThird?.text.includes('留置权')) process.exitCode = 1;
