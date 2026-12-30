import { api, needLogin } from './library.js'

// 沿用桌面版的分段时间轴和视角选择，React 的播放控件使用整讲时间。
export function connectVideo(video, raw, options) {
  const view = window.PlayerViewModel
  let closed = false, session = null, track = null, part = 0, duration = Number(raw.Duration) || 0
  let target = options.start, loading = true, playWhenReady = options.auto, retried = false
  let failed = false, switching = false, request = 0
  const position = () => loading || !track ? target : view.overallPosition(track.parts, part, video.currentTime)
  const fail = (error) => {
    if (closed) return
    failed = true
    loading = false
    options.failed(error)
  }
  const resume = () => video.play().catch((e) => {
    if (!closed && e.name !== 'AbortError') options.message('请再按一次播放')
  })
  const move = (seconds, play = playWhenReady, reload = false) => {
    target = seconds
    playWhenReady = play
    if (!track || closed) return
    const mapped = view.mapOverallToParts(seconds, track.parts, duration)
    const nextPart = track.parts[mapped.partIndex]
    if (!nextPart?.url) return fail(new Error('未找到可播放的分段'))
    target = mapped.overall
    if (part === mapped.partIndex && !reload && video.readyState && !loading) {
      video.currentTime = mapped.time
      if (play && video.paused) resume()
      return
    }
    part = mapped.partIndex
    loading = true
    video.src = nextPart.url
  }
  const install = (source, selected) => {
    session = view.normalizeSource(source)
    track = view.trackLayout(session.tracks, selected).primary
    if (!track) throw new Error('本讲暂无可播放的视频')
    duration = track.duration || session.duration || duration
    if (duration) options.duration(duration)
    move(target, playWhenReady, true)
  }
  async function open() {
    const token = ++request
    failed = false
    loading = true
    try {
      let source
      try {
        const result = await api.startProgressive(raw, 'auto')
        source = result.local ? result.playback : result.stream
      } catch (error) {
        if (closed) return
        try { source = await api.getPlaybackSource(raw.NewID) } catch { throw error }
      }
      if (closed || token !== request) return
      install(source)
    } catch (e) { if (token === request) fail(e) }
  }
  const handlers = {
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
      if (playWhenReady) resume()
    },
    play() { playWhenReady = true },
    pause() {
      if (loading || video.ended || closed) return
      playWhenReady = false
      options.progress(position(), true)
    },
    timeupdate() {
      if (!closed && !loading && track && !video.ended) options.progress(position(), false)
    },
    ended() {
      if (closed || !track) return
      if (part + 1 < track.parts.length) {
        move(view.partOffset(track.parts, part + 1), true, true)
      } else {
        playWhenReady = false
        options.finished(duration)
      }
    },
    async error() {
      if (closed || failed) return
      const streamId = session?.viewSessionId
      if (!streamId || retried) return fail(new Error('视频暂时无法播放，请点击播放重试'))
      target = position()
      retried = true
      loading = true
      const token = ++request
      try {
        const refreshed = await api.refreshProgressive(streamId)
        if (!closed && token === request) install(refreshed, track?.id)
      } catch (error) {
        if (token === request) fail(needLogin(error) ? error : new Error('连接中断，请点击播放重试'))
      }
    },
  }
  for (const [name, handler] of Object.entries(handlers)) video.addEventListener(name, handler)
  open()
  return {
    get currentTime() { return position() },
    set currentTime(value) { move(value) },
    get ended() { return video.ended && part === track?.parts.length - 1 },
    get paused() { return video.paused },
    play() {
      playWhenReady = true
      if (failed) { retried = false; return open() }
      return loading ? Promise.resolve() : resume()
    },
    pause() { playWhenReady = false; video.pause() },
    changeView() {
      if (closed || switching || loading || !session) return
      if (session.tracks.length < 2) return options.message('本讲只有一个视角')
      switching = true
      const next = session.tracks[(session.tracks.indexOf(track) + 1) % session.tracks.length]
      target = position()
      track = next
      duration = track.duration || session.duration || duration
      options.duration(duration)
      move(target, playWhenReady, true)
      options.message(view.partLabel(track, part))
      switching = false
    },
    close() {
      closed = true
      request++
      for (const [name, handler] of Object.entries(handlers)) video.removeEventListener(name, handler)
      video.pause()
      video.removeAttribute('src')
      video.load()
    },
  }
}
