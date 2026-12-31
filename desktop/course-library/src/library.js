// 把桌面端的课程、单讲和毫秒时间戳转换成现有 React 组件使用的数据。
export const api = window.smartclass
export const isMac = api?.platform
  ? api.platform === 'darwin'
  : typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent || '')
export const modKeyLabel = isMac ? '⌘' : 'Ctrl'
export const revealFolderLabel = isMac ? '在访达中显示' : '显示位置'
export const openFolderLabel = isMac ? '在访达中打开' : '打开目录'
export let courses = []
export const durations = Object.create(null)
export let period = ''
export const searchCourses = (list, q) => {
  const terms = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return list
  return list.filter((c) => terms.every((t) => c.search.includes(t)))
}
export const needLogin = (e) => e?.code === 'AUTH_REQUIRED' || /登录已过期|需要登录|会话已过期/.test(String(e?.message || ''))
export const apiErrorText = (e, fallback = '操作失败，请重试') => {
  const msg = String(e?.message || e || '').trim()
  if (!msg) return fallback
  const sep = msg.indexOf('::')
  return sep >= 0 ? msg.slice(sep + 2).trim() || fallback : msg
}
export const userName = (user) => user?.Name || user?.name || (user ? '同学' : '')
const categories = [/化学/, /概率|统计/, /电工|化工|机械/, /制图|数学/, /物理/, /政策|概论|主义/, /生物|纤维/, /材料|高分子/, /程序|计算机/]

function lessonOf(raw) {
  const start = String(raw?.StartTime || '')
  const date = start ? start.slice(0, 10) : 'undated'
  const title = start ? date.slice(5).replace('-', '月') + '日 ' + start.slice(11, 16) : (raw?.Title || '未命名课时')
  const place = [raw?.TeachingBuildingName, raw?.ClassRoomName].filter(Boolean).join(' ') || '地点未记录'
  const durRaw = Number(raw?.Duration || raw?.media?.duration)
  const seconds = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : 0
  const tags = [...new Set([...(Array.isArray(raw?.tags) ? raw.tags : []), ...String(raw?.Tags || '').split(/[,，;；]/)].map(v => v.trim()).filter(Boolean))]
  return {
    raw: raw || {},
    id: String(raw?.NewID || ''),
    date,
    place,
    title,
    seconds,
    local: Boolean(raw?.media?.local),
    cached: Boolean(raw?.media?.cached),
    summary: [raw?.CourseName, raw?.Teachers, start.slice(0, 16), raw?.StopTime?.slice?.(11, 16)].filter(Boolean).join(' · ') || '暂无导读信息',
    points: tags,
    tags,
  }
}

