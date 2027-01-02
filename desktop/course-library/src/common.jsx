import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Check, Bookmark, BookOpen, ArrowLeft, ArrowRight, X } from './icons.jsx'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Dialog from '@radix-ui/react-dialog'
export {
  ctx,
  useApp,
  progress,
  getID,
  pad,
  time,
  formatDuration,
  formatBytes,
  formatElapsed,
  formatShortTime,
  FALLBACK_EXECUTION_REASONS,
  formatFallbackReason,
  Pop,
  Choice,
  Star,
  Empty,
  Modal,
}
const ctx = createContext(),
  useApp = () => useContext(ctx)
const getID = (c, i) => c.tile + '-' + i,
  pad = (n) => String(n).padStart(2, '0')
const time = (t) => {
  const safe = Number.isFinite(Number(t)) ? Math.max(0, Math.floor(Number(t))) : 0
  return (safe >= 3600 ? Math.floor(safe / 3600) + ':' : '') + pad(Math.floor(safe / 60) % 60) + ':' + pad(safe % 60)
}
function formatDuration(t) {
  const sec = Number.isFinite(Number(t)) ? Math.max(0, Math.round(Number(t))) : 0
  if (!sec) return '—'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (h > 0) return m > 0 ? `${h}h${m}m` : `${h}h`
  return `${Math.max(1, m)} 分钟`
}
function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let idx = 0
  let v = n
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024
    idx += 1
  }
  return (idx >= 2 ? v.toFixed(v >= 100 ? 0 : 1) : Math.round(v)) + ' ' + units[idx]
}
function formatElapsed(ms) {
  const num = Number(ms)
  if (!Number.isFinite(num) || num < 0) return ''
  const totalSec = Math.max(0, Math.round(num / 1000))
  if (totalSec < 60) return `${totalSec}s`
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`
  const h = Math.floor(m / 60)
  const remM = m % 60
  return remM > 0 ? `${h}h ${remM}m` : `${h}h`
}
function formatShortTime(value) {
  if (value == null || value === '') return ''
  const ts = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const FALLBACK_EXECUTION_REASONS = {
  local_notes: '包含本机专属笔记，已自动在本机执行',
  local_screenshots: '包含本机专属截图，已自动在本机执行',
  campus_unavailable_input: '校园主机无法读取本机资料，已自动回退本机执行',
}
const KNOWLEDGE_FALLBACK_REASONS = {
  no_model: '未配置可用的文本模型',
  model_not_configured: '未配置可用的文本模型',
  api_key_missing: '缺少文本模型 API Key',
  timeout: '模型调用超时',
  llm_error: '模型调用失败',
  model_error: '模型调用失败',
  empty_response: '模型返回空响应',
  invalid_output: '模型输出未通过结构校验',
  max_turns: '达到推理轮次上限',
  cancelled: '任务已取消',
  excerpt_fallback: '模型未完成总结，已保存本地摘录',
  local_notes: '包含本机专属笔记',
  local_screenshots: '包含本机专属截图',
  campus_unavailable_input: '校园主机无法读取本机资料',
}
function formatFallbackReason(reason) {
  if (!reason) return ''
  const key = String(reason).trim()
  return KNOWLEDGE_FALLBACK_REASONS[key] || key
}
function progress(c, state) {
  const lessons = Array.isArray(c?.lessons) ? c.lessons : []
  if (!lessons.length) {
    return { recent: 0, index: 0, done: 0, at: 0, percent: 0, status: '未开始' }
  }
  const rows = lessons.map((l, i) => state.logs[getID(c, i)] || { at: 0, when: 0 })
  let index = 0
  rows.forEach((x, i) => {
    if ((x.when || 0) > (rows[index].when || 0)) index = i
  })
  const recent = rows[index].when || 0,
    done = rows.filter((x) => x.at >= 1 || x.finished).length
  if (rows[index].at >= 1 || rows[index].finished) {
    const start = rows.findIndex((x) => x.at < 1 && !x.finished)
    index = start < 0 ? 0 : start
  }
  const total = rows.reduce((s, x) => s + (x.finished ? 1 : Math.min(1, Math.max(0, Number(x.at) || 0))), 0) / rows.length
  return {
    recent,
    index,
    done,
    at: rows[index].at || 0,
    percent: done === rows.length ? 100 : Math.min(99, Math.max(total ? 1 : 0, Math.round(total * 100))),
    status: done === rows.length ? '已学完' : total ? '学习中' : '未开始',
  }
}
function Pop({ label, trigger, children, kind = '', side = 'bottom', disabled = false }) {
  const triggerRef = useRef(null)
  const [container, setContainer] = useState(undefined)
  useEffect(() => {
    const syncContainer = () => {
      const fs = document.fullscreenElement
      const drawer = triggerRef.current?.closest?.('.drawer') || null
      setContainer(fs || drawer || undefined)
    }
    syncContainer()
    document.addEventListener('fullscreenchange', syncContainer)
    return () => document.removeEventListener('fullscreenchange', syncContainer)
  }, [])
  return (
    <Menu.Root
      modal={false}
      onOpenChange={(open) => {
        if (!open) return
        const fs = document.fullscreenElement
        const drawer = triggerRef.current?.closest?.('.drawer') || null
        setContainer(fs || drawer || undefined)
      }}
    >
      <Menu.Trigger ref={triggerRef} disabled={disabled} className={'trigger ' + kind} title={label} aria-label={label}>
        {trigger}
      </Menu.Trigger>
      <Menu.Portal container={container}>
        <Menu.Content collisionPadding={12} side={side} className="popup" align="end" sideOffset={8}>
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
function Choice({ children, active, action }) {
  return (
    <Menu.Item className={'choice ' + (active ? 'chosen' : '')} onSelect={action}>
      {children}
      {active && <Check className="push" />}
    </Menu.Item>
  )
}
function Star({ c, text = false }) {
  const { state, favorite } = useApp(),
    on = state.fav.includes(c.tile)
  return (
    <motion.button
      whileTap={{ scale: 0.86 }}
      aria-label={(on ? '取消收藏' : '收藏') + c.name}
      aria-pressed={on}
      title={on ? '取消收藏' : '收藏课程'}
      className={(text ? 'savebtn' : 'save') + (on ? ' marked' : '')}
      onClick={() => favorite(c.tile)}
    >
      <Bookmark fill={on ? 'currentColor' : 'none'} />
      {text && (on ? '已收藏' : '收藏课程')}
    </motion.button>
  )
}
function Modal({ title, close, back, children, cls = '' }) {
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            const input = e.currentTarget.querySelector('input:not([disabled]):not([type="checkbox"])')
            if (input) {
              e.preventDefault()
              input.focus()
            }
          }}
          className={'dialog ' + cls}
        >
          <div className="modalhead">
            {back && <button type="button" className="pillBtn mini" onClick={back}><ArrowLeft /> 返回</button>}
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
function Empty({ title, action }) {
  const { go } = useApp()
  return (
    <div className="empty">
      <BookOpen />
      <h3>{title}</h3>
      <button className="quiet" onClick={action || (() => go('library'))}>
        {action ? '显示全部' : '返回我的课程'}
        <ArrowRight />
      </button>
    </div>
  )
}
