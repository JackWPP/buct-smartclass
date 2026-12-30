import { createContext, useContext } from 'react'
import { motion } from 'motion/react'
import { Check, Bookmark, BookOpen, ArrowRight } from './icons.jsx'
import * as Menu from '@radix-ui/react-dropdown-menu'
export { ctx, useApp, progress, getID, pad, time, Pop, Choice, Star, Empty }
const ctx = createContext(),
  useApp = () => useContext(ctx)
const getID = (c, i) => c.tile + '-' + i,
  pad = (n) => String(n).padStart(2, '0')
const time = (t) => {
  t = Math.max(0, Math.floor(t || 0))
  return (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + pad(Math.floor(t / 60) % 60) + ':' + pad(t % 60)
}
function progress(c, state) {
  const rows = c.lessons.map((l, i) => state.logs[getID(c, i)] || { at: 0, when: 0 })
  let index = 0
  rows.forEach((x, i) => {
    if (x.when > rows[index].when) index = i
  })
  const recent = rows[index].when,
    done = rows.filter((x) => x.at >= 1 || x.finished).length
  if (rows[index].at >= 1) {
    const start = rows.findIndex((x) => x.at < 1 && !x.finished)
    index = start < 0 ? 0 : start
  }
  const total = rows.reduce((s, x) => s + (x.finished ? 1 : x.at), 0) / rows.length
  return {
    recent,
    index,
    done,
    at: rows[index].at,
    percent: done === rows.length ? 100 : Math.min(99, Math.max(total ? 1 : 0, Math.round(total * 100))),
    status: done === rows.length ? '已学完' : total ? '学习中' : '未开始',
  }
}
function Pop({ label, trigger, children, kind = '', side = 'bottom' }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className={'trigger ' + kind} title={label} aria-label={label}>
        {trigger}
      </Menu.Trigger>
      <Menu.Portal
        container={document.fullscreenElement || document.querySelector('.drawer') || undefined}
      >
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
