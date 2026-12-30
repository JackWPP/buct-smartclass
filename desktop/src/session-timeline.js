'use strict';

const { partTimeline, locatePart } = require('./multi-view-stream');

function buildSessionTimeline(entries = []) {
  let cursorMs = 0;
  const built = [];
  for (const raw of entries || []) {
    if (!raw) continue;
    const parts = Array.isArray(raw.parts) ? raw.parts : [];
    const partsTimeline = partTimeline(parts);
    const explicitDuration = Number(raw.durationMs);
    const durationMs = Number.isFinite(explicitDuration) && explicitDuration > 0
      ? Math.round(explicitDuration)
      : partsTimeline.totalMs;
    const startMs = cursorMs;
    const endMs = startMs + durationMs;
    cursorMs = endMs;
    built.push({
      ...raw,
      lectureId: raw.lectureId != null ? String(raw.lectureId) : '',
      title: raw.title || '',
      assetKey: raw.assetKey || null,
      durationMs,
      parts,
      startMs,
      endMs,
      partsTimeline,
    });
  }
  return {
    totalDurationMs: cursorMs,
    entries: built,
  };
}

function locateSessionPosition(timeline, globalMs = 0) {
  const entries = Array.isArray(timeline?.entries) ? timeline.entries : [];
  if (!entries.length) return null;
  const totalMs = Math.max(0, Number(timeline.totalDurationMs) || 0);
  const requested = Number(globalMs);
  const clampedMs = Math.max(0, Math.min(Number.isFinite(requested) ? Math.round(requested) : 0, totalMs));

  let entryIndex = entries.length - 1;
  for (let i = 0; i < entries.length; i += 1) {
    if (clampedMs < entries[i].endMs) {
      entryIndex = i;
      break;
    }
  }
  const entry = entries[entryIndex];
  const localMs = Math.max(0, Math.min(clampedMs - entry.startMs, entry.durationMs));
  let partIndex = 0;
  let partOffsetMs = localMs;
  if (entry.partsTimeline && Array.isArray(entry.partsTimeline.parts) && entry.partsTimeline.parts.length > 0) {
    const located = locatePart(entry.parts, localMs);
    partIndex = located.partIndex;
    partOffsetMs = located.offsetMs;
  }
  return {
    entryIndex,
    lectureId: entry.lectureId,
    assetKey: entry.assetKey,
    localMs,
    partIndex,
    partOffsetMs,
    entry,
  };
}

function globalTimeForLecture(timeline, lectureId, localMs = 0) {
  const entries = Array.isArray(timeline?.entries) ? timeline.entries : [];
  const targetId = String(lectureId ?? '');
  const entry = entries.find((item) => String(item.lectureId) === targetId);
  if (!entry) return null;
  const requested = Number(localMs);
  const clampedLocal = Math.max(0, Math.min(Number.isFinite(requested) ? Math.round(requested) : 0, entry.durationMs));
  return entry.startMs + clampedLocal;
}

module.exports = {
  buildSessionTimeline,
  locateSessionPosition,
  globalTimeForLecture,
};
