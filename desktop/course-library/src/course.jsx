import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { motion, AnimatePresence, MotionConfig } from 'motion/react'
import * as Slider from '@radix-ui/react-slider'
import {
  Clock3,
  Play,
  Search,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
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
  SkipBack,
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
  Camera,
  Sparkles,
  HardDrive,
  FolderOpen,
  RefreshCw,
  AlertCircle,
  Loader2,
  Layers,
  Plus,
  Repeat,
  PictureInPicture2,
  StarIcon,
} from './icons.jsx'
import {
  api,
  apiErrorText,
  courses,
  findLectureLocation,
  durations,
  preferences,
  savePreferences,
  adapt,
  userName,
  needLogin,
  isMac,
  revealFolderLabel,
  openFolderLabel,
} from './library.js'
import { Login } from './login.jsx'
import { Timetable, weekOf } from './timetable.jsx'
import { Vault, Finder, Synthesize } from './vault.jsx'
import { connectVideo, prefetchNext } from './playback.js'
import { Shell, Library } from './studio.jsx'
import { WebVpnModal, SettingsModal } from './modals.jsx'
import { StudyWorkbench } from './workbench.jsx'
import { Art, Spark, Stroke } from './drawings.jsx'
import {
  ctx,
  useApp,
  progress,
  getID,
  pad,
  time,
  formatDuration,
  formatBytes,
  formatShortTime,
  FALLBACK_EXECUTION_REASONS,
  Pop,
  Choice,
  Star,
  Empty,
  Modal,
} from './common.jsx'

const defaults = { theme: 'light', layout: 'list', speed: 1, auto: false, volume: 0.75 }
const systemTheme = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
const pages = [
  ['library', '我的课程'],
  ['favorites', '我的收藏'],
  ['timetable', '课程表'],
  ['vault', '知识库'],
  ['notes', '课堂笔记'],
  ['tasks', '任务与缓存'],
]
const route = () => location.hash.slice(2).split('/')

const STEP_LABELS = {
  cache: '离线缓存',
  download: '导出 MP4',
  transcribe: '语音转写',
  summarize: 'AI 总结',
  export: '导出笔记',
}

const JOB_STATUS_LABELS = {
  queued: '排队中',
  running: '运行中',
  paused: '已暂停',
  completed: '已完成',
  failed: '有失败',
  partial: '部分完成',
  cancelled: '已取消',
  retry_wait: '等待重试',
  blocked_auth: '需重新登录',
}

const TASK_STATE_LABELS = {
  queued: '排队中',
  preparing: '准备中',
  downloading: '进行中',
  merging: '合并中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
  error: '失败',
  cancelled: '已取消',
}

const CAMPUS_JOB_LABELS = {
  queued: '排队中',
  running: '处理中',
  complete: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
}

const CAMPUS_STAGE_LABELS = {
  'waiting-session': '等待校园端重新扫码',
  'waiting-network': '校园端网络重试中',
  reconnecting: '正在重连校园主机',
  syncing: '正在同步成果到本机',
  'import-error': '本机保存失败，可重试同步',
  cancelling: '正在取消',
  frames: '抽取关键画面',
  audio: '提取音频',
  transcribe: '语音转写中',
  vision: '画面理解中',
  summarize: '生成摘要中',
  synthesize: '综合知识库中',
  knowledge: '知识库整理中',
  loading: '准备资料中',
  complete: '成果已保存到本机',
}

const PI_TOOL_LABELS = {
  list_bundle_lectures: '列出课程与证据',
  read_transcript_outline: '浏览转写大纲',
  read_transcript_slice: '阅读逐字稿',
  search_bundle_transcripts: '检索课堂关键词',
  list_visual_evidence: '查看课件与板书',
  inspect_visual_frame: '识别关键画面',
  read_student_notes: '读取个人笔记',
  capture_video_frame: '动态截取板书/课件',
  write_knowledge_section: '撰写知识章节',
  finalize_knowledge_doc: '整理最终讲义',
}

const PI_PHASE_LABELS = {
  loading: '加载课程证据',
  visual_sampled: '采样关键画面',
  mode_fallback: '切换兼容模式',
  truncation_retry: '输出截断重试',
  empty_retry: '空响应重试',
  plain_text_retry: '引导工具调用',
  checkpoint: '已保存断点',
  complete: '正在存档…',
  error: '整理本地摘录…',
  cancelling: '正在取消…',
}

function formatKnowledgeProgress(payload = {}) {
  const { phase, turn, maxTurns, name, detail } = payload
  const turnText = turn ? `第 ${turn}/${maxTurns || 32} 轮` : ''
  let phaseText = ''
  if (phase === 'tool_call') phaseText = PI_TOOL_LABELS[name] || name || '调用工具'
  else phaseText = PI_PHASE_LABELS[phase] || (detail ? String(detail) : '')
  return [turnText, phaseText].filter(Boolean).join(' · ') || '读取证据中…'
}

function formatRetryWait(nextRetryAt) {
  if (!nextRetryAt) return ''
  const ts = typeof nextRetryAt === 'number' ? nextRetryAt : Date.parse(nextRetryAt)
  if (!Number.isFinite(ts)) return ''
  const diffSec = Math.ceil((ts - Date.now()) / 1000)
  if (diffSec > 0 && diffSec <= 3600) {
    return diffSec >= 60 ? `约 ${Math.ceil(diffSec / 60)} 分钟后重试` : `约 ${diffSec}s 后重试`
  }
  const formatted = formatShortTime(ts)
  return formatted ? `${formatted} 重试` : ''
}

function isTaskActive(state) {
  return ['queued', 'preparing', 'downloading', 'merging', 'running', 'retry_wait'].includes(state)
}

