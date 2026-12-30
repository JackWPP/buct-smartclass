'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function loopbackMediaUrl(value) {
  const url = new URL(String(value || ''));
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
    throw new Error('在线学习输入必须来自本机媒体服务。');
  }
  return url.href;
}

function concatQuote(value) {
  return String(value).replace(/'/g, "'\\''");
}

function createOnlineStudyInput({ manifest, asset, course = {}, workRoot, useDirectStream = false }) {
  const parts = Array.isArray(manifest?.parts) ? manifest.parts : [];
  if (!parts.length) throw new Error('课程没有可分析的在线媒体分段。');
  if (!asset?.assetKey || !workRoot) throw new Error('在线学习输入缺少媒体身份或工作目录。');
  const timeline = parts.map((part, index) => {
    const duration = Number(part.duration) || 0;
    if (!(duration > 0)) throw new Error(`第 ${index + 1} 个媒体分段缺少时长，暂时无法建立连续时间轴。`);
    const selectedUrl = useDirectStream && part.directUrl ? part.directUrl : part.url;
    return {
      index,
      url: loopbackMediaUrl(selectedUrl),
      duration,
      size: Number(part.size) || 0,
      trackName: String(part.trackName || ''),
    };
  });
  const duration = Math.max(
    Number(manifest.duration) || 0,
    timeline.reduce((sum, part) => sum + part.duration, 0),
  );
  const identity = timeline.map((part) => ({
    index: part.index,
    duration: part.duration,
    size: part.size,
    trackName: part.trackName,
  }));
  const signature = `online:${asset.assetKey}:${asset.contentDigest || crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`;
  let filePath = timeline[0].url;
  let multiPart = false;
  if (timeline.length > 1) {
    const directory = path.join(path.resolve(workRoot), String(asset.assetKey));
    fs.mkdirSync(directory, { recursive: true });
    filePath = path.join(directory, useDirectStream ? 'online-direct.ffconcat' : 'online.ffconcat');
    const text = [
      'ffconcat version 1.0',
      ...timeline.flatMap((part) => [
        `file '${concatQuote(part.url)}'`,
        `duration ${part.duration.toFixed(3)}`,
      ]),
      '',
    ].join('\n');
    const temporary = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, text, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, filePath);
    multiPart = true;
  }
  return {
    filePath,
    title: course.Title || manifest.title || asset.title || '录播',
    courseName: course.CourseName || '',
    teacher: course.Teachers || '',
    duration,
    inputFingerprint: signature,
    trackId: asset.mode || 'auto',
    online: true,
    directStream: Boolean(useDirectStream),
    multiPart,
    durationReliable: multiPart,
  };
}

function readOnlineTimeline(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  if (!fs.statSync(resolved).isFile() || fs.statSync(resolved).size > 1024 * 1024) {
    throw new Error('在线时间轴文件无效。');
  }
  const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
  const parts = [];
  let duration = null;
  for (const line of lines) {
    const trimmed = line.trim();
    const file = /^file\s+'((?:[^']|'\\'')*)'$/.exec(trimmed);
    if (file) {
      if (duration != null) parts[parts.length - 1].declaredDuration = duration;
      parts.push({ index: parts.length, url: loopbackMediaUrl(file[1].replace(/'\\''/g, "'")), declaredDuration: 0 });
      duration = null;
      continue;
    }
    const match = /^duration\s+([0-9.]+)$/.exec(trimmed);
    if (match && parts.length) {
      duration = Number(match[1]);
      parts[parts.length - 1].declaredDuration = duration;
    }
  }
  if (!parts.length || parts.some((part) => !(part.declaredDuration > 0))) {
    throw new Error('在线时间轴缺少有效的分段时长。');
  }
  return parts;
}

function mediaInputArguments(input) {
  if (/\.ffconcat$/i.test(String(input || ''))) {
    return [
      '-f', 'concat', '-safe', '0',
      '-protocol_whitelist', 'file,http,https,tcp,tls,crypto',
      '-i', String(input),
    ];
  }
  return ['-i', String(input || '')];
}

module.exports = { createOnlineStudyInput, mediaInputArguments, loopbackMediaUrl, readOnlineTimeline };
