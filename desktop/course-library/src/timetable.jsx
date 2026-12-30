import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Play } from './icons.jsx'
import { api, courses, findLectureLocation, apiErrorText } from './library.js'
import { useApp } from './common.jsx'
import { Synthesize } from './vault.jsx'

const day = 86400000
const monday = date => {
  const d = new Date(date + 'T00:00Z')
  return d.getTime() - (d.getUTCDay() + 6) % 7 * day
}
export const weekOf = (date, start) => Math.floor((monday(date) - monday(start)) / (7 * day)) + 1
const blocks = [['morning', '上午', '1–5'], ['afternoon', '下午', '6–9'], ['evening', '晚上', '10–12']]

function Meeting({ meeting, term }) {
  const { watch, update, notify, refreshPipeline } = useApp()
  const loc = findLectureLocation(meeting.lectureIds[0])
  async function download() {
    try {
      await api.enqueuePipelineJob({
        name: meeting.courseName + ' · ' + meeting.date, scope: 'session',
        scopeMeta: { sessionKey: meeting.key, courseKey: meeting.courseKey, date: meeting.date },
        lectures: meeting.lectures, steps: ['download'], options: { mode: 'auto' },
      })
      refreshPipeline?.()
      notify('已加入下载队列')
    } catch (e) { notify(apiErrorText(e)) }
  }
  function play() {
    if (!loc) return notify('请先刷新课程目录')
    update({ auto: true })
    watch(loc.c, loc.i, 0, true)
  }
  return (
    <article className="meetingCard">
      <button onClick={play} title="进入连播">
        <b>{meeting.courseName}</b>
        <span>{[meeting.teacher, meeting.room].filter(Boolean).join(' · ')}</span>
        <strong>{meeting.periodRange ? '第 ' + meeting.periodRange.replace('-', '–') + ' 节' : meeting.block}</strong>
        <small>{meeting.startTime}–{meeting.stopTime} · {meeting.lectureCount} 节</small>
      </button>
      <div className="meetingProgress" title={'已学习 ' + Math.round(meeting.progress * 100) + '%'}>
        <i style={{ width: meeting.progress * 100 + '%' }} />
      </div>
      <div className="meetingTools">
        <button title="进入连播" aria-label="进入连播" onClick={play}><Play /></button>
        <Synthesize meeting={meeting} semesterStartDate={term.startDate} compact />
        <button title="下载整次课" aria-label="下载整次课" onClick={download}><Download /></button>
      </div>
    </article>
  )
}

export function Timetable() {
  const chosen = useRef()
  const [terms, setTerms] = useState([])
  const [term, setTerm] = useState()
  const [week, setWeek] = useState(1)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const weeks = term ? weekOf(term.stopDate, term.startDate) : 1
  const dates = useMemo(() => courses.flatMap(c => c.lessons.map(l => l.date))
    .filter(date => /^\d{4}-/.test(date)).sort(), [courses])
  function select(item) {
    if (!item) return
    chosen.current = item.startDate
    setTerm(item)
    const recent = dates.findLast(date => date >= item.startDate && date <= item.stopDate)
    const date = today >= item.startDate && today <= item.stopDate ? today : recent || item.startDate
    setWeek(weekOf(date, item.startDate))
  }
  useEffect(() => {
    let active = true
    api.listSemesters().then(items => {
      if (!active) return
      setTerms(items)
      const latest = dates.at(-1)
      const current = items.find(t => t.startDate <= today && today <= t.stopDate)
      const recent = items.find(t => t.startDate <= latest && latest <= t.stopDate)
      const prior = items.find(t => t.startDate === chosen.current)
      if (prior) {
        setTerm(prior)
        setWeek(w => Math.min(w, weekOf(prior.stopDate, prior.startDate)))
      } else if (items.length) select(current || recent || items[0])
      else setError('暂无学期记录，请同步课程。')
    }).catch(e => active && setError(apiErrorText(e)))
    return () => { active = false }
  }, [dates])
  useEffect(() => {
    if (!term) return
    let active = true
    setError('')
    setRows(null)
    api.getTimetable({ semesterStartDate: term.startDate, semesterStopDate: term.stopDate, week })
      .then(data => active && setRows(data)).catch(e => active && setError(apiErrorText(e)))
    return () => { active = false }
  }, [term, week])
  const first = term && monday(term.startDate) + (week - 1) * day * 7
  const days = Array.from('一二三四五六日', (name, i) => ({
    name: '周' + name, date: term && new Date(first + i * day).toISOString().slice(0, 10),
  }))
  return (
    <div className="wrap campus">
      <header className="campusTitle">
        <h1>课程表</h1>
        <select aria-label="学期" disabled={!terms.length} value={term?.startDate || ''} onChange={e => select(terms.find(t => t.startDate === e.target.value))}>
          {terms.map(t => <option key={t.startDate} value={t.startDate}>{t.schoolYearName} {t.semesterName}</option>)}
        </select>
        {term && <div className="weekNav">
          <button aria-label="上一周" disabled={week <= 1} onClick={() => setWeek(week - 1)}><ChevronLeft /></button>
          <select aria-label="教学周" value={week} onChange={e => setWeek(Number(e.target.value))}>
            {Array.from({ length: weeks }, (_, i) => <option key={i} value={i + 1}>第 {i + 1} 周</option>)}
          </select>
          <button aria-label="下一周" disabled={week >= weeks} onClick={() => setWeek(week + 1)}><ChevronRight /></button>
          <button onClick={() => select(terms.find(t => t.startDate <= today && today <= t.stopDate))}
            disabled={!terms.some(t => t.startDate <= today && today <= t.stopDate)}>本周</button>
        </div>}
        <small className="push"><i className="legendLine" /> 学习进度 · 每卡一次课</small>
      </header>
      {error ? <p>{error}</p> : !rows ? <p>正在整理录播…</p> : (
        <div className="weekScroll">
          <div className="weekGrid">
            <span />
            {days.map(({ name, date }) => <header key={date} className={today === date ? 'isToday' : ''}>{name}<small>{date.slice(5).replace('-', '/')}</small></header>)}
            {blocks.map(([band, title, range]) => (
              <div className="weekRow" key={band}>
                <header>{title}<small>{range} 节</small></header>
                {days.map(({ date }) => (
                  <div key={date} className={today === date ? 'isToday' : ''}>
                    {rows.filter(m => m.date === date && m.timeBand === band).map(m =>
                      <Meeting key={m.key} meeting={m} term={term} />)}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {!rows.length && <p className="none">这周暂无录播，可切换学期或教学周。</p>}
        </div>
      )}
    </div>
  )
}
