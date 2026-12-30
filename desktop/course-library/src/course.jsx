import React, { useEffect, useRef, useState, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { motion, AnimatePresence, MotionConfig } from 'motion/react'
import * as Dialog from '@radix-ui/react-dialog'
import * as Slider from '@radix-ui/react-slider'
import {
  Clock3,
  Play,
  Search,
  ChevronRight,
  ArrowLeft,
  X,
  ListVideo,
  NotebookPen,
  Trash2,
  PenLine,
  PanelRightClose,
  PanelRightOpen,
  Keyboard,
  Volume2,
  VolumeX,
  Pause,
  Maximize,
  Minimize,
  SkipForward,
  RotateCcw,
  RotateCw,
  CheckCircle2,
  Download,
  CornerDownLeft,
  GraduationCap,
  AudioLines,
  CalendarDays,
  MapPin,
} from './icons.jsx'
import { api, courses, searchCourses, durations, preferences, savePreferences, adapt, userName, needLogin } from './library.js'
import { Login } from './login.jsx'
import { connectVideo } from './playback.js'
import { Shell, Library } from './studio.jsx'
import { Art, Spark, Stroke } from './drawings.jsx'
import { ctx, useApp, progress, getID, pad, time, Pop, Choice, Star, Empty } from './common.jsx'

const defaults = { theme: 'light', layout: 'list', speed: 1, auto: false, volume: 0.75 }
const pages = [
  ['library', '我的课程'],
  ['favorites', '我的收藏'],
  ['notes', '课堂笔记'],
]
const route = () => location.hash.slice(2).split('/')
function App({ initial, account, online, refresh }) {
  const [state, set] = useState(() => ({ ...defaults, ...preferences(), ...initial, account, online })),
    [path, pathTo] = useState(route),
    [search, searchTo] = useState(false),
    [toast, flash] = useState(''),
    [panel, panelTo] = useState(!account && !courses.length ? 'login' : ''),
    [mode, view] = useState('全部'),
    [sort, order] = useState('最近学习')
  const timer = useRef(),
    intent = useRef({}),
    pos = useRef(0),
    root = useRef(null)
  const page = path[0] || 'library',
    c = courses[+path[1]],
    idx = +path[2]
  const playing = page === 'watch' && !!c?.lessons[idx]
  const update = useCallback(
    (change) => set((old) => ({ ...old, ...(typeof change === 'function' ? change(old) : change) })),
    [],
  )
  const notify = useCallback((msg) => {
    flash(msg)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => flash(''), 2000)
  }, [])
  useEffect(() => {
    try {
      savePreferences(state)
    } catch {
      notify('无法保存当前偏好')
    }
  }, [state.theme, state.layout, state.speed, state.auto, state.volume])
  useEffect(() => api.onSessionValidated(({ expired, user }) => {
    if (expired) update({ account: null, online: false })
    else if (user) update({ account: userName(user) })
  }), [])
  async function sync() {
    panelTo('')
    try {
      await refresh()
    } catch (error) {
      update({ online: false })
      if (needLogin(error)) {
        update({ account: null })
        panelTo('login')
      } else notify('刷新失败，已保留本机课程')
    }
  }
  async function authenticated(user) {
    panelTo('')
    update({ account: userName(user) })
    if (playing) {
      root.current?.play()
      return
    }
    await sync()
  }
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme
  }, [state.theme])
  useEffect(() => {
    document.title =
      (playing
        ? c.name + ' · ' + c.lessons[idx].title
        : pages.find((x) => x[0] === page)?.[1] || '我的课程') + ' — BUCT 智慧课堂'
  }, [page, c, idx])
  useEffect(() => {
    history.scrollRestoration = 'manual'
    const change = () => {
      const next = route()
      pathTo(next)
      searchTo(false)
      panelTo('')
      requestAnimationFrame(() => window.scrollTo(0, next[0] === 'watch' ? 0 : pos.current))
    }
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault()
        panelTo('')
        searchTo((v) => !v)
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('hashchange', change)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  function go(to) {
    view('全部')
    pos.current = 0
    searchTo(false)
    panelTo('')
    location.hash = '/' + to
    window.scrollTo(0, 0)
  }
  function watch(course, i = progress(course, state).index, start = null, auto = false) {
    const to = '/watch/' + course.tile + '/' + i
    if (!playing) pos.current = window.scrollY
    searchTo(false)
    panelTo('')
    if (location.hash === '#' + to) {
      if (start !== null) root.current.currentTime = start
      if (auto) root.current.play().catch(() => {})
      return
    }
    intent.current = { start, auto, to }
    location.hash = to
  }
  async function favorite(tile) {
    try {
      const { favorite: saved } = await api.toggleGroupFavorite(courses[tile].id)
      update((s) => ({ fav: saved ? [tile, ...s.fav.filter(x=>x!==tile)] : s.fav.filter(x=>x!==tile) }))
      notify(saved ? '已加入我的收藏' : '已取消收藏')
    } catch { notify('保存收藏失败，请重试') }
  }
  async function remove(note) {
    try {
      await api.deleteNote(note.id)
      update((s) => ({ notes: s.notes.filter((x) => x.id !== note.id) }))
      notify('笔记已删除')
    } catch { notify('删除笔记失败，请重试') }
  }
  return (
    <MotionConfig reducedMotion="user">
      <ctx.Provider
        value={{
          state,
          update,
          page,
          go,
          watch,
          favorite,
          notify,
          searchTo,
          panelTo,
          remove,
          sync,
          root,
          intent,
          mode,
          view,
          sort,
          order,
        }}
      >
        <Shell>
          {playing ? (
            <Player c={c} i={idx} />
          ) : page === 'notes' ? (
            <NotesPage />
          ) : (
            <Library key={page} />
          )}
        </Shell>
        {search && <Finder onClose={() => searchTo(false)} />}
        {panel === 'login' ? <Modal title="登录智慧课堂" close={() => panelTo('')}>
          <Login success={authenticated} />
        </Modal> : panel && <Panel type={panel} close={() => panelTo('')} />}
        <div aria-live="polite" className="live">
          <AnimatePresence>
            {!!toast && (
              <motion.div
                className="toast"
                key={toast}
                initial={{ y: 12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <CheckCircle2 />
                {toast}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </ctx.Provider>
    </MotionConfig>
  )
}
function Modal({ title, close, children, cls = '' }) {
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            const input = e.currentTarget.querySelector('input')
            if (input) {
              e.preventDefault()
              input.focus()
            }
          }}
          className={'dialog ' + cls}
        >
          <div className="modalhead">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon" aria-label="关闭">
              <X />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
function Finder({ onClose }) {
  const [q, setQ] = useState(''),
    [sel, setSel] = useState(0),
    { watch } = useApp()
  const results = searchCourses(courses, q).map((c) => {
    const i = q.trim()
      ? c.lessons.findIndex((l) =>
          [l.title, ...l.points].join('').toLowerCase().includes(q.trim().toLowerCase()),
        )
      : -1
    return { c, i }
  })
  function pick(j) {
    if (results[j]) {
      const { c, i } = results[j]
      watch(c, i < 0 ? undefined : i)
    }
  }
  function key(e) {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) pick(sel)
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && results.length) {
      e.preventDefault()
      const n = (sel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
      setSel(n)
      document.getElementById('result' + n)?.scrollIntoView({ block: 'nearest' })
    }
  }
  return (
    <Modal title="搜索课程" close={onClose} cls="finder">
      <div className="query">
        <Search />
        <input
          placeholder="搜索课程、教师或知识点"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={key}
        />
        <kbd>esc</kbd>
      </div>
      <small>{q ? '找到 ' + results.length + ' 门课程' : '所有课程'}</small>
      <div className="scroll">
        {results.map(({ c, i }, j) => (
          <button
            key={c.tile}
            id={'result' + j}
            className={'rec ' + (j === sel ? 'hi' : '')}
            onMouseMove={() => setSel(j)}
            onClick={() => pick(j)}
          >
            <Art c={c} />
            <div>
              <b>{c.name}</b>
              <small>
                {i < 0 ? c.teacher + ' · ' + c.place : '第 ' + (i + 1) + ' 讲 · ' + c.lessons[i].title}
              </small>
            </div>
            <CornerDownLeft className="push" />
          </button>
        ))}
        {!results.length && <p className="none">换个词试试，例如「有机化学」或「陈思远」。</p>}
      </div>
    </Modal>
  )
}
function Panel({ type, close }) {
  const { state: s, watch } = useApp()
  const hist = Object.keys(s.logs).sort((a, b) => s.logs[b].when - s.logs[a].when)
  return (
    <Modal
      close={close}
      title={{ history: '播放历史', shortcuts: '播放快捷键', about: '关于智慧课堂' }[type]}
    >
      <div className="scroll">
        {type === 'history' ? (
          !hist.length ? <p className="none">还没有播放记录</p> : hist.map((k) => {
            const [t, i] = k.split('-').map(Number),
              c = courses[t]
            return (
              <button key={k} className="rec" onClick={() => watch(c, i)}>
                <Art c={c} />
                <div>
                  <b>{c.lessons[i].title}</b>
                  <small>
                    {c.name} · 第 {i + 1} 讲
                  </small>
                </div>
                <small className="push">
                  {s.logs[k].at === 1 ? '已看完' : time(durations[k] * s.logs[k].at)}
                </small>
              </button>
            )
          })
        ) : type === 'shortcuts' ? (
          [
            ['快捷搜索', '⌘ / Ctrl + K'],
            ['播放或暂停', 'Space'],
            ['后退或前进 5 秒', '← / →'],
            ['静音', 'M'],
            ['切换课件与教师画面', 'V'],
            ['全屏', 'F'],
            ['专注模式', 'T'],
          ].map(([l, k]) => (
            <div key={l} className="shortcut">
              {l}
              <kbd>{k}</kbd>
            </div>
          ))
        ) : (
          <div className="about">
            <p>
              北京化工大学智慧课堂 · {s.online ? '已同步学校课程' : '正在使用本机课程目录'}
            </p>
            <p>收藏、笔记和进度保存在这台电脑上。</p>
          </div>
        )}
      </div>
    </Modal>
  )
}

function Player({ c, i }) {
  const { state: s, watch, go, root, update, panelTo, notify } = useApp()
  const [focus, setFocus] = useState(false),
    [tab, setTab] = useState('课程目录'),
    [draft, write] = useState(''),
    [stamp, setStamp] = useState(null),
    [editing, edit] = useState(null)
  const lesson = c.lessons[i],
    id = getID(c, i),
    box = useRef(),
    pr = progress(c, s),
    notes = s.notes.filter((n) => n.tile === c.tile),
    draftKey = 'smartclass-draft-' + lesson.raw.NewID
  function timestamp() {
    if (stamp == null) setStamp(root.current?.currentTime || 0)
  }
  useEffect(() => {
    edit(null)
    setStamp(null)
    try {
      write(sessionStorage.getItem(draftKey) || '')
    } catch {
      write('')
    }
  }, [id])
  const writing = useRef(false)
  const [guide, guideTo] = useState(null)
  useEffect(() => {
    let stopped = false
    guideTo(null)
    api.getSummary(lesson.raw.NewID).then((saved) => {
      if (!stopped && saved?.overview) guideTo({ summary: saved.overview, points: (saved.sections || []).map(x=>x.title).filter(Boolean) })
    }).catch(() => {})
    return () => { stopped = true }
  }, [lesson])
  async function save() {
    if (!draft.trim() || writing.current) return
    const item = {
      tile: c.tile,
      i,
      text: draft.trim(),
      id: editing || Date.now(),
      at: stamp ?? root.current.currentTime,
    }
    writing.current = true
    try {
      const patch = { body: item.text, positionMs: Math.round(item.at * 1000), draft: false }
      const saved = editing ? await api.updateNote(editing, patch) : await api.createNote({ ...patch, newId: lesson.raw.NewID })
      item.id = saved.id
      update((old) => ({ notes: [item, ...old.notes.filter((n) => n.id !== item.id)] }))
    } catch {
      notify('保存失败，已保留草稿')
      return
    } finally { writing.current = false }
    cancel()
    notify(editing ? '笔记已更新' : '笔记已保存')
  }
  function cancel() {
    write('')
    edit(null)
    setStamp(null)
    try {
      sessionStorage.removeItem(draftKey)
    } catch {}
  }
  function changeDraft(e) {
    write(e.target.value)
    timestamp()
    try {
      sessionStorage.setItem(draftKey, e.target.value)
    } catch {}
  }
  function startNote(n) {
    setFocus(false)
    setTab('课堂笔记')
    if (n) {
      write(n.text)
      setStamp(n.at)
      edit(n.id)
    } else timestamp()
    requestAnimationFrame(() => box.current?.focus())
  }
  return (
    <div className={'wrap classroom ' + (focus ? 'wide' : '')}>
      <div className="crumb">
        <button onClick={() => go('library')}>
          <ArrowLeft />
          我的课程
        </button>
        <ChevronRight />
        {c.name}
        <ChevronRight />
        <strong>第 {i + 1} 讲</strong>
        <button
          className="quiet push"
          aria-label={focus ? '展开目录' : '专注模式'}
          onClick={() => setFocus(!focus)}
          title={focus ? '展开目录 T' : '专注模式 T'}
        >
          {focus ? <PanelRightOpen /> : <PanelRightClose />}
          <span>{focus ? '展开目录' : '专注模式'}</span>
        </button>
        <button aria-label="快捷键" className="icon" title="快捷键" onClick={() => panelTo('shortcuts')}>
          <Keyboard />
        </button>
      </div>
      <div className="under">
        <div>
          <h1>
            {lesson.title}
            <Spark />
          </h1>
          <div className="details">
            <span>
              <GraduationCap />
              {c.teacher}
            </span>
            <span>
              <CalendarDays />
              {lesson.date.replaceAll('-', '.')}
            </span>
            <span>
              <MapPin />
              {lesson.place}
            </span>
          </div>
        </div>
        <div className="underBtns">
          <Star c={c} text />
          <button className="noteButton" onClick={() => startNote()}>
            <PenLine />
            记笔记
          </button>
        </div>
      </div>
      <div className="study">
        <div className="left">
          <Screen key={id} c={c} i={i} toggle={() => setFocus((x) => !x)} />
          <div className="intro">
            <h3>本讲导读</h3>
            <p>{guide?.summary || lesson.summary}</p>
            <ul>
              {(guide?.points || lesson.points).map((p, k) => (
                <li key={k}>{p}</li>
              ))}
            </ul>
          </div>
        </div>
        {!focus && (
          <aside>
            <div className="asideTabs">
              {['课程目录', '课堂笔记'].map((v) => (
                <button aria-pressed={tab === v} key={v} onClick={() => setTab(v)}>
                  {v === '课程目录' ? <ListVideo /> : <NotebookPen />}
                  {v}
                  {v === '课堂笔记' && notes.length > 0 && <small>{notes.length}</small>}
                  {tab === v && <Stroke />}
                </button>
              ))}
            </div>
            {tab === '课程目录' ? (
              <>
                <section className="summary">
                  <h3>
                    <Art c={c} />
                    {c.name}
                  </h3>
                  <p>
                    已完成 {pr.done} / {c.lessons.length} 讲<span>{pr.percent}%</span>
                  </p>
                  <div className="track">
                    <i style={{ width: pr.percent + '%' }} />
                  </div>
                </section>
                <div className="chapters">
                  {c.lessons.map((l, j) => {
                    const k = getID(c, j),
                      a = s.logs[k]?.at || 0
                    return (
                      <button
                        className={'chapter ' + (j === i ? 'current' : '')}
                        aria-current={j === i ? 'true' : undefined}
                        key={k}
                        onClick={() => watch(c, j, null, true)}
                      >
                        <span className="chNo">{j === i ? <AudioLines /> : pad(j + 1)}</span>
                        <span>
                          {l.title}
                          <small>
                            {time(durations[k])}
                            {a > 0 && a < 1 ? '　·　已看 ' + Math.floor(100 * a) + '%' : ''}
                          </small>
                        </span>
                        {(a >= 1 || s.logs[k]?.finished) && <CheckCircle2 className="push" />}
                      </button>
                    )
                  })}
                </div>
                <div className="automatic">
                  自动播放下一讲
                  <button
                    role="switch"
                    aria-label="自动播放下一讲"
                    aria-checked={s.auto}
                    onClick={() => update({ auto: !s.auto })}
                  >
                    <i />
                  </button>
                </div>
              </>
            ) : (
              <div className="write">
                <div className="box">
                  <textarea
                    ref={box}
                    value={draft}
                    placeholder="记录这一刻的想法…"
                    aria-label="笔记内容"
                    onFocus={timestamp}
                    onChange={changeDraft}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') save()
                    }}
                  />
                  <div>
                    <button
                      title="用当前播放时间更新笔记时间点"
                      onClick={() => setStamp(root.current.currentTime)}
                    >
                      <Clock3 />
                      {stamp === null ? '关联时间点' : time(stamp)}
                    </button>
                    {editing && <button onClick={cancel}>取消</button>}
                    <button disabled={!draft.trim()} className="primary" onClick={save}>
                      {editing ? '更新' : '保存'}
                    </button>
                  </div>
                </div>
                {notes.length === 0 ? (
                  <div className="none">保存后，点击时间就能回到对应画面。</div>
                ) : (
                  notes.map((n) => (
                    <Note key={n.id} n={n} onEdit={n.i === i ? () => startNote(n) : null} />
                  ))
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
function Range({ min = 0, max, value, label, onChange, cls }) {
  return (
    <Slider.Root
      className={'slider ' + cls}
      min={min}
      max={max}
      step={0.01}
      value={[Math.min(max, value)]}
      onValueChange={(v) => onChange(v[0])}
    >
      <Slider.Track>
        <Slider.Range />
      </Slider.Track>
      <Slider.Thumb
        aria-label={label}
        aria-valuetext={cls === 'volume' ? Math.round(value * 100) + '%' : time(value)}
      />
    </Slider.Root>
  )
}
function Screen({ c, i, toggle }) {
  const { state: s, update, root: r, watch, intent, notify, panelTo } = useApp(),
    k = getID(c, i),
    [d, setDuration] = useState(durations[k]),
    length = useRef(d),
    video = useRef(),
    raw = c.lessons[i].raw,
    latest = useRef(s)
  latest.current = s
  const prev = s.logs[k]?.at || 0,
    initial = useRef(
      (intent.current.to === '/watch/' + c.tile + '/' + i ? intent.current.start : null) ??
        (prev === 1 ? 0 : d * prev),
    )
  const [sec, seekTo] = useState(initial.current),
    [running, run] = useState(false),
    [full, setFull] = useState(false),
    [show, setShow] = useState(true)
  const bg = useRef(),
    hide = useRef(),
    last = useRef(0),
    touched = useRef(false)
  const next = i + 1 < c.lessons.length,
    ended = sec >= d - 0.08
  const togglePlay = () => {
    const v = r.current
    if (v.paused) {
      if (v.ended || v.currentTime >= d - 0.08) v.currentTime = 0
      v.play().catch(() => notify('请再按一次播放'))
    } else v.pause()
  }
  function save(t, force = false) {
    if (!touched.current || !Number.isFinite(t) || (!force && Date.now() - last.current < 2500)) return
    last.current = Date.now()
    const duration = length.current
    if (!duration) return
    const at = t >= duration - 0.08 ? 1 : Math.max(0, t / duration)
    api.updatePlayback({
      newId: raw.NewID, position: t, duration,
      playbackRate: latest.current.speed, completed: at === 1,
    }).catch(() => notify('播放进度保存失败'))
    update((s) => ({
      logs: {
        ...s.logs,
        [k]: {
          at,
          when: Date.now(),
          finished: !!(s.logs[k]?.finished || s.logs[k]?.at >= 1 || at >= 1),
        },
      },
    }))
  }
  function seek(t) {
    const n = Math.max(0, Math.min(t, d))
    touched.current = true
    r.current.currentTime = n
    seekTo(n)
    save(n, true)
    wake()
  }
  function wake() {
    clearTimeout(hide.current)
    setShow(true)
    hide.current = setTimeout(() => setShow(false), 2800)
  }
  function volume(n) {
    update({ volume: n })
    wake()
  }
  function mute() {
    volume(s.volume ? 0 : 0.75)
  }
  // 部分内嵌浏览器提供全屏接口，但会拒绝请求。此时在窗口内展开播放器。
  async function expand() {
    if (full === 'window') return setFull(false)
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => notify('按 Esc 退出全屏'))
      return
    }
    try {
      if (bg.current.requestFullscreen) await bg.current.requestFullscreen()
      else if (video.current.webkitEnterFullscreen) video.current.webkitEnterFullscreen()
      else setFull('window')
    } catch {
      setFull('window')
    }
  }
  useEffect(() => {
    if (full !== 'window') return
    const siblings = []
    for (
      let node = bg.current;
      node && node !== document.getElementById('app');
      node = node.parentElement
    ) {
      for (const el of node.parentElement.children) {
        if (el !== node && !el.inert && !el.hasAttribute('aria-live')) {
          el.inert = true
          siblings.push(el)
        }
      }
    }
    return () => {
      for (const el of siblings) el.inert = false
    }
  }, [full])
  useEffect(() => {
    const auto = intent.current.auto && intent.current.to === '/watch/' + c.tile + '/' + i
    intent.current = {}
    const playback = connectVideo(video.current, raw, {
      start: initial.current, auto,
      settings: () => latest.current,
      duration(seconds) {
        length.current = durations[k] = seconds
        setDuration(seconds)
      },
      progress(t, force) { seekTo(t); save(t, force) },
      finished(t) {
        seekTo(t)
        save(t, true)
        if (latest.current.auto && next) watch(c, i + 1, 0, true)
      },
      message: notify,
      failed(error) {
        run(false)
        if (needLogin(error) || !latest.current.account) panelTo('login')
        else notify(error.message.includes('::') ? '无法加载本讲，请检查网络或重新登录' : error.message)
      },
    })
    r.current = playback
    const check = () => setFull(Boolean(document.fullscreenElement)),
      flush = () => save(playback.currentTime, true)
    document.addEventListener('fullscreenchange', check)
    window.addEventListener('pagehide', flush)
    return () => {
      clearTimeout(hide.current)
      document.removeEventListener('fullscreenchange', check)
      window.removeEventListener('pagehide', flush)
      flush()
      playback.close()
      if (r.current === playback) r.current = null
    }
  }, [])
  useEffect(() => {
    video.current.volume = s.volume
    video.current.playbackRate = s.speed
  }, [s.volume, s.speed])
  useEffect(() => {
    function key(e) {
      if (
        e.code === 'Escape' &&
        full === 'window' &&
        !document.querySelector('[role=dialog],[role=menu]') &&
        !e.defaultPrevented
      ) {
        e.preventDefault()
        setFull(false)
        return
      }
      if (
        (e.code === 'Space' &&
          e.target.matches('button:focus-visible') &&
          !e.target.closest('.controls,.screen')) ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.defaultPrevented ||
        e.target.closest('textarea,input,[role=slider],[role=menu],[role=dialog]') ||
        document.querySelector('[role=dialog],[role=menu]')
      )
        return
      const f = {
        Space: togglePlay,
        ArrowRight: () => seek(r.current.currentTime + 5),
        ArrowLeft: () => seek(r.current.currentTime - 5),
        KeyF: expand,
        KeyM: mute,
        KeyV: () => r.current.changeView(),
        KeyT: toggle,
      }[e.code]
      if (f) {
        e.preventDefault()
        wake()
        f()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  const ctrl = (label, fn, icon, cls = '') => (
    <button className={cls} aria-label={label} title={label} onClick={fn}>
      {icon}
    </button>
  )
  return (
    <div
      className={
        'screen ' + (full === 'window' ? 'fillWindow ' : '') + (running && !show ? 'clean' : '')
      }
      ref={bg}
      onMouseMove={wake}
      onTouchStart={wake}
      onFocus={wake}
      onMouseLeave={() => {
        if (running) setShow(false)
      }}
    >
      <video
        className={touched.current ? undefined : 'cover'}
        ref={video}
        playsInline
        preload="auto"
        aria-label={c.name + ' · ' + c.lessons[i].title}
        onClick={togglePlay}
        onPlay={() => {
          touched.current = true
          run(true)
          wake()
        }}
        onPause={() => run(false)}
      />
      {!running && (
        <button className="bigplay" aria-label={ended ? '重播' : '开始播放'} onClick={togglePlay}>
          {ended ? <RotateCcw /> : <Play fill="currentColor" />}
        </button>
      )}
      <div className="controls">
        <Range cls="timeline" label="播放进度" value={sec} max={d} onChange={seek} />
        <div className="controlrow">
          {ctrl(
            running ? '暂停' : '播放',
            togglePlay,
            running ? <Pause fill="currentColor" /> : <Play fill="currentColor" />,
          )}
          {ctrl('后退 5 秒', () => seek(sec - 5), <RotateCcw />, 'jump')}
          {ctrl('前进 5 秒', () => seek(sec + 5), <RotateCw />, 'jump')}
          {next && ctrl('下一讲', () => watch(c, i + 1, null, true), <SkipForward />)}
          <small>
            {time(sec)} <span>/</span> {time(d)}
          </small>
          <div className="push" />
          {ctrl(s.volume ? '静音' : '取消静音', mute, s.volume ? <Volume2 /> : <VolumeX />)}
          <Range cls="volume" label="音量" max={1} value={s.volume} onChange={volume} />
          <Pop label="播放速度" kind="speed" side="top" trigger={s.speed + '×'}>
            {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((v) => (
              <Choice key={v} active={v === s.speed} action={() => update({ speed: v })}>
                {v}×
              </Choice>
            ))}
          </Pop>
          {ctrl(full ? '退出全屏' : '全屏', expand, full ? <Minimize /> : <Maximize />)}
        </div>
      </div>
    </div>
  )
}
function Note({ n, onEdit }) {
  const { watch, remove } = useApp(),
    c = courses[n.tile],
    [confirm, ask] = useState(false)
  return (
    <div className="note">
      <div>
        <button className="stamp" onClick={() => watch(c, n.i, n.at, true)}>
          <Play fill="currentColor" />
          {time(n.at)}
        </button>
        <small>第 {n.i + 1} 讲</small>
        <div className="push" />
        {onEdit && (
          <button aria-label="编辑笔记" onClick={onEdit}>
            <PenLine />
          </button>
        )}
        {confirm ? (
          <>
            <button onClick={() => ask(false)}>取消</button>
            <button className="red" onClick={() => remove(n)}>
              删除
            </button>
          </>
        ) : (
          <button aria-label="删除笔记" onClick={() => ask(true)}>
            <Trash2 />
          </button>
        )}
      </div>
      <p>{n.text}</p>
    </div>
  )
}
function NotesPage() {
  const { state: s, watch } = useApp(),
    [q, query] = useState('')
  const filtered = s.notes.filter((n) =>
    (courses[n.tile].name + n.text + courses[n.tile].lessons[n.i].title)
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  )
  function download() {
    const md = filtered
      .map(
        (n) =>
          '## ' +
          courses[n.tile].name +
          ' · ' +
          courses[n.tile].lessons[n.i].title +
          ' (' +
          time(n.at) +
          ')\n\n' +
          n.text,
      )
      .join('\n\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
    a.download = '智慧课堂笔记.md'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <div className="wrap notebook">
      <div className="toolbar">
        <h2>
          课堂笔记
          <Spark />
        </h2>
        {s.notes.length > 0 && (
          <div className="tools">
            <label className="query">
              <Search />
              <input value={q} onChange={(e) => query(e.target.value)} placeholder="搜索笔记" />
            </label>
            <button className="quiet" onClick={download} disabled={!filtered.length}>
              <Download />
              导出
            </button>
          </div>
        )}
      </div>
      {!filtered.length ? (
        <Empty
          title={q ? '未找到相关笔记' : '在播放页记下第一条笔记'}
          action={q ? () => query('') : undefined}
        />
      ) : (
        filtered.map((n) => {
          const c = courses[n.tile]
          return (
            <article key={n.id} className="entry">
              <button onClick={() => watch(c, n.i, n.at)}>
                <Art c={c} />
                <div>
                  <h3>{c.name}</h3>
                  <small>{c.lessons[n.i].title}</small>
                </div>
              </button>
              <Note n={n} />
            </article>
          )
        })
      )}
    </div>
  )
}
const root = createRoot(document.getElementById('app'))
let version = 0
async function start() {
  const { user, startupError } = await api.bootstrap()
  if (startupError) throw new Error(startupError)
  let account = userName(user)
  let touched = false
  const touch = () => { touched = true }
  function draw(snapshot, online) {
    const initial = adapt(snapshot)
    root.render(<App key={++version} initial={initial} account={account} online={online} refresh={refresh} />)
  }
  async function refresh(background = false) {
    await api.listCourses({ requireOnline: true })
    const snapshot = await api.getCourseLibrary()
    if (background && touched) return
    if (!background) {
      account = userName((await api.bootstrap()).user)
      history.replaceState(null, '', '#/library')
    }
    draw(snapshot, true)
  }
  const cached = await api.getCourseLibrary()
  draw(cached, false)
  if (!account) return
  // 用户已开始操作时不重排正在看的课程或销毁正在编辑的笔记。
  window.addEventListener('pointerdown', touch, true)
  window.addEventListener('keydown', touch, true)
  try { await refresh(true) }
  catch (error) {
    if (needLogin(error) && !touched) {
      account = ''
      draw(cached, false)
    }
  } finally {
    window.removeEventListener('pointerdown', touch, true)
    window.removeEventListener('keydown', touch, true)
  }
}
start().catch(() => root.render(<div className="empty"><p>无法打开课程库</p><button className="quiet" onClick={() => location.reload()}>重新加载</button></div>))