export function getAllLibraryTags(courseList = courses) {
  const seen = new Set()
  for (const c of courseList) {
    for (const t of c?.tags || []) seen.add(t)
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export function mutateLessonTags(tile, lessonIdx, nextTags) {
  const course = courses[tile]
  const lesson = course?.lessons?.[lessonIdx]
  if (!course || !lesson) return
  const clean = [...new Set((Array.isArray(nextTags) ? nextTags : []).map((t) => String(t || '').trim()).filter(Boolean))]
  lesson.tags = clean
  lesson.points = clean
  if (lesson.raw) lesson.raw.tags = clean
  const courseTags = [...new Set(course.lessons.flatMap((l) => l.tags || []))]
  course.tags = courseTags
  course.search = [course.name, course.teacher, ...course.lessons.flatMap((l) => [l.title, l.date, l.place, ...(l.tags || [])])].join(' ').toLowerCase()
}

export function findLectureLocation(newId) {
  const target = String(newId || '')
  if (!target) return null
  for (const c of courses) {
    const i = (c.lessons || []).findIndex((l) => l.id === target)
    if (i >= 0) return { c, tile: c.tile, i, lesson: c.lessons[i] }
  }
  return null
}

function buildLessonSessions(courseKey, lessons, rawSessions) {
  const byLectureId = new Map()
  lessons.forEach((l, i) => {
    if (l.id) byLectureId.set(l.id, i)
  })
  const groups = new Map()
  lessons.forEach((l, i) => {
    const key = l.date || 'undated'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(i)
  })
  const metaMap = new Map()
  if (Array.isArray(rawSessions)) {
    for (const s of rawSessions) {
      if (s?.date) metaMap.set(s.date, s)
    }
  }
  const result = []
  for (const [date, indices] of groups) {
    const meta = metaMap.get(date)
    const items = indices.map((idx) => lessons[idx])
    const lectureIds = items.map((item) => item.id).filter(Boolean)
    const totalDuration = Number.isFinite(Number(meta?.totalDuration))
      ? Number(meta.totalDuration)
      : items.reduce((sum, item) => sum + (Number.isFinite(item.seconds) ? item.seconds : 0), 0)
    const classroom = meta?.classroom || items.find((item) => item.place && item.place !== '地点未记录')?.place || ''
    result.push({
      sessionKey: meta?.sessionKey || `${courseKey}::${date}`,
      courseKey,
      date,
      classroom,
      indices,
      lectureIds: meta?.lectureIds?.length ? meta.lectureIds.map(String) : lectureIds,
      lectures: meta?.lectures?.length ? meta.lectures : items.map((item) => item.raw),
      lectureCount: indices.length,
      totalDuration,
      downloadCount: meta?.downloadCount ?? items.filter((item) => item.local).length,
      cacheCount: meta?.cacheCount ?? items.filter((item) => item.cached).length,
      watchedCount: meta?.watchedCount ?? 0,
      label: date === 'undated' ? '未定日期' : date.replaceAll('-', '.'),
    })
  }
  // Ensure indices follow chronological lesson order inside each day session
  for (const s of result) {
    s.indices.sort((a, b) => a - b)
  }
  return result
}

export function adapt(snapshot) {
  const logs = {}, index = new Map()
  const keys = new Map()
  const meetingsByCourse = new Map()
  for (const meeting of snapshot?.meetings || []) {
    if (!meetingsByCourse.has(meeting.courseKey)) meetingsByCourse.set(meeting.courseKey, [])
    meetingsByCourse.get(meeting.courseKey).push(meeting)
  }
  const groups = Array.isArray(snapshot?.groups) ? snapshot.groups : []
  courses = groups.map((group, tile) => {
    const { key, name, teacher, lectures = [], sessions: rawSessions = [] } = group || {}
    keys.set(key, tile)
    const art = categories.findIndex(re => re.test(String(name || '')))
    const lessons = (Array.isArray(lectures) ? lectures : []).slice().reverse().map(lessonOf)
    lessons.forEach(({ raw, seconds }, i) => {
      const k = tile + '-' + i
      if (raw?.NewID != null) index.set(String(raw.NewID), { tile, i })
      const m = raw?.media
      durations[k] = seconds
      if (m?.lastPlayedAt) {
        const denom = Number(m.duration) || seconds || 1
        const ratio = Number.isFinite(Number(m.position) / denom) ? Math.min(1, Math.max(0, Number(m.position) / denom)) : 0
        logs[k] = {
          at: m.completed ? 1 : ratio,
          when: Date.parse(m.lastPlayedAt) || 0,
          finished: Boolean(m.completed),
        }
      }
    })
    const meetings = meetingsByCourse.get(key)
    const indexById = new Map(lessons.map((l, i) => [l.id, i]))
    const sessions = meetings?.length ? meetings.map(m => {
      const indices = m.lectureIds.map(id => indexById.get(id)).filter(Number.isInteger)
      const entries = indices.map(i => lessons[i])
      return {
        ...m, sessionKey: m.key, indices, lectures: entries.map(l => l.raw),
        downloadCount: entries.filter(l => l.local).length, cacheCount: entries.filter(l => l.cached).length,
        label: [m.teachingWeek && '第 ' + m.teachingWeek + ' 周', m.weekday + ' ' + m.block +
          (m.periodRange ? ' 第 ' + m.periodRange.replace('-', '–') + ' 节' : ''), m.date].filter(Boolean).join(' · '),
      }
    }).filter(s => s.indices.length) : buildLessonSessions(key, lessons, rawSessions)
    const courseTags = [...new Set(lessons.flatMap((l) => l.tags || []))]
    return {
      id: key,
      name: name || '未命名课程',
      tile,
      teacher: teacher || '教师未记录',
      lessons,
      sessions,
      tags: courseTags,
      art: art === -1 ? tile % 9 : art,
      place: lessons.at(-1)?.place || '地点未记录',
      downloadCount: Number(group?.downloadCount) || lessons.filter((l) => l.local).length,
      cacheCount: Number(group?.cacheCount) || lessons.filter((l) => l.cached).length,
      search: [name, teacher, ...lessons.flatMap(l => [l.title, l.date, l.place, ...(l.tags || [])])].join(' ').toLowerCase(),
    }
  })
  const dates = courses.flatMap(c => c.lessons.map(l => l.date)).filter((d) => d && d !== 'undated').sort()
  period = dates.length ? [dates[0].slice(0, 7), dates.at(-1).slice(0, 7)].map(d => d.replace('-', '.')).join(' — ') : ''
  const notes = (Array.isArray(snapshot?.notes) ? snapshot.notes : []).flatMap(({ id, lectureId, positionMs, body }) => {
    const loc = index.get(String(lectureId))
    return loc ? [{ ...loc, id, text: body, at: (Number(positionMs) || 0) / 1000 }] : []
  })
  const fav = (Array.isArray(snapshot?.favorites) ? snapshot.favorites : []).map(key => keys.get(key)).filter(Number.isInteger)
  return { logs, notes, fav, storage: snapshot?.storage || null }
}

// 只有偏好留在浏览器。播放历史、笔记和整门课收藏均以 SQLite 数据为准。
export function preferences() {
  try { return JSON.parse(localStorage.getItem('smartclass-settings')) || {} } catch { return {} }
}
export function savePreferences({ theme, layout, speed, courseSpeeds, auto, volume }) {
  localStorage.setItem('smartclass-settings', JSON.stringify({ theme, layout, speed, courseSpeeds, auto, volume }))
}
