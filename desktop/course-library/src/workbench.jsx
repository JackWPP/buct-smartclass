import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { api, apiErrorText, mutateLessonTags, isMac, revealFolderLabel } from './library.js'
import { useApp, Modal, Pop, Choice, time, formatElapsed, formatShortTime } from './common.jsx'
import { Stroke } from './drawings.jsx'
import {
  AlertCircle,
  Sparkles,
  NotebookPen,
  FileText,
  GitBranch,
  HelpCircle,
  Download,
  ChevronDown,
  ChevronRight,
  Camera,
  Trash2,
  PenLine,
  FolderOpen,
  Play,
  Loader2,
  Square,
  Search,
  Send,
  Settings,
  CheckCircle2,
  Tag,
  Plus,
  X,
  Image as ImageIcon,
  Clock3,
} from './icons.jsx'

const SUMMARY_PHASE_LABELS = {
  loading: '准备资料',
  queued: '排队中',
  running: '处理中',
  frames: '抽取关键画面',
  audio: '提取音频',
  transcribe: '语音转写',
  vision: '画面理解',
  synthesize: '生成导读',
  summarize: '生成导读',
  syncing: '同步成果',
}

const FALLBACK_KIND_LABELS = {
  extractive: '已回退原文摘录模式',
  local_extractive: '已回退原文摘录模式',
  transcript_only: '仅使用语音转写回退',
  vision_only: '仅使用画面理解回退',
  partial: '部分结果回退',
}

const EXPORT_FORMATS = [
  ['markdown', 'Markdown 复习笔记 (.md)'],
  ['obsidian', 'Obsidian 双链笔记 (.md)'],
  ['zip', '完整学习包 (.zip)'],
  ['json', '结构化数据 (.json)'],
  ['srt', 'SRT 字幕 (.srt)'],
  ['vtt', 'WebVTT 字幕 (.vtt)'],
  ['markmap', 'Markmap 思维导图 (.md)'],
]

