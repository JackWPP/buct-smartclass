import React, { useEffect, useState } from 'react'
import { api, apiErrorText, courses, findLectureLocation, isMac } from './library.js'
import { useApp, Modal, time, FALLBACK_EXECUTION_REASONS, formatFallbackReason } from './common.jsx'
import { AlertCircle, ArrowLeft, FolderOpen, Sparkles, Square, Trash2, Search, X } from './icons.jsx'

const scopeNames = { meeting: '一次课', session: '一次课', week: '按周', course: '整门课', day: '按天', unit: '单元' }
const labels = { course: '课程', note: '个人笔记', transcript: '逐字稿与摘要', summary: '逐字稿与摘要', knowledge: '本地知识库' }

function sameLectureIds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  const sa = [...a].map(String).sort()
  const sb = [...b].map(String).sort()
  return sa.every((id, idx) => id === sb[idx])
}

export function Synthesize({ meeting, semesterStartDate, compact = false, label, scopeType = 'meeting', showMode = false }) {
  const { jobs, knowledgeErrors, clearKnowledgeError, campusJobs, aiExecution, notify, go } = useApp()
  const lectureIds = meeting.lectureIds || []
  const sortedIds = [...lectureIds].map(String).sort()
  const job = scopeType + ':' + sortedIds.join(',')
  const localPending = jobs?.[job]
  const remoteJob = (campusJobs || []).find((j) =>
    j && j.kind === 'knowledge'
    && ['queued', 'running'].includes(j.state)
    && sameLectureIds(j.lectureIds, sortedIds),
  )
  const remotePending = remoteJob ? (remoteJob.stage === 'cancelling' ? '正在取消…' : '校园主机整理中…') : ''
  const pending = localPending || remotePending
  const errInfo = knowledgeErrors?.[job] || null
  const [cancelling, setCancelling] = useState(false)

  async function submit() {
    clearKnowledgeError?.(job)
    try {
      const result = await api.synthesizeKnowledge({ scopeType, lectureIds, semesterStartDate })
      if (result?.queued || result?.execution === 'campus') {
        notify('已提交校园主机，进度可在「任务与缓存」查看')
        return
      }
      if (result?.fallbackReason) {
        notify(FALLBACK_EXECUTION_REASONS[result.fallbackReason] || '已自动在本机整理讲义')
      }
      if (result?.id && (location.hash === '#/vault' || location.hash.startsWith('#/vault/'))) go('vault/' + result.id)
    } catch (error) {
      notify(apiErrorText(error, '整理失败，请先生成转写或添加课堂笔记'))
    }
  }

  async function cancel() {
    if (cancelling) return
    setCancelling(true)
    try {
      if (remoteJob && api?.cancelCampusAiJob) {
        await api.cancelCampusAiJob(remoteJob.id)
        notify('已请求取消校园主机整理')
      } else if (localPending && api?.cancelKnowledgeSynthesis) {
        await api.cancelKnowledgeSynthesis(job)
        notify('已请求取消本机整理')
      }
    } catch (error) {
      notify(apiErrorText(error, '取消失败'))
    } finally {
      setCancelling(false)
    }
  }

  const canCancel = Boolean(
    (remoteJob && remoteJob.stage !== 'cancelling' && api?.cancelCampusAiJob)
    || (localPending && api?.cancelKnowledgeSynthesis),
  )

  return (
    <span className="synthWrap">
      <button
        type="button"
        className="inkPill"
        disabled={Boolean(pending)}
        onClick={submit}
        title={errInfo ? `上次失败：${errInfo.message}` : 'PI 将使用已有转写、课件、板书与笔记整理讲义'}
      >
        <Sparkles />{pending || label || (compact ? 'PI 总结' : 'PI 体系化总结')}
      </button>
      {pending && canCancel && (
        <button
          type="button"
          className="pillBtn mini"
          disabled={cancelling}
          onClick={cancel}
          title="取消当前知识库整理任务"
        >
          <Square />
          取消
        </button>
      )}
      {showMode && !pending && (
        <small className="synthExecBadge">
          {aiExecution === 'campus' ? '将在校园主机整理' : '将在本机整理'}
        </small>
      )}
      {!compact && errInfo && !pending && (
        <div className="vaultErrorBanner" role="alert">
          <b>整理失败：{errInfo.message}</b>
          {errInfo.preservedExisting && (
            <small>已保留原有完整 AI 讲义，未用摘录覆盖。</small>
          )}
          {errInfo.detail && errInfo.detail !== errInfo.message && (
            <small>{errInfo.detail}</small>
          )}
          <div className="vaultErrorActions">
            <button type="button" className="pillBtn mini accent" onClick={submit}>重试</button>
            <button type="button" className="pillBtn mini" onClick={() => clearKnowledgeError?.(job)}>
              <X />
              忽略
            </button>
          </div>
        </div>
      )}
    </span>
  )
}

