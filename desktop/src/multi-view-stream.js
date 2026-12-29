'use strict';

const TRACK_METADATA = {
  auto: { label: '教师画面', kind: 'teacher', fallbackName: 'Video1' },
  VGA: { label: '课件录屏', kind: 'slides', fallbackName: 'VGA' },
};

function orderedTrackNames(value) {
  if (Array.isArray(value?.ordered)) {
    return value.ordered.map((entry) => String(entry?.track?.name || '').trim());
  }
  if (Array.isArray(value?.parts)) {
    return value.parts.map((part) => String(part?.trackName || '').trim());
  }
  return [];
}

function isDuplicateVgaPlan(autoPlan, vgaPlan) {
  const teacherNames = orderedTrackNames(autoPlan);
  const slidesNames = orderedTrackNames(vgaPlan);
  return teacherNames.length > 0
    && teacherNames.length === slidesNames.length
    && teacherNames.every((name, index) => name === slidesNames[index]);
}

function trackName(id, manifest) {
  const metadata = TRACK_METADATA[id];
  const names = [...new Set((manifest?.parts || [])
    .map((part) => String(part?.trackName || '').trim())
    .filter(Boolean))];
  return names.join('-') || metadata.fallbackName;
}

function publicTrack(id, manifest) {
  const metadata = TRACK_METADATA[id];
  if (!metadata) throw new Error('不支持的双视角轨道。');
  return {
    id,
    name: trackName(id, manifest),
    label: metadata.label,
    kind: metadata.kind,
    parts: (manifest.parts || []).map((part) => ({ ...part })),
    duration: Number(manifest.duration) || 0,
    state: manifest.state || null,
    offlineReady: Boolean(manifest.offlineReady),
    streamId: manifest.streamId,
    assetKey: manifest.assetKey,
  };
}

function combineViewManifests({ viewSessionId, autoManifest, vgaManifest = null }) {
  if (!autoManifest && !vgaManifest) throw new Error('没有可用的播放轨道。');
  const tracks = [];
  if (vgaManifest && (!autoManifest || !isDuplicateVgaPlan(autoManifest, vgaManifest))) {
    tracks.push(publicTrack('VGA', vgaManifest));
  }
  if (autoManifest) tracks.push(publicTrack('auto', autoManifest));
  const primary = vgaManifest && tracks.some((track) => track.id === 'VGA')
    ? vgaManifest
    : autoManifest || vgaManifest;
  return {
    ...primary,
    parts: (primary.parts || []).map((part) => ({ ...part })),
    viewSessionId,
    tracks,
  };
}

function partTimeline(parts) {
  let cursorMs = 0;
  const timeline = (parts || []).map((part, index) => {
    const startMs = cursorMs;
    const durationMs = Math.max(0, Math.round((Number(part?.duration) || 0) * 1000));
    cursorMs += durationMs;
    return {
      ...part,
      index: Number.isInteger(part?.index) ? part.index : index,
      startMs,
      endMs: cursorMs,
    };
  });
  return { parts: timeline, totalMs: cursorMs };
}

function locatePart(parts, positionMs = 0) {
  const timeline = partTimeline(parts);
  if (!timeline.parts.length) throw new Error('媒体资源没有分段。');
  const requestedMs = Math.max(0, Math.round(Number(positionMs) || 0));
  const targetMs = Math.min(requestedMs, timeline.totalMs);
  let located = timeline.parts[timeline.parts.length - 1];
  for (const part of timeline.parts) {
    if (targetMs < part.endMs) {
      located = part;
      break;
    }
  }
  return {
    partIndex: timeline.parts.indexOf(located),
    part: located,
    positionMs: targetMs,
    offsetMs: Math.max(0, Math.min(targetMs - located.startMs, located.endMs - located.startMs)),
    totalMs: timeline.totalMs,
    parts: timeline.parts,
  };
}

module.exports = {
  combineViewManifests,
  isDuplicateVgaPlan,
  locatePart,
  partTimeline,
  publicTrack,
};
