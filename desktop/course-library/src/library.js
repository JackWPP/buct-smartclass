// 把桌面端的课程、单讲和毫秒时间戳转换成现有 React 组件使用的数据。
export const api = window.smartclass
export let courses = []
export const durations = Object.create(null)
export let period = ''
export const searchCourses = (list, q) => list.filter((c) =>
  q.trim().toLowerCase().split(/\s+/).every((t) => c.search.includes(t)),
)
export const needLogin = (e) => e?.code === 'AUTH_REQUIRED' || /登录已过期|需要登录|会话已过期/.test(e?.message)
export const userName = (user) => user?.Name || user?.name || (user ? '同学' : '')
const categories = [/化学/, /概率|统计/, /电工|化工|机械/, /制图|数学/, /物理/, /政策|概论|主义/, /生物|纤维/, /材料|高分子/, /程序|计算机/]
function lessonOf(raw) {
  const start = raw.StartTime || ''
  const date = start.slice(0, 10)
  const title = start ? date.slice(5).replace('-', '月') + '日 ' + start.slice(11, 16) : raw.Title
  const place = [raw.TeachingBuildingName, raw.ClassRoomName].filter(Boolean).join(' ') || '地点未记录'
  const seconds = Number(raw.Duration || raw.media?.duration) || 0
  const tags = [...new Set([...(raw.tags || []), ...String(raw.Tags || '').split(/[,，;；]/)].map(v=>v.trim()).filter(Boolean))]
  return {
    raw, date, place, title, seconds,
    summary: [raw.CourseName, raw.Teachers, start.slice(0, 16), raw.StopTime?.slice(11, 16)].filter(Boolean).join(' · '),
    points: tags,
  }
}

export function adapt(snapshot) {
  const logs = {}, index = new Map()
  const keys = new Map()
  courses = snapshot.groups.map(({ key, name, teacher, lectures }, tile) => {
    keys.set(key, tile)
    const art = categories.findIndex(re => re.test(name))
    const lessons = lectures.slice().reverse().map(lessonOf)
    lessons.forEach(({ raw, seconds }, i) => {
      const k = tile + '-' + i
      index.set(String(raw.NewID), { tile, i })
      const m = raw.media
      durations[k] = seconds
      if (m?.lastPlayedAt) {
        logs[k] = {
          at: m.completed ? 1 : Math.min(1, m.position / (m.duration || seconds || 1)),
          when: Date.parse(m.lastPlayedAt) || 0, finished: m.completed,
        }
      }
    })
    return {
      id: key, name, tile, teacher, lessons, art: art === -1 ? tile % 9 : art,
      place: lessons.at(-1).place,
      search: [name, teacher, ...lessons.flatMap(l => [l.title, l.date, l.place, ...l.points])].join(' ').toLowerCase(),
    }
  })
  const dates = courses.flatMap(c => c.lessons.map(l => l.date)).filter(Boolean).sort()
  period = dates.length ? [dates[0].slice(0, 7), dates.at(-1).slice(0, 7)].map(d=>d.replace('-', '.')).join(' — ') : ''
  const notes = snapshot.notes.flatMap(({ id, lectureId, positionMs, body }) => {
    const loc = index.get(String(lectureId))
    return loc ? [{ ...loc, id, text: body, at: positionMs / 1000 }] : []
  })
  const fav = snapshot.favorites.map(key => keys.get(key)).filter(Number.isInteger)
  return { logs, notes, fav }
}

// 只有偏好留在浏览器。播放历史、笔记和整门课收藏均以 SQLite 数据为准。
export function preferences() {
  try { return JSON.parse(localStorage.getItem('smartclass-settings')) || {} } catch { return {} }
}
export function savePreferences({ theme, layout, speed, auto, volume }) {
  localStorage.setItem('smartclass-settings', JSON.stringify({ theme, layout, speed, auto, volume }))
}