function CourseSynthesis({ course }) {
  const { terms } = useApp()
  const [week, choose] = useState('')
  const weeks = new Map()
  for (const session of course.sessions) {
    if (!session.weekKey || session.weekKey === 'undated') continue
    if (!weeks.has(session.weekKey)) weeks.set(session.weekKey, {
      date: session.date, week: session.teachingWeek, lectureIds: [],
    })
    weeks.get(session.weekKey).lectureIds.push(...session.lectureIds)
  }
  const selected = weeks.get(week)
  const startDate = terms.find(t => t.startDate <= selected?.date && selected.date <= t.stopDate)?.startDate
  return (
    <div className="scopeForm">
      <select aria-label="总结课时" value={week} onChange={e => choose(e.target.value)}>
        <option value="">整门课 · {course.lessons.length} 节</option>
        {[...weeks].map(([id, w]) => <option key={id} value={id}>
          {w.week ? '第 ' + w.week + ' 周 · ' : ''}{w.date} · {w.lectureIds.length} 节
        </option>)}
      </select>
      <Synthesize
        showMode
        semesterStartDate={startDate}
        scopeType={selected ? 'week' : 'course'}
        label={selected ? 'PI 按周总结' : 'PI 整门课总结'}
        meeting={selected || { lectureIds: course.lessons.map(l => l.id) }}
      />
    </div>
  )
}

export function Finder({ onClose }) {
  const { watch, go, notify } = useApp()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [hits, setHits] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!query.trim()) return
    let active = true
    const timer = setTimeout(() => api.searchGlobal(query)
      .then(items => active && setHits(items))
      .catch(e => active && setError(apiErrorText(e)))
      .finally(() => active && setBusy(false)), 180)
    return () => { active = false; clearTimeout(timer) }
  }, [query])
  const items = query.trim() ? hits : courses.map(c => ({ kind: 'course', title: c.name, snippet: c.teacher, courseKey: c.id }))
  const groups = new Map()
  for (const item of items) {
    const label = labels[item.kind]
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(item)
  }
  const ordered = [...groups.values()].flat()
  function pick(index) {
    const row = ordered[index]
    if (!row) return
    const loc = findLectureLocation(row.lectureId)
    if (row.kind === 'course') {
      const course = courses.find(c => c.id === row.courseKey) || loc?.c
      return course ? watch(course, loc?.i) : notify('请先同步课程目录')
    }
    if (loc) watch(loc.c, loc.i, (Number(row.positionMs) || 0) / 1000, true)
    else if (row.docId) go('vault/' + row.docId)
    else notify('当前目录中找不到这条录播')
  }
  function key(e) {
    if (e.nativeEvent.isComposing || !items.length) return
    if (e.key === 'Enter') pick(selected)
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      const n = (selected + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      setSelected(n)
      document.getElementById('result' + n)?.scrollIntoView({ block: 'nearest' })
    }
  }
  return (
    <Modal title="全局搜索" close={onClose} cls="finder">
      <div className="query">
        <Search />
        <input autoFocus aria-label="全局搜索" placeholder="搜索课程、教师、笔记、逐字稿与知识库" value={query}
          onChange={e => {
            setQuery(e.target.value)
            setHits([])
            setSelected(0)
            setBusy(Boolean(e.target.value.trim()))
            setError('')
          }} onKeyDown={key} />
        <kbd>esc</kbd>
      </div>
      <div className="scroll">
        {ordered.map((row, i) => (
          <React.Fragment key={i}>
            {labels[row.kind] !== labels[ordered[i - 1]?.kind] && <h4 className="hitGroup">{labels[row.kind]}</h4>}
            <button id={'result' + i} className={'rec ' + (selected === i ? 'hi' : '')}
              onMouseMove={() => setSelected(i)} onClick={() => pick(i)}>
              {row.kind !== 'course' && <code>{time((row.positionMs || 0) / 1000)}</code>}
              <div><b>{row.title}</b><small>{row.snippet}</small></div>
            </button>
          </React.Fragment>
        ))}
        {!items.length && <p className="none">{error || (busy ? '检索中…' : '没有找到相关记录')}</p>}
      </div>
    </Modal>
  )
}

