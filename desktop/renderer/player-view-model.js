(function attachPlayerViewModel(root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.PlayerViewModel = model;
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  function partsDuration(parts) {
    return (Array.isArray(parts) ? parts : []).reduce((sum, part) => sum + Math.max(0, Number(part?.duration) || 0), 0);
  }

  function normalizeSource(source) {
    const value = source && typeof source === 'object' ? source : {};
    const provided = Array.isArray(value.tracks) ? value.tracks : [];
    const tracks = provided.map((track, index) => ({
      ...track,
      id: String(track?.id || track?.name || `track-${index + 1}`),
      name: String(track?.name || track?.id || `Video${index + 1}`),
      label: String(track?.label || track?.name || `视角 ${index + 1}`),
      kind: String(track?.kind || 'single'),
      parts: Array.isArray(track?.parts) ? track.parts : [],
      duration: Number(track?.duration) || partsDuration(track?.parts),
      streamId: track?.streamId || value.streamId || null,
      assetKey: track?.assetKey || value.assetKey || null,
      synthetic: false,
    })).filter((track) => track.parts.length > 0);
    if (!tracks.length && Array.isArray(value.parts) && value.parts.length) {
      tracks.push({
        id: value.mode === 'local' ? 'local' : String(value.trackId || 'auto'),
        name: value.mode === 'local' ? '本地视频' : 'Video1',
        label: '单视角',
        kind: 'single',
        parts: value.parts,
        duration: Number(value.duration) || partsDuration(value.parts),
        streamId: value.streamId || null,
        assetKey: value.assetKey || null,
        synthetic: true,
      });
    }
    return {
      source: value,
      tracks,
      viewSessionId: value.viewSessionId || value.streamId || null,
      duration: Number(value.duration) || Math.max(0, ...tracks.map((track) => track.duration)),
    };
  }

  function defaultPrimaryTrackId(tracks) {
    return (tracks || []).find((track) => track.id === 'VGA')?.id || tracks?.[0]?.id || null;
  }

  function trackLayout(tracks, primaryId, secondaryId, viewMode = 'single') {
    const list = Array.isArray(tracks) ? tracks : [];
    const primary = list.find((track) => track.id === primaryId)
      || list.find((track) => track.id === defaultPrimaryTrackId(list))
      || null;
    const candidates = list.filter((track) => track.id !== primary?.id);
    const secondary = candidates.find((track) => track.id === secondaryId) || candidates[0] || null;
    const mode = ['compare', 'focus'].includes(viewMode) && primary && secondary ? viewMode : 'single';
    return {
      primary,
      secondary: ['compare', 'focus'].includes(mode) ? secondary : null,
      viewMode: mode,
      primaryTrackId: primary?.id || null,
      secondaryTrackId: secondary?.id || null,
    };
  }

  function partOffset(parts, index) {
    return (Array.isArray(parts) ? parts : [])
      .slice(0, Math.max(0, Number(index) || 0))
      .reduce((sum, part) => sum + Math.max(0, Number(part?.duration) || 0), 0);
  }

  function mapOverallToParts(seconds, parts, duration) {
    const list = Array.isArray(parts) ? parts : [];
    const total = Math.max(Number(duration) || 0, partsDuration(list));
    const target = Math.max(0, Math.min(Math.max(0, total - 0.15), Number(seconds) || 0));
    if (!list.length) return { partIndex: 0, time: 0, overall: 0 };
    let offset = 0;
    for (let index = 0; index < list.length; index += 1) {
      const partDuration = Math.max(0, Number(list[index]?.duration) || 0);
      const isLast = index === list.length - 1;
      if (partDuration > 0 && (target < offset + partDuration || isLast)) {
        const time = Math.max(0, Math.min(partDuration, target - offset));
        return { partIndex: index, time, overall: offset + time };
      }
      offset += partDuration;
    }
    const partIndex = Math.max(0, list.length - 1);
    return { partIndex, time: Math.max(0, Number(list[partIndex]?.duration) || 0), overall: target };
  }

  function overallPosition(parts, partIndex, currentTime) {
    return partOffset(parts, partIndex) + Math.max(0, Number(currentTime) || 0);
  }

  function playbackRequest(source, track, newId, positionMs) {
    const request = {
      newId,
      assetKey: track?.assetKey || source?.assetKey || null,
      positionMs: Math.max(0, Math.round(Number(positionMs) || 0)),
    };
    if (track?.id && (!track.synthetic || source?.mode === 'stream')) request.trackId = track.id;
    const viewSessionId = source?.viewSessionId || source?.streamId;
    if (viewSessionId) request.viewSessionId = viewSessionId;
    if (source?.downloadTaskId) request.downloadTaskId = source.downloadTaskId;
    return request;
  }

  function partLabel(track, partIndex = 0) {
    const name = String(track?.parts?.[partIndex]?.trackName || '');
    if (name === 'VGA') return '课件录屏';
    if (track?.kind === 'slides' && name && name !== 'VGA') return '教师画面（课件轨回退）';
    if (name.startsWith('Video')) return '教师画面';
    return track?.label || '单视角';
  }

  function previewCacheKey(request) {
    return [
      request.newId, request.assetKey || '', request.trackId || '', request.viewSessionId || '',
      request.downloadTaskId || '', request.positionMs,
    ].join('|');
  }

  return {
    partsDuration,
    normalizeSource,
    defaultPrimaryTrackId,
    trackLayout,
    partOffset,
    mapOverallToParts,
    overallPosition,
    playbackRequest,
    previewCacheKey,
    partLabel,
  };
}));
