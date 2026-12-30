'use strict';

const { SmartClassError, chooseTracks, safeFilename } = require('./core');

async function resolveMediaPlan(client, newId, mode = 'auto') {
  const info = await client.getVideoInfo(newId);
  const title = String(info.Title || '录播');
  const rawDuration = Number(info.Duration) || null;
  const segments = await client.discoverSegments(info);
  if (!segments.length) throw new SmartClassError('这条录播没有可下载的本地视频分段。');
  const segmentsDuration = segments.reduce((sum, seg) => sum + (Number(seg.duration) > 0 ? Number(seg.duration) : 0), 0);
  const duration = (segmentsDuration > 0 && (!rawDuration || rawDuration > segmentsDuration * 1.25))
    ? segmentsDuration
    : rawDuration;
  const { groups } = chooseTracks(segments, mode);
  for (const group of groups) await Promise.all(group.map((track) => client.probeTrack(track)));
  const ordered = [];
  for (let i = 0; i < groups.length; i += 1) {
    for (const track of groups[i]) ordered.push({ segment: segments[i], track });
  }
  const totalExpected = ordered.reduce((sum, item) => sum + (item.track.size || 0), 0);
  const plan = {
    newId,
    title,
    duration,
    mode,
    resolvedAt: new Date().toISOString(),
    segments: segments.map((segment) => ({
      index: segment.index,
      duration: segment.duration,
      resourceMode: segment.resourceMode,
      tracks: segment.tracks.map((track) => ({
        name: track.name,
        src: track.src,
        width: track.width,
        height: track.height,
        startTime: track.startTime,
        size: track.size,
        url: String(track.url || '').split('?')[0],
      })),
    })),
  };
  return {
    info,
    title,
    duration,
    segments,
    ordered,
    totalExpected,
    plan,
    workDirName: safeFilename(`${title}__${String(newId).slice(0, 8)}`),
  };
}

module.exports = { resolveMediaPlan };