function AgentConnect({ close }) {
  const { notify } = useApp()
  const [config, setConfig] = useState()
  useEffect(() => { api.getMcpConfig().then(setConfig).catch(e => notify(apiErrorText(e))) }, [])
  const json = JSON.stringify(config?.mcpJson, null, 2)
  const server = config?.mcpJson?.mcpServers?.['buct-smartclass']
  const cmd = server?.command || config?.cliCommand || 'buct-sc'
  const args = Array.isArray(server?.args) && server.args.length ? server.args : ['mcp']
  const env = server?.env && typeof server.env === 'object'
    ? server.env
    : { BUCT_APP_DATA_DIR: config?.dataDir }
  const envEntries = Object.entries(env).filter(([, v]) => v !== undefined)
  const quoteShell = (val) => {
    const s = String(val)
    return /^[A-Za-z0-9_./:@%+=,-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'"
  }
  const hasScriptPrefix = args.length > 1 && args[args.length - 1] === 'mcp'
  const prefixArgs = hasScriptPrefix ? args.slice(0, -1) : []
  const mcpConfigCmd = [cmd, ...args, 'config'].map(quoteShell).join(' ')
  const studyCmd = [cmd, ...prefixArgs, 'study', 'list'].map(quoteShell).join(' ')
  const codexEnvFlags = envEntries.map(([k, v]) => `--env ${quoteShell(`${k}=${v}`)}`).join(' ')
  const codexAddCmd = [
    'codex mcp add buct-smartclass',
    codexEnvFlags,
    '--',
    ...[cmd, ...args].map(quoteShell),
  ].filter(Boolean).join(' ')
  const codexToml = [
    '[mcp_servers.buct-smartclass]',
    `command = ${JSON.stringify(cmd)}`,
    `args = ${JSON.stringify(args)}`,
    ...(envEntries.length ? ['[mcp_servers.buct-smartclass.env]', ...envEntries.map(([k, v]) => `${k} = ${JSON.stringify(v)}`)] : []),
  ].join('\n')
  const openCodeJson = JSON.stringify({
    mcp: {
      'buct-smartclass': {
        type: 'local',
        command: [cmd, ...args],
        environment: env,
      },
    },
  }, null, 2)
  async function copy() {
    try {
      await navigator.clipboard.writeText(json)
      notify('已复制 MCP 配置')
    } catch { notify('请选中配置手动复制') }
  }
  return (
    <Modal title="连接学习助手" close={close}>
      {config && <div className="agentConnect">
        <p>将配置加入 Claude、Cursor 或 Antigravity 的 MCP 设置。Codex 和 OpenCode 可使用下方命令。</p>
        {isMac && config.cliInstalled === false && (
          <p className="agentMacTip">macOS 请先在仓库目录运行 sh scripts/install-node-cli.sh 安装 buct-sc，再重新打开此弹窗以生成绝对路径配置。</p>
        )}
        <pre>{json}</pre>
        <button className="inkPill" onClick={copy}>复制 Agent MCP 配置</button>
        <p>Codex · config.toml</p>
        <pre>{codexToml}</pre>
        <pre>{mcpConfigCmd + '\n' + studyCmd + '\n' + codexAddCmd}</pre>
        <p>OpenCode · opencode.json</p>
        <pre>{openCodeJson}</pre>
        <small>Markdown · {config.vaultDir}</small>
      </div>}
    </Modal>
  )
}

function Reader({ row }) {
  const { watch, notify } = useApp()
  const doc = row.doc
  const sources = { ppt: '课件', blackboard: '板书', screenshot: '课堂截图', transcript: '转写', note: '笔记' }
  const evidence = new Map((doc.evidence || []).map(e => [e.id, e]))
  function jump(e) {
    const loc = findLectureLocation(e.lectureId)
    if (loc) watch(loc.c, loc.i, e.startMs / 1000, true)
    else notify('请先同步这门课的录播')
  }
  function refs(item) {
    return (item.evidence || []).map(id => {
      const e = evidence.get(id)
      return e && <button className="citation" key={id} title={time(e.startMs / 1000) + ' · ' + (e.text || e.caption || e.source)}
        onClick={() => jump(e)}>{id}</button>
    })
  }
  const chapters = [
    ['课程章节', doc.sections, item => item.title, item => item.body],
    ['板书与推导', doc.derivations, item => item.title, item => Array.isArray(item.steps) ? item.steps.join('\n') : item.steps],
    ['跨讲联系', doc.conceptGraph, item => item.from + ' → ' + item.to, item => item.relation],
    ['术语表', doc.glossary, item => item.term, item => item.definition],
    ['自测', doc.quiz, item => item.question, item => item.answer],
  ]
  const isFallback = row.engine !== 'pi-agent'
  const fallbackReasonLabel = formatFallbackReason(row.fallbackReason) || '模型未完成体系化整理，已自动保存本地摘录'
  return (
    <article className="inkReader">
      <small>
        {row.courseName} · {scopeNames[row.scopeType]} ·{' '}
        {isFallback ? <span className="stateChip mini warn">本地摘录回退</span> : 'PI 总结'}
      </small>
      <h2>{row.title}</h2>
      {isFallback && (
        <div className="statusBanner warn vaultFallbackBanner" role="status">
          <AlertCircle className="bannerIcon" />
          <div className="bannerCopy">
            <b>本篇为本地摘录回退（未由 AI 模型完成体系化整理）</b>
            <small>
              原因：{fallbackReasonLabel}
              {row.fallbackDetail ? `（${row.fallbackDetail}）` : ''}
            </small>
          </div>
        </div>
      )}
      <p className="leadText">{doc.overview}</p>
      {chapters.map(([name, items, title, body]) => items?.length > 0 && (
        <section key={name}>
          <h3>{name}</h3>
          {items.map((item, i) => <div key={i}><h4>{title(item)}</h4><p>{body(item)}</p>{refs(item)}</div>)}
        </section>
      ))}
      <section><h3>课堂证据</h3>
        {doc.evidence?.map(e => <p key={e.id}>{refs({ evidence: [e.id] })} {time(e.startMs / 1000)} · {e.text || e.caption || sources[e.source] || e.source}</p>)}
      </section>
    </article>
  )
}

export function Vault({ docId }) {
  const { go, back, notify, knowledgeVersion, knowledgeErrors, clearKnowledgeError } = useApp()
  const [q, query] = useState('')
  const [course, choose] = useState('')
  const [scope, filter] = useState('')
  const [rows, list] = useState([])
  const [row, show] = useState()
  const [connect, toggle] = useState(false)
  const [loading, load] = useState(true)
  useEffect(() => {
    let live = true
    load(true)
    const timer = setTimeout(async () => {
      try {
        const data = q.trim() ? await api.searchKnowledge(q.trim()) : await api.listKnowledge()
        if (live) list(data)
      } catch (e) { if (live) notify(apiErrorText(e)) }
      finally { if (live) load(false) }
    }, q ? 180 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [q, knowledgeVersion])
  const matches = rows.filter(r => (!course || course === r.courseKey) &&
    (!scope || scope === r.scopeType || (scope === 'meeting' && r.scopeType === 'session')))
  const id = docId
  useEffect(() => {
    let live = true
    show(null)
    if (id) api.getKnowledge(id).then(doc => {
      if (!doc?.doc) throw new Error('本篇讲义已移除，请刷新知识库')
      if (live) show(doc)
    }).catch(e => {
      if (live) {
        show(undefined)
        list(old => old.filter(r => r.id !== id))
        notify(apiErrorText(e))
      }
    })
    return () => { live = false }
  }, [id, knowledgeVersion])
  async function remove() {
    if (!window.confirm('从本地索引中移除本篇？Markdown 文件会保留在目录中。')) return
    try {
      await api.deleteKnowledge(row.id)
      list(rows.filter(item => item.id !== row.id))
      back('vault', { onlyFrom: 'vault' })
    } catch (e) { notify(apiErrorText(e)) }
  }
  const selectedCourse = courses.find(c => c.id === course)
  const names = new Map(courses.map(c => [c.id, c.name]))
  for (const r of rows) names.set(r.courseKey, r.courseName)
  return (
    <div className="wrap campus">
      <header className="campusTitle">
        <h1>知识库</h1>
        <button className="inkPill" onClick={() => api.openVault().catch(e => notify(apiErrorText(e)))}><FolderOpen />打开 Markdown 知识库目录</button>
        <button className="inkPill" onClick={() => toggle(true)}>查看并复制 Agent MCP 配置</button>
      </header>
      <div className={'vaultColumns' + (docId ? ' reading' : '')}>
        <aside>
          <input aria-label="搜索知识库" placeholder="搜索标题、公式或术语" value={q} onChange={e => query(e.target.value)} />
          <div className="vaultFilters">
            <select aria-label="课程" value={course} onChange={e => choose(e.target.value)}>
              <option value="">全部课程</option>
              {[...names].map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
            <select aria-label="范围" value={scope} onChange={e => filter(e.target.value)}>
              <option value="">全部范围</option>
              {['meeting', 'week', 'course', 'day', 'unit'].map(k => <option key={k} value={k}>{scopeNames[k]}</option>)}
            </select>
          </div>
          {selectedCourse && <CourseSynthesis key={course} course={selectedCourse} />}
          {!selectedCourse && Object.entries(knowledgeErrors || {}).length > 0 && (
            Object.entries(knowledgeErrors).map(([jobKey, errInfo]) => (
              <div className="vaultErrorBanner" key={jobKey} role="alert">
                <b>最近一次整理失败：{errInfo.message}</b>
                {errInfo.preservedExisting && <small>已保留原有完整 AI 讲义，未用摘录覆盖。</small>}
                {errInfo.detail && errInfo.detail !== errInfo.message && <small>{errInfo.detail}</small>}
                <div className="vaultErrorActions">
                  <button type="button" className="pillBtn mini" onClick={() => clearKnowledgeError?.(jobKey)}>
                    <X />
                    知道了
                  </button>
                </div>
              </div>
            ))
          )}
          <div className="vaultDocuments">
          {matches.map(item => <button key={item.id} aria-current={item.id === id}
            onClick={() => go('vault/' + item.id, { replace: Boolean(docId) })}>
            <span className="vaultDocMeta">
              <small>{scopeNames[item.scopeType]} · {item.dateRange?.start}</small>
              {item.engine && item.engine !== 'pi-agent' && (
                <span className="stateChip mini warn">本地摘录回退</span>
              )}
            </span>
            <b>{item.title}</b>
          </button>)}
          </div>
        </aside>
        {docId && <div className="vaultReading">
          <button type="button" className="pillBtn mini" onClick={() => back('vault', { onlyFrom: 'vault' })}><ArrowLeft /> 返回讲义列表</button>
          {row ? <><button className="vaultRemove" onClick={remove}><Trash2 />移出索引</button><Reader row={row} /></>
            : <p>{row === null ? '正在读取…' : '讲义无法打开'}</p>}
        </div>}
        {!docId && <p>{loading ? '正在读取…' : matches.length ? '选择一篇讲义开始阅读' : rows.length || q ? '没有匹配的讲义' : '在课程表或课程目录里选择「PI 体系化总结」生成讲义。'}</p>}
      </div>
      {connect && <AgentConnect close={() => toggle(false)} />}
    </div>
  )
}
