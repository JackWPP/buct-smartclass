import {
  BookOpen,
  CalendarDays,
  Layers,
  Bookmark,
  NotebookPen,
  History,
  HardDrive,
  LayoutDashboard,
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
  ArrowLeft,
  ArrowRight,
  Check,
  X,
  ChevronsUpDown,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Settings,
  LogOut,
  Tag,
  StarIcon,
} from './icons.jsx'
import { BrandMark } from './icons.jsx'
import { Art, Grove, Portrait, Spark, StatArt, Stroke } from './drawings.jsx'
import { api, courses, period, getAllLibraryTags, findLectureLocation } from './library.js'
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
  ['timetable', '课程表', CalendarDays],
  ['vault', '知识库', Layers],
  ['history', '播放历史', History],
  ['favorites', '我的收藏', Bookmark],
  ['notes', '课堂笔记', NotebookPen],
  ['tasks', '任务与缓存', HardDrive],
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
      <BrandMark />
      智慧课堂
    </button>
  )
}
function Rail({ close }) {
  const { state: s, page, go, watch, update, panelTo, sync, activeTasks = 0, notify, webvpn, openSettings, logout } = useApp()
  const dark = s.theme === 'dark'
  const link = (fn) => () => {
    close?.()
    fn()
  }
  const recent = byRecent(s).slice(0, 3)
  const [gust, blow] = useState(0)
  const vpnBad = Boolean(webvpn?.hasTicket && ['expired', 'offline'].includes(webvpn?.state))
  const vpnOn = Boolean(webvpn?.enabled && !vpnBad && webvpn?.hasTicket)
  const vpnLabel = vpnBad ? '需更新' : vpnOn ? '已启用' : webvpn?.hasTicket ? '已配置' : '未连接'
  const VpnIcon = vpnOn ? ShieldCheck : vpnBad ? ShieldAlert : Shield
  async function toClassic() {
    close?.()
    try {
      await api?.switchUi?.('classic', s.theme)
    } catch {
      notify?.('切换经典工作台失败')
    }
  }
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
          const n = {
            library: courses.length,
            notes: s.notes.length,
            favorites: s.fav.length,
            tasks: activeTasks > 0 ? activeTasks : null,
          }[k]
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
              {n != null && <small className={k === 'tasks' ? 'badgeDot' : undefined}>{n}</small>}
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
        <div className="railQuickRow">
          <button
            className={'railTool ' + (vpnOn ? 'ok' : vpnBad ? 'warn' : '')}
            title="校外 WebVPN 通道"
            onClick={link(() => panelTo('webvpn'))}
          >
            <VpnIcon />
            <span>WebVPN</span>
            <small className={'vpnDot ' + (vpnOn ? 'ok' : vpnBad ? 'warn' : '')}>{vpnLabel}</small>
          </button>
          <button
            className="railTool iconOnly"
            title="偏好与设置"
            aria-label="偏好与设置"
            onClick={link(() => openSettings?.('general'))}
          >
            <Settings />
          </button>
        </div>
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
          <Choice action={link(() => openSettings?.('ai'))}><Settings />偏好与 AI 设置</Choice>
          <Choice action={link(() => update({ theme: dark ? 'light' : 'dark' }))}>
            {dark ? <Sun /> : <Moon />}
            {dark ? '浅色模式' : '深色模式'}
          </Choice>
          <Choice action={link(() => panelTo('shortcuts'))}>
            <Keyboard />
            快捷键
          </Choice>
          {api?.switchUi && (
            <Choice action={toClassic}>
              <LayoutDashboard />
              经典工作台
            </Choice>
          )}
          <Choice action={link(() => panelTo('about'))}>
            <Info />
            关于智慧课堂
          </Choice>
          {s.account && api?.logout && (
            <Choice action={link(logout)}>
              <LogOut />
              退出登录
            </Choice>
          )}
        </Pop>
      </div>
    </div>
  )
}
export function Shell({ children, backInContent }) {
  const [open, toggle] = useState(false)
  const { searchTo, page, back } = useApp()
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
        <button className="mSearch" aria-label="全局搜索" onClick={() => searchTo(true)}>
          <Search />
        </button>
      </div>
      <main>
        {page !== 'library' && !backInContent && (
          <div className="wrap routeBack"><button type="button" className="pillBtn mini" onClick={() => back()}>
            <ArrowLeft /> 返回
          </button></div>
        )}
        {children}
      </main>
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
  const nextLesson = next?.lessons?.[progress(next, s).index]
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
        <button className="find" aria-label="全局搜索" onClick={() => searchTo(true)}>
          <Search />
          搜索课程、笔记与知识库<kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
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
          title={next && nextLesson ? next.name + ' · ' + nextLesson.title : next?.name || undefined}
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
  const currentLesson = c?.lessons?.[index]
  const latestDate = c?.lessons?.at?.(-1)?.date
  const meetingCount = c?.sessions?.length || 0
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
              {meetingCount > 0 && meetingCount < c.lessons.length && <><i>·</i>{meetingCount} 次课</>}
              {c.downloadCount > 0 && <span className="rowTag local">本地 {c.downloadCount}</span>}
              {!c.downloadCount && c.cacheCount > 0 && <span className="rowTag cached">缓存 {c.cacheCount}</span>}
            </small>
            {c.tags?.length > 0 && (
              <span className="rowTags">
                {c.tags.slice(0, 3).map((t) => (
                  <span className="tagChip mini" key={t}>{t}</span>
                ))}
                {c.tags.length > 3 && <span className="tagChip mini muted">+{c.tags.length - 3}</span>}
              </span>
            )}
          </span>
        </span>
        <span className="currentTitle">
          {ended ? (
            <span className="completed">
              <Check />
              全部课时已学完
            </span>
          ) : currentLesson ? (
            <>
              <em>第 {index + 1} 讲</em>
              {currentLesson.title}
            </>
          ) : (
            <em>暂无课时</em>
          )}
        </span>
        <span className="courseProgress" title={'已完成 ' + done + ' 讲'}>
          <span className="track">
            <i style={{ width: percent + '%' }} />
          </span>
          <span>{percent}%</span>
        </span>
        <span className="courseDate">{latestDate && latestDate !== 'undated' ? latestDate.replaceAll('-', '.') : '—'}</span>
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
  const { state: s, mode, view, sort, order, page, update, tagFilter, setTagFilter, lectureFavs = [], toggleLectureFavorite, watch, tagVersion } = useApp()
  const fav = page === 'favorites',
    grid = s.layout === 'grid'
  const allTags = getAllLibraryTags(courses)
  const list = fav ? s.fav.map((i) => courses[i]).filter(Boolean) : courses
  const byTag = (c) => !tagFilter || (c.tags || []).includes(tagFilter)
  const matching = (x) => list.filter((c) => byTag(c) && (x === '全部' || progress(c, s).status === x))
  const rows = matching(mode).sort((a, b) =>
    sort === '最近更新'
      ? String(b?.lessons?.at?.(-1)?.date || '').localeCompare(String(a?.lessons?.at?.(-1)?.date || ''))
      : sort === '课程名称'
        ? a.name.localeCompare(b.name, 'zh-CN')
        : sort === '学习进度'
          ? progress(b, s).percent - progress(a, s).percent
          : progress(b, s).recent - progress(a, s).recent,
  )
  const savedLectures = fav
    ? lectureFavs
        .map((item) => {
          const id = String(item?.NewID ?? item)
          const loc = findLectureLocation(id)
          return loc ? { id, raw: item, ...loc } : null
        })
        .filter(Boolean)
    : []
  void tagVersion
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
          {(allTags.length > 0 || tagFilter) && (
            <Pop
              label="按标签筛选"
              kind="sort"
              trigger={
                <>
                  <Tag />
                  <span>{tagFilter || '全部标签'}</span>
                  <ChevronDown />
                </>
              }
            >
              <Choice active={!tagFilter} action={() => setTagFilter('')}>全部标签</Choice>
              {allTags.map((t) => (
                <Choice key={t} active={tagFilter === t} action={() => setTagFilter(t)}>
                  {t}
                </Choice>
              ))}
            </Pop>
          )}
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
      ) : (!fav || !savedLectures.length) ? (
        <Empty
          title={list.length || tagFilter ? '没有符合条件的课程' : fav ? '还没有收藏课程或课时' : '暂无课程'}
          action={list.length || tagFilter ? () => { view('全部'); setTagFilter('') } : undefined}
        />
      ) : null}
      {fav && savedLectures.length > 0 && (
        <section className="favLectures">
          <div className="sectionHead">
            <h3>收藏的单节课时</h3>
            <small className="num">{savedLectures.length} 讲</small>
          </div>
          <div className="favLecList">
            {savedLectures.map(({ id, c, i, lesson }) => (
              <article className="favLecRow" key={id}>
                <button className="favLecInfo" onClick={() => watch(c, i, null, true)}>
                  <Art c={c} />
                  <div style={{ minWidth: 0 }}>
                    <b style={fit}>{lesson.title}</b>
                    <small>{c.name} · {c.teacher} · 第 {i + 1} 讲</small>
                  </div>
                </button>
                <div className="rowTools">
                  <button
                    className="save marked"
                    title="取消收藏该课时"
                    aria-label={'取消收藏' + lesson.title}
                    onClick={() => toggleLectureFavorite?.(lesson.raw)}
                  >
                    <StarIcon fill="currentColor" />
                  </button>
                  <button
                    className="quickPlay"
                    title="播放该课时"
                    aria-label={'播放' + lesson.title}
                    onClick={() => watch(c, i, null, true)}
                  >
                    <span><Play fill="currentColor" /></span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