function parseTimestamp(value) {
  const parts = String(value || '').split(':').map((p) => Number(p))
  if (!parts.length || parts.some((p) => !Number.isFinite(p))) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

function highlightMatch(text, query) {
  const src = String(text || '')
  const q = String(query || '').trim()
  if (!q) return src
  const lower = src.toLowerCase()
  const ql = q.toLowerCase()
  const out = []
  let idx = 0
  let hit = lower.indexOf(ql, idx)
  let key = 0
  while (hit >= 0) {
    if (hit > idx) out.push(src.slice(idx, hit))
    out.push(<mark key={key++}>{src.slice(hit, hit + q.length)}</mark>)
    idx = hit + q.length
    hit = lower.indexOf(ql, idx)
  }
  if (idx < src.length) out.push(src.slice(idx))
  return out
}

function EvidenceThumb({ lectureId, evId, onJump }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  const isFrame = /^F\d{3,}$/.test(evId)

  useEffect(() => {
    if (!isFrame || !lectureId || !api?.readEvidenceImage) return
    let stopped = false
    api.readEvidenceImage(lectureId, evId)
      .then((url) => { if (!stopped && url) setSrc(url) })
      .catch(() => { if (!stopped) setFailed(true) })
    return () => { stopped = true }
  }, [lectureId, evId, isFrame])

  if (!isFrame) {
    return (
      <button type="button" className="evPill" onClick={() => onJump(evId)}>
        依据 {evId}
      </button>
    )
  }
  if (failed) {
    return (
      <button type="button" className="evPill" onClick={() => onJump(evId)}>
        <ImageIcon />
        {evId}
      </button>
    )
  }
  return (
    <button
      type="button"
      className="evThumb"
      onClick={() => onJump(evId, src)}
      title={`查看关键帧依据 ${evId}`}
    >
      {src ? <img src={src} alt={`依据 ${evId}`} loading="lazy" /> : <span className="evPh" />}
      <span>{evId}</span>
    </button>
  )
}

function buildFallbackMindmap(result, fallbackTitle) {
  if (result?.mindmap?.children?.length) return result.mindmap
  const children = []
  if (result?.sections?.length) {
    children.push({
      title: '课堂时间线',
      children: result.sections.map((sec) => ({
        title: sec.title || '章节',
        startMs: sec.startMs ?? (parseTimestamp(sec.start) != null ? parseTimestamp(sec.start) * 1000 : null),
        children: sec.summary ? [{ title: sec.summary.length > 72 ? sec.summary.slice(0, 72) + '…' : sec.summary, children: [] }] : [],
      })),
    })
  }
  if (result?.keyPoints?.length) {
    children.push({
      title: '核心知识点',
      children: result.keyPoints.slice(0, 12).map((p) => ({ title: p, children: [] })),
    })
  }
  if (result?.terms?.length) {
    children.push({
      title: '重要术语',
      children: result.terms.slice(0, 10).map((t) => ({ title: `${t.term}：${t.explanation}`, children: [] })),
    })
  }
  return { title: result?.mindmap?.title || fallbackTitle || '课程导图', children }
}

function MindmapBranch({ node, depth, collapsed, toggleNode, onSeek }) {
  const pathKey = node.__key
  const hasKids = Array.isArray(node.children) && node.children.length > 0
  const isClosed = collapsed.has(pathKey)
  const sec = node.startMs != null && Number.isFinite(Number(node.startMs)) ? Number(node.startMs) / 1000 : null

  return (
    <li className={'mmItem depth' + Math.min(depth, 4)}>
      <div className="mmNodeRow">
        {hasKids ? (
          <button
            type="button"
            className="mmToggle"
            aria-label={isClosed ? '展开节点' : '折叠节点'}
            aria-expanded={!isClosed}
            onClick={() => toggleNode(pathKey)}
          >
            {isClosed ? <ChevronRight /> : <ChevronDown />}
          </button>
        ) : (
          <span className="mmLeafDot" aria-hidden="true" />
        )}
        <div
          className={'mmCard ' + (sec != null ? 'clickable' : '')}
          onClick={() => {
            if (sec != null) onSeek(sec)
            else if (hasKids) toggleNode(pathKey)
          }}
        >
          <span className="mmTitle">{node.title || '未命名节点'}</span>
          {sec != null && (
            <button
              type="button"
              className="mmTime num"
              onClick={(e) => { e.stopPropagation(); onSeek(sec) }}
            >
              {time(sec)}
            </button>
          )}
          {hasKids && isClosed && <small className="mmCount num">{node.children.length}</small>}
        </div>
      </div>
      {hasKids && !isClosed && (
        <ul className="mmChildren">
          {node.children.map((child, idx) => (
            <MindmapBranch
              key={child.__key || idx}
              node={child}
              depth={depth + 1}
              collapsed={collapsed}
              toggleNode={toggleNode}
              onSeek={onSeek}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

function keyMindmap(node, prefix = 'r') {
  if (!node) return null
  return {
    ...node,
    __key: prefix,
    children: (node.children || []).map((c, idx) => keyMindmap(c, `${prefix}.${idx}`)),
  }
}

function ScreenshotThumb({ shot, onOpen, onJump }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let stopped = false
    api?.readScreenshot?.(shot.id)
      .then((url) => { if (!stopped && url) setSrc(url) })
      .catch(() => {})
    return () => { stopped = true }
  }, [shot.id])

  const sec = (Number(shot.positionMs) || 0) / 1000
  return (
    <div className="shotCard">
      <button type="button" className="shotImgBtn" onClick={() => onOpen(shot, src)} title="查看大图">
        {src ? <img src={src} alt={`截图 ${time(sec)}`} loading="lazy" /> : <span className="shotPh" />}
      </button>
      <div className="shotMeta">
        <button type="button" className="shotTime num" onClick={() => onJump(sec)}>
          <Play fill="currentColor" />
          {time(sec)}
        </button>
      </div>
    </div>
  )
}

export function StudyWorkbench({
  c,
  i,
  lesson,
  lectureId,
  currentTime,
  playbackRequest,
  onSeek,
  summary,
  summaryBusy,
  summaryLive,
  globalSummaryBusy: globalSummaryBusyProp,
  onGenerateSummary,
  onCancelSummary,
  onOpenSettings,
  captureRef,
  onRequestEditNote,
  onTagsChanged,
}) {
  const { state: s, update, notify, remove, globalSummaryBusy: globalSummaryBusyCtx, aiExecution } = useApp()
  const globalSummaryBusy = globalSummaryBusyProp ?? globalSummaryBusyCtx
  const [tab, setTab] = useState('guide')
  const [screenshots, setScreenshots] = useState([])
  const [capturing, setCapturing] = useState(false)
  const [lightbox, setLightbox] = useState(null) // { kind: 'shot'|'evidence', title, src, sec, shotId }

  // Note composer inside workbench
  const [draft, setDraft] = useState('')
  const [stamp, setStamp] = useState(null)
  const [editingNote, setEditingNote] = useState(null)
  const [confirmDel, setConfirmDel] = useState(null)
  const noteInputRef = useRef(null)

  // Tags editor
  const [tagInput, setTagInput] = useState('')
  const [tagBusy, setTagBusy] = useState(false)

  // Transcript
  const [tQuery, setTQuery] = useState('')
  const [tFollow, setTFollow] = useState(true)
  const [activeSegId, setActiveSegId] = useState('')
  const [transcriptLimit, setTranscriptLimit] = useState(600)
  const activeSegRef = useRef(null)

  // Elapsed timer for active generation
  const [nowTick, setNowTick] = useState(() => Date.now())
  const busyStartRef = useRef(Date.now())

  // Mindmap
  const [collapsed, setCollapsed] = useState(() => new Set())

  // Review & QA
  const [revealed, setRevealed] = useState(() => new Set())
  const [reviewStatus, setReviewStatus] = useState(() => ({}))
  const [question, setQuestion] = useState('')
  const [qaBusy, setQaBusy] = useState(false)
  const [qaResult, setQaResult] = useState(null)
  const [qaError, setQaError] = useState('')

  const lectureNotes = useMemo(
    () => (s.notes || []).filter((n) => n.tile === c.tile && n.i === i).sort((a, b) => a.at - b.at),
    [s.notes, c.tile, i],
  )

  const loadScreenshots = useCallback(async () => {
    if (!lectureId || !api?.listScreenshots) return setScreenshots([])
    try {
      const list = await api.listScreenshots(lectureId)
      setScreenshots(Array.isArray(list) ? list : [])
    } catch {
      setScreenshots([])
    }
  }, [lectureId])

  useEffect(() => {
    loadScreenshots()
    setDraft('')
    setStamp(null)
    setEditingNote(null)
    setRevealed(new Set())
    setReviewStatus({})
    setQaResult(null)
    setQaError('')
    setQuestion('')
    setTQuery('')
    setTranscriptLimit(600)
    setCollapsed(new Set())
  }, [lectureId, loadScreenshots])

  useEffect(() => {
    if (!summaryBusy) return
    busyStartRef.current = summaryLive?.startedAt || Date.now()
    setNowTick(Date.now())
    const id = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [summaryBusy, summaryLive?.startedAt])

  // Load persisted review statuses when summary loads
  const questionItems = useMemo(() => {
    if (summary?.questionItems?.length) return summary.questionItems
    return (summary?.questions || []).map((q) => ({ question: q, answer: '', evidence: [] }))
  }, [summary])

  useEffect(() => {
    if (!lectureId || !questionItems.length || !api?.getReviewStatus) return
    let stopped = false
    Promise.all(
      questionItems.map((_, idx) => api.getReviewStatus(lectureId, idx).catch(() => null)),
    ).then((rows) => {
      if (stopped) return
      const next = {}
      rows.forEach((row, idx) => {
        const st = row?.data?.status || row?.status
        if (st === 'mastered' || st === 'again') next[idx] = st
      })
      setReviewStatus(next)
    })
    return () => { stopped = true }
  }, [lectureId, questionItems.length])

  const focusNote = useRef(false)
  useEffect(() => {
    if (!onRequestEditNote) return
    focusNote.current = true
    setTab('notes')
    if (onRequestEditNote.note) {
      setEditingNote(onRequestEditNote.note)
      setDraft(onRequestEditNote.note.text)
      setStamp(onRequestEditNote.note.at)
    } else {
      setEditingNote(null)
      setStamp(onRequestEditNote.at ?? currentTime ?? 0)
    }
  }, [onRequestEditNote?.nonce])

  useEffect(() => {
    if (tab !== 'notes' || !focusNote.current) return
    noteInputRef.current?.focus()
    focusNote.current = false
  }, [tab, onRequestEditNote?.nonce])

  // Transcript segments & follow
  const segments = summary?.transcript?.segments || []
  const filteredSegments = useMemo(() => {
    const q = tQuery.trim().toLowerCase()
    if (!q) return segments
    return segments.filter((seg) => String(seg.text || '').toLowerCase().includes(q))
  }, [segments, tQuery])

  useEffect(() => {
    if (tab !== 'transcript' || !segments.length) return
    const ms = (Number(currentTime) || 0) * 1000
    let active = segments[0]
    for (const seg of segments) {
      if (Number(seg.startMs) <= ms) active = seg
      else break
    }
    if (active?.id && active.id !== activeSegId) {
      setActiveSegId(active.id)
      if (tFollow) {
        requestAnimationFrame(() => activeSegRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
      }
    }
  }, [currentTime, tab, segments, tFollow, activeSegId])

  const mindmapTree = useMemo(
    () => keyMindmap(buildFallbackMindmap(summary, lesson?.title || c.name)),
    [summary, lesson?.title, c.name],
  )

  async function handleSaveNote() {
    const text = draft.trim()
    if (!text || !lesson?.raw?.NewID) return
    const at = stamp ?? currentTime ?? 0
    try {
      const patch = { body: text, positionMs: Math.round(at * 1000), draft: false }
      const saved = editingNote
        ? await api.updateNote(editingNote.id, patch)
        : await api.createNote({ ...patch, newId: lesson.raw.NewID })
      const nextNote = { tile: c.tile, i, id: saved.id, text, at }
      update((old) => ({ notes: [nextNote, ...old.notes.filter((n) => n.id !== nextNote.id)] }))
      setDraft('')
      setStamp(null)
      setEditingNote(null)
      notify(editingNote ? '笔记已更新' : '笔记已保存')
    } catch (e) {
      notify(apiErrorText(e, '保存笔记失败'))
    }
  }

  useEffect(() => {
    if (!captureRef) return
    captureRef.current = handleCapture
    return () => { captureRef.current = null }
  })

  async function handleCapture() {
    if (capturing || !api?.captureScreenshot || !lectureId) return
    setCapturing(true)
    try {
      const req = playbackRequest?.(Math.round((currentTime || 0) * 1000)) || {
        newId: lectureId,
        positionMs: Math.round((currentTime || 0) * 1000),
      }
      const shot = await api.captureScreenshot(req)
      if (shot) {
        setScreenshots((old) => [...old, shot].sort((a, b) => (a.positionMs || 0) - (b.positionMs || 0)))
        setTab('notes')
        notify('已截取当前画面')
      }
    } catch (e) {
      notify(apiErrorText(e, '截图失败'))
    } finally {
      setCapturing(false)
    }
  }

  async function handleDeleteScreenshot(id) {
    try {
      await api.deleteScreenshot(id)
      setScreenshots((old) => old.filter((x) => x.id !== id))
      setLightbox(null)
      notify('截图已删除')
    } catch (e) {
      notify(apiErrorText(e, '删除截图失败'))
    }
  }

  async function handleRevealScreenshot(id) {
    try {
      await api.revealScreenshot(id)
    } catch (e) {
      notify(apiErrorText(e, '无法打开截图目录'))
    }
  }

  async function handleExport(format) {
    if (!lectureId || !api?.exportStudy) return
    if (!hasGuide) {
      notify('请先生成 AI 导读与总结后再导出')
      return
    }
    try {
      const res = await api.exportStudy(lectureId, format)
      if (res?.path) notify('已导出：' + res.path.split(/[\\/]/).pop())
    } catch (e) {
      notify(apiErrorText(e, '导出失败'))
    }
  }

  async function handleJumpEvidence(evId, imgSrc = '') {
    const ev = (summary?.evidence || []).find((x) => x.id === evId)
    const seg = segments.find((x) => x.id === evId)
    const sec = Number(seg?.startMs ?? ev?.startMs ?? (ev?.time != null ? ev.time * 1000 : NaN)) / 1000
    if (/^F\d{3,}$/.test(evId)) {
      let src = imgSrc
      if (!src && api?.readEvidenceImage) {
        try { src = await api.readEvidenceImage(lectureId, evId) } catch {}
      }
      if (Number.isFinite(sec)) onSeek(sec)
      if (src) {
        setLightbox({ kind: 'evidence', title: `证据关键帧 ${evId}${Number.isFinite(sec) ? ' · ' + time(sec) : ''}`, src, sec: Number.isFinite(sec) ? sec : null })
      }
      return
    }
    if (Number.isFinite(sec)) onSeek(sec)
    if (seg) {
      setTQuery('')
      setTab('transcript')
      setActiveSegId(evId)
      requestAnimationFrame(() => activeSegRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    }
  }

  async function handleSetReview(idx, status) {
    if (!lectureId || !api?.setReviewStatus) return
    try {
      await api.setReviewStatus(lectureId, idx, status)
      setReviewStatus((old) => ({ ...old, [idx]: status }))
    } catch (e) {
      notify(apiErrorText(e, '保存复习状态失败'))
    }
  }

  async function handleAsk(e) {
    e.preventDefault()
    const q = question.trim()
    if (!q || qaBusy || !lectureId || !api?.askStudyQuestion) return
    setQaBusy(true)
    setQaError('')
    setQaResult(null)
    try {
      const res = await api.askStudyQuestion(lectureId, q)
      setQaResult(res)
    } catch (err) {
      setQaError(apiErrorText(err, '问答失败，请先生成转写与总结'))
    } finally {
      setQaBusy(false)
    }
  }

  async function handleAddTag(e) {
    e?.preventDefault?.()
    const tag = tagInput.trim()
    if (!tag || tagBusy || !lectureId || !api?.addTag) return
    setTagBusy(true)
    try {
      const res = await api.addTag(lectureId, tag)
      mutateLessonTags(c.tile, i, res?.tags || [...(lesson.tags || []), tag])
      setTagInput('')
      onTagsChanged?.()
    } catch (err) {
      notify(apiErrorText(err, '添加标签失败'))
    } finally {
      setTagBusy(false)
    }
  }

  async function handleRemoveTag(tag) {
    if (tagBusy || !lectureId || !api?.removeTag) return
    setTagBusy(true)
    try {
      const res = await api.removeTag(lectureId, tag)
      mutateLessonTags(c.tile, i, res?.tags || (lesson.tags || []).filter((t) => t !== tag))
      onTagsChanged?.()
    } catch (err) {
      notify(apiErrorText(err, '移除标签失败'))
    } finally {
      setTagBusy(false)
    }
  }

  function toggleMmNode(key) {
    setCollapsed((old) => {
      const next = new Set(old)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function collapseLevel2() {
    const keys = new Set()
    for (const child of mindmapTree?.children || []) {
      for (const grand of child.children || []) {
        if (grand.children?.length) keys.add(grand.__key)
      }
    }
    setCollapsed(keys)
  }

  const hasGuide = Boolean(summary && (summary.overview || (summary.sections && summary.sections.length > 0)))
  const transcriptCount = summary?.transcript?.segments?.length || summary?.transcript?.chunks?.length || 0
  const hasTranscript = transcriptCount > 0

  const guideProgress = Number.isFinite(Number(summaryLive?.progress))
    ? Math.max(0, Math.min(100, Math.round(Number(summaryLive.progress) * 100)))
    : 0
  const barWidth = guideProgress > 0 ? Math.max(2, guideProgress) : 0
  const livePhaseLabel = summaryLive?.phase ? (SUMMARY_PHASE_LABELS[summaryLive.phase] || summaryLive.phase) : ''
  const liveExecutionLabel = summaryLive?.execution === 'campus' ? '校园主机' : '本机'
  const liveElapsedMs = summaryBusy ? Math.max(0, nowTick - (summaryLive?.startedAt || busyStartRef.current)) : 0
  const otherSummaryLocked = Boolean(
    globalSummaryBusy
    && globalSummaryBusy.activeId
    && globalSummaryBusy.activeId !== lectureId
    && aiExecution !== 'campus',
  )
  const lockTooltip = globalSummaryBusy?.activeTitle
    ? `正在生成「${globalSummaryBusy.activeTitle}」，本机同时仅支持 1 讲生成`
    : '已有其他课时生成中，请等待完成或取消'
  const hasPersistentError = !summaryBusy && summaryLive?.status === 'error' && Boolean(summaryLive?.error)
  const persistentErrorText = hasPersistentError ? apiErrorText(summaryLive.error || summaryLive.message, '生成摘要失败') : ''

  const masteredCount = Object.values(reviewStatus).filter((v) => v === 'mastered').length
  const meta = summary?.meta || {}
  const degradeReasons = []
  if (meta.incompleteTranscript || summary?.transcript?.complete === false) degradeReasons.push('部分转写不完整')
  if (meta.visionFailed) degradeReasons.push('画面理解失败，已回退纯转写')
  if (meta.recoveredFromTruncation) degradeReasons.push('内容已从截断恢复')
  if (meta.transcriptTimePrecision === 'chunk') degradeReasons.push('时间戳为分块级精度')
  if (meta.fallbackKind) degradeReasons.push(FALLBACK_KIND_LABELS[meta.fallbackKind] || String(meta.fallbackKind))
  if (meta.degraded && !degradeReasons.length) degradeReasons.push('部分内容已降级生成')

  const generatedTimeText = formatShortTime(meta.generatedAt || meta.createdAt)
  const metaChips = [
    meta.model ? meta.model : '',
    meta.asrModel ? `ASR: ${meta.asrModel}` : '',
    meta.visionModel ? `视觉: ${meta.visionModel}` : '',
    meta.frameCount ? `${meta.frameCount} 帧` : '',
    meta.elapsedMs ? `耗时 ${formatElapsed(meta.elapsedMs)}` : '',
    meta.cached != null ? (meta.cached ? '缓存命中' : '新生成') : '',
    generatedTimeText,
  ].filter(Boolean)

  const TABS = [
    ['guide', 'AI 导读', Sparkles],
    ['notes', '笔记与截图', NotebookPen, lectureNotes.length + screenshots.length || null],
    ['transcript', '逐字稿', FileText, segments.length || null],
    ['mindmap', '思维导图', GitBranch],
    ['review', '自测与问答', HelpCircle, questionItems.length || null],
  ]

  const topTriggerLabel = otherSummaryLocked
    ? '已有其他课时生成中…'
    : hasGuide
      ? '重新生成'
      : hasTranscript
        ? '生成导读'
        : 'AI 转写/总结'

  return (
    <section className="workbench" aria-label="AI 学习工作台">
      <header className="wbHead">
        <div className="wbTabs" role="tablist" aria-label="学习工作台">
          {TABS.map(([key, label, Icon, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={tab === key ? 'on' : ''}
              onClick={() => setTab(key)}
            >
              <Icon />
              <span>{label}</span>
              {count != null && <small className="num">{count}</small>}
              {tab === key && <Stroke />}
            </button>
          ))}
        </div>
        <div className="wbActions">
          {summaryBusy ? (
            <button type="button" className="pillBtn" onClick={onCancelSummary}>
              <Square />
              取消生成
            </button>
          ) : (
            api?.generateSummary && (
              <button
                type="button"
                className="pillBtn accent"
                disabled={otherSummaryLocked}
                onClick={() => onGenerateSummary(Boolean(hasGuide))}
                title={otherSummaryLocked ? lockTooltip : '免下载流式抽取音频与关键帧生成导读'}
              >
                <Sparkles />
                {topTriggerLabel}
              </button>
            )
          )}
          <Pop
            label={hasGuide ? '导出学习包' : '请先生成 AI 导读与总结后再导出'}
            kind="wbExportBtn"
            disabled={!hasGuide}
            trigger={
              <>
                <Download />
                <span>导出</span>
                <ChevronDown />
              </>
            }
          >
            {EXPORT_FORMATS.map(([fmt, label]) => (
              <Choice key={fmt} action={() => handleExport(fmt)}>
                {label}
              </Choice>
            ))}
          </Pop>
        </div>
      </header>

      {summaryBusy && (
        <div className="guideState wbProgress">
          <div className="guideMeta">
            <Loader2 className="spin" />
            <div className="wbProgressBadges">
              <span className="stateChip mini running">{liveExecutionLabel}</span>
              {livePhaseLabel && <span className="stepTag">{livePhaseLabel}</span>}
            </div>
            <span>{summaryLive?.message || '正在免下载流式处理音视频…'}</span>
            <span className="push num">
              {liveElapsedMs >= 1000 ? `已耗时 ${formatElapsed(liveElapsedMs)} · ` : ''}
              {guideProgress}%
            </span>
          </div>
          <div className="track">
            <i style={{ width: barWidth + '%' }} />
          </div>
        </div>
      )}

      <div className="wbBody">
        {tab === 'guide' && (
          hasGuide ? (
            <div className="wbGuide">
              {hasPersistentError && (
                <div className="wbErrorCard" role="alert">
                  <AlertCircle />
                  <div className="wbErrorCopy">
                    <b>重新生成失败（当前显示上次保存的导读）</b>
                    <p>{persistentErrorText}</p>
                  </div>
                  <div className="wbErrorActions">
                    <button
                      type="button"
                      className="pillBtn accent"
                      disabled={otherSummaryLocked}
                      onClick={() => onGenerateSummary(true)}
                    >
                      重试
                    </button>
                    <button type="button" className="pillBtn" onClick={onOpenSettings}>
                      <Settings />
                      打开 AI 设置
                    </button>
                  </div>
                </div>
              )}
              {degradeReasons.length > 0 && (
                <div className="statusBanner warn wbDegradeBanner" role="status">
                  <AlertCircle className="bannerIcon" />
                  <div className="bannerCopy">
                    <b>本讲导读存在降级或信息不完整</b>
                    <small>{degradeReasons.join('；')}</small>
                  </div>
                  <div className="bannerActions">
                    <button
                      type="button"
                      className="pillBtn mini accent"
                      disabled={summaryBusy || otherSummaryLocked}
                      onClick={() => onGenerateSummary(true)}
                      title={otherSummaryLocked ? lockTooltip : '重新生成完整导读'}
                    >
                      重新生成
                    </button>
                  </div>
                </div>
              )}
              <p className="wbOverview">{summary.overview}</p>
              {metaChips.length > 0 && (
                <div className="wbChips">
                  {metaChips.map((chip, idx) => (
                    <span className="stepTag" key={`${chip}-${idx}`}>{chip}</span>
                  ))}
                </div>
              )}
              {meta.transcriptNote && (
                <p className="wbNote">语音转写提示：{meta.transcriptNote}</p>
              )}

              {summary.keyPoints?.length > 0 && (
                <div className="wbBlock">
                  <h4>关键知识点</h4>
                  <ul className="wbPoints">
                    {summary.keyPoints.map((pt, idx) => (
                      <li key={idx}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.sections?.length > 0 && (
                <div className="wbBlock">
                  <h4>课堂时间线</h4>
                  <div className="wbSections">
                    {summary.sections.map((sec, idx) => {
                      const secTime = sec.startMs != null ? Number(sec.startMs) / 1000 : parseTimestamp(sec.start)
                      const range = [sec.start, sec.end].filter(Boolean).join('–')
                      return (
                        <article className="wbSectionItem" key={idx}>
                          <div className="wbSecHead">
                            <b>{sec.title}</b>
                            {secTime != null ? (
                              <button type="button" className="stamp mini" onClick={() => onSeek(secTime)}>
                                <Play fill="currentColor" />
                                {range || time(secTime)}
                              </button>
                            ) : (
                              range && <small className="num">{range}</small>
                            )}
                          </div>
                          {sec.summary && <p>{sec.summary}</p>}
                          {sec.evidence?.length > 0 && (
                            <div className="evRow">
                              {sec.evidence.slice(0, 6).map((evId) => (
                                <EvidenceThumb
                                  key={evId}
                                  lectureId={lectureId}
                                  evId={evId}
                                  onJump={handleJumpEvidence}
                                />
                              ))}
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </div>
              )}

              {summary.terms?.length > 0 && (
                <div className="wbBlock">
                  <h4>术语与解释</h4>
                  <div className="wbTerms">
                    {summary.terms.map((t, idx) => (
                      <div className="wbTerm" key={idx}>
                        <b>{t.term}</b>
                        <span>{t.explanation}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {summary.limitations && <p className="wbNote">说明：{summary.limitations}</p>}
              <p className="wbDisclaimer">AI 生成内容仅供复习参考，请核对关键公式、数字与课堂原文。</p>
            </div>
          ) : hasTranscript ? (
            <div className="wbEmpty">
              {hasPersistentError && (
                <div className="wbErrorCard" role="alert" style={{ width: '100%', textAlign: 'left' }}>
                  <AlertCircle />
                  <div className="wbErrorCopy">
                    <b>AI 导读生成失败</b>
                    <p>{persistentErrorText}</p>
                  </div>
                  <div className="wbErrorActions">
                    <button
                      type="button"
                      className="pillBtn accent"
                      disabled={otherSummaryLocked}
                      onClick={() => onGenerateSummary(false)}
                    >
                      重试
                    </button>
                    <button type="button" className="pillBtn" onClick={onOpenSettings}>
                      <Settings />
                      打开 AI 设置
                    </button>
                  </div>
                </div>
              )}
              <FileText />
              <h4>已有语音转写（{transcriptCount} 句），尚未生成 AI 导读</h4>
              <p>可直接复用已有逐字稿快速生成结构化导读、思维导图与自测卡片，无需重新转写音频。</p>
              <div className="wbEmptyBtns">
                {api?.generateSummary && !summaryBusy && (
                  <button
                    type="button"
                    className="primary"
                    disabled={otherSummaryLocked}
                    title={otherSummaryLocked ? lockTooltip : undefined}
                    onClick={() => onGenerateSummary(false)}
                  >
                    <Sparkles />
                    {otherSummaryLocked ? '已有其他课时生成中…' : '基于现有转写生成 AI 导读'}
                  </button>
                )}
                <button type="button" className="quiet" onClick={() => setTab('transcript')}>
                  <FileText />
                  查看逐字稿
                </button>
                <button type="button" className="quiet" onClick={onOpenSettings}>
                  <Settings />
                  配置 AI 服务
                </button>
              </div>
            </div>
          ) : hasPersistentError ? (
            <div className="wbErrorCard" role="alert">
              <AlertCircle />
              <div className="wbErrorCopy">
                <b>AI 导读生成失败</b>
                <p>{persistentErrorText}</p>
              </div>
              <div className="wbErrorActions">
                {api?.generateSummary && (
                  <button
                    type="button"
                    className="pillBtn accent"
                    disabled={otherSummaryLocked}
                    title={otherSummaryLocked ? lockTooltip : undefined}
                    onClick={() => onGenerateSummary(false)}
                  >
                    {otherSummaryLocked ? '已有其他课时生成中…' : '重试'}
                  </button>
                )}
                <button type="button" className="pillBtn" onClick={onOpenSettings}>
                  <Settings />
                  打开 AI 设置
                </button>
              </div>
            </div>
          ) : (
            <div className="wbEmpty">
              <Sparkles />
              <h4>本讲尚未生成 AI 导读</h4>
              <p>{lesson.summary}</p>
              <div className="wbEmptyBtns">
                {api?.generateSummary && !summaryBusy && (
                  <button
                    type="button"
                    className="primary"
                    disabled={otherSummaryLocked}
                    title={otherSummaryLocked ? lockTooltip : undefined}
                    onClick={() => onGenerateSummary(false)}
                  >
                    <Sparkles />
                    {otherSummaryLocked ? '已有其他课时生成中…' : '开始免下载流式总结'}
                  </button>
                )}
                <button type="button" className="quiet" onClick={onOpenSettings}>
                  <Settings />
                  配置 AI 服务
                </button>
              </div>
            </div>
          )
        )}

        {tab === 'notes' && (
          <div className="wbNotes">
            <div className="wbComposer">
              <textarea
                ref={noteInputRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  if (stamp == null) setStamp(currentTime || 0)
                }}
                onFocus={() => { if (stamp == null) setStamp(currentTime || 0) }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handleSaveNote()
                }}
                placeholder={`记下当前时间点的理解、公式或疑问…（${isMac ? '⌘ + Enter' : 'Ctrl + Enter'} 保存）`}
                aria-label="学习笔记内容"
              />
              <div className="wbComposerBar">
                <button
                  type="button"
                  className="pillBtn"
                  onClick={() => setStamp(currentTime || 0)}
                  title="用当前播放时间更新时间戳"
                >
                  <Clock3 />
                  <span className="num">{time(stamp ?? currentTime ?? 0)}</span>
                </button>
                <button
                  type="button"
                  className="pillBtn"
                  disabled={capturing}
                  onClick={handleCapture}
                  title="截取当前视频画面"
                >
                  {capturing ? <Loader2 className="spin" /> : <Camera />}
                  {capturing ? '截图中…' : '截取画面'}
                </button>
                <div className="push" />
                {editingNote && (
                  <button
                    type="button"
                    className="pillBtn"
                    onClick={() => { setEditingNote(null); setDraft(''); setStamp(null) }}
                  >
                    取消
                  </button>
                )}
                <button type="button" className="pillBtn accent" disabled={!draft.trim()} onClick={handleSaveNote}>
                  {editingNote ? '更新笔记' : '保存笔记'}
                </button>
              </div>
            </div>

            <div className="wbBlock">
              <div className="wbSubHead">
                <h4>课时标签</h4>
                <small>用于课程库筛选与搜索</small>
              </div>
              <div className="tagEditor">
                {(lesson.tags || []).map((t) => (
                  <span className="tagChip editable" key={t}>
                    <Tag />
                    {t}
                    <button
                      type="button"
                      aria-label={'移除标签 ' + t}
                      disabled={tagBusy}
                      onClick={() => handleRemoveTag(t)}
                    >
                      <X />
                    </button>
                  </span>
                ))}
                <form className="tagAddForm" onSubmit={handleAddTag}>
                  <input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    placeholder="+ 添加标签"
                    aria-label="添加课时标签"
                  />
                  {tagInput.trim() && (
                    <button type="submit" className="tagAddBtn" disabled={tagBusy} aria-label="确认添加">
                      <Plus />
                    </button>
                  )}
                </form>
              </div>
            </div>

            <div className="wbBlock">
              <div className="wbSubHead">
                <h4>课堂截图</h4>
                <small className="num">{screenshots.length} 张</small>
              </div>
              {screenshots.length > 0 ? (
                <div className="shotStrip">
                  {screenshots.map((shot) => (
                    <ScreenshotThumb
                      key={shot.id}
                      shot={shot}
                      onJump={onSeek}
                      onOpen={(item, src) => setLightbox({
                        kind: 'shot',
                        title: `课堂截图 · ${time((Number(item.positionMs) || 0) / 1000)}`,
                        src,
                        sec: (Number(item.positionMs) || 0) / 1000,
                        shotId: item.id,
                      })}
                    />
                  ))}
                </div>
              ) : (
                <p className="wbMuted">还没有截图，播放时点击「截取画面」可保存板书或 PPT。</p>
              )}
            </div>

            <div className="wbBlock">
              <div className="wbSubHead">
                <h4>本讲笔记</h4>
                <small className="num">{lectureNotes.length} 条</small>
              </div>
              {lectureNotes.length > 0 ? (
                <div className="wbNoteList">
                  {lectureNotes.map((n) => (
                    <div className="note" key={n.id}>
                      <div>
                        <button type="button" className="stamp" onClick={() => onSeek(n.at)}>
                          <Play fill="currentColor" />
                          {time(n.at)}
                        </button>
                        <div className="push" />
                        <button
                          type="button"
                          aria-label="编辑笔记"
                          onClick={() => {
                            setEditingNote(n)
                            setDraft(n.text)
                            setStamp(n.at)
                            noteInputRef.current?.focus()
                          }}
                        >
                          <PenLine />
                        </button>
                        {confirmDel === n.id ? (
                          <>
                            <button type="button" onClick={() => setConfirmDel(null)}>取消</button>
                            <button type="button" className="red" onClick={() => { remove(n); setConfirmDel(null) }}>删除</button>
                          </>
                        ) : (
                          <button type="button" aria-label="删除笔记" onClick={() => setConfirmDel(n.id)}>
                            <Trash2 />
                          </button>
                        )}
                      </div>
                      <p>{n.text}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wbMuted">暂无笔记，保存后点击时间点即可回到对应画面。</p>
              )}
            </div>
          </div>
        )}

        {tab === 'transcript' && (
          <div className="wbTranscript">
            <div className="trToolbar">
              <label className="query trSearch">
                <Search />
                <input
                  value={tQuery}
                  onChange={(e) => setTQuery(e.target.value)}
                  placeholder="搜索逐字稿关键词…"
                />
                {tQuery && (
                  <button type="button" aria-label="清空搜索" onClick={() => setTQuery('')}>
                    <X />
                  </button>
                )}
              </label>
              <small className="num">{filteredSegments.length} / {segments.length} 句</small>
              <label className="trFollow">
                <span>跟随播放</span>
                <button
                  type="button"
                  role="switch"
                  className="miniSwitch"
                  aria-label="跟随播放"
                  aria-checked={tFollow}
                  onClick={() => setTFollow((v) => !v)}
                >
                  <i />
                </button>
              </label>
            </div>
            {segments.length === 0 ? (
              <p className="wbMuted">生成包含语音转写的 AI 导读后，这里会显示可搜索、可点击跳播的原文。</p>
            ) : filteredSegments.length === 0 ? (
              <p className="wbMuted">没有找到匹配的句子，换个关键词试试。</p>
            ) : (
              <>
                <div className="trList">
                  {filteredSegments.slice(0, transcriptLimit).map((seg) => {
                    const sec = (Number(seg.startMs) || 0) / 1000
                    const active = seg.id === activeSegId
                    return (
                      <button
                        type="button"
                        key={seg.id}
                        ref={active ? activeSegRef : null}
                        className={'trRow ' + (active ? 'active' : '')}
                        onClick={() => onSeek(sec)}
                      >
                        <span className="trTime num">{seg.start || time(sec)}</span>
                        <span className="trText">{highlightMatch(seg.text, tQuery)}</span>
                        <small className="trId">{seg.id}</small>
                      </button>
                    )
                  })}
                </div>
                {filteredSegments.length > transcriptLimit && (
                  <div className="trMoreBar">
                    <span className="num">当前显示前 {transcriptLimit} / {filteredSegments.length} 条转写</span>
                    <div className="trMoreBtns">
                      <button
                        type="button"
                        className="pillBtn mini"
                        onClick={() => setTranscriptLimit((n) => n + 600)}
                      >
                        再加载 600 条
                      </button>
                      <button
                        type="button"
                        className="pillBtn mini accent"
                        onClick={() => setTranscriptLimit(filteredSegments.length)}
                      >
                        显示全部
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'mindmap' && (
          <div className="wbMindmap">
            <div className="mmToolbar">
              <small>点击节点或时间点可跳播视频；点击箭头展开或折叠分支</small>
              <div className="mmBtns">
                <button type="button" className="pillBtn mini" onClick={() => setCollapsed(new Set())}>全部展开</button>
                <button type="button" className="pillBtn mini" onClick={collapseLevel2}>收起细节</button>
                <button type="button" className="pillBtn mini accent" disabled={!hasGuide} onClick={() => handleExport('markmap')}>
                  <Download />
                  Markmap MD
                </button>
              </div>
            </div>
            {mindmapTree?.children?.length ? (
              <div className="mmCanvas">
                <ul className="mmRoot">
                  <MindmapBranch
                    node={mindmapTree}
                    depth={0}
                    collapsed={collapsed}
                    toggleNode={toggleMmNode}
                    onSeek={onSeek}
                  />
                </ul>
              </div>
            ) : (
              <p className="wbMuted">生成包含章节或知识点的 AI 导读后，这里会渲染可折叠的纸墨风思维导图。</p>
            )}
          </div>
        )}

        {tab === 'review' && (
          <div className="wbReview">
            <div className="wbBlock">
              <div className="wbSubHead">
                <h4>课程追问</h4>
                <small>基于本讲转写原文检索并作答</small>
              </div>
              <form className="qaForm" onSubmit={handleAsk}>
                <input
                  className="fieldInput"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="例如：老师推导这个公式时用到了哪些假设？"
                  disabled={qaBusy}
                />
                <button type="submit" className="primary qaBtn" disabled={qaBusy || !question.trim()}>
                  {qaBusy ? <Loader2 className="spin" /> : <Send />}
                  提问
                </button>
              </form>
              {qaError && <p className="wbNote err">{qaError}</p>}
              {qaResult && (
                <div className="qaAnswer">
                  {qaResult.extractive && (
                    <span className="stateChip mini warn qaExtractiveBadge">原文摘录回退（未调用模型生成）</span>
                  )}
                  <p>{qaResult.answer}</p>
                  {qaResult.evidence?.length > 0 && (
                    <div className="evRow">
                      {qaResult.evidence.map((evId) => (
                        <button
                          type="button"
                          key={evId}
                          className="evPill"
                          onClick={() => handleJumpEvidence(evId)}
                        >
                          依据 {evId}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="wbBlock">
              <div className="wbSubHead">
                <h4>回忆自测卡片</h4>
                {questionItems.length > 0 && (
                  <small className="num">已掌握 {masteredCount} / {questionItems.length}</small>
                )}
              </div>
              {questionItems.length === 0 ? (
                <p className="wbMuted">生成 AI 导读后，这里会出现可翻转、可标记掌握状态的自测卡片。</p>
              ) : (
                <div className="flashList">
                  {questionItems.map((item, idx) => {
                    const isOpen = revealed.has(idx)
                    const st = reviewStatus[idx] || ''
                    return (
                      <article className={'flashCard ' + st} key={idx}>
                        <div className="flashTop">
                          <span className="num">问题 {idx + 1}</span>
                          {st && (
                            <span className={'stateChip mini ' + (st === 'mastered' ? 'completed' : '')}>
                              {st === 'mastered' ? '已掌握' : '需再练'}
                            </span>
                          )}
                        </div>
                        <h5>{item.question}</h5>
                        {isOpen && (
                          <div className="flashAns">
                            {item.answer || '请回到依据片段回顾课堂原话。'}
                            {item.evidence?.length > 0 && (
                              <div className="evRow">
                                {item.evidence.map((evId) => (
                                  <button
                                    type="button"
                                    key={evId}
                                    className="evPill"
                                    onClick={() => handleJumpEvidence(evId)}
                                  >
                                    依据 {evId}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="flashActions">
                          <button
                            type="button"
                            className="pillBtn mini"
                            onClick={() => setRevealed((old) => {
                              const next = new Set(old)
                              if (next.has(idx)) next.delete(idx)
                              else next.add(idx)
                              return next
                            })}
                          >
                            {isOpen ? '隐藏答案' : '显示答案'}
                          </button>
                          <div className="push" />
                          <button
                            type="button"
                            className={'pillBtn mini ' + (st === 'again' ? 'onWarn' : '')}
                            onClick={() => handleSetReview(idx, 'again')}
                          >
                            再练
                          </button>
                          <button
                            type="button"
                            className={'pillBtn mini ' + (st === 'mastered' ? 'accent' : '')}
                            onClick={() => handleSetReview(idx, 'mastered')}
                          >
                            <CheckCircle2 />
                            已掌握
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {lightbox && (
        <Modal title={lightbox.title} close={() => setLightbox(null)} cls="inkModal lightboxModal">
          <div className="lightboxBody">
            <img src={lightbox.src} alt={lightbox.title} />
            <div className="lightboxFoot">
              {lightbox.sec != null && (
                <button
                  type="button"
                  className="pillBtn"
                  onClick={() => { onSeek(lightbox.sec); setLightbox(null) }}
                >
                  <Play fill="currentColor" />
                  跳到 {time(lightbox.sec)}
                </button>
              )}
              <div className="push" />
              {lightbox.kind === 'shot' && lightbox.shotId && (
                <>
                  <button type="button" className="pillBtn" onClick={() => handleRevealScreenshot(lightbox.shotId)}>
                    <FolderOpen />
                    {isMac ? revealFolderLabel : '在文件夹显示'}
                  </button>
                  <button type="button" className="pillBtn danger" onClick={() => handleDeleteScreenshot(lightbox.shotId)}>
                    <Trash2 />
                    删除截图
                  </button>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
