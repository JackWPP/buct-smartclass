import { api, apiErrorText, needLogin } from './library.js'

const STREAM_STALL_MS = 12000

// 沿用桌面版的分段时间轴和视角选择，React 的播放控件使用整讲时间。
// 只保留下一讲的临时双机位会话，自动换讲时复用。
let warm
export function prefetchNext(raw) {
  if (!raw?.NewID || (warm?.id === raw.NewID && Date.now() < warm.expires)) return
  const entry = { id: raw.NewID, expires: Date.now() + 180000 }
  warm = entry
  const start = () => {
    if (warm !== entry) return
    entry.promise = api.startProgressive(raw, 'auto').catch(() => null)
  }
  if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 1500 })
  else setTimeout(start, 0)
}

export function connectVideo(video, raw, options) {
  const view = window.PlayerViewModel
  let closed = false, session = null, track = null, part = 0, duration = Number(raw?.Duration) || 0
  let target = Number.isFinite(Number(options.start)) ? Number(options.start) : 0
  let loading = true, playWhenReady = Boolean(options.auto)
  let failed = false, switching = false, request = 0
  let stallTimer = null, recovering = false, retriedAt = null
  let secondary = null, secondaryUrl = '', previousTrack
  let activeDownloadTaskId = options.downloadTaskId ? String(options.downloadTaskId) : null
  const alternate = () => view.trackLayout(session?.tracks, track?.id, previousTrack, 'compare').secondary
  function detach() {
    if (!secondary) return
    secondary.removeEventListener('loadedmetadata', syncSecondary)
    secondary.removeEventListener('canplay', syncSecondary)
    secondary.removeEventListener('error', secondaryFailed)
    secondary.pause()
    secondary.removeAttribute('src')
    secondary.load()
    secondary = null
    secondaryUrl = ''
  }
  function secondaryFailed() {
    detach()
    options.single()
    options.message('副画面暂时无法加载')
  }
  function syncSecondary() {
    if (!secondary || closed) return
    const other = alternate()
    if (loading || failed || !other) {
      secondary.pause()
      return
    }
    const map = view.mapOverallToParts(position(), other.parts, other.duration || duration)
    const url = other.parts[map.partIndex]?.url
    if (!url) return secondaryFailed()
    if (url !== secondaryUrl) {
      secondary.pause()
      secondaryUrl = url
      secondary.src = url
      return
    }
    if (!secondary.readyState) return
    secondary.playbackRate = video.playbackRate
    if (Math.abs(secondary.currentTime - map.time) > 0.35) secondary.currentTime = map.time
    if (video.paused || video.ended || video.seeking || video.readyState < 3) secondary.pause()
    else if (secondary.paused) {
      const current = secondary
      current.play().catch(e => {
        if (secondary === current && url === secondaryUrl && e.name !== 'AbortError') secondaryFailed()
      })
    }
  }
  const trackList = () => (session?.tracks || []).map((t) => ({
    id: t.id,
    label: view.partLabel(t, 0).replace('（课件轨回退）', ''),
    rawLabel: view.partLabel(t, 0),
  }))
  const emitState = (phase, extra = {}) => {
    options.stateChange?.({
      phase,
      trackLabel: track ? view.partLabel(track, part) : '',
      trackId: track?.id || '',
      trackCount: session?.tracks?.length || 0,
      tracks: trackList(),
      assetKey: session?.assetKey || null,
      viewSessionId: session?.viewSessionId || null,
      ...extra,
    })
  }
  const position = () => loading || !track ? target : view.overallPosition(track.parts, part, video.currentTime)
  const fail = (error) => {
    if (closed) return
    clearStallTimer()
    secondary?.pause()
    failed = true
    loading = false
    emitState('error', { error: apiErrorText(error, '视频暂时无法播放，请重试') })
    options.failed(error)
  }
  const resume = () => video.play().catch((e) => {
    if (!closed && e?.name !== 'AbortError') options.message('请再按一次播放')
  })
  const move = (seconds, play = playWhenReady, reload = false) => {
    clearStallTimer()
    target = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0
    playWhenReady = play
    if (!track || closed) return
    const mapped = view.mapOverallToParts(target, track.parts, duration)
    const nextPart = track.parts[mapped.partIndex]
    if (!nextPart?.url) return fail(new Error('未找到可播放的分段'))
    target = mapped.overall
    if (part === mapped.partIndex && !reload && video.readyState && !loading) {
      video.currentTime = mapped.time
      syncSecondary()
      if (play && video.paused) resume()
      watchStall()
      return
    }
    part = mapped.partIndex
    loading = true
    emitState('loading')
    secondary?.pause()
    video.src = nextPart.url
    watchStall()
  }
  const install = (source, selected) => {
    session = view.normalizeSource(source)
    track = view.trackLayout(session.tracks, selected).primary
    if (session.tracks.length < 2 && secondary) { detach(); options.single() }
    if (!track) throw new Error('本讲暂无可播放的视频')
    duration = Number(track.duration || session.duration || duration) || 0
    if (duration > 0) options.duration(duration)
    move(target, playWhenReady, true)
  }
  async function open() {
    clearStallTimer()
    recovering = false
    retriedAt = null
    const token = ++request
    failed = false
    loading = true
    emitState('loading')
    try {
      let source
      if (activeDownloadTaskId) {
        if (typeof api?.getDownloadPlayback !== 'function') {
          throw new Error('当前版本暂不支持应用内播放下载任务，请点击「外部打开」')
        }
        try {
          const dlResult = await api.getDownloadPlayback(activeDownloadTaskId)
          source = dlResult?.local ? dlResult.playback : (dlResult?.stream || dlResult)
          if (!source) throw new Error('下载文件不存在或已被移动')
        } catch (error) {
          if (needLogin(error)) throw error
          const msg = apiErrorText(error, '')
          if (msg) throw error
          throw new Error('下载文件不存在或已被移动，请重新下载或点击「外部打开」')
        }
      } else {
        try {
          const entry = warm?.id === raw.NewID ? warm : null
          if (entry) warm = null
          const ready = entry && entry.expires > Date.now() && entry.promise ? await entry.promise : null
          const result = ready || await api.startProgressive(raw, 'auto')
          source = result.local ? result.playback : result.stream
        } catch (error) {
          if (closed) return
          try { source = await api.getPlaybackSource(raw.NewID) } catch { throw error }
        }
      }
      if (closed || token !== request) return
      install(source)
    } catch (e) { if (token === request) fail(e) }
  }
  function clearStallTimer() {
    if (stallTimer === null) return
    clearTimeout(stallTimer)
    stallTimer = null
  }
  function watchStall() {
    if (stallTimer !== null || recovering || closed || failed || !playWhenReady || !session?.viewSessionId) return
    if (!loading && (video.paused || video.ended || video.readyState >= 3)) return
    const stalledAt = position()
    stallTimer = setTimeout(() => {
      stallTimer = null
      if (closed || failed || !playWhenReady || video.ended) return
      if (!loading && (video.paused || video.readyState >= 3)) return
      if (Math.abs(position() - stalledAt) >= 0.25) return watchStall()
      void recoverStream(new Error('视频缓冲超时，请点击重新加载'))
    }, STREAM_STALL_MS)
  }
  async function recoverStream(failure) {
    if (closed || failed || recovering) return
    clearStallTimer()
    const streamId = session?.viewSessionId
    target = position()
    if (!streamId || retriedAt !== null) return fail(failure)
    retriedAt = target
    recovering = true
    loading = true
    emitState('loading')
    const token = ++request
    try {
      const refreshed = await api.refreshProgressive(streamId)
      if (closed || token !== request) return
      recovering = false
      install(refreshed, track?.id)
    } catch (error) {
      if (token !== request) return
      recovering = false
      fail(needLogin(error) ? error : new Error('连接中断，请点击播放重试'))
    }
  }
  const handlers = {
    loadstart() {
      if (!closed && !failed) emitState('loading')
    },
    waiting() {
      secondary?.pause()
      if (!closed && !failed) emitState('buffering')
      watchStall()
    },
    stalled: watchStall,
    canplay() {
      clearStallTimer()
      if (!closed && !failed) emitState('ready')
    },
    playing() {
      clearStallTimer()
      syncSecondary()
      if (!closed && !failed) emitState('ready')
    },
    loadedmetadata() {
      if (!track || closed) return
      if (track.parts.length === 1 && Number.isFinite(video.duration) && video.duration > 0) {
        duration = video.duration
        track.parts[0].duration = duration
        options.duration(duration)
      }
      video.volume = options.settings().volume
      video.playbackRate = options.settings().speed
      video.currentTime = Math.max(0, target - view.partOffset(track.parts, part))
      loading = false
      syncSecondary()
      emitState('ready')
      if (playWhenReady) resume()
    },
    play() { playWhenReady = true; syncSecondary(); watchStall() },
    seeked: syncSecondary,
    seeking() { secondary?.pause() },
    ratechange: syncSecondary,
    pause() {
      secondary?.pause()
      if (loading || video.ended || closed) return
      playWhenReady = false
      clearStallTimer()
      options.progress(position(), true)
    },
    timeupdate() {
      syncSecondary()
      if (closed || loading || !track || video.ended) return
      const current = position()
      if (!video.paused && !video.seeking && retriedAt !== null && current >= retriedAt + 1) retriedAt = null
      options.progress(current, false)
    },
    ended() {
      clearStallTimer()
      secondary?.pause()
      if (closed || !track) return
      if (part + 1 < track.parts.length) {
        move(view.partOffset(track.parts, part + 1), true, true)
      } else {
        playWhenReady = false
        options.finished(duration)
      }
    },
    error() {
      void recoverStream(new Error('视频暂时无法播放，请点击播放重试'))
    },
  }
  for (const [name, handler] of Object.entries(handlers)) video.addEventListener(name, handler)
  open()
  return {
    get currentTime() { return position() },
    set currentTime(value) { move(value) },
    get ended() { return Boolean(video.ended && track && part === track.parts.length - 1) },
    get paused() { return video.paused },
    get trackCount() { return session?.tracks?.length || 0 },
    get trackLabel() { return track ? view.partLabel(track, part) : '' },
    get trackId() { return track?.id || '' },
    get assetKey() { return session?.assetKey || null },
    get viewSessionId() { return session?.viewSessionId || null },
    playbackRequest(positionMs) {
      return {
        newId: String(raw?.NewID || ''),
        assetKey: session?.assetKey || null,
        positionMs: Math.max(0, Math.round(Number(positionMs) || 0)),
        trackId: track?.id || null,
        viewSessionId: session?.viewSessionId || null,
        downloadTaskId: activeDownloadTaskId || null,
      }
    },
    attachSecondary(element) {
      detach()
      if (!element || closed) return
      secondary = element
      secondary.muted = true
      secondary.addEventListener('loadedmetadata', syncSecondary)
      secondary.addEventListener('canplay', syncSecondary)
      secondary.addEventListener('error', secondaryFailed)
      syncSecondary()
    },
    swapViews() {
      const next = alternate()
      if (next) this.selectTrack(next.id)
    },
    selectTrack(trackId) {
      if (closed || switching || loading || !session) return
      const next = (session.tracks || []).find((t) => t.id === trackId)
      if (!next || next === track) return
      switching = true
      target = position()
      previousTrack = track.id
      track = next
      duration = Number(track.duration || session.duration || duration) || 0
      if (duration > 0) options.duration(duration)
      move(target, playWhenReady, true)
      const label = view.partLabel(track, part)
      emitState('loading', { trackLabel: label, trackId: track.id })
      options.message(label)
      switching = false
    },
    play() {
      playWhenReady = true
      if (failed) return open()
      watchStall()
      return loading ? Promise.resolve() : resume()
    },
    pause() {
      playWhenReady = false
      clearStallTimer()
      video.pause()
    },
    retry() {
      if (closed) return Promise.resolve()
      return open()
    },
    openDownload(taskId) {
      if (closed) return Promise.resolve()
      activeDownloadTaskId = taskId ? String(taskId) : null
      return open()
    },
    changeView() {
      if (closed || switching || loading || !session) return
      if (session.tracks.length < 2) return options.message('本讲只有一个视角')
      const next = secondary ? alternate() : session.tracks[(session.tracks.indexOf(track) + 1) % session.tracks.length]
      this.selectTrack(next.id)
    },
    close() {
      closed = true
      clearStallTimer()
      detach()
      request++
      for (const [name, handler] of Object.entries(handlers)) video.removeEventListener(name, handler)
      video.pause()
      video.removeAttribute('src')
      video.load()
    },
  }
}
