'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolveBinary } = require('./download-manager');
const { fingerprint, writeAtomic } = require('./pi-agent-runtime');

const runFile = promisify(execFile);
const imageTypes = { '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const prefixes = { ppt: 'P', blackboard: 'B', student_screenshot: 'S', transcript: 'T', note: 'N' };

function evidenceId(index, source, ordinal) {
  return 'L' + index + ':' + prefixes[source] + String(ordinal).padStart(source === 'transcript' ? 3 : 2, '0');
}

function timestamp(item) {
  return Math.max(0, Number(item.positionMs ?? item.startMs ?? (item.time ?? item.start ?? 0) * 1000) || 0);
}

async function localFile(file) {
  if (!file || typeof file !== 'string' || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) return false;
  const stat = await fs.lstat(file).catch(() => null);
  return stat?.isFile() && stat;
}

async function readManifest(dir) {
  if (!dir) return [];
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'frames.json'), 'utf8'));
    const root = await fs.realpath(dir);
    const frames = [];
    for (const frame of manifest.frames || []) {
      if (typeof frame?.path !== 'string') continue;
      const candidate = path.resolve(dir, frame.path);
      const relative = path.relative(dir, candidate);
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
      const file = await fs.realpath(candidate).catch(() => null);
      if (!file) continue;
      const actual = path.relative(root, file);
      if (!actual.startsWith('..') && !path.isAbsolute(actual)) frames.push({ ...frame, path: file });
    }
    return frames;
  } catch {
    return [];
  }
}

async function sampleFrames(file, track, { cacheDir, ffmpegPath, signal, maxFrames = 24, duration }) {
  if (!cacheDir || typeof file !== 'string' || !/\.(mp4|mkv|mov|webm|ts|m4v)$/i.test(file)
    || /^(?:[a-z]+:\/\/|[\\/]{2})/i.test(file)) return [];
  const stat = await localFile(file);
  const interval = Math.max(1, Math.ceil((Number(duration) || 5400) / maxFrames));
  const key = fingerprint([path.resolve(file), track, interval, maxFrames]);
  const dir = path.join(cacheDir, key);
  const cached = await readManifest(dir);
  if (!stat || !ffmpegPath) return cached;
  const revision = fingerprint([stat.size, stat.mtimeMs]);
  if (cached.length && cached.every(frame => frame.revision === revision)) return cached;
  await fs.mkdir(dir, { recursive: true });
  const filter = track === 'VGA'
    ? "select='isnan(prev_selected_t)+gte(t-prev_selected_t," + interval + ")+gt(scene,0.24)*gte(t-prev_selected_t,10)'"
    : "select='isnan(prev_selected_t)+gte(t-prev_selected_t," + interval + ")'";
  try {
    const { stderr } = await runFile(ffmpegPath, [
      '-nostdin', '-hide_banner', '-nostats', '-y', '-protocol_whitelist', 'file',
      '-i', path.resolve(file), '-an', '-vf', filter + ',scale=1280:-2,showinfo',
      '-fps_mode', 'vfr', '-frames:v', String(maxFrames), '-q:v', '3', path.join(dir, '%03d.jpg'),
    ], { signal, windowsHide: true, timeout: 600000, maxBuffer: 4 * 1024 * 1024 });
    const times = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map(match => Number(match[1]));
    const names = (await fs.readdir(dir)).filter(name => /^\d+\.jpg$/.test(name)).sort();
    const frames = names.slice(0, times.length).map((name, i) => ({ path: path.join(dir, name), time: times[i], revision }));
    await writeAtomic(path.join(dir, 'frames.json'), JSON.stringify({ frames }));
    return frames;
  } catch (error) {
    signal?.throwIfAborted();
    if (error.name === 'AbortError') throw error;
    return [];
  }
}

async function collectVisualEvidence(lectures, {
  repository, cacheDir, ffmpegPath = resolveBinary('ffmpeg'), signal, maxFrames = 24,
} = {}) {
  const evidence = [];
  for (const [index, lecture] of lectures.entries()) {
    signal?.throwIfAborted();
    const lectureId = String(lecture.NewID ?? lecture.lectureId ?? lecture.id);
    const result = lecture.result || lecture;
    const tracks = lecture.tracks || {};
    const metadata = new Map((result.evidence || []).map(item => [item.id, item]));
    const frames = await readManifest(lecture.workDir);
    const saved = Object.entries(lecture.evidenceFiles || {}).map(([id, file]) => ({
      ...metadata.get(id), id, ...(typeof file === 'string' ? { path: file } : file),
    }));
    const screenshots = lecture.screenshots ?? await repository?.listScreenshots(lectureId) ?? [];
    const sources = {
      ppt: [...(lecture.ppt || [])],
      blackboard: [...(lecture.blackboard || [])],
      student_screenshot: screenshots,
    };
    for (const frame of [...frames, ...saved]) {
      const track = frame.track || frame.trackId || metadata.get(frame.id)?.trackId || result.meta?.trackId;
      const source = /^(Video1|blackboard)$/i.test(track) || frame.source === 'blackboard' ? 'blackboard' : 'ppt';
      sources[source].push({ ...metadata.get(frame.id), ...frame });
    }

    for (const [source, items] of Object.entries(sources)) {
      const seen = new Set();
      const selected = [];
      const add = async item => {
        signal?.throwIfAborted();
        const file = typeof item === 'string' ? item : item.filePath || item.path;
        const mime = imageTypes[path.extname(file || '').toLowerCase()];
        const stat = mime && await localFile(file);
        if (!stat || stat.size > 16 * 1024 * 1024) return;
        const bytes = await fs.readFile(file).catch(error => {
          if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
        });
        if (!bytes?.length) return;
        const digest = fingerprint(bytes.toString('base64'));
        if (seen.has(digest)) return;
        seen.add(digest);
        selected.push({
          source, lectureId, startMs: timestamp(item), caption: item.caption || item.label || '',
          filePath: path.resolve(file), mime, digest,
        });
      };
      for (const item of items) await add(item);
      if (!selected.length && source !== 'student_screenshot') {
        const track = source === 'ppt' ? 'VGA' : 'Video1';
        const input = tracks[track] || lecture[track];
        const file = typeof input === 'string' ? input : input?.filePath || input?.path;
        const extracted = await sampleFrames(file, track, {
          cacheDir, ffmpegPath, signal, maxFrames, duration: lecture.duration || lecture.Duration || result.meta?.duration,
        });
        for (const frame of extracted) await add(frame);
      }
      selected.sort((a, b) => a.startMs - b.startMs);
      selected.forEach((item, i) => evidence.push({ ...item, id: evidenceId(index + 1, source, i + 1) }));
    }
  }
  return evidence;
}

module.exports = { collectVisualEvidence, evidenceId, timestamp };