function App({ initial, snapshot, account, online, refresh, initialTheme, explicitTheme = null, secureStorageAvailable = true }) {
  const [state, set] = useState(() => ({
      ...defaults,
      ...preferences(),
      theme: initialTheme || systemTheme(),
      ...initial.state,
      account,
      online,
    })),
    [hideSecureWarn, setHideSecureWarn] = useState(false),
    [secureStorageUpdate, setSecureStorageUpdate] = useState(null),
    [jobs, setJobs] = useState({}),
    [knowledgeErrors, setKnowledgeErrors] = useState({}),
    [knowledgeVersion, bumpKnowledge] = useState(0),
    [terms, setTerms] = useState([]),
    [path, pathTo] = useState(route),
    [search, searchTo] = useState(false),
    [toast, flash] = useState(''),
    [panel, panelTo] = useState(!account && !courses.length ? 'login' : ''),
    [mode, view] = useState('全部'),
    [sort, order] = useState('最近学习'),
    [downloads, setDownloads] = useState([]),
    [cacheTasks, setCacheTasks] = useState([]),
    [pipelineJobs, setPipelineJobs] = useState([]),
    [campusJobs, setCampusJobs] = useState([]),
    [relayState, setRelayState] = useState(null),
    [aiExecution, setAiExecution] = useState('local'),
    [asrDownloading, setAsrDownloading] = useState({ sensevoice: false, tinyasr: false }),
    [storage, setStorage] = useState(initial.state.storage || null),
    [summaryMap, setSummaryMap] = useState(() => Object.create(null)),
    [summaryLectureIds, setSummaryLectureIds] = useState(() => new Set((initial.snapshot?.summaryLectureIds || []).map(String))),
    [transcriptLectureIds, setTranscriptLectureIds] = useState(() => new Set((initial.snapshot?.transcriptLectureIds || []).map(String))),
    [webvpn, setWebvpn] = useState(null),
    [settingsTab, setSettingsTab] = useState('general'),
    [settingsReturn, setSettingsReturn] = useState(''),
    [lectureFavs, setLectureFavs] = useState([]),
    [tagFilter, setTagFilter] = useState(''),
    [tagVersion, setTagVersion] = useState(0)

  const timer = useRef(),
    intent = useRef({}),
    root = useRef(null),
    themeOverride = useRef(Boolean(explicitTheme))

  const page = path[0] || 'library',
    c = courses[+path[1]],
    idx = +path[2]
  const playing = page === 'watch' && Boolean(c?.lessons?.[idx])

  const previousSnapshot = useRef(initial.snapshot)
  useEffect(() => {
    // 播放期间保留当前目录编号，离开播放器后再应用最新快照。
    if (previousSnapshot.current === snapshot || playing) return
    previousSnapshot.current = snapshot
    const next = adapt(snapshot)
    set(old => ({ ...old, ...next }))
    setStorage(next.storage)
    if (Array.isArray(snapshot?.summaryLectureIds)) {
      setSummaryLectureIds((old) => new Set([...old, ...snapshot.summaryLectureIds.map(String)]))
    }
    if (Array.isArray(snapshot?.transcriptLectureIds)) {
      setTranscriptLectureIds((old) => new Set([...old, ...snapshot.transcriptLectureIds.map(String)]))
    }
  }, [snapshot, playing])
  useEffect(() => { set(old => ({ ...old, online, account })) }, [online, account])
  useEffect(() => api?.onSecureStorageUpdate?.(({ available }) => setSecureStorageUpdate(available)), [])

  useEffect(() => {
    if (!online || !api?.listSemesters) return
    let active = true
    api.listSemesters().then(items => {
      if (active && !items[0]?.inferred) setTerms(items)
    }).catch(() => {})
    return () => { active = false }
  }, [online])

  const globalSummaryBusy = useMemo(() => {
    for (const [activeId, entry] of Object.entries(summaryMap)) {
      if (entry && !['done', 'error', 'cancelled'].includes(entry.status)) {
        const loc = findLectureLocation(activeId)
        const activeTitle = entry.title || (loc ? `${loc.c.name} · ${loc.lesson.title}` : '')
        return { activeId, activeTitle, execution: entry.execution || 'local' }
      }
    }
    return null
  }, [summaryMap])

  const activeTasks = useMemo(() => {
    const dl = downloads.filter((t) => isTaskActive(t?.state)).length
    const ca = cacheTasks.filter((t) => isTaskActive(t?.state)).length
    const pl = pipelineJobs.filter((j) => ['queued', 'running'].includes(j?.status)).length
    const cj = campusJobs.filter((j) => ['queued', 'running'].includes(j?.state)).length
    const sumActive = Object.values(summaryMap).filter(
      (entry) => entry && !['done', 'error', 'cancelled'].includes(entry.status) && !entry.remoteJobId,
    ).length
    const piActive = Object.keys(jobs).length
    const asrActive = (asrDownloading.sensevoice ? 1 : 0) + (asrDownloading.tinyasr ? 1 : 0)
    return dl + ca + pl + cj + sumActive + piActive + asrActive
  }, [downloads, cacheTasks, pipelineJobs, campusJobs, summaryMap, jobs, asrDownloading])

  const update = useCallback(
    (change) => set((old) => ({ ...old, ...(typeof change === 'function' ? change(old) : change) })),
    [],
  )
  const setTheme = useCallback((nextTheme) => {
    if (nextTheme !== 'light' && nextTheme !== 'dark') return Promise.resolve(null)
    themeOverride.current = true
    set((old) => ({ ...old, theme: nextTheme }))
    return api?.updateSettings?.({ uiTheme: nextTheme }).catch?.(() => null) || Promise.resolve(null)
  }, [])
  const notify = useCallback((msg) => {
    flash(String(msg || ''))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => flash(''), 2400)
  }, [])

  const refreshStorage = useCallback(async () => {
    if (!api?.getStorageSummary) return
    try {
      const next = await api.getStorageSummary()
      if (next) setStorage(next)
    } catch {
      // ignore transient storage query errors
    }
  }, [])

  const refreshPipeline = useCallback(async () => {
    if (!api?.listPipelineJobs) return
    try {
      const next = await api.listPipelineJobs()
      if (Array.isArray(next)) setPipelineJobs(next)
    } catch {
      // ignore
    }
  }, [])

  const refreshDownloads = useCallback(async () => {
    if (!api?.listDownloads) return
    try {
      const next = await api.listDownloads()
      if (Array.isArray(next)) setDownloads(next)
    } catch {
      // ignore
    }
  }, [])

  const refreshWebVpn = useCallback(async () => {
    if (!api?.webvpnStatus) return
    try {
      const next = await api.webvpnStatus()
      if (next) setWebvpn(next)
    } catch {
      // ignore
    }
  }, [])

  const refreshLectureFavs = useCallback(async () => {
    if (!api?.listFavorites) return
    try {
      const next = await api.listFavorites()
      if (Array.isArray(next)) setLectureFavs(next)
    } catch {
      // ignore
    }
  }, [])

  const applyCampusJobs = useCallback((list) => {
    if (!Array.isArray(list)) return
    setCampusJobs(list)
    setSummaryMap((old) => {
      let changed = false
      const next = { ...old }
      for (const job of list) {
        if (!job || (job.kind !== 'summarize' && job.kind !== 'transcribe')) continue
        const ids = Array.isArray(job.lectureIds) ? job.lectureIds.map(String) : []
        const isRunning = ['queued', 'running'].includes(job.state)
        for (const lecId of ids) {
          const prev = next[lecId]
          if (isRunning) {
            if (prev && prev.execution === 'local' && !['done', 'error', 'cancelled'].includes(prev.status)) continue
            const stageMsg = CAMPUS_STAGE_LABELS[job.stage] || CAMPUS_JOB_LABELS[job.state] || '校园主机处理中…'
            next[lecId] = {
              ...(prev?.remoteJobId === job.id ? prev : {}),
              newId: lecId,
              status: 'running',
              execution: 'campus',
              kind: job.kind,
              phase: job.stage || job.state || 'loading',
              progress: Number(job.progress) || 0,
              message: stageMsg,
              startedAt: prev?.remoteJobId === job.id && prev.startedAt
                ? prev.startedAt
                : (job.createdAt ? Date.parse(job.createdAt) || Date.now() : Date.now()),
              remoteJobId: job.id,
            }
            changed = true
          } else if (prev?.remoteJobId === job.id && !['done', 'error', 'cancelled'].includes(prev.status)) {
            if (job.state === 'complete') {
              next[lecId] = { ...prev, status: 'done', progress: 1, phase: 'complete', message: '成果已保存到本机' }
              if (job.kind !== 'transcribe') {
                setSummaryLectureIds((sOld) => (sOld.has(lecId) ? sOld : new Set([...sOld, lecId])))
              }
              setTranscriptLectureIds((tOld) => (tOld.has(lecId) ? tOld : new Set([...tOld, lecId])))
            } else if (job.state === 'cancelled') {
              next[lecId] = { ...prev, status: 'cancelled', phase: 'cancelled', message: '已取消' }
            } else {
              const errText = job.error || CAMPUS_JOB_LABELS[job.state] || '校园主机任务失败'
              next[lecId] = { ...prev, status: 'error', error: errText, message: errText, phase: 'error', at: Date.now() }
            }
            changed = true
          }
        }
      }
      return changed ? next : old
    })
  }, [])

  const refreshCampusJobs = useCallback(async () => {
    if (!api?.listCampusAiJobs) return
    try {
      const next = await api.listCampusAiJobs()
      applyCampusJobs(next)
    } catch {
      // ignore
    }
  }, [applyCampusJobs])

  const clearKnowledgeError = useCallback((job) => {
    if (!job) return
    setKnowledgeErrors((old) => {
      if (!old[job]) return old
      const next = { ...old }
      delete next[job]
      return next
    })
  }, [])

  const markLectureGuide = useCallback((lecId, hasGuideFlag, hasTranscriptFlag) => {
    const id = String(lecId || '')
    if (!id) return
    if (hasGuideFlag) {
      setSummaryLectureIds((old) => (old.has(id) ? old : new Set([...old, id])))
    }
    if (hasTranscriptFlag) {
      setTranscriptLectureIds((old) => (old.has(id) ? old : new Set([...old, id])))
    }
  }, [])

  const setSummaryEntryState = useCallback((lecId, patch) => {
    const id = String(lecId || '')
    if (!id) return
    setSummaryMap((old) => ({
      ...old,
      [id]: { ...(old[id] || {}), newId: id, ...patch },
    }))
  }, [])

  const setSummaryEntryError = useCallback((lecId, errMsg) => {
    const id = String(lecId || '')
    if (!id) return
    const text = String(errMsg || '生成摘要失败')
    setSummaryMap((old) => ({
      ...old,
      [id]: {
        ...(old[id] || {}),
        newId: id,
        status: 'error',
        error: text,
        message: text,
        phase: 'error',
        at: Date.now(),
      },
    }))
  }, [])

  const openSettings = useCallback((tab = 'general', returnPanel = '') => {
    setSettingsTab(tab)
    setSettingsReturn(returnPanel)
    panelTo('settings')
  }, [])

  useEffect(() => {
    refreshDownloads()
    refreshPipeline()
    refreshStorage()
    refreshWebVpn()
    refreshLectureFavs()
    refreshCampusJobs()
    api?.campusRelayStatus?.().then((st) => st && setRelayState(st)).catch(() => {})
    api?.getSettings?.().then((st) => st?.aiExecution && setAiExecution(st.aiExecution)).catch(() => {})
    api?.getSenseVoiceModelStatus?.().then((st) => {
      if (st) setAsrDownloading((old) => ({ ...old, sensevoice: st.status === 'downloading' }))
    }).catch(() => {})
    api?.getTinyAsrModelStatus?.().then((st) => {
      if (st) setAsrDownloading((old) => ({ ...old, tinyasr: st.status === 'downloading' }))
    }).catch(() => {})
    api?.getAiRuntimeStatus?.().then((rt) => {
      if (!rt) return
      if (rt.summaryActiveId) {
        const activeId = String(rt.summaryActiveId)
        setSummaryMap((old) => {
          if (old[activeId] && !['done', 'error', 'cancelled'].includes(old[activeId].status)) return old
          return {
            ...old,
            [activeId]: {
              newId: activeId,
              title: rt.summaryActiveTitle || '',
              status: 'running',
              execution: 'local',
              phase: 'running',
              progress: 0,
              message: '正在免下载流式处理音视频…',
              startedAt: Date.now(),
            },
          }
        })
      }
      if (Array.isArray(rt.synthesisJobs) && rt.synthesisJobs.length) {
        setJobs((old) => {
          const next = { ...old }
          for (const item of rt.synthesisJobs) {
            const key = typeof item === 'string' ? item : item?.job
            if (key && !next[key]) next[key] = '整理中…'
          }
          return next
        })
      }
    }).catch(() => {})
    const unsubs = []
    if (api?.onDownloadsUpdate) {
      unsubs.push(api.onDownloadsUpdate((list) => {
        if (Array.isArray(list)) setDownloads(list)
      }))
    }
    if (api?.onCacheUpdate) {
      unsubs.push(api.onCacheUpdate((list) => {
        if (Array.isArray(list)) setCacheTasks(list)
      }))
    }
    if (api?.onCampusAiUpdate) {
      unsubs.push(api.onCampusAiUpdate(() => {
        refreshCampusJobs()
      }))
    }
    if (api?.onSenseVoiceModelUpdate) {
      unsubs.push(api.onSenseVoiceModelUpdate((p) => {
        setAsrDownloading((old) => ({ ...old, sensevoice: p?.status === 'downloading' }))
      }))
    }
    if (api?.onTinyAsrModelUpdate) {
      unsubs.push(api.onTinyAsrModelUpdate((p) => {
        setAsrDownloading((old) => ({ ...old, tinyasr: p?.status === 'downloading' }))
      }))
    }
    if (api?.onPipelineUpdate) {
      let pendingTimer = null
      unsubs.push(api.onPipelineUpdate(() => {
        clearTimeout(pendingTimer)
        pendingTimer = setTimeout(() => {
          refreshPipeline()
          refreshStorage()
        }, 120)
      }))
      unsubs.push(() => clearTimeout(pendingTimer))
    }
    if (api?.onMediaUpdate) {
      let mediaTimer = null
      unsubs.push(api.onMediaUpdate(() => {
        clearTimeout(mediaTimer)
        mediaTimer = setTimeout(refreshStorage, 250)
      }))
      unsubs.push(() => clearTimeout(mediaTimer))
    }
    if (api?.onKnowledgeUpdate) {
      unsubs.push(api.onKnowledgeUpdate((payload = {}) => {
        const { job, phase, engine, error, code, resumable, preservedExisting, detail } = payload
        if (!job) return
        const done = phase === 'saved' || phase === 'failed' || phase === 'cancelled'
        setJobs((old) => {
          const next = { ...old }
          if (done) delete next[job]
          else next[job] = formatKnowledgeProgress(payload)
          return next
        })
        if (!done) {
          setKnowledgeErrors((old) => {
            if (!old[job]) return old
            const next = { ...old }
            delete next[job]
            return next
          })
        }
        if (phase === 'saved') {
          setKnowledgeErrors((old) => {
            if (!old[job]) return old
            const next = { ...old }
            delete next[job]
            return next
          })
          bumpKnowledge((v) => v + 1)
          notify(engine === 'pi-agent' ? 'PI 总结已存入知识库' : '模型未完成总结，已保存本地摘录')
        } else if (phase === 'failed') {
          const message = apiErrorText(error || detail, '知识库整理失败')
          setKnowledgeErrors((old) => ({
            ...old,
            [job]: {
              message,
              code: code || '',
              resumable: Boolean(resumable),
              preservedExisting: Boolean(preservedExisting),
              detail: detail ? String(detail) : '',
            },
          }))
          notify(preservedExisting ? `整理失败（已保留原有完整讲义）：${message}` : `知识库整理失败：${message}`)
        } else if (phase === 'cancelled') {
          setKnowledgeErrors((old) => {
            if (!old[job]) return old
            const next = { ...old }
            delete next[job]
            return next
          })
          notify('已取消知识库整理')
        }
      }))
    }
    if (api?.onSummaryUpdate) {
      unsubs.push(api.onSummaryUpdate((payload) => {
        const id = String(payload?.newId || '')
        if (!id) return
        setSummaryMap((old) => {
          const prev = old[id]
          if (payload.status === 'error') {
            const errText = payload.error || payload.message || '生成摘要失败'
            return {
              ...old,
              [id]: {
                ...(prev || {}),
                ...payload,
                status: 'error',
                error: errText,
                message: payload.message || errText,
                phase: 'error',
                at: Date.now(),
              },
            }
          }
          const startedAt = payload.startedAt || (prev && !['done', 'error', 'cancelled'].includes(prev.status) ? prev.startedAt : Date.now())
          return {
            ...old,
            [id]: { ...payload, startedAt },
          }
        })
        if (payload.status === 'done') {
          setTranscriptLectureIds((old) => (old.has(id) ? old : new Set([...old, id])))
          if (payload.kind !== 'transcribe') {
            setSummaryLectureIds((old) => (old.has(id) ? old : new Set([...old, id])))
          }
        }
      }))
    }
    if (api?.onAuthRequired) {
      unsubs.push(api.onAuthRequired((msg) => {
        update({ account: null, online: false })
        if (msg) notify(msg)
        panelTo('login')
      }))
    }
    if (api?.onWebVpnRequired) {
      unsubs.push(api.onWebVpnRequired((msg) => {
        refreshWebVpn()
        if (msg) notify(msg)
        panelTo('webvpn')
      }))
    }
    if (api?.onOpenSettings) {
      unsubs.push(api.onOpenSettings(() => {
        searchTo(false)
        panelTo('settings')
      }))
    }
    return () => {
      for (const off of unsubs) {
        try { off?.() } catch { /* ignore */ }
      }
    }
  }, [refreshDownloads, refreshPipeline, refreshStorage, refreshWebVpn, refreshLectureFavs, refreshCampusJobs])

  useEffect(() => {
    try {
      savePreferences(state)
    } catch {
      notify('无法保存当前偏好')
    }
  }, [state.theme, state.layout, state.speed, state.courseSpeeds, state.auto, state.volume])

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme
  }, [state.theme])

  useEffect(() => {
    const mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : null
    if (!mq) return
    const onChange = (e) => {
      if (themeOverride.current) return
      set((old) => ({ ...old, theme: e.matches ? 'dark' : 'light' }))
    }
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else if (mq.addListener) mq.addListener(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else if (mq.removeListener) mq.removeListener(onChange)
    }
  }, [])

  useEffect(() => api?.onSessionValidated?.(({ expired, user }) => {
    if (expired) update({ account: null, online: false })
    else if (user) update({ account: userName(user) })
  }), [])
  useEffect(() => api?.onCampusRelayState?.((next) => {
    setRelayState((old) => ({ ...(old || {}), ...(next || {}) }))
    if (!next?.shared || !next?.connected) return
    update({ account: userName(next.user) || null, ...(!next.user ? { online: false } : {}) })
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
      root.current?.play?.()
      return
    }
    await sync()
  }
  useEffect(() => {
    document.title =
      (playing
        ? c.name + ' · ' + (c.lessons?.[idx]?.title || '')
        : pages.find((x) => x[0] === page)?.[1] || '我的课程') + ' — BUCT 智慧课堂'
  }, [page, c, idx, playing])
  useEffect(() => {
    history.scrollRestoration = 'manual'
    const change = () => {
      const next = route()
      pathTo(next)
      searchTo(false)
      panelTo('')
      requestAnimationFrame(() => window.scrollTo(0, history.state?.scrollY ?? 0))
    }
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        if (e.defaultPrevented || e.repeat || e.isComposing || e.target.isContentEditable ||
          e.target.closest?.('input,textarea,select,[role=dialog],[role=menu]') ||
          document.querySelector('[role=dialog],[role=menu]')) return
        e.preventDefault()
        panelTo('')
        searchTo((v) => !v)
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('popstate', change)
    window.addEventListener('hashchange', change)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('popstate', change)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  function navigate(hash, replace = false) {
    if (hash === location.hash) return
    if (replace) {
      history.replaceState({ ...history.state, scrollY: 0 }, '', hash)
    } else {
      history.replaceState({ ...history.state, scrollY: window.scrollY }, '')
      history.pushState({ buctBack: true, buctFrom: location.hash, scrollY: 0 }, '', hash)
    }
    pathTo(route())
    window.scrollTo(0, 0)
  }
  function go(to, { replace = false } = {}) {
    view('全部')
    searchTo(false)
    panelTo('')
    navigate('#/' + to, replace)
  }
  function back(fallback = 'library', { onlyFrom } = {}) {
    searchTo(false)
    panelTo('')
    if (history.state?.buctBack && (!onlyFrom || history.state.buctFrom === '#/' + onlyFrom)) history.back()
    else go(fallback, { replace: true })
  }
  function watch(course, i = progress(course, state).index, start = null, auto = false, options = null) {
    if (!course?.lessons?.length) return notify('该课程暂无可播放的课时')
    const safeIdx = Math.max(0, Math.min(course.lessons.length - 1, Number.isFinite(i) ? i : 0))
    const to = '/watch/' + course.tile + '/' + safeIdx
    const downloadTaskId = options?.downloadTaskId ? String(options.downloadTaskId) : null
    searchTo(false)
    panelTo('')
    if (location.hash === '#' + to) {
      if (downloadTaskId && root.current?.openDownload) {
        root.current.openDownload(downloadTaskId)
      }
      if (start !== null && root.current) root.current.currentTime = start
      if (auto) root.current?.play?.()?.catch?.(() => {})
      return
    }
    intent.current = { start, auto, to, downloadTaskId }
    navigate('#' + to, playing)
  }
  async function favorite(tile) {
    const target = courses[tile]
    if (!target) return
    try {
      const { favorite: saved } = await api.toggleGroupFavorite(target.id)
      update((s) => ({
        fav: saved ? [tile, ...s.fav.filter((x) => x !== tile)] : s.fav.filter((x) => x !== tile),
      }))
      notify(saved ? '已加入我的收藏' : '已取消收藏')
    } catch {
      notify('保存收藏失败，请重试')
    }
  }
  async function remove(note) {
    try {
      await api.deleteNote(note.id)
      update((s) => ({ notes: s.notes.filter((x) => x.id !== note.id) }))
      notify('笔记已删除')
    } catch {
      notify('删除笔记失败，请重试')
    }
  }
  async function editNoteBody(note, text) {
    const clean = String(text || '').trim()
    if (!clean) return false
    try {
      await api.updateNote(note.id, { body: clean, positionMs: Math.round((note.at || 0) * 1000), draft: false })
      update((s) => ({
        notes: s.notes.map((x) => (x.id === note.id ? { ...x, text: clean } : x)),
      }))
      notify('笔记已更新')
      return true
    } catch {
      notify('更新笔记失败，请重试')
      return false
    }
  }
  async function toggleLectureFavorite(rawCourse) {
    if (!rawCourse?.NewID || !api?.toggleFavorite) return
    try {
      const res = await api.toggleFavorite(rawCourse)
      if (Array.isArray(res?.favorites)) setLectureFavs(res.favorites)
      notify(res?.added ? '已收藏该课时' : '已取消收藏该课时')
    } catch (error) {
      notify(apiErrorText(error, '收藏课时失败'))
    }
  }
  async function logout() {
    try {
      await api?.logout?.()
      update({ account: null, online: false })
      notify('已退出登录')
      panelTo('login')
    } catch (error) {
      notify(apiErrorText(error, '退出登录失败'))
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <ctx.Provider
        value={{
          state,
          jobs,
          knowledgeErrors,
          clearKnowledgeError,
          terms,
          knowledgeVersion,
          bumpKnowledge,
          update,
          setTheme,
          page,
          go,
          back,
          watch,
          favorite,
          notify,
          searchTo,
          panelTo,
          remove,
          editNoteBody,
          sync,
          root,
          intent,
          mode,
          view,
          sort,
          order,
          downloads,
          cacheTasks,
          pipelineJobs,
          campusJobs,
          refreshCampusJobs,
          relayState,
          aiExecution,
          setAiExecution,
          storage,
          activeTasks,
          summaryMap,
          globalSummaryBusy,
          summaryLectureIds,
          transcriptLectureIds,
          markLectureGuide,
          setSummaryEntryState,
          setSummaryEntryError,
          refreshStorage,
          refreshPipeline,
          refreshDownloads,
          webvpn,
          setWebvpn,
          refreshWebVpn,
          openSettings,
          lectureFavs,
          toggleLectureFavorite,
          tagFilter,
          setTagFilter,
          tagVersion,
          bumpTags: () => setTagVersion((v) => v + 1),
          logout,
        }}
      >
        <Shell backInContent={playing}>
          {(secureStorageUpdate ?? secureStorageAvailable) === false && !hideSecureWarn && (
            <div className="statusBanner warn secureStorageNotice" role="status">
              <AlertCircle className="bannerIcon" />
              <div className="bannerCopy">
                <b>{isMac ? '系统钥匙串加密不可用' : '系统安全存储不可用'}</b>
                <small>
                  {isMac
                    ? '当前无法安全保存登录会话与 API Key，应用不会明文落盘。请解锁 macOS 登录钥匙串或允许应用访问后重启。'
                    : '当前无法加密保存登录会话与 API Key，应用不会明文落盘。请检查系统凭据服务后重启。'}
                </small>
              </div>
              <button
                type="button"
                className="pillBtn mini"
                onClick={() => setHideSecureWarn(true)}
              >
                知道了
              </button>
            </div>
          )}
          {playing ? (
            <Player key={c.id} c={c} i={idx} />
          ) : page === 'timetable' ? (
            <Timetable />
          ) : page === 'vault' ? (
            <Vault docId={path[1]} />
          ) : page === 'notes' ? (
            <NotesPage />
          ) : page === 'tasks' ? (
            <TasksPage />
          ) : (
            <Library key={page} />
          )}
        </Shell>
        {search && <Finder onClose={() => searchTo(false)} />}
        {panel === 'login' ? (
          <Modal title="登录智慧课堂" close={() => panelTo('')}>
            <Login success={authenticated} />
            <button type="button" className="pillBtn" onClick={() => openSettings('relay', 'login')}>双机绑定</button>
          </Modal>
        ) : panel === 'webvpn' ? (
          <WebVpnModal
            close={() => panelTo('')}
            webvpn={webvpn}
            onStatusChange={setWebvpn}
            onAuthRestored={sync}
          />
        ) : panel === 'settings' ? (
          <SettingsModal
            close={() => panelTo(settingsReturn)}
            back={settingsReturn ? () => panelTo(settingsReturn) : undefined}
            initialTab={settingsTab}
          />
        ) : (
          panel && <Panel type={panel} close={() => panelTo('')} />
        )}
        <div aria-live="polite" className="live">
          <AnimatePresence>
            {Boolean(toast) && (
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

function Panel({ type, close }) {
  const { state: s, watch } = useApp()
  const hist = Object.keys(s.logs || {}).sort((a, b) => (s.logs[b]?.when || 0) - (s.logs[a]?.when || 0))
  return (
    <Modal
      close={close}
      title={{ history: '播放历史', shortcuts: '播放快捷键', about: '关于智慧课堂' }[type]}
    >
      <div className="scroll">
        {type === 'history' ? (
          !hist.length ? (
            <p className="none">还没有播放记录</p>
          ) : (
            hist.map((k) => {
              const [t, i] = k.split('-').map(Number),
                c = courses[t],
                lesson = c?.lessons?.[i]
              if (!c || !lesson) return null
              const log = s.logs[k]
              return (
                <button key={k} className="rec" onClick={() => watch(c, i)}>
                  <Art c={c} />
                  <div>
                    <b>{lesson.title}</b>
                    <small>
                      {c.name} · 第 {i + 1} 讲
                    </small>
                  </div>
                  <small className="push">
                    {log?.at >= 1 ? '已看完' : time((durations[k] || 0) * (log?.at || 0))}
                  </small>
                </button>
              )
            })
          )
        ) : type === 'shortcuts' ? (
          [
            ['快捷搜索', isMac ? '⌘ K' : 'Ctrl + K'],
            ['播放或暂停', 'Space'],
            ['后退或前进 5 秒', '← / →'],
            ['时间点笔记', 'N'],
            ['截图', 'S'],
            ['后退或前进 15 秒', 'J / L'],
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
  const {
    state: s,
    watch,
    back,
    root,
    update,
    panelTo,
    notify,
    summaryMap,
    globalSummaryBusy,
    summaryLectureIds,
    transcriptLectureIds,
    markLectureGuide,
    setSummaryEntryState,
    setSummaryEntryError,
    aiExecution,
    terms,
    refreshPipeline,
    openSettings,
    lectureFavs = [],
    toggleLectureFavorite,
    bumpTags,
  } = useApp()
  const [focus, setFocus] = useState(false),
    [tab, setTab] = useState('课程目录'),
    [draft, write] = useState(''),
    [stamp, setStamp] = useState(null),
    [editing, edit] = useState(null),
    [summary, setSummary] = useState(null),
    [guideBusy, setGuideBusy] = useState(false),
    [currentSec, setCurrentSec] = useState(0),
    [noteTrigger, setNoteTrigger] = useState(null),
    [openDays, setOpenDays] = useState(() => Object.create(null))

  const captureRef = useRef(null)
  const lesson = c?.lessons?.[i]
  const id = getID(c, i),
    box = useRef(),
    pr = progress(c, s),
    notes = s.notes.filter((n) => n.tile === c.tile),
    lectureId = String(lesson?.raw?.NewID || ''),
    draftKey = 'smartclass-draft-' + lectureId,
    liveSummary = summaryMap?.[lectureId] || null,
    isLectureFav = lectureFavs.some((item) => String(item?.NewID ?? item) === lectureId)

  const sessions = Array.isArray(c?.sessions) && c.sessions.length
    ? c.sessions
    : [{
        sessionKey: `${c.id}::all`,
        date: 'all',
        label: '全部课时',
        indices: c.lessons.map((_, idx2) => idx2),
        lectureIds: c.lessons.map((l) => l.id).filter(Boolean),
        lectures: c.lessons.map((l) => l.raw),
        lectureCount: c.lessons.length,
        totalDuration: c.lessons.reduce((sum, l) => sum + (Number(l.seconds) || 0), 0),
        downloadCount: 0,
        cacheCount: 0,
      }]

  const isDayOpen = (sess) => {
    if (sess.sessionKey in openDays) return openDays[sess.sessionKey]
    return sess.lectureCount > 1 || sess.indices.includes(i)
  }
  const toggleDay = (sess) => {
    setOpenDays((old) => ({ ...old, [sess.sessionKey]: !isDayOpen(sess) }))
  }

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
  }, [id, draftKey])

  const loadGuide = useCallback(async (signalRef) => {
    if (!lectureId || !api?.getSummary) return
    try {
      const saved = await api.getSummary(lectureId)
      if (signalRef?.stopped) return
      const hasGuideFlag = Boolean(saved && (saved.overview || saved.sections?.length))
      const hasTranscriptFlag = Boolean(saved?.transcript?.segments?.length || saved?.transcript?.chunks?.length)
      if (hasGuideFlag || hasTranscriptFlag) {
        setSummary(saved)
        markLectureGuide?.(lectureId, hasGuideFlag, hasTranscriptFlag)
      }
    } catch {
      // no saved summary yet
    }
  }, [lectureId, markLectureGuide])

  useEffect(() => {
    const signalRef = { stopped: false }
    setSummary(null)
    setCurrentSec(0)
    const cur = summaryMap?.[lectureId]
    setGuideBusy(Boolean(cur && !['done', 'error', 'cancelled'].includes(cur.status)))
    loadGuide(signalRef)
    return () => { signalRef.stopped = true }
  }, [lectureId, loadGuide])

  useEffect(() => {
    if (!liveSummary) return
    if (liveSummary.status === 'done') {
      setGuideBusy(false)
      if (liveSummary.result) setSummary(liveSummary.result)
      else loadGuide({ stopped: false })
      notify(liveSummary.kind === 'transcribe' ? '校园主机的转写已保存到本机' : 'AI 导读与总结已生成')
    } else if (liveSummary.status === 'error' || liveSummary.status === 'cancelled') {
      setGuideBusy(false)
      if (liveSummary.status === 'error') {
        notify(apiErrorText(liveSummary.error || liveSummary.message, '生成摘要失败'))
      }
    } else {
      setGuideBusy(true)
    }
  }, [liveSummary?.status, liveSummary?.phase])

  async function triggerAiGuide(force = false) {
    if (!lectureId || !api?.generateSummary || guideBusy) return
    setGuideBusy(true)
    setSummaryEntryState?.(lectureId, {
      status: 'running',
      execution: aiExecution === 'campus' ? 'campus' : 'local',
      phase: 'loading',
      progress: 0,
      message: '正在启动 AI 转写与总结…',
      error: '',
      startedAt: Date.now(),
    })
    try {
      const queued = await api.generateSummary(lectureId, Boolean(force), root.current?.assetKey || null, {
        trackId: root.current?.trackId || null,
        viewSessionId: root.current?.viewSessionId || null,
        streamNoCache: true,
      })
      if (queued?.execution) {
        setSummaryEntryState?.(lectureId, {
          execution: queued.execution,
          ...(queued.remoteJob?.id ? { remoteJobId: queued.remoteJob.id } : {}),
        })
      }
      if (queued?.fallbackReason) {
        notify(FALLBACK_EXECUTION_REASONS[queued.fallbackReason] || '校园主机不可用，已在本机开始处理')
      } else {
        notify(queued?.remoteJob || queued?.execution === 'campus'
          ? '已提交给校园主机，可在任务与缓存查看进度'
          : '已开始免下载流式转写与总结')
      }
    } catch (error) {
      const msg = apiErrorText(error, '无法启动 AI 总结')
      setGuideBusy(false)
      setSummaryEntryError?.(lectureId, msg)
      notify(msg)
    }
  }

  function seekPlayer(seconds) {
    if (!root.current) return
    const target = Math.max(0, Number(seconds) || 0)
    root.current.currentTime = target
    setCurrentSec(target)
    root.current.play?.()?.catch?.(() => {})
  }

  async function cancelAiGuide() {
    if (!lectureId || !api?.cancelSummary) return
    try {
      await api.cancelSummary(lectureId)
      setGuideBusy(false)
      notify('已取消生成')
    } catch {
      // ignore
    }
  }

  async function enqueueSessionJob(sess, modeType) {
    if (!api?.enqueuePipelineJob || !sess?.lectures?.length) return
    const isAi = modeType === 'ai'
    try {
      const result = await api.enqueuePipelineJob({
        name: `${c.name} · ${sess.label}（${isAi ? '转写总结' : '下载'}）`,
        scope: 'session',
        scopeMeta: {
          sessionKey: sess.sessionKey,
          courseKey: c.id,
          date: sess.date,
        },
        lectures: sess.lectures,
        steps: isAi ? ['transcribe', 'summarize'] : ['download'],
        options: isAi ? { streamNoCache: true, trackMode: 'auto', mode: 'auto' } : { trackMode: 'auto', mode: 'auto' },
      })
      refreshPipeline?.()
      if (result?.fallbackReason) {
        notify(FALLBACK_EXECUTION_REASONS[result.fallbackReason] || `已回退在本机加入队列（${sess.lectureCount} 课时）`)
      } else {
        notify(isAi ? `已加入免下载转写总结（${sess.lectureCount} 课时）` : `已加入下载队列（${sess.lectureCount} 课时）`)
      }
    } catch (error) {
      notify(apiErrorText(error, '加入任务队列失败'))
    }
  }

  function playSession(sess) {
    const first = sess?.indices?.[0]
    if (!Number.isInteger(first)) return
    update({ auto: true })
    watch(c, first, 0, true)
    notify(`连播 ${sess.label}（共 ${sess.lectureCount} 课时）`)
  }

  const writing = useRef(false)
  async function save() {
    if (!draft.trim() || writing.current || !lesson) return
    const item = {
      tile: c.tile,
      i,
      text: draft.trim(),
      id: editing || Date.now(),
      at: stamp ?? root.current?.currentTime ?? 0,
    }
    writing.current = true
    try {
      const patch = { body: item.text, positionMs: Math.round(item.at * 1000), draft: false }
      const saved = editing
        ? await api.updateNote(editing, patch)
        : await api.createNote({ ...patch, newId: lesson.raw.NewID })
      item.id = saved.id
      update((old) => ({ notes: [item, ...old.notes.filter((n) => n.id !== item.id)] }))
    } catch {
      notify('保存失败，已保留草稿')
      return
    } finally {
      writing.current = false
    }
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
    setNoteTrigger({ note: n || null, nonce: Date.now(), at: root.current?.currentTime || 0 })
    if (!focus) {
      setTab('课堂笔记')
      if (n) {
        write(n.text)
        setStamp(n.at)
        edit(n.id)
      } else timestamp()
      requestAnimationFrame(() => box.current?.focus())
    }
  }

  if (!lesson) {
    return <Empty title="未找到该课时" />
  }

  return (
    <div className={'wrap classroom ' + (focus ? 'wide' : '')}>
      <div className="crumb">
        <button onClick={() => back()}>
          <ArrowLeft />
          返回
        </button>
        <ChevronRight />
        <span className="crumbName">{c.name}</span>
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
              {lesson.date && lesson.date !== 'undated' ? lesson.date.replaceAll('-', '.') : '日期未记录'}
            </span>
            <span>
              <MapPin />
              {lesson.place}
            </span>
          </div>
        </div>
        <div className="underBtns">
          <button
            className={'savebtn ' + (isLectureFav ? 'marked' : '')}
            aria-pressed={isLectureFav}
            title={isLectureFav ? '取消收藏该课时' : '收藏该课时'}
            onClick={() => toggleLectureFavorite?.(lesson.raw)}
          >
            <StarIcon fill={isLectureFav ? 'currentColor' : 'none'} />
            {isLectureFav ? '已藏课时' : '收藏课时'}
          </button>
          <Star c={c} text />
          <button className="noteButton" onClick={() => startNote()}>
            <PenLine />
            记笔记
          </button>
        </div>
      </div>
      <div className="study">
        <div className="left">
          <Screen
            onNote={() => {
              setFocus(false)
              startNote()
            }}
            capture={() => captureRef.current?.()}
            key={id}
            c={c}
            i={i}
            toggle={() => setFocus((x) => !x)}
            onTimeUpdate={setCurrentSec}
          />
          <StudyWorkbench
            captureRef={captureRef}
            c={c}
            i={i}
            lesson={lesson}
            lectureId={lectureId}
            currentTime={currentSec}
            playbackRequest={(posMs) => root.current?.playbackRequest?.(posMs)}
            onSeek={seekPlayer}
            summary={summary}
            summaryBusy={guideBusy}
            summaryLive={liveSummary}
            globalSummaryBusy={globalSummaryBusy}
            onGenerateSummary={triggerAiGuide}
            onCancelSummary={cancelAiGuide}
            onOpenSettings={() => openSettings?.('ai')}
            onRequestEditNote={noteTrigger}
            onTagsChanged={bumpTags}
          />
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
                    <span className="ellipsis">{c.name}</span>
                  </h3>
                  <p>
                    已完成 {pr.done} / {c.lessons.length} 讲<span>{pr.percent}%</span>
                  </p>
                  <div className="track">
                    <i style={{ width: pr.percent + '%' }} />
                  </div>
                </section>
                <div className="chapters">
                  {sessions.map((sess) => {
                    const term = terms.find(t => t.startDate <= sess.date && sess.date <= t.stopDate)
                    const week = term && weekOf(sess.date, term.startDate)
                    const expanded = isDayOpen(sess)
                    const multi = sess.lectureCount > 1
                    const durText = formatDuration(sess.totalDuration)
                    return (
                      <div className={'sessionGroup ' + (multi ? 'multi' : 'single')} key={sess.sessionKey}>
                        <div className="sessionHead">
                          <button
                            className="sessionToggle"
                            onClick={() => toggleDay(sess)}
                            aria-expanded={expanded}
                          >
                            {expanded ? <ChevronDown /> : <ChevronRight />}
                            <span className="sessionTitle">
                              <b>{week && !sess.teachingWeek ? '第 ' + week + ' 周 · ' : ''}{sess.label}</b>
                              <small className="num">
                                {sess.lectureCount} {multi ? "节连堂" : "节"}
                                {durText !== '—' ? ' · ' + durText : ''}
                              </small>
                            </span>
                          </button>
                          <div className="sessionActions">
                            <Synthesize meeting={sess} semesterStartDate={term?.startDate} />
                            {multi && (
                              <button
                                className="pillBtn mini"
                                title="按顺序连播本次课全部课时"
                                onClick={() => playSession(sess)}
                              >
                                <Play fill="currentColor" />
                                连播
                              </button>
                            )}
                            <button
                              className="pillBtn mini"
                              title="下载本次课全部课时"
                              onClick={() => enqueueSessionJob(sess, 'download')}
                            >
                              <Download />
                              下载
                            </button>
                            <button
                              className="pillBtn mini"
                              title="免下载流式转写并生成 AI 总结"
                              onClick={() => enqueueSessionJob(sess, 'ai')}
                            >
                              <Sparkles />
                              总结
                            </button>
                          </div>
                        </div>
                        {expanded && (
                          <div className="sessionLessons">
                            {sess.indices.map((j) => {
                              const l = c.lessons[j]
                              if (!l) return null
                              const k = getID(c, j),
                                a = s.logs[k]?.at || 0,
                                finished = a >= 1 || s.logs[k]?.finished,
                                hasSum = summaryLectureIds.has(l.id) || (summaryMap?.[l.id]?.status === 'done' && summaryMap?.[l.id]?.kind !== 'transcribe'),
                                hasTr = !hasSum && (transcriptLectureIds.has(l.id) || (summaryMap?.[l.id]?.status === 'done' && summaryMap?.[l.id]?.kind === 'transcribe'))
                              return (
                                <button
                                  className={'chapter ' + (j === i ? 'current' : '')}
                                  aria-current={j === i ? 'true' : undefined}
                                  key={k}
                                  onClick={() => watch(c, j, null, true)}
                                >
                                  <span className="chNo">{j === i ? <AudioLines /> : pad(j + 1)}</span>
                                  <span className="chapterBody">
                                    <span className="chapterTitle">{l.title}</span>
                                    <small className="num">
                                      {time(durations[k] || l.seconds)}
                                      {a > 0 && a < 1 ? ' · 已看 ' + Math.floor(100 * a) + '%' : ''}
                                    </small>
                                    {(l.local || l.cached || hasSum || hasTr) && (
                                      <span className="lessonBadges">
                                        {l.local && <span className="statusDot local" title="已导出本地 MP4">本地</span>}
                                        {!l.local && l.cached && <span className="statusDot cached" title="已分块缓存">缓存</span>}
                                        {hasSum && <span className="statusDot sum" title="已有 AI 导读">导读</span>}
                                        {hasTr && <span className="statusDot tr" title="已有语音转写">转写</span>}
                                      </span>
                                    )}
                                  </span>
                                  {finished && <CheckCircle2 className="push" />}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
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
                      onClick={() => setStamp(root.current?.currentTime || 0)}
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
  const safeMax = Number.isFinite(Number(max)) && Number(max) > 0 ? Number(max) : 1
  const safeVal = Number.isFinite(Number(value)) ? Math.max(min, Math.min(safeMax, Number(value))) : 0
  return (
    <Slider.Root
      className={'slider ' + cls}
      min={min}
      max={safeMax}
      step={0.01}
      value={[safeVal]}
      onValueChange={(v) => onChange(v[0])}
    >
      <Slider.Track>
        <Slider.Range />
      </Slider.Track>
      <Slider.Thumb
        aria-label={label}
        aria-valuetext={cls === 'volume' ? Math.round(safeVal * 100) + '%' : time(safeVal)}
      />
    </Slider.Root>
  )
}

function Screen({ c, i, toggle, onTimeUpdate, onNote, capture }) {
  const { state: s, update, root: r, watch, intent, notify, panelTo } = useApp(),
    k = getID(c, i),
    initDur = Number.isFinite(Number(durations[k])) && Number(durations[k]) > 0 ? Number(durations[k]) : 0,
    [d, setDuration] = useState(initDur),
    length = useRef(initDur),
    video = useRef(),
    secondary = useRef(),
    [viewMode, setViewMode] = useState('single'),
    raw = c.lessons[i].raw,
    latest = useRef(s)
  const speed = s.courseSpeeds?.[c.id] || s.speed
  latest.current = { ...s, speed }
  const prevLogAt = s.logs[k]?.at || 0,
    initial = useRef(
      (intent.current.to === '/watch/' + c.tile + '/' + i ? intent.current.start : null) ??
        (prevLogAt >= 1 ? 0 : initDur * prevLogAt),
    )
  const [sec, seekTo] = useState(initial.current),
    [running, run] = useState(false),
    [full, setFull] = useState(false),
    [show, setShow] = useState(true),
    [playerState, setPlayerState] = useState({ phase: 'loading', trackLabel: '', trackId: '', trackCount: 0, tracks: [], error: '' }),
    [started, setStarted] = useState(false),
    [ab, setAb] = useState({ a: null, b: null }),
    [preview, setPreview] = useState(null) // { leftPct, sec, src, loading }

  const bg = useRef(),
    hide = useRef(),
    last = useRef(0),
    touched = useRef(false),
    abRef = useRef({ a: null, b: null }),
    abSeeking = useRef(false),
    previewTimer = useRef(null),
    previewSeq = useRef(0),
    previewCache = useRef(new Map()),
    timelineWrap = useRef(null)
  abRef.current = ab
  const hasPrev = i > 0
  const next = i + 1 < c.lessons.length
  const ended = d > 0 && sec >= d - 0.08
  const canPip = typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled)

  const togglePlay = () => {
    const v = r.current
    if (!v) return
    if (playerState.phase === 'error') {
      v.retry?.()
      return
    }
    if (v.paused) {
      if (v.ended || (d > 0 && v.currentTime >= d - 0.08)) v.currentTime = 0
      v.play?.()?.catch?.(() => notify('请再按一次播放'))
    } else v.pause?.()
  }
  function save(t, force = false) {
    if (!touched.current || !Number.isFinite(t) || (!force && Date.now() - last.current < 2500)) return
    last.current = Date.now()
    const duration = length.current
    if (!Number.isFinite(duration) || duration <= 0) return
    const at = t >= duration - 0.08 ? 1 : Math.max(0, Math.min(1, t / duration))
    api.updatePlayback({
      newId: raw.NewID,
      position: t,
      duration,
      playbackRate: latest.current.speed,
      completed: at === 1,
    }).catch(() => notify('播放进度保存失败'))
    update((s) => ({
      logs: {
        ...s.logs,
        [k]: {
          at,
          when: Date.now(),
          finished: Boolean(s.logs[k]?.finished || s.logs[k]?.at >= 1 || at >= 1),
        },
      },
    }))
  }
  function seek(t) {
    if (!r.current) return
    const maxD = d > 0 ? d : Number.MAX_SAFE_INTEGER
    const n = Math.max(0, Math.min(t, maxD))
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
  function cycleAb() {
    const pos = r.current?.currentTime ?? sec
    if (ab.a == null) {
      setAb({ a: pos, b: null })
      notify(`已设 A 点 ${time(pos)}，再次点击设 B 点`)
    } else if (ab.b == null) {
      if (pos <= ab.a + 0.5) return notify('B 点需晚于 A 点至少 0.5 秒')
      setAb({ a: ab.a, b: pos })
      notify(`A/B 循环：${time(ab.a)} – ${time(pos)}`)
    } else {
      setAb({ a: null, b: null })
      notify('已清除 A/B 循环')
    }
  }
  async function togglePip() {
    const el = video.current
    if (!el) return
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture()
      else if (el.requestPictureInPicture) await el.requestPictureInPicture()
    } catch {
      notify('当前视频状态暂不支持画中画')
    }
  }
  function handlePreviewMove(e) {
    if (!timelineWrap.current || !d || !api?.getPlaybackPreview || !r.current?.playbackRequest) return
    const rect = timelineWrap.current.getBoundingClientRect()
    if (!rect.width) return
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const hoverSec = ratio * d
    const bucket = Math.min(Math.max(0, d - 0.2), Math.floor(hoverSec / 5) * 5)
    const leftPct = Math.max(10, Math.min(90, ratio * 100))
    const req = r.current.playbackRequest(bucket * 1000)
    const cacheKey = `${req.newId}|${req.assetKey || ''}|${req.trackId || ''}|${req.downloadTaskId || ''}|${req.positionMs}`
    const cached = previewCache.current.get(cacheKey)
    if (cached) {
      clearTimeout(previewTimer.current)
      setPreview({ leftPct, sec: hoverSec, src: cached, loading: false })
      return
    }
    setPreview({ leftPct, sec: hoverSec, src: '', loading: true })
    clearTimeout(previewTimer.current)
    const seq = ++previewSeq.current
    previewTimer.current = setTimeout(async () => {
      try {
        const b64 = await api.getPlaybackPreview({ ...req, background: false })
        if (seq !== previewSeq.current) return
        if (!b64) {
          setPreview((old) => (old ? { ...old, loading: false } : null))
          return
        }
        const url = 'data:image/jpeg;base64,' + b64
        previewCache.current.set(cacheKey, url)
        if (previewCache.current.size > 48) {
          previewCache.current.delete(previewCache.current.keys().next().value)
        }
        setPreview({ leftPct, sec: hoverSec, src: url, loading: false })
      } catch {
        if (seq === previewSeq.current) setPreview((old) => (old ? { ...old, loading: false } : null))
      }
    }, 200)
  }
  function hidePreview() {
    clearTimeout(previewTimer.current)
    previewSeq.current += 1
    setPreview(null)
  }
  async function expand() {
    if (full === 'window') return setFull(false)
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => notify('按 Esc 退出全屏'))
      return
    }
    try {
      if (bg.current?.requestFullscreen) await bg.current.requestFullscreen()
      else if (video.current?.webkitEnterFullscreen) video.current.webkitEnterFullscreen()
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
      if (!node.parentElement) break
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
    if (!video.current) return
    const auto = intent.current.auto && intent.current.to === '/watch/' + c.tile + '/' + i
    const downloadTaskId = intent.current.to === '/watch/' + c.tile + '/' + i
      ? (intent.current.downloadTaskId || null)
      : null
    intent.current = {}
    let prefetched = false
    const playback = connectVideo(video.current, raw, {
      start: initial.current,
      downloadTaskId,
      single: () => setViewMode('single'),
      auto,
      settings: () => latest.current,
      stateChange(nextState) {
        setPlayerState((old) => ({ ...old, ...nextState, error: nextState.phase === 'error' ? (nextState.error || '') : '' }))
      },
      duration(seconds) {
        if (Number.isFinite(seconds) && seconds > 0) {
          length.current = durations[k] = seconds
          setDuration(seconds)
        }
      },
      progress(t, force) {
        seekTo(t)
        onTimeUpdate?.(t)
        const curAb = abRef.current
        if (!abSeeking.current && curAb.a != null && curAb.b != null) {
          if (t >= curAb.b - 0.06 || t < curAb.a - 0.5) {
            abSeeking.current = true
            playback.currentTime = curAb.a
            seekTo(curAb.a)
            setTimeout(() => { abSeeking.current = false }, 220)
            return
          }
        }
        if (!force && !prefetched && next && latest.current.auto && length.current > 0 && length.current - t <= 120) {
          prefetched = true
          prefetchNext(c.lessons[i + 1].raw)
        }
        save(t, force)
      },
      finished(t) {
        seekTo(t)
        save(t, true)
        if (latest.current.auto && next) watch(c, i + 1, 0, true)
      },
      message: notify,
      failed(error) {
        run(false)
        if (needLogin(error) || (!downloadTaskId && !latest.current.account)) panelTo('login')
        else notify(apiErrorText(error, '无法加载本讲，请检查网络或重新登录'))
      },
    })
    r.current = playback
    const check = () => setFull(Boolean(document.fullscreenElement)),
      flush = () => save(playback.currentTime, true)
    document.addEventListener('fullscreenchange', check)
    window.addEventListener('pagehide', flush)
    return () => {
      clearTimeout(hide.current)
      clearTimeout(previewTimer.current)
      document.removeEventListener('fullscreenchange', check)
      window.removeEventListener('pagehide', flush)
      flush()
      playback.close()
      if (r.current === playback) r.current = null
    }
  }, [])
  useEffect(() => {
    if (!video.current) return
    video.current.volume = s.volume
    video.current.playbackRate = speed
  }, [s.volume, speed])
  useEffect(() => {
    const controller = r.current
    if (viewMode !== 'single') controller?.attachSecondary(secondary.current)
    return () => controller?.attachSecondary(null)
  }, [viewMode])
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
          e.target.matches?.('button:focus-visible') &&
          !e.target.closest('.controls,.screen')) ||
        e.isComposing || e.target.isContentEditable || e.metaKey ||
        (e.repeat && ['KeyS', 'KeyN', 'KeyV'].includes(e.code)) ||
        e.ctrlKey ||
        e.altKey ||
        e.defaultPrevented ||
        e.target.closest?.('textarea,input,select,[contenteditable=true],[role=slider],[role=menu],[role=dialog]') ||
        document.querySelector('[role=dialog],[role=menu]')
      )
        return
      const f = {
        Space: togglePlay,
        ArrowRight: () => seek((r.current?.currentTime || 0) + 5),
        ArrowLeft: () => seek((r.current?.currentTime || 0) - 5),
        KeyN: onNote,
        KeyS: capture,
        KeyJ: () => seek((r.current?.currentTime || 0) - 15),
        KeyL: () => seek((r.current?.currentTime || 0) + 15),
        KeyF: expand,
        KeyM: mute,
        KeyV: () => r.current?.changeView?.(),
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
  const shortTrack = playerState.trackLabel
    ? playerState.trackLabel.replace('（课件轨回退）', '')
    : '视角'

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
      <div className={"screenStage views-" + viewMode}>
        <video
          className={started ? undefined : 'cover'}
          ref={video}
          playsInline
          preload="auto"
          aria-label={c.name + ' · ' + c.lessons[i].title}
          onClick={togglePlay}
          onPlay={() => {
            touched.current = true
            setStarted(true)
            run(true)
            wake()
          }}
          onPause={() => run(false)}
        />
        {viewMode !== 'single' && (
          <video className="secondaryView" muted playsInline ref={secondary} aria-label="同步副画面"
            title="点击互换主副视角" onClick={() => r.current?.swapViews()} />
        )}
        {playerState.phase === 'error' ? (
          <div className="screenOverlay error">
            <AlertCircle />
            <p>{playerState.error || '视频暂时无法播放'}</p>
            <button className="overlayBtn" onClick={() => r.current?.retry?.()}>
              <RefreshCw />
              重新加载
            </button>
          </div>
        ) : (playerState.phase === 'loading' || playerState.phase === 'buffering') ? (
          <div className="screenOverlay loading" aria-live="polite">
            <Loader2 className="spin" />
            <span>{playerState.phase === 'buffering' ? '正在缓冲…' : '正在加载视频…'}</span>
          </div>
        ) : (
          !running && (
            <button className="bigplay" aria-label={ended ? '重播' : '开始播放'} onClick={togglePlay}>
              {ended ? <RotateCcw /> : <Play fill="currentColor" />}
            </button>
          )
        )}
      </div>
      <div className="controls">
        {playerState.trackCount > 1 && (
          <div className="viewModes" aria-label="画面布局">
            {[['single', '单画面'], ['pip', '画中画'], ['compare', '并排对照']].map(([value, name]) =>
              <button key={value} aria-pressed={viewMode === value} onClick={() => setViewMode(value)}>{name}</button>)}
            <button title="互换主副视角 (V)" onClick={() => r.current?.swapViews()}>互换主副视角</button>
          </div>
        )}
        <div
          className="timelineWrap"
          ref={timelineWrap}
          onMouseMove={handlePreviewMove}
          onMouseLeave={hidePreview}
        >
          {preview && (
            <div className="seekPreview" style={{ left: preview.leftPct + '%' }}>
              {preview.src ? (
                <img src={preview.src} alt="" />
              ) : (
                <div className="seekPreviewPh">{preview.loading ? '预览中…' : ''}</div>
              )}
              <span className="num">{time(preview.sec)}</span>
            </div>
          )}
          <Range cls="timeline" label="播放进度" value={sec} max={d || 1} onChange={seek} />
          {ab.a != null && d > 0 && (
            <span
              className="abRangeMark"
              style={{
                left: Math.max(0, Math.min(100, (ab.a / d) * 100)) + '%',
                width: ab.b != null ? Math.max(0.4, ((ab.b - ab.a) / d) * 100) + '%' : '2px',
              }}
            />
          )}
        </div>
        <div className="controlrow">
          {ctrl(
            running ? '暂停' : '播放',
            togglePlay,
            running ? <Pause fill="currentColor" /> : <Play fill="currentColor" />,
          )}
          {hasPrev && ctrl('上一讲', () => watch(c, i - 1, null, true), <SkipBack />)}
          {next && ctrl('下一讲', () => watch(c, i + 1, null, true), <SkipForward />)}
          {ctrl('后退 5 秒', () => seek(sec - 5), <RotateCcw />, 'jump')}
          {ctrl('前进 5 秒', () => seek(sec + 5), <RotateCw />, 'jump')}
          <small>
            {time(sec)} <span>/</span> {time(d)}
          </small>
          <div className="push" />
          <button
            className={'abBtn ' + (ab.a != null ? 'active' : '')}
            aria-label="A/B 循环"
            title={ab.a == null ? '设置 A 点' : ab.b == null ? '设置 B 点' : '清除 A/B 循环'}
            onClick={cycleAb}
          >
            <Repeat />
            <span className="num">
              {ab.a == null ? 'A/B' : ab.b == null ? `A ${time(ab.a)}` : `${time(ab.a)}–${time(ab.b)}`}
            </span>
          </button>
          {playerState.tracks?.length > 1 ? (
            <Pop
              label="切换机位视角 (V)"
              kind="trackBtn"
              side="top"
              trigger={
                <>
                  <Camera />
                  <span>{shortTrack}</span>
                </>
              }
            >
              {playerState.tracks.map((tr) => (
                <Choice
                  key={tr.id}
                  active={tr.id === playerState.trackId}
                  action={() => r.current?.selectTrack?.(tr.id)}
                >
                  {tr.label}
                </Choice>
              ))}
            </Pop>
          ) : (
            <button
              className="trackBtn"
              aria-label="当前视角"
              title="当前视角（单视角）"
              onClick={() => r.current?.changeView?.()}
            >
              <Camera />
              <span>{shortTrack}</span>
            </button>
          )}
          {ctrl(s.volume ? '静音' : '取消静音', mute, s.volume ? <Volume2 /> : <VolumeX />)}
          <Range cls="volume" label="音量" max={1} value={s.volume} onChange={volume} />
          <Pop label="播放速度" kind="speed" side="top" trigger={speed + '×'}>
            {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((v) => (
              <Choice key={v} active={v === speed} action={() => update(old => ({ courseSpeeds: { ...old.courseSpeeds, [c.id]: v } }))}>
                {v}×
              </Choice>
            ))}
          </Pop>
          {canPip && ctrl('画中画', togglePip, <PictureInPicture2 />)}
          {ctrl(full ? '退出全屏' : '全屏', expand, full ? <Minimize /> : <Maximize />)}
        </div>
      </div>
    </div>
  )
}

function Note({ n, onEdit, allowInlineEdit = false }) {
  const { watch, remove, editNoteBody } = useApp(),
    c = courses[n.tile],
    [confirm, ask] = useState(false),
    [editing, setEditing] = useState(false),
    [text, setText] = useState(n.text || '')
  if (!c) return null
  async function saveInline() {
    const ok = await editNoteBody?.(n, text)
    if (ok) setEditing(false)
  }
  return (
    <div className="note">
      <div>
        <button className="stamp" onClick={() => watch(c, n.i, n.at, true)}>
          <Play fill="currentColor" />
          {time(n.at)}
        </button>
        <small>第 {n.i + 1} 讲</small>
        <div className="push" />
        {(onEdit || allowInlineEdit) && !editing && (
          <button
            aria-label="编辑笔记"
            onClick={() => {
              if (onEdit) onEdit()
              else { setText(n.text || ''); setEditing(true) }
            }}
          >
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
      {editing ? (
        <div className="noteInlineEdit">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') saveInline()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
          <div className="noteInlineBtns">
            <button type="button" className="pillBtn mini" onClick={() => setEditing(false)}>取消</button>
            <button type="button" className="pillBtn mini accent" disabled={!text.trim()} onClick={saveInline}>保存</button>
          </div>
        </div>
      ) : (
        <p>{n.text}</p>
      )}
    </div>
  )
}

function NotesPage() {
  const { state: s, watch } = useApp(),
    [q, query] = useState('')
  const filtered = s.notes.filter((n) => {
    const course = courses[n.tile]
    const lesson = course?.lessons?.[n.i]
    if (!course) return false
    return (course.name + ' ' + (n.text || '') + ' ' + (lesson?.title || ''))
      .toLowerCase()
      .includes(q.trim().toLowerCase())
  })
  function download() {
    const md = filtered
      .map(
        (n) =>
          '## ' +
          (courses[n.tile]?.name || '') +
          ' · ' +
          (courses[n.tile]?.lessons?.[n.i]?.title || '') +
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
          if (!c) return null
          return (
            <article key={n.id} className="entry">
              <button onClick={() => watch(c, n.i, n.at)}>
                <Art c={c} />
                <div>
                  <h3>{c.name}</h3>
                  <small>{c.lessons?.[n.i]?.title || ''}</small>
                </div>
              </button>
              <Note n={n} allowInlineEdit />
            </article>
          )
        })
      )}
    </div>
  )
}

function PipelineModal({ close, onCreated }) {
  const { notify, aiExecution, relayState } = useApp()
  const [range, setRange] = useState(courses.length ? 'course' : 'all')
  const [courseKey, setCourseKey] = useState(courses[0]?.id || '')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [steps, setSteps] = useState({
    cache: false,
    download: false,
    transcribe: true,
    summarize: true,
    export: false,
  })
  const [streamNoCache, setStreamNoCache] = useState(true)
  const [trackMode, setTrackMode] = useState('auto')
  const [releaseChunks, setReleaseChunks] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [runtimeInfo, setRuntimeInfo] = useState(null)

  useEffect(() => {
    let live = true
    api?.getAiRuntimeStatus?.().then((rt) => { if (live && rt) setRuntimeInfo(rt) }).catch(() => {})
    return () => { live = false }
  }, [])

  const selectedSteps = Object.entries(steps)
    .filter(([, on]) => on)
    .map(([k]) => k)

  const matchingCount = useMemo(() => {
    const picked = new Set()
    for (const c of courses) {
      if (range === 'course' && c.id !== courseKey) continue
      for (const l of c.lessons || []) {
        if (range === 'dateRange') {
          if ((startDate || endDate) && (!l.date || l.date === 'undated')) continue
          if (startDate && l.date < startDate) continue
          if (endDate && l.date > endDate) continue
        }
        if (l.id) picked.add(l.id)
      }
    }
    return picked.size
  }, [range, courseKey, startDate, endDate])

  const concurrency = runtimeInfo?.pipelineConcurrency || { network: 1, local: 1, llm: 2 }
  const maxAttempts = runtimeInfo?.pipelineMaxAttempts || 3
  const campusLimit = runtimeInfo?.campusLectureLimit || 300
  const useCampus = aiExecution === 'campus'
  const relayDisconnected = useCampus && (relayState?.mode !== 'client' || !relayState?.connected || relayState?.reconnecting)

  function toggleStep(key) {
    setSteps((old) => ({ ...old, [key]: !old[key] }))
  }

  async function submit(e) {
    e.preventDefault()
    if (!selectedSteps.length) return notify('请至少选择一个处理步骤')
    if (matchingCount === 0) return notify('所选范围内没有可处理的课时')
    setSubmitting(true)
    try {
      const courseObj = courses.find((c) => c.id === courseKey)
      const scopeMeta =
        range === 'course'
          ? { courseKey }
          : range === 'dateRange'
            ? { startDate: startDate || null, endDate: endDate || null }
            : {}
      const label =
        range === 'course'
          ? courseObj?.name || '指定课程'
          : range === 'dateRange'
            ? `${startDate || '起始'} ~ ${endDate || '最新'}`
            : '全部课程'
      const result = await api.enqueuePipelineJob({
        name: `${label} · ${selectedSteps.map((k) => STEP_LABELS[k] || k).join('+')}`,
        scope: range,
        scopeMeta,
        steps: selectedSteps,
        options: {
          mode: trackMode,
          trackMode,
          trackId: trackMode === 'VGA' ? 'VGA' : null,
          streamNoCache: Boolean(streamNoCache),
          releaseChunksAfterExport: Boolean(releaseChunks),
        },
      })
      if (result?.fallbackReason) {
        notify(FALLBACK_EXECUTION_REASONS[result.fallbackReason] || `已回退在本机创建批量任务（${matchingCount} 课时）`)
      } else {
        notify(result?.queued ? `已提交给校园主机（${matchingCount} 课时）` : `已创建批量任务（${matchingCount} 课时）`)
      }
      onCreated?.()
      close()
    } catch (error) {
      notify(apiErrorText(error, '创建批量任务失败'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal title="新建批量任务" close={close} cls="pipelineModal">
      <form className="modalForm" onSubmit={submit}>
        <div className="modalConstraintBox">
          <div className="modalConstraintRow">
            <span className={'stateChip ' + (useCampus ? (relayDisconnected ? 'warn' : 'completed') : '')}>
              {useCampus ? '将在「校园主机」执行' : '将在「本机」执行'}
            </span>
            <small className="num">
              并发：网络 {concurrency.network || 1} · 本地 {concurrency.local || 1} · 模型 {concurrency.llm || 2}；单步最多重试 {maxAttempts} 次；校园主机单次最多 {campusLimit} 讲
            </small>
          </div>
        </div>
        {relayDisconnected && (
          <div className="modalConstraintBox warn" role="status">
            <div className="modalConstraintRow">
              <AlertCircle />
              <span>当前 AI 执行位置为「校园主机」，但校园中转未连接或正在重连；纯 AI 任务可能无法提交，请在「偏好与设置 → 双机绑定」中检查连接。</span>
            </div>
          </div>
        )}
        {useCampus && matchingCount > campusLimit && (
          <div className="modalConstraintBox warn" role="status">
            <div className="modalConstraintRow">
              <AlertCircle />
              <span>当前匹配 {matchingCount} 讲，超出校园主机单次最多 {campusLimit} 讲的限制，请缩小范围后提交。</span>
            </div>
          </div>
        )}
        <div className="formBlock">
          <label className="formLabel">处理范围</label>
          <div className="segRow">
            {[
              ['course', '指定课程'],
              ['dateRange', '日期范围'],
              ['all', '全部课程'],
            ].map(([k, text]) => (
              <button
                type="button"
                key={k}
                className={'segBtn ' + (range === k ? 'on' : '')}
                onClick={() => setRange(k)}
              >
                {text}
              </button>
            ))}
          </div>
          {range === 'course' && (
            <select
              className="fieldSelect"
              value={courseKey}
              onChange={(e) => setCourseKey(e.target.value)}
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}（{c.lessons.length} 讲 · {c.teacher}）
                </option>
              ))}
            </select>
          )}
          {range === 'dateRange' && (
            <div className="fieldRow">
              <input
                type="date"
                className="fieldInput"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                aria-label="开始日期"
              />
              <span>至</span>
              <input
                type="date"
                className="fieldInput"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                aria-label="结束日期"
              />
            </div>
          )}
        </div>

        <div className="formBlock">
          <label className="formLabel">流水线步骤</label>
          <div className="stepGrid">
            {Object.entries(STEP_LABELS).map(([k, label]) => (
              <button
                type="button"
                key={k}
                className={'stepCheck ' + (steps[k] ? 'on' : '')}
                aria-pressed={steps[k]}
                onClick={() => toggleStep(k)}
              >
                <span className="checkBox">{steps[k] ? '✓' : ''}</span>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="formBlock">
          <label className="formLabel">视角与存储策略</label>
          <div className="segRow">
            <button
              type="button"
              className={'segBtn ' + (trackMode === 'auto' ? 'on' : '')}
              onClick={() => setTrackMode('auto')}
            >
              主画面 (auto)
            </button>
            <button
              type="button"
              className={'segBtn ' + (trackMode === 'VGA' ? 'on' : '')}
              onClick={() => setTrackMode('VGA')}
            >
              课件录屏 (VGA)
            </button>
          </div>
          <div className="switchRow">
            <div>
              <b>免下载流式处理</b>
              <small>仅流式抽取音频转写与关键帧，节省数 GB 磁盘空间</small>
            </div>
            <button
              type="button"
              role="switch"
              className="miniSwitch"
              aria-checked={streamNoCache}
              onClick={() => setStreamNoCache((v) => !v)}
            >
              <i />
            </button>
          </div>
          <div className="switchRow">
            <div>
              <b>导出后自动释放缓存分片</b>
              <small>MP4 导出完成后回收临时分片，避免重复占用</small>
            </div>
            <button
              type="button"
              role="switch"
              className="miniSwitch"
              aria-checked={releaseChunks}
              onClick={() => setReleaseChunks((v) => !v)}
            >
              <i />
            </button>
          </div>
        </div>

        <div className="modalFoot">
          <small className="num">预计匹配 {matchingCount} 节课时</small>
          <div className="footBtns">
            <button type="button" className="quiet" onClick={close}>
              取消
            </button>
            <button
              type="submit"
              className="primary"
              disabled={submitting || !selectedSteps.length || matchingCount === 0}
            >
              {submitting ? '创建中…' : '加入夜间队列'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

function TasksPage() {
  const {
    downloads,
    cacheTasks,
    pipelineJobs,
    campusJobs,
    relayState,
    storage,
    notify,
    watch,
    refreshStorage,
    refreshPipeline,
    refreshDownloads,
    refreshCampusJobs,
    bumpKnowledge,
  } = useApp()
  const [creating, setCreating] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [syncingCampus, setSyncingCampus] = useState(false)
  const [expandedJob, setExpandedJob] = useState(null)

  useEffect(() => {
    refreshStorage()
    refreshPipeline()
    refreshDownloads()
    refreshCampusJobs()
  }, [refreshStorage, refreshPipeline, refreshDownloads, refreshCampusJobs])

  async function handleSyncCampusChanges() {
    if (!api?.syncCampusAiChanges || syncingCampus) return
    setSyncingCampus(true)
    try {
      const res = await api.syncCampusAiChanges()
      const sumCnt = Number(res?.importedSummaries) || 0
      const trCnt = Number(res?.importedTranscripts) || 0
      const knCnt = Number(res?.importedKnowledge) || 0
      const delCnt = Number(res?.appliedDeletes) || 0
      if (knCnt > 0 || delCnt > 0) bumpKnowledge?.((v) => v + 1)
      refreshCampusJobs()
      refreshStorage()
      const suffix = delCnt > 0 ? `，清理 ${delCnt} 项删除记录` : ''
      notify(`已同步 ${sumCnt} 份摘要、${trCnt} 份转写、${knCnt} 份知识库${suffix}`)
    } catch (error) {
      notify(apiErrorText(error, '同步校园主机成果失败'))
    } finally {
      setSyncingCampus(false)
    }
  }

  const cache = storage?.cache || {}
  const releaseAfter = Boolean(storage?.releaseChunksAfterExport)

  async function handleCleanup() {
    if (!api?.cleanupStorage || cleaning) return
    setCleaning(true)
    try {
      const res = await api.cleanupStorage(0)
      await refreshStorage()
      const freed = Number(res?.freedBytes || res?.evictedBytes || 0)
      notify(freed > 0 ? `已释放 ${formatBytes(freed)} 临时缓存` : '当前没有可清理的临时缓存')
    } catch (error) {
      notify(apiErrorText(error, '清理缓存失败'))
    } finally {
      setCleaning(false)
    }
  }

  async function toggleReleaseAfter() {
    if (!api?.updateSettings) return
    try {
      await api.updateSettings({ releaseChunksAfterExport: !releaseAfter })
      await refreshStorage()
      notify(!releaseAfter ? '已开启导出后自动释放分片' : '已关闭导出后自动释放分片')
    } catch (error) {
      notify(apiErrorText(error, '更新设置失败'))
    }
  }

  async function changeDir() {
    if (!api?.chooseDownloadDir) return
    try {
      await api.chooseDownloadDir()
      await refreshStorage()
      notify('已更新下载目录')
    } catch (error) {
      notify(apiErrorText(error, '修改目录失败'))
    }
  }

  async function openDir() {
    try {
      await api?.openDownloadDir?.()
    } catch (error) {
      notify(apiErrorText(error, '打开目录失败'))
    }
  }

  async function runAction(fn, okMsg) {
    try {
      await fn()
      if (okMsg) notify(okMsg)
    } catch (error) {
      notify(apiErrorText(error, '操作失败'))
    }
  }

  function playInApp(task) {
    let loc = findLectureLocation(task?.newId)
    const savedCourse = task?.course && typeof task.course === 'object' ? task.course : null
    if (!loc && task?.state === 'completed' && task?.id && task?.newId && savedCourse &&
      (savedCourse.Title || savedCourse.CourseName || savedCourse.Teachers)) {
      const raw = {
        ...savedCourse,
        NewID: String(task.newId),
        Title: task.title || savedCourse.Title || '录播',
        Duration: Number(task.duration) || Number(savedCourse.Duration) || 0,
      }
      const tile = courses.length
      const lesson = {
        raw,
        id: raw.NewID,
        title: raw.Title,
        seconds: raw.Duration,
        date: String(raw.StartTime || '').slice(0, 10) || 'undated',
        place: [raw.TeachingBuildingName, raw.ClassRoomName].filter(Boolean).join(' ') || '地点未记录',
        local: true,
        cached: false,
        summary: '',
        points: [],
        tags: [],
      }
      const c = {
        id: `download-${task.id}`,
        name: raw.CourseName || raw.Title,
        tile,
        teacher: raw.Teachers || task.teacher || '教师未记录',
        lessons: [lesson],
        sessions: [],
        tags: [],
        art: 0,
        place: lesson.place,
        downloadCount: 1,
        cacheCount: 0,
        search: `${raw.CourseName || ''} ${raw.Title} ${raw.Teachers || ''}`.toLowerCase(),
      }
      courses.push(c)
      loc = { c, tile, i: 0, lesson }
    }
    if (!loc) {
      notify('当前课程目录中未找到该课时，请先同步课程或点击「外部打开」')
      return
    }
    watch(loc.c, loc.i, null, true, { downloadTaskId: task.id })
  }

  return (
    <div className="wrap tasksPage">
      <div className="toolbar">
        <div>
          <h2>
            任务与缓存
            <Spark />
          </h2>
          <p className="pageSub">统一管理下载队列、分块缓存、磁盘占用与夜间批量流水线</p>
        </div>
        <div className="tools">
          <button
            className="quiet"
            onClick={() => {
              refreshStorage()
              refreshPipeline()
              refreshDownloads()
              refreshCampusJobs()
              notify('已刷新状态')
            }}
          >
            <RefreshCw />
            刷新
          </button>
          <button className="primary" onClick={() => setCreating(true)}>
            <Plus />
            新建批量任务
          </button>
        </div>
      </div>

      {(campusJobs.length > 0 || relayState?.mode === 'client') && (
        <section className="queueSection">
          <div className="sectionHead">
            <h3>校园主机 AI 任务</h3>
            <div className="sectionHeadActions">
              <small className="num">{campusJobs.length} 项</small>
              {relayState?.mode === 'client' && api?.syncCampusAiChanges && (
                <button
                  type="button"
                  className="pillBtn mini accent"
                  disabled={syncingCampus}
                  onClick={handleSyncCampusChanges}
                >
                  {syncingCampus ? <Loader2 className="spin" /> : <RefreshCw />}
                  {syncingCampus ? '同步中…' : '同步主机成果'}
                </button>
              )}
            </div>
          </div>
          {!campusJobs.length ? (
            <div className="inlineEmpty">
              当前没有校园主机 AI 任务记录。可点击右上角「同步主机成果」拉取校园主机新生成的摘要、转写或知识库。
            </div>
          ) : (
            <div className="taskList">
              {campusJobs.map((job) => {
                const pct = Math.round(Math.min(1, Math.max(0, Number(job.progress) || 0)) * 100)
                const needsSync = job.state === 'complete' && (Boolean(job.retryable) || job.imported === false)
                const stageText = job.error
                  ? apiErrorText(job.error)
                  : needsSync
                    ? '校园端已生成，待同步到本机'
                    : (CAMPUS_STAGE_LABELS[job.stage] || CAMPUS_JOB_LABELS[job.state] || job.state)
                const chipCls = needsSync ? 'warn' : (job.state === 'complete' ? 'completed' : (job.state || 'queued'))
                const chipLabel = needsSync ? '待同步' : (CAMPUS_JOB_LABELS[job.state] || job.state)
                const lecCount = Number(job.lectureCount) || (Array.isArray(job.lectureIds) ? job.lectureIds.length : 0)
                const titlePreview = Array.isArray(job.titles) && job.titles.length
                  ? job.titles.slice(0, 2).join('、') + (job.titles.length > 2 ? ' 等' : '')
                  : ''
                return (
                  <article className="taskCard" key={job.id}>
                    <div className="taskMeta">
                      <div>
                        <div className="campusJobTitleRow">
                          <b>{job.name || '校园主机 AI 任务'}</b>
                          <span className="stepTag">{job.role === 'host' ? '对端提交' : '校园主机'}</span>
                        </div>
                        <small>{stageText}</small>
                        {(lecCount > 0 || titlePreview) && (
                          <span className="campusJobSub num">
                            {lecCount > 0 ? `${lecCount} 讲` : ''}
                            {lecCount > 0 && titlePreview ? ' · ' : ''}
                            {titlePreview}
                          </span>
                        )}
                      </div>
                      <span className={'stateChip ' + chipCls}>{chipLabel}</span>
                    </div>
                    <div className="taskBar">
                      <div className="track">
                        <div className="fill" style={{ width: pct + '%' }} />
                      </div>
                      <small className="num">{pct}%</small>
                    </div>
                    {(job.retryable || needsSync || (['queued', 'running'].includes(job.state) && !['syncing', 'cancelling'].includes(job.stage))) && (
                      <div className="taskActions">
                        {(job.retryable || needsSync)
                          ? <button className="pillBtn mini accent" onClick={() => runAction(() => api.retryCampusAiImport(job.id), '已触发成果同步')}>
                            {job.state === 'complete' ? '立即同步到本机' : '重试同步'}
                          </button>
                          : <button className="pillBtn mini" onClick={() => runAction(() => api.cancelCampusAiJob(job.id), '已请求取消校园主机任务')}>取消</button>}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}
      <section className="storageStrip" aria-label="磁盘占用与缓存设置">
        <div className="storageCard">
          <span className="storageLabel">
            <HardDrive />
            分块缓存占用
          </span>
          <strong className="num">{formatBytes(cache.bytes || 0)}</strong>
          <small className="num">
            {cache.files || 0} 项资产 · {cache.chunkCount || 0} 分片
          </small>
        </div>
        <div className="storageCard">
          <span className="storageLabel">
            <Layers />
            资产分布
          </span>
          <strong className="num">{cache.ephemeralCount || 0}<small> 临时</small></strong>
          <small className="num">
            固定 {cache.pinnedCount || 0} · 已导出 {cache.exportedCount || 0}
          </small>
        </div>
        <div className="storageCard wide">
          <span className="storageLabel">
            <FolderOpen />
            导出下载目录
          </span>
          <p className="dirText" title={storage?.downloadDir || ''}>
            {storage?.downloadDir || '尚未配置'}
          </p>
          <div className="storageActions">
            <button className="pillBtn" onClick={openDir}>{openFolderLabel}</button>
            <button className="pillBtn" onClick={changeDir}>更改目录</button>
            <button className="pillBtn accent" disabled={cleaning} onClick={handleCleanup}>
              {cleaning ? '清理中…' : '清理临时缓存'}
            </button>
          </div>
        </div>
        <div className="storageToggleRow">
          <span>
            <b>导出后自动释放缓存分片</b>
            <small>减少同一课程的本地重复占用</small>
          </span>
          <button
            role="switch"
            className="miniSwitch"
            aria-label="导出后自动释放缓存分片"
            aria-checked={releaseAfter}
            onClick={toggleReleaseAfter}
          >
            <i />
          </button>
        </div>
      </section>

      <section className="queueSection">
        <div className="sectionHead">
          <h3>批量流水线</h3>
          <small className="num">{pipelineJobs.length} 个任务</small>
        </div>
        {!pipelineJobs.length ? (
          <div className="inlineEmpty">
            暂无批量任务。点击右上角「新建批量任务」，或在课程目录中对整天课程一键发起下载或免下载总结。
          </div>
        ) : (
          <div className="taskList">
            {pipelineJobs.map((job) => {
              const sum = job.summary || {}
              const pct = Math.round(Math.min(1, Math.max(0, Number(sum.progress) || 0)) * 100)
              const open = expandedJob === job.id
              const items = Array.isArray(job.items) ? job.items : []
              const steps = Array.isArray(job.steps) ? job.steps : []
              return (
                <article className="pipelineCard" key={job.id}>
                  <div className="pipelineTop">
                    <div className="pipelineMain">
                      <button
                        className="jobTitleBtn"
                        onClick={() => setExpandedJob(open ? null : job.id)}
                      >
                        {open ? <ChevronDown /> : <ChevronRight />}
                        <b>{job.name || '批处理任务'}</b>
                      </button>
                      <div className="chipRow">
                        <span className={'stateChip ' + (job.status || 'queued')}>
                          {JOB_STATUS_LABELS[job.status] || job.status}
                        </span>
                        {steps.map((s) => (
                          <span className="stepTag" key={s}>
                            {STEP_LABELS[s] || s}
                          </span>
                        ))}
                        {job.options?.streamNoCache && (
                          <span className="stepTag stream">免下载流式</span>
                        )}
                      </div>
                    </div>
                    <div className="taskActions">
                      {['queued', 'running'].includes(job.status) && (
                        <button
                          className="pillBtn mini"
                          onClick={() => runAction(async () => {
                            await api.pausePipelineJob(job.id)
                            refreshPipeline()
                          }, '已暂停')}
                        >
                          暂停
                        </button>
                      )}
                      {job.status === 'paused' && (
                        <button
                          className="pillBtn mini accent"
                          onClick={() => runAction(async () => {
                            await api.resumePipelineJob(job.id)
                            refreshPipeline()
                          }, '已继续')}
                        >
                          继续
                        </button>
                      )}
                      {(sum.failed || 0) > 0 && (
                        <button
                          className="pillBtn mini"
                          onClick={() => runAction(async () => {
                            await api.retryPipelineJob(job.id)
                            refreshPipeline()
                          }, '已重试失败项')}
                        >
                          重试失败
                        </button>
                      )}
                      {!['completed', 'cancelled'].includes(job.status) && (
                        <button
                          className="pillBtn mini"
                          onClick={() => runAction(async () => {
                            await api.cancelPipelineJob(job.id)
                            refreshPipeline()
                          }, '已取消')}
                        >
                          取消
                        </button>
                      )}
                      <button
                        className="pillBtn mini danger"
                        onClick={() => runAction(async () => {
                          await api.removePipelineJob(job.id)
                          refreshPipeline()
                        }, '已移除任务')}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                  <div className="taskBar">
                    <div className="track">
                      <i style={{ width: pct + '%' }} />
                    </div>
                    <small className="num">
                      {pct}% · 完成 {sum.completed || 0}/{sum.total || 0}
                      {(sum.running || 0) > 0 ? ` · 运行 ${sum.running}` : ''}
                      {(sum.retryWait || 0) > 0 ? ` · 等待重试 ${sum.retryWait}` : ''}
                      {(sum.blockedAuth || 0) > 0 ? ` · 需重登 ${sum.blockedAuth}` : ''}
                      {(sum.paused || 0) > 0 ? ` · 已暂停 ${sum.paused}` : ''}
                      {(sum.failed || 0) > 0 ? ` · 失败 ${sum.failed}` : ''}
                      {(sum.cancelled || 0) > 0 ? ` · 已取消 ${sum.cancelled}` : ''}
                    </small>
                  </div>
                  {open && items.length > 0 && (
                    <div className="pipelineItems">
                      {items.map((item) => {
                        const itemPct = Math.round(Math.min(1, Math.max(0, Number(item.progress) || 0)) * 100)
                        const attempts = Number(item.attempts || 0)
                        const maxAttempts = Number(item.maxAttempts || job.maxAttempts || 3)
                        const retryHint = item.status === 'retry_wait' ? formatRetryWait(item.nextRetryAt) : ''
                        const errMsg = item.errorMessage || item.error
                        return (
                          <div className="pipeItem" key={item.id}>
                            <span className="pipeItemTitle">{item.title || item.lectureId}</span>
                            <span className="pipeMiniBar">
                              <span className="track"><i style={{ width: itemPct + '%' }} /></span>
                              <small className="num">{itemPct}%</small>
                            </span>
                            <span className="pipeMeta num">
                              {item.date || ''}
                              {item.currentStep ? `${item.date ? ' · ' : ''}${STEP_LABELS[item.currentStep] || item.currentStep}` : ''}
                              {attempts > 0 ? ` · 尝试 ${attempts}/${maxAttempts}` : ''}
                              {retryHint ? ` · ${retryHint}` : ''}
                            </span>
                            <span className={'stateChip mini ' + (item.status || 'queued')}>
                              {JOB_STATUS_LABELS[item.status] || item.status}
                            </span>
                            {errMsg && <span className="pipeErr">{apiErrorText(errMsg)}</span>}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="queueSection">
        <div className="sectionHead">
          <h3>下载队列</h3>
          <small className="num">{downloads.length} 项</small>
        </div>
        {!downloads.length ? (
          <div className="inlineEmpty">当前没有导出下载任务。</div>
        ) : (
          <div className="taskList">
            {downloads.map((task) => {
              const p = task.progress || {}
              const pct = Math.round(Math.min(1, Math.max(0, Number(p.overall) || 0)) * 100)
              return (
                <article className="taskCard" key={task.id}>
                  <div className="taskMeta">
                    <div>
                      <b>{task.title || '录播导出'}</b>
                      <small className="num">
                        {task.trackLabel || task.mode || '主画面'} · {formatBytes(p.downloaded || 0)}
                        {p.total > 0 ? ` / ${formatBytes(p.total)}` : ''}
                        {p.speed > 0 ? ` · ${formatBytes(p.speed)}/s` : ''}
                      </small>
                    </div>
                    <span className={'stateChip ' + (task.state || 'queued')}>
                      {TASK_STATE_LABELS[task.state] || task.state}
                    </span>
                  </div>
                  <div className="taskBar">
                    <div className="track">
                      <i style={{ width: pct + '%' }} />
                    </div>
                    <small className="num">{pct}%</small>
                  </div>
                  <div className="taskActions">
                    {['downloading', 'queued', 'preparing'].includes(task.state) && (
                      <button
                        className="pillBtn mini"
                        onClick={() => runAction(() => api.pauseDownload(task.id))}
                      >
                        暂停
                      </button>
                    )}
                    {['paused', 'failed', 'error'].includes(task.state) && (
                      <button
                        className="pillBtn mini accent"
                        onClick={() => runAction(() => api.resumeDownload(task.id))}
                      >
                        继续
                      </button>
                    )}
                    {task.state === 'completed' && (
                      <>
                        <button
                          className="pillBtn mini accent"
                          onClick={() => playInApp(task)}
                        >
                          应用内播放
                        </button>
                        <button
                          className="pillBtn mini"
                          onClick={() => runAction(() => api.openDownloadFile(task.id))}
                        >
                          外部打开
                        </button>
                        <button
                          className="pillBtn mini"
                          onClick={() => runAction(() => api.showDownloadInFolder(task.id))}
                        >
                          {revealFolderLabel}
                        </button>
                      </>
                    )}
                    <button
                      className="pillBtn mini danger"
                      onClick={() => runAction(() => api.removeDownload(task.id), '已移除下载项')}
                    >
                      移除
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="queueSection">
        <div className="sectionHead">
          <h3>分块缓存任务</h3>
          <small className="num">{cacheTasks.length} 项</small>
        </div>
        {!cacheTasks.length ? (
          <div className="inlineEmpty">
            当前没有活跃的分块缓存任务。播放课程时会自动按需分片缓存。
          </div>
        ) : (
          <div className="taskList">
            {cacheTasks.map((task) => {
              const p = task.progress || {}
              const pct = Math.round(Math.min(1, Math.max(0, Number(p.overall) || 0)) * 100)
              return (
                <article className="taskCard" key={task.id}>
                  <div className="taskMeta">
                    <div>
                      <b>{task.title || '分块缓存'}</b>
                      <small className="num">
                        {task.trackLabel || task.mode || '主画面'} · {formatBytes(p.downloaded || 0)}
                        {p.total > 0 ? ` / ${formatBytes(p.total)}` : ''}
                        {p.speed > 0 ? ` · ${formatBytes(p.speed)}/s` : ''}
                      </small>
                    </div>
                    <span className={'stateChip ' + (task.state || 'queued')}>
                      {TASK_STATE_LABELS[task.state] || task.state}
                    </span>
                  </div>
                  <div className="taskBar">
                    <div className="track">
                      <i style={{ width: pct + '%' }} />
                    </div>
                    <small className="num">{pct}%</small>
                  </div>
                  <div className="taskActions">
                    {['downloading', 'queued', 'preparing'].includes(task.state) && (
                      <button
                        className="pillBtn mini"
                        onClick={() => runAction(() => api.pauseCache(task.id))}
                      >
                        暂停
                      </button>
                    )}
                    {['paused', 'failed', 'error'].includes(task.state) && (
                      <button
                        className="pillBtn mini accent"
                        onClick={() => runAction(() => api.resumeCache(task.id))}
                      >
                        继续
                      </button>
                    )}
                    <button
                      className="pillBtn mini danger"
                      onClick={() => runAction(() => api.removeCache(task.id), '已移除缓存任务')}
                    >
                      移除
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {creating && (
        <PipelineModal
          close={() => setCreating(false)}
          onCreated={() => {
            refreshPipeline()
            refreshStorage()
          }}
        />
      )}
    </div>
  )
}

const root = createRoot(document.getElementById('app'))
async function start() {
  const [bootstrap, cached, settings] = await Promise.all([
    api.bootstrap(),
    api.getCourseLibrary(),
    api.getSettings?.().catch(() => null),
  ])
  const { user, startupError, secureStorageAvailable } = bootstrap
  if (startupError) throw new Error(startupError)
  const theme = settings?.uiTheme
  const explicitTheme = theme === 'dark' || theme === 'light' ? theme : null
  const initialTheme = explicitTheme || systemTheme()
  document.documentElement.dataset.theme = initialTheme
  let account = userName(user)
  const initial = { state: adapt(cached), snapshot: cached }
  let current = cached
  function draw(online, snapshot) {
    if (snapshot) current = snapshot
    root.render(
      <App
        initial={initial}
        snapshot={current}
        account={account}
        online={online}
        refresh={refresh}
        initialTheme={initialTheme}
        explicitTheme={explicitTheme}
        secureStorageAvailable={secureStorageAvailable}
      />,
    )
  }
  async function refresh(background = false) {
    await api.listCourses({ requireOnline: true })
    const snapshot = await api.getCourseLibrary()
    if (!background) account = userName((await api.bootstrap()).user)
    draw(true, snapshot)
  }
  draw(false)
  if (account) refresh(true).catch(error => {
    if (needLogin(error)) {
      account = ''
      draw(false)
    }
  })
}
start().catch(() =>
  root.render(
    <div className="empty">
      <p>无法打开课程库</p>
      <button className="quiet" onClick={() => location.reload()}>
        重新加载
      </button>
    </div>,
  ),
)
