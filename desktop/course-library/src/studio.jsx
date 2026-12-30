import {
  BookOpen,
  Bookmark,
  NotebookPen,
  History,
  Search,
  Play,
  Moon,
  Sun,
  ChevronDown,
  Keyboard,
  Info,
  PanelLeft,
  LayoutGrid,
  List,
  ArrowUpDown,
  ArrowRight,
  Check,
  X,
  ChevronsUpDown,
} from './icons.jsx'
import { Art, Grove, Mark, Portrait, Spark, StatArt, Stroke } from './drawings.jsx'
import { courses, period } from './library.js'
import { useApp, Pop, Choice, progress, Star, Empty } from './common.jsx'
import { useState, useEffect } from 'react'

import * as Dialog from '@radix-ui/react-dialog'

// 学校目录中的长课名只在列宽不足时省略，悬停显示完整名称。
const fit = { minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }
const byRecent = (s) =>
  courses
    .slice()
    .filter((c) => progress(c, s).recent)
    .sort((a, b) => progress(b, s).recent - progress(a, s).recent)
const sections = [
  ['library', '我的课程', BookOpen],
  ['history', '播放历史', History],
  ['favorites', '我的收藏', Bookmark],
  ['notes', '课堂笔记', NotebookPen],
]
function Identity({ close }) {
  const { go } = useApp()
  return (
    <button
      className="identity"
      onClick={() => {
        close?.()
        go('library')
      }}
    >
      <Mark />
      智慧课堂
    </button>
  )
}
function Rail({ close }) {
  const { state: s, page, go, watch, update, panelTo, sync } = useApp()
  const dark = s.theme === 'dark'
  const link = (fn) => () => {
    close?.()
    fn()
  }
  const recent = byRecent(s).slice(0, 3)
  const [gust, blow] = useState(0)
  return (
    <div className="rail">
      <div className="logoLine">
        <Identity close={close} />
        {close && (
          <button aria-label="关闭侧栏" onClick={close}>
            <X />
          </button>
        )}
      </div>
      <nav>
        <h3>学习空间</h3>
        {sections.map(([k, title, Icon]) => {
          const on = k === page
          const n = { library: courses.length, notes: s.notes.length, favorites: s.fav.length }[k]
          return (
            <button
              key={k}
              className="destination"
              aria-current={on ? 'page' : undefined}
              onClick={link(() => (k === 'history' ? panelTo('history') : go(k)))}
            >
              <Icon />
              <span>
                {title}
                {on && <Stroke />}
              </span>
              {n != null && <small>{n}</small>}
            </button>
          )
        })}
        {recent.length > 0 && (
          <>
            <h3>最近学习</h3>
            {recent.map((c) => (
              <button
                key={c.id}
                className="recent"
                aria-current={location.hash.startsWith('#/watch/' + c.tile + '/') ? 'page' : undefined}
                onClick={link(() => watch(c))}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" pathLength="100" />
                  <circle
                    cx="12"
                    cy="12"
                    r="9"
                    pathLength="100"
                    strokeDasharray={progress(c, s).percent + ' 100'}
                  />
                </svg>
                <span style={fit} title={c.name}>{c.name}</span>
                <ArrowRight className="sneak" />
              </button>
            ))}
          </>
        )}
      </nav>
      <div className="blank" />
      <button className="tree" aria-label="吹一阵风" title="吹一阵风" onClick={() => blow((v) => v + 1)}>
        <span key={gust} className={gust ? 'gust' : ''}>
          <Grove />
        </span>
      </button>
      <div className="personRow">
        <Pop
          kind="who"
          side="top"
          label="个人菜单"
          trigger={
            <>
              <Portrait />
              <span>
                {s.account || '扫码登录'}<small>北京化工大学</small>
              </span>
              <ChevronsUpDown className="push" />
            </>
          }
        >
          {s.account && <Choice action={link(sync)}><ArrowUpDown />刷新课程</Choice>}
          <Choice action={link(() => panelTo('login'))}><ChevronsUpDown />{s.account ? '重新登录' : '扫码登录'}</Choice>
          <Choice action={link(() => update({ theme: dark ? 'light' : 'dark' }))}>
            {dark ? <Sun /> : <Moon />}
            {dark ? '浅色模式' : '深色模式'}
          </Choice>
          <Choice action={link(() => panelTo('shortcuts'))}>
            <Keyboard />
            快捷键
          </Choice>
          <Choice action={link(() => panelTo('about'))}>
            <Info />
            关于智慧课堂
          </Choice>
        </Pop>
      </div>
    </div>
  )
}
export function Shell({ children }) {
  const [open, toggle] = useState(false)
  const { searchTo } = useApp()
  useEffect(() => {
    const close = () => toggle(false)
    const wide = window.matchMedia('(min-width: 901px)')
    window.addEventListener('hashchange', close)
    wide.addEventListener('change', close)
    return () => {
      window.removeEventListener('hashchange', close)
      wide.removeEventListener('change', close)
    }
  }, [])
  return (
    <>
      <div className="sidebar">
        <Rail />
      </div>
      <div className="mNav">
        <Dialog.Root open={open} onOpenChange={toggle}>
          <Dialog.Trigger aria-label="打开侧栏">
            <PanelLeft />
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="shade" />
            <Dialog.Content className="drawer" aria-describedby={undefined}>
              <Dialog.Title hidden>学习空间</Dialog.Title>
              <Rail close={() => toggle(false)} />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Identity />
        <button className="mSearch" aria-label="搜索课程" onClick={() => searchTo(true)}>
          <Search />
        </button>
      </div>
      <main>{children}</main>
    </>
  )
}
const statusList = ['全部', '学习中', '未开始', '已学完']
function Title({ title }) {
  const { state: s, watch, update, searchTo, panelTo, sync } = useApp()
  const next =
    byRecent(s).find((c) => progress(c, s).status === '学习中') ||
    courses.find((c) => !progress(c, s).percent) ||
    courses[0]
  const dark = s.theme === 'dark'
  const nextLesson = next?.lessons[progress(next, s).index]
  return (
    <div className="lead">
      <div>
        <h1>
          {title}
          <Spark />
        </h1>
        <p>
          {period || '北京化工大学'}<span>·</span>{s.online ? '全部学期' : '本机目录'}
        </p>
      </div>
      <div className="leadTools">
        <button className="find" aria-label="搜索课程" onClick={() => searchTo(true)}>
          <Search />
          搜索课程、教师或知识点<kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
        </button>
        <button
          className="roundButton"
          title={dark ? '浅色模式' : '深色模式'}
          aria-label={dark ? '浅色模式' : '深色模式'}
          onClick={() => update({ theme: dark ? 'light' : 'dark' })}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
        <button
          className="primary resume"
          onClick={() => next ? watch(next, undefined, null, true) : s.account ? sync() : panelTo('login')}
          title={next ? next.name + ' · ' + nextLesson.title : undefined}
        >
          <Play fill="currentColor" />
          {!next ? s.account ? '刷新课程' : '扫码登录' : progress(next, s).status === '学习中' ? '继续学习' : '开始学习'}
        </button>
      </div>
    </div>
  )
}
function Stats() {
  const { state: s, go, view, panelTo } = useApp()
  const all = courses.map((c) => progress(c, s))
  const total = courses.reduce((n, c) => n + c.lessons.length, 0)
  const done = all.reduce((n, p) => n + p.done, 0)
  const inProgress = all.filter((p) => p.status === '学习中').length
  const items = [
    ['全部课程', courses.length, '门', () => view('全部')],
    ['学习中', inProgress, '门', () => view('学习中')],
    ['已学课时', done, '/ ' + total + ' 讲', () => panelTo('history')],
    ['课堂笔记', s.notes.length, '条', () => go('notes')],
  ]
  return (
    <section className="stats" aria-label="学习概况">
      {items.map(([name, n, unit, action], i) => (
        <button key={name} onClick={action}>
          <span>
            {name}
            <strong>
              {n}
              <small>{unit}</small>
            </strong>
          </span>
          <StatArt i={i} />
        </button>
      ))}
    </section>
  )
}
function Row({ c }) {
  const { watch, state: s } = useApp()
  const { index, status, percent, done } = progress(c, s)
  const ended = status === '已学完'
  const name = ended ? '重新学习' : percent ? '继续播放' : '开始播放'
  return (
    <article className="courseRow">
      <button className="courseInfo" aria-label={'打开' + c.name} onClick={() => watch(c)}>
        <span className="courseTitle">
          <Art c={c} />
          <span style={{ minWidth: 0 }}>
            <b title={c.name} style={fit}>{c.name}</b>
            <small>
              {c.teacher}
              <i>·</i>共 {c.lessons.length} 讲
            </small>
          </span>
        </span>
        <span className="currentTitle">
          {ended ? (
            <span className="completed">
              <Check />
              全部课时已学完
            </span>
          ) : (
            <>
              <em>第 {index + 1} 讲</em>
              {c.lessons[index].title}
            </>
          )}
        </span>
        <span className="courseProgress" title={'已完成 ' + done + ' 讲'}>
          <span className="track">
            <i style={{ width: percent + '%' }} />
          </span>
          <span>{percent}%</span>
        </span>
        <span className="courseDate">{c.lessons.at(-1).date.replaceAll('-', '.')}</span>
      </button>
      <div className="rowTools">
        <Star c={c} />
        <button
          aria-label={name + c.name}
          className="quickPlay"
          title={name}
          onClick={() => watch(c, index, null, true)}
        >
          <span>
            <Play fill="currentColor" />
          </span>
        </button>
      </div>
    </article>
  )
}
export function Library() {
  const { state: s, mode, view, sort, order, page, update } = useApp()
  const fav = page === 'favorites',
    grid = s.layout === 'grid'
  const list = fav ? s.fav.map((i) => courses[i]).filter(Boolean) : courses
  const matching = (x) => list.filter((c) => x === '全部' || progress(c, s).status === x)
  const rows = matching(mode).sort((a, b) =>
    sort === '最近更新'
      ? b.lessons.at(-1).date.localeCompare(a.lessons.at(-1).date)
      : sort === '课程名称'
        ? a.name.localeCompare(b.name, 'zh-CN')
        : sort === '学习进度'
          ? progress(b, s).percent - progress(a, s).percent
          : progress(b, s).recent - progress(a, s).recent,
  )
  return (
    <div className="library">
      <Title title={fav ? '我的收藏' : '我的课程'} />
      {!fav && <Stats />}
      <div className="bar">
        <div className="tabs" role="group" aria-label="按进度筛选">
          {statusList.map((x) => (
            <button key={x} aria-pressed={mode === x} onClick={() => view(x)}>
              <span>{x}</span>
              <small>{matching(x).length}</small>
              {mode === x && <Stroke />}
            </button>
          ))}
        </div>
        <div className="sortTools">
          <Pop
            label="课程排序"
            kind="sort"
            trigger={
              <>
                <ArrowUpDown />
                <span>{sort}</span>
                <ChevronDown />
              </>
            }
          >
            {['最近学习', '最近更新', '学习进度', '课程名称'].map((x) => (
              <Choice key={x} active={sort === x} action={() => order(x)}>
                {x}
              </Choice>
            ))}
          </Pop>
          <div className="views">
            <button
              title="列表视图"
              aria-label="列表视图"
              aria-pressed={!grid}
              onClick={() => update({ layout: 'list' })}
            >
              <List />
            </button>
            <button
              title="网格视图"
              aria-label="网格视图"
              aria-pressed={grid}
              onClick={() => update({ layout: 'grid' })}
            >
              <LayoutGrid />
            </button>
          </div>
        </div>
      </div>
      {rows.length ? (
        <div className={grid ? 'cards' : 'courseTable'}>
          {!grid && (
            <div className="heading">
              <span>课程名称</span>
              <span>当前课时</span>
              <span>学习进度</span>
              <span>最近更新</span>
              <span>操作</span>
            </div>
          )}
          {rows.map((c) => (
            <Row c={c} key={c.id} />
          ))}
        </div>
      ) : (
        <Empty
          title={list.length ? '没有符合条件的课程' : fav ? '还没有收藏课程' : '暂无课程'}
          action={list.length ? () => view('全部') : undefined}
        />
      )}
    </div>
  )
}
