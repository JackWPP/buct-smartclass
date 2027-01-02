import { useState, useEffect, useCallback } from 'react'
import { api, apiErrorText, openFolderLabel } from './library.js'
import { Modal, useApp, formatBytes } from './common.jsx'
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  LogOut,
  Loader2,
  Sun,
  Moon,
  FolderOpen,
  HardDrive,
  Sparkles,
  Cpu,
  Check,
  Download,
  Square,
  AlertCircle,
  Eye,
  EyeOff,
} from './icons.jsx'

function vpnMeta(vpn, checking) {
  if (checking) {
    return { cls: 'checking', title: '正在检查 WebVPN 状态…', detail: '正在验证 ticket 与门户连通性，请稍候。' }
  }
  if (!vpn?.hasTicket) {
    return {
      cls: 'idle',
      title: '尚未配置 WebVPN',
      detail: '在校外或代理环境下，完成一次统一身份认证即可透传智慧课堂与视频点播。',
    }
  }
  if (vpn.state === 'expired') {
    return { cls: 'warn', title: 'WebVPN 凭据已失效', detail: vpn.detail || '请重新完成统一身份认证或导入新的 ticket。' }
  }
  if (vpn.state === 'offline') {
    return { cls: 'warn', title: '暂时无法验证 WebVPN', detail: vpn.detail || '请检查网络；已保存的凭据不会被删除。' }
  }
  if (vpn.enabled) {
    return { cls: 'ok', title: 'WebVPN 透传已启用', detail: vpn.detail || '课程、登录与视频下载将经 w.buct.edu.cn 透传。' }
  }
  if (vpn.state === 'unchecked') {
    return { cls: 'idle', title: '已保存 WebVPN 凭据', detail: '尚未验证；启用时会自动检查 ticket 是否有效。' }
  }
  return { cls: 'ready', title: 'WebVPN 凭据已就绪', detail: vpn.detail || '开启透传后，课程与下载将经校外通道访问。' }
}

export function WebVpnModal({ close, webvpn, onStatusChange, onAuthRestored }) {
  const { notify } = useApp()
  const [tab, setTab] = useState('login')
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(!webvpn?.hasTicket)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [needsSms, setNeedsSms] = useState(false)
  const [smsCode, setSmsCode] = useState('')
  const [maskedPhone, setMaskedPhone] = useState('')
  const [smsMessage, setSmsMessage] = useState('')
  const [cookieText, setCookieText] = useState('')

  const refreshStatus = useCallback(async () => {
    if (!api?.webvpnStatus) return
    setChecking(true)
    setError('')
    try {
      const info = await api.webvpnStatus()
      onStatusChange?.(info)
      if (!info?.hasTicket) setShowForm(true)
    } catch (e) {
      setError(apiErrorText(e, '检查 WebVPN 状态失败'))
    } finally {
      setChecking(false)
    }
  }, [onStatusChange])

  useEffect(() => {
    refreshStatus()
  }, [refreshStatus])

  const meta = vpnMeta(webvpn, checking)

  async function toggleEnabled() {
    if (busy || !api?.setWebVpnEnabled) return
    const next = !webvpn?.enabled
    setBusy(true)
    setError('')
    try {
      const status = await api.setWebVpnEnabled(next)
      onStatusChange?.(status)
      notify(next ? 'WebVPN 透传已启用' : '已切回直连模式')
      if (next) onAuthRestored?.()
    } catch (e) {
      setError(apiErrorText(e, '切换 WebVPN 模式失败'))
    } finally {
      setBusy(false)
    }
  }

  async function submitLogin(e) {
    e.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入学号和统一身份认证密码。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await api.webvpnLogin(username.trim(), password)
      if (result?.status) onStatusChange?.(result.status)
      if (result?.needsSms) {
        setNeedsSms(true)
        setMaskedPhone(result.maskedPhone || '')
        setSmsMessage(result.message || '短信验证码已发送，请查看手机短信。')
        return
      }
      setShowForm(false)
      setPassword('')
      notify('WebVPN 认证成功，已启用透传')
      onAuthRestored?.()
      close()
    } catch (err) {
      setError(apiErrorText(err, '统一身份认证失败'))
    } finally {
      setBusy(false)
    }
  }

  async function submitSms(e) {
    e.preventDefault()
    if (!smsCode.trim()) {
      setError('请输入短信验证码。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await api.webvpnSubmitSms(smsCode.trim())
      if (result?.status) onStatusChange?.(result.status)
      setNeedsSms(false)
      setSmsCode('')
      setPassword('')
      setShowForm(false)
      notify('WebVPN 短信验证成功，已启用透传')
      onAuthRestored?.()
      close()
    } catch (err) {
      setError(apiErrorText(err, '验证码校验失败'))
    } finally {
      setBusy(false)
    }
  }

  async function resendSms() {
    if (busy || !api?.webvpnResendSms) return
    setBusy(true)
    setError('')
    try {
      const result = await api.webvpnResendSms()
      setSmsMessage(result?.message || '短信验证码已重新发送。')
      notify('验证码已重新发送')
    } catch (err) {
      setError(apiErrorText(err, '重新发送失败'))
    } finally {
      setBusy(false)
    }
  }

  async function cancelSms() {
    try {
      await api?.webvpnCancelSms?.()
    } catch {
      // ignore if backend has no pending sms session
    }
    setNeedsSms(false)
    setSmsCode('')
    setMaskedPhone('')
    setSmsMessage('')
    setError('')
  }

  async function submitTicket(e) {
    e.preventDefault()
    if (!cookieText.trim()) {
      setError('请粘贴包含 wengine_vpn_ticket* 的 Cookie 文本。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const status = await api.webvpnImportTicket(cookieText.trim())
      onStatusChange?.(status)
      setCookieText('')
      setShowForm(false)
      notify('已导入 WebVPN Ticket 并启用透传')
      onAuthRestored?.()
      close()
    } catch (err) {
      setError(apiErrorText(err, '导入 Ticket 失败'))
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    if (busy || !api?.webvpnLogout) return
    setBusy(true)
    setError('')
    try {
      const status = await api.webvpnLogout()
      onStatusChange?.(status)
      setShowForm(true)
      setNeedsSms(false)
      notify('已清除本地 WebVPN 凭据')
    } catch (err) {
      setError(apiErrorText(err, '退出 WebVPN 失败'))
    } finally {
      setBusy(false)
    }
  }

  const StatusIcon = meta.cls === 'ok' ? ShieldCheck : meta.cls === 'warn' ? ShieldAlert : Shield

  return (
    <Modal title="校外 WebVPN 通道" close={close} cls="inkModal vpnModal">
      <div className="modalBody">
        <div className={'statusBanner ' + meta.cls}>
          <StatusIcon className="bannerIcon" />
          <div className="bannerCopy">
            <b>{meta.title}</b>
            <small>{meta.detail}</small>
          </div>
          <div className="bannerActions">
            <button
              type="button"
              className="pillBtn mini"
              disabled={checking || busy}
              onClick={refreshStatus}
              title="重新检查连通性"
            >
              {checking ? <Loader2 className="spin" /> : <RefreshCw />}
              检查
            </button>
            {webvpn?.hasTicket && (
              <button
                type="button"
                role="switch"
                className="miniSwitch"
                aria-label="启用 WebVPN 透传"
                aria-checked={Boolean(webvpn?.enabled)}
                disabled={busy}
                onClick={toggleEnabled}
              >
                <i />
              </button>
            )}
          </div>
        </div>

        {webvpn?.hasTicket && !showForm && (
          <div className="vpnSummaryActions">
            <button type="button" className="quiet" onClick={() => { setShowForm(true); setError('') }}>
              更新凭据
            </button>
            <button type="button" className="pillBtn danger" disabled={busy} onClick={handleLogout}>
              <LogOut />
              清除凭据
            </button>
          </div>
        )}

        {showForm && (
          <>
            {!needsSms && (
              <div className="segRow">
                <button
                  type="button"
                  className={'segBtn ' + (tab === 'login' ? 'on' : '')}
                  onClick={() => { setTab('login'); setError('') }}
                >
                  统一身份认证
                </button>
                <button
                  type="button"
                  className={'segBtn ' + (tab === 'ticket' ? 'on' : '')}
                  onClick={() => { setTab('ticket'); setError('') }}
                >
                  导入 Cookie Ticket
                </button>
              </div>
            )}

            {tab === 'login' && !needsSms && (
              <form className="modalForm" onSubmit={submitLogin}>
                <div className="formBlock">
                  <label className="formLabel" htmlFor="vpnUser">学号 / 统一认证账号</label>
                  <input
                    id="vpnUser"
                    className="fieldInput"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="例如：2023xxxxxx"
                    autoComplete="username"
                    disabled={busy}
                  />
                </div>
                <div className="formBlock">
                  <label className="formLabel" htmlFor="vpnPass">密码</label>
                  <div className="inputWithBtn">
                    <input
                      id="vpnPass"
                      className="fieldInput"
                      type={showPwd ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="仅发送给学校统一身份认证，不保存明文"
                      autoComplete="current-password"
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="inputIconBtn"
                      aria-label={showPwd ? '隐藏密码' : '显示密码'}
                      onClick={() => setShowPwd((v) => !v)}
                    >
                      {showPwd ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                </div>
                {error && <p className="inlineError"><AlertCircle />{error}</p>}
                <div className="modalFoot">
                  <small>仅连接 w.buct.edu.cn 与学校 CAS</small>
                  <div className="footBtns">
                    {webvpn?.hasTicket && (
                      <button type="button" className="quiet" onClick={() => setShowForm(false)}>取消</button>
                    )}
                    <button type="submit" className="primary" disabled={busy}>
                      {busy ? <><Loader2 className="spin" />认证中…</> : '登录并启用'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {tab === 'login' && needsSms && (
              <form className="modalForm" onSubmit={submitSms}>
                <div className="smsHint">
                  <b>需要短信二次验证{maskedPhone ? `（${maskedPhone}）` : ''}</b>
                  <small>{smsMessage}</small>
                </div>
                <div className="formBlock">
                  <label className="formLabel" htmlFor="vpnSms">短信验证码</label>
                  <input
                    id="vpnSms"
                    className="fieldInput num"
                    type="text"
                    inputMode="numeric"
                    value={smsCode}
                    onChange={(e) => setSmsCode(e.target.value)}
                    placeholder="输入收到的验证码"
                    disabled={busy}
                  />
                </div>
                {error && <p className="inlineError"><AlertCircle />{error}</p>}
                <div className="modalFoot">
                  <div className="footBtns">
                    <button type="button" className="pillBtn" disabled={busy} onClick={resendSms}>重发验证码</button>
                    <button type="button" className="pillBtn" disabled={busy} onClick={cancelSms}>返回重登</button>
                  </div>
                  <button type="submit" className="primary" disabled={busy}>
                    {busy ? <><Loader2 className="spin" />验证中…</> : '确认验证'}
                  </button>
                </div>
              </form>
            )}

            {tab === 'ticket' && (
              <form className="modalForm" onSubmit={submitTicket}>
                <div className="formBlock">
                  <label className="formLabel" htmlFor="vpnTicket">粘贴 Cookie 内容</label>
                  <textarea
                    id="vpnTicket"
                    className="fieldTextarea"
                    rows={4}
                    value={cookieText}
                    onChange={(e) => setCookieText(e.target.value)}
                    placeholder="粘贴浏览器 DevTools 中的 Cookie 字符串或 wengine_vpn_ticketwebvpn_buct_edu_cn=..."
                    disabled={busy}
                  />
                  <small className="fieldTip">登录 w.buct.edu.cn 后，从请求头 Cookie 中复制包含 wengine_vpn_ticket 的片段。</small>
                </div>
                {error && <p className="inlineError"><AlertCircle />{error}</p>}
                <div className="modalFoot">
                  <small>导入后将加密存储在系统本机</small>
                  <div className="footBtns">
                    {webvpn?.hasTicket && (
                      <button type="button" className="quiet" onClick={() => setShowForm(false)}>取消</button>
                    )}
                    <button type="submit" className="primary" disabled={busy}>
                      {busy ? '导入中…' : '导入并启用'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

const PROVIDER_PRESETS = [
  { key: 'deepseek', label: 'DeepSeek', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', textModel: 'deepseek-chat', visionModel: '' },
  { key: 'dashscope', label: '百炼 DashScope', provider: 'openai-compatible', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', textModel: 'qwen-plus', visionModel: 'qwen-vl-max' },
  { key: 'magpie', label: '本机 Magpie', provider: 'magpie', baseUrl: 'http://127.0.0.1:3425/v1', textModel: '', visionModel: '' },
  { key: 'openai-compatible', label: 'OpenAI 兼容', provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', textModel: '', visionModel: '' },
]

const DASHSCOPE_ASR_PRESETS = ['paraformer-v2', 'sensevoice-v1', 'qwen-audio-asr']

const ASR_OPTIONS = [
  ['tinyasr', '本地 TinyASR（快速中文）'],
  ['sensevoice', '本地 SenseVoice Small（推荐离线）'],
  ['tinyasr-aligned', 'TinyASR 时间轴 + DeepSeek 校订'],
  ['deepseek-aligned', 'SenseVoice 时间轴 + DeepSeek 校订'],
  ['deepseek', 'DeepSeek ASR'],
  ['magpie', 'Magpie 转写'],
  ['openai-compatible', 'OpenAI 兼容 / 百炼 DashScope'],
  ['whisper.cpp', '本地 whisper.cpp'],
  ['none', '不转写（仅画面分析）'],
]

function ModelCard({ title, hint, status, onDownload, onCancel, onRefresh }) {
  const pct = Math.round(Math.max(0, Math.min(1, Number(status?.progress) || 0)) * 100)
  const downloading = status?.status === 'downloading'
  const ready = Boolean(status?.ready)
  return (
    <div className="modelCard">
      <div className="modelHead">
        <div>
          <b>{title}</b>
          <small>{hint}</small>
        </div>
        <span className={'stateChip ' + (ready ? 'completed' : downloading ? 'running' : status?.error ? 'failed' : '')}>
          {ready ? '已就绪' : downloading ? `下载中 ${pct}%` : status?.partial ? '未完成' : '未下载'}
        </span>
      </div>
      <p className="modelDesc">
        {ready
          ? `本地模型已就绪（${formatBytes(status.bytes || 0)}），可完全离线转写。`
          : downloading
            ? `${status.message || '正在下载模型…'}${status.total ? ` · ${formatBytes(status.downloaded || 0)} / ${formatBytes(status.total)}` : ''}`
            : status?.error || status?.message || (status?.partial ? '检测到未完成下载，可从断点继续。' : '尚未下载到本地。')}
      </p>
      {downloading && (
        <div className="track">
          <i style={{ width: Math.max(3, pct) + '%' }} />
        </div>
      )}
      <div className="modelActions">
        {downloading ? (
          <button type="button" className="pillBtn" onClick={onCancel}>
            <Square />
            取消下载
          </button>
        ) : (
          <button
            type="button"
            className={'pillBtn ' + (!ready ? 'accent' : '')}
            onClick={onDownload}
            title={ready ? '重新校验本地模型文件完整性与可用性' : undefined}
          >
            {ready ? <RefreshCw /> : <Download />}
            {ready ? '重新校验' : status?.partial ? '继续下载' : '下载本地模型'}
          </button>
        )}
        {!downloading && !ready && (
          <button type="button" className="pillBtn" onClick={onRefresh}>
            刷新状态
          </button>
        )}
      </div>
    </div>
  )
}

function CampusRelaySettings() {
  const [status, setStatus] = useState(null)
  const [peerIp, setPeerIp] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [route, setRoute] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(apiErrorText(err, '操作失败，请重试。'))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    run(async () => setStatus(await api.campusRelayStatus()))
    return api.onCampusRelayState?.((next) => {
      setStatus((old) => old && ({ ...old, ...next }))
    })
  }, [])

  async function probe() {
    const { route } = await api.probeCampusRelay()
    setRoute({
      direct: 'P2P 直连',
      'peer-relay': 'Tailnet 节点中继',
      derp: 'DERP 中继',
      unknown: '暂未识别连接路径',
    }[route] || '')
  }

  const active = status?.mode === 'host' || status?.mode === 'client'
  const host = status?.mode === 'host'

  return (
    <div className="settingsSection" aria-busy={busy}>
      <p className="fieldTip">两台电脑都需启动 Tailscale。先在校园电脑上开启中转，再在校外电脑上粘贴绑定码。</p>
      {status?.localIp && (
        <label className="fieldCol">
          本机 Tailscale IPv4
          <input className="fieldInput" readOnly value={status.localIp} onFocus={(e) => e.target.select()} />
        </label>
      )}
      {active && (
        <div className="settingGroup">
          <h4>{host ? '校园中转已开启' : status.reconnecting ? '正在重连校园电脑' : '已绑定校园电脑'}</h4>
          <p className="fieldTip">对端 {status.peerIp} · TCP {status.port}{route && ` · 最近探测：${route}`}</p>
          {status.shared && <p className="fieldTip">{status.user ? '共享会话已登录' : '共享会话等待扫码，两端均可发起登录。'}</p>}
          {host && status.pendingAccount && (
            <div className="segRow">
              <button type="button" className="pillBtn" disabled={busy} onClick={() => run(async () => api.decideCampusAccount(true))}>确认更换共享账号</button>
              <button type="button" className="pillBtn" disabled={busy} onClick={() => run(async () => api.decideCampusAccount(false))}>保留当前账号</button>
            </div>
          )}
          <div className="segRow">
            {host && (
              <button type="button" className="pillBtn on" disabled={busy} onClick={() => run(async () => {
                await api.copyCampusRelayCode()
                setCopied(true)
              })}>{copied ? '已复制绑定码' : '复制绑定码'}</button>
            )}
            <button type="button" className="pillBtn" disabled={busy} onClick={() => run(probe)}>探测连接路径</button>
            <button type="button" className="pillBtn" disabled={busy} onClick={() => run(async () => {
              setStatus(await api.stopCampusRelay())
              setRoute('')
              setCopied(false)
            })}>{host ? '暂停中转' : '断开绑定'}</button>
          </div>
          <p className="fieldTip">{host ? '请把绑定码私下发给指定的校外电脑，并保持校园电脑上的应用运行。' : '智慧课堂登录、课程和录播使用校园中转。断开绑定后恢复原网络设置。'}</p>
        </div>
      )}
      {status?.savedRole && (
        <div className="segRow">
          {!active && <button type="button" className="pillBtn" disabled={busy} onClick={() => run(async () => setStatus(await api.resumeCampusRelay()))}>恢复配对</button>}
          <button type="button" className="pillBtn" disabled={busy} onClick={() => {
            if (window.confirm('忘记后需要重新进行双机配对，继续吗？')) run(async () => setStatus(await api.forgetCampusRelay()))
          }}>忘记配对</button>
        </div>
      )}
      {!active && !status?.savedRole && status?.localIp && (
        <>
          <form className="settingGroup" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              setStatus(await api.startCampusRelay(peerIp))
              setPeerIp('')
            })
          }}>
            <h4>校园电脑</h4>
            <p className="fieldTip">开启中转后，只有下方指定的设备可以使用本机智慧课堂会话。</p>
            <label className="fieldCol">
              校外电脑的 Tailscale IPv4
              <input className="fieldInput" value={peerIp} onChange={(e) => setPeerIp(e.target.value)} autoComplete="off" />
            </label>
            <button type="submit" className="pillBtn" disabled={busy || !peerIp.trim()}>开启中转</button>
          </form>
          <form className="settingGroup" onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              setStatus(await api.connectCampusRelay(code))
              setCode('')
              await probe()
            })
          }}>
            <h4>校外电脑</h4>
            <label className="fieldCol">
              校园电脑的绑定码
              <input className="fieldInput" type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
            </label>
            <button type="submit" className="pillBtn" disabled={busy || !code.trim()}>连接校园电脑</button>
          </form>
        </>
      )}
      {busy && <p className="fieldTip" role="status">正在处理…</p>}
      {(error || status?.error || status?.restoreError || status?.persistenceError) &&
        <p className="aiStatusLine error" role="alert">{error || status.error || status.restoreError || status.persistenceError}</p>}
      {!active && (
        <button type="button" className="pillBtn" disabled={busy} onClick={() => run(async () => {
          setStatus(await api.campusRelayStatus())
        })}>刷新 Tailscale 状态</button>
      )}
    </div>
  )
}

export function SettingsModal({ close, back, initialTab = 'general' }) {
  const { state: s, update, setTheme, storage, refreshStorage, notify, relayState, setAiExecution } = useApp()
  const [tab, setTab] = useState(initialTab)

  // General & Storage
  const [appSettings, setAppSettings] = useState(null)
  const [cleaning, setCleaning] = useState(false)
  const [relayInfo, setRelayInfo] = useState(relayState || null)

  // AI & ASR
  const [ai, setAi] = useState({
    textProvider: 'magpie',
    textBaseUrl: 'http://127.0.0.1:3425/v1',
    textModel: '',
    textApiKey: '',
    timeoutSec: 180,
    visionEnabled: true,
    sceneDetect: true,
    visionProvider: 'magpie',
    visionBaseUrl: 'http://127.0.0.1:3425/v1',
    visionModel: '',
    visionApiKey: '',
    maxFrames: 36,
    frameIntervalSec: 0,
    asrProvider: 'sensevoice',
    asrBaseUrl: '',
    asrModel: '',
    asrApiKey: '',
    hasTextApiKey: false,
    hasVisionApiKey: false,
    hasAsrApiKey: false,
    clearApiKey: false,
  })
  const [aiStatus, setAiStatus] = useState({ text: '', type: '' })
  const [aiBusy, setAiBusy] = useState(false)
  const [textModels, setTextModels] = useState([])
  const [visionModels, setVisionModels] = useState([])

  // Offline Models
  const [svStatus, setSvStatus] = useState(null)
  const [tinyStatus, setTinyStatus] = useState(null)

  const loadGeneral = useCallback(async () => {
    try {
      const next = await api?.getSettings?.()
      if (next) setAppSettings(next)
    } catch {
      // ignore
    }
    refreshStorage?.()
  }, [refreshStorage])

  const loadAi = useCallback(async () => {
    if (!api?.getSummarySettings) return
    setAiStatus({ text: '正在读取 AI 设置…', type: '' })
    try {
      const d = await api.getSummarySettings()
      setAi((old) => ({
        ...old,
        textProvider: d.textProvider || 'magpie',
        textBaseUrl: d.textBaseUrl || '',
        textModel: d.textModel || '',
        textApiKey: '',
        timeoutSec: Math.round((Number(d.timeoutMs) || 180000) / 1000),
        visionEnabled: d.visionEnabled !== false,
        sceneDetect: d.sceneDetect !== false,
        visionProvider: d.visionProvider || 'magpie',
        visionBaseUrl: d.visionBaseUrl || '',
        visionModel: d.visionModel || '',
        visionApiKey: '',
        maxFrames: Number(d.maxFrames) || 36,
        frameIntervalSec: Number(d.frameIntervalSec) || 0,
        asrProvider: d.asrProvider || 'sensevoice',
        asrBaseUrl: d.asrBaseUrl || '',
        asrModel: d.asrModel || '',
        asrApiKey: '',
        hasTextApiKey: Boolean(d.hasTextApiKey),
        hasVisionApiKey: Boolean(d.hasVisionApiKey),
        hasAsrApiKey: Boolean(d.hasAsrApiKey),
        clearApiKey: false,
      }))
      const savedKeys = [d.hasTextApiKey && '文本', d.hasVisionApiKey && '视觉', d.hasAsrApiKey && 'ASR'].filter(Boolean)
      setAiStatus({
        text: savedKeys.length
          ? `已加密保存：${savedKeys.join('、')} Key（留空则保留不变）。`
          : '本机 Magpie 通常无需 Key；DeepSeek、百炼等云端服务需要填入 API Key。',
        type: '',
      })
    } catch (e) {
      setAiStatus({ text: apiErrorText(e, '读取 AI 设置失败'), type: 'error' })
    }
  }, [])

  const loadModelsStatus = useCallback(async () => {
    try {
      const [sv, tiny] = await Promise.all([
        api?.getSenseVoiceModelStatus?.().catch(() => null),
        api?.getTinyAsrModelStatus?.().catch(() => null),
      ])
      if (sv) setSvStatus(sv)
      if (tiny) setTinyStatus(tiny)
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    loadGeneral()
    loadAi()
    loadModelsStatus()
    api?.campusRelayStatus?.().then((st) => st && setRelayInfo(st)).catch(() => {})
    const unsubs = []
    if (api?.onSenseVoiceModelUpdate) {
      unsubs.push(api.onSenseVoiceModelUpdate((p) => setSvStatus((old) => ({ ...(old || {}), ...p }))))
    }
    if (api?.onTinyAsrModelUpdate) {
      unsubs.push(api.onTinyAsrModelUpdate((p) => setTinyStatus((old) => ({ ...(old || {}), ...p }))))
    }
    if (api?.onCampusRelayState) {
      unsubs.push(api.onCampusRelayState((next) => setRelayInfo((old) => ({ ...(old || {}), ...(next || {}) }))))
    }
    return () => {
      for (const off of unsubs) try { off?.() } catch {}
    }
  }, [loadGeneral, loadAi, loadModelsStatus])

  async function toggleAppSetting(key, label) {
    const cur = key === 'backgroundEnabled' ? appSettings?.backgroundEnabled !== false : Boolean(appSettings?.[key])
    try {
      const next = await api.updateSettings({ [key]: !cur })
      setAppSettings(next)
      if (key === 'autoplayNext') update({ auto: Boolean(next.autoplayNext) })
      refreshStorage?.()
      notify(`${!cur ? '已开启' : '已关闭'}${label}`)
    } catch (e) {
      notify(apiErrorText(e, '更新设置失败'))
    }
  }

  async function changeTheme(nextTheme) {
    try {
      const next = await setTheme(nextTheme)
      if (next) setAppSettings(next)
    } catch {
      // ignore
    }
  }

  async function handleChooseDir() {
    try {
      await api?.chooseDownloadDir?.()
      refreshStorage?.()
      notify('已更新下载目录')
    } catch (e) {
      notify(apiErrorText(e, '更改目录失败'))
    }
  }

  async function handleCleanup() {
    if (cleaning || !api?.cleanupStorage) return
    setCleaning(true)
    try {
      const res = await api.cleanupStorage(0)
      await refreshStorage?.()
      const freed = Number(res?.freedBytes || res?.evictedBytes || 0)
      notify(freed > 0 ? `已释放 ${formatBytes(freed)} 临时缓存` : '当前没有可清理的临时缓存')
    } catch (e) {
      notify(apiErrorText(e, '清理缓存失败'))
    } finally {
      setCleaning(false)
    }
  }

  function applyPreset(role, preset) {
    const key = role === 'vision' ? 'vision' : 'text'
    setAi((old) => ({
      ...old,
      [`${key}Provider`]: preset.provider,
      [`${key}BaseUrl`]: preset.baseUrl,
      ...(preset[`${key}Model`] ? { [`${key}Model`]: preset[`${key}Model`] } : {}),
    }))
  }

  function validateAiForm() {
    const timeoutSec = Number(ai.timeoutSec)
    if (!Number.isFinite(timeoutSec) || timeoutSec < 30 || timeoutSec > 600) {
      return '单次模型请求超时必须在 30–600 秒之间。'
    }
    const maxFrames = Number(ai.maxFrames)
    if (!Number.isFinite(maxFrames) || maxFrames < 6 || maxFrames > 240) {
      return '最大关键帧数必须在 6–240 帧之间。'
    }
    const frameIntervalSec = Number(ai.frameIntervalSec)
    if (!Number.isFinite(frameIntervalSec) || frameIntervalSec < 0 || frameIntervalSec > 1800 || (frameIntervalSec > 0 && frameIntervalSec < 5)) {
      return '抽帧间隔必须为 0（自动）或在 5–1800 秒之间。'
    }
    return ''
  }

  function buildAiPatch() {
    const clear = ai.clearApiKey
    const patch = {
      textProvider: ai.textProvider,
      textBaseUrl: ai.textBaseUrl.trim(),
      textModel: ai.textModel.trim(),
      timeoutMs: Math.round(Number(ai.timeoutSec) * 1000),
      visionEnabled: ai.visionEnabled,
      sceneDetect: ai.sceneDetect,
      visionProvider: ai.visionProvider,
      visionBaseUrl: ai.visionBaseUrl.trim(),
      visionModel: ai.visionModel.trim(),
      maxFrames: Math.round(Number(ai.maxFrames)),
      frameIntervalSec: Math.round(Number(ai.frameIntervalSec)),
      asrProvider: ai.asrProvider,
      asrBaseUrl: ai.asrBaseUrl.trim(),
      asrModel: ai.asrModel.trim(),
    }
    if (clear) {
      patch.textApiKey = ''
      patch.visionApiKey = ''
      patch.asrApiKey = ''
    } else {
      if (ai.textApiKey.trim()) patch.textApiKey = ai.textApiKey.trim()
      if (ai.visionApiKey.trim()) patch.visionApiKey = ai.visionApiKey.trim()
      if (ai.asrApiKey.trim()) patch.asrApiKey = ai.asrApiKey.trim()
    }
    return patch
  }

  async function saveAi(silent = false) {
    const validationErr = validateAiForm()
    if (validationErr) {
      setAiStatus({ text: validationErr, type: 'error' })
      throw new Error(validationErr)
    }
    setAiBusy(true)
    try {
      const saved = await api.saveSummarySettings(buildAiPatch())
      setAi((old) => ({
        ...old,
        textApiKey: '',
        visionApiKey: '',
        asrApiKey: '',
        clearApiKey: false,
        hasTextApiKey: Boolean(saved?.hasTextApiKey ?? old.hasTextApiKey),
        hasVisionApiKey: Boolean(saved?.hasVisionApiKey ?? old.hasVisionApiKey),
        hasAsrApiKey: Boolean(saved?.hasAsrApiKey ?? old.hasAsrApiKey),
      }))
      if (!silent) {
        setAiStatus({ text: 'AI 与转写配置已保存。', type: 'ok' })
        notify('AI 配置已保存')
      }
      return saved
    } catch (e) {
      const msg = apiErrorText(e, '保存配置失败')
      setAiStatus({ text: msg, type: 'error' })
      throw e
    } finally {
      setAiBusy(false)
    }
  }

  async function handleLoadModels(role) {
    setAiBusy(true)
    setAiStatus({ text: `正在保存配置并获取${role === 'vision' ? '视觉' : '文本'}模型列表…`, type: '' })
    try {
      await saveAi(true)
      const list = await api.listSummaryModels(role)
      const models = Array.isArray(list) ? list : []
      if (role === 'vision') setVisionModels(models)
      else setTextModels(models)
      const visionCount = models.filter((m) => !m.input?.length || m.input.includes('image')).length
      setAiStatus({
        text: models.length
          ? `已加载 ${models.length} 个模型${role === 'vision' ? `（${visionCount} 个声明支持图片输入）` : ''}，可在输入框下拉选择。`
          : '连接成功，但服务未返回模型列表。',
        type: 'ok',
      })
    } catch (e) {
      setAiStatus({ text: apiErrorText(e, '获取模型列表失败'), type: 'error' })
    } finally {
      setAiBusy(false)
    }
  }

  async function handleTestProvider(role) {
    setAiBusy(true)
    setAiStatus({ text: `正在保存并测试${role === 'vision' ? '视觉' : role === 'asr' ? 'ASR' : '文本'}服务连接…`, type: '' })
    try {
      await saveAi(true)
      const res = await api.testSummaryProvider(role)
      setAiStatus({ text: res?.message || '连接成功！', type: 'ok' })
    } catch (e) {
      setAiStatus({ text: apiErrorText(e, '测试连接失败'), type: 'error' })
    } finally {
      setAiBusy(false)
    }
  }

  async function handleModelAction(engine, action) {
    const isTiny = engine === 'tinyasr'
    try {
      if (action === 'cancel') {
        await (isTiny ? api.cancelTinyAsrModelDownload() : api.cancelSenseVoiceModelDownload())
      } else if (action === 'download') {
        await (isTiny ? api.downloadTinyAsrModel() : api.downloadSenseVoiceModel())
      }
      await loadModelsStatus()
    } catch (e) {
      notify(apiErrorText(e, '模型操作失败'))
    }
  }

  const remoteAsr = ['deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'magpie', 'openai-compatible'].includes(ai.asrProvider)
  const asrModelDisabled = !remoteAsr || ['deepseek-aligned', 'tinyasr-aligned'].includes(ai.asrProvider)
  const cache = storage?.cache || {}

  const effectiveRelay = relayInfo || relayState
  const relayConnected = effectiveRelay?.mode === 'client' && Boolean(effectiveRelay?.connected) && !effectiveRelay?.reconnecting
  const relayReconnecting = effectiveRelay?.mode === 'client' && Boolean(effectiveRelay?.reconnecting)
  const relayIsHost = effectiveRelay?.mode === 'host'
  const relayBadge = relayConnected
    ? { cls: 'completed', label: '已连接校园主机' }
    : relayReconnecting
      ? { cls: 'warn', label: '校园主机重连中' }
      : relayIsHost
        ? { cls: 'completed', label: '当前为校园主机端' }
        : { cls: '', label: '未配对校园主机' }

  const needsSenseVoice = ['sensevoice', 'deepseek-aligned'].includes(ai.asrProvider)
  const needsTinyAsr = ['tinyasr', 'tinyasr-aligned'].includes(ai.asrProvider)
  const requiredOfflineModel = needsSenseVoice
    ? { label: 'SenseVoice Small', status: svStatus }
    : needsTinyAsr
      ? { label: 'TinyASR', status: tinyStatus }
      : null
  const requiredOfflinePct = Math.round(Math.max(0, Math.min(1, Number(requiredOfflineModel?.status?.progress) || 0)) * 100)

  return (
    <Modal title="偏好与设置" close={close} back={back} cls="inkModal settingsModal">
      <div className="modalTabs" role="tablist" aria-label="设置分类">
        {[
          ['general', '通用与存储', HardDrive],
          ['relay', '双机绑定', Shield],
          ['ai', 'AI 与转写', Sparkles],
          ['models', '本地离线模型', Cpu],
        ].map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={'modalTab ' + (tab === k ? 'on' : '')}
            onClick={() => setTab(k)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>

      <div className="modalScroll">
        {tab === 'relay' && <CampusRelaySettings />}
        {tab === 'general' && (
          <div className="settingsSection">
            <div className="settingGroup">
              <h4>后台运行</h4>
              <label className="switchRow">
                <span>关闭窗口后驻留托盘，每 15 分钟保活</span>
                <input type="checkbox" checked={appSettings?.backgroundEnabled !== false}
                  onChange={() => toggleAppSetting('backgroundEnabled', '后台运行')} />
              </label>
              {appSettings?.loginItem?.supported && (
                <label className="switchRow">
                  <span>随系统登录启动</span>
                  <input type="checkbox" checked={appSettings.loginItem.enabled} onChange={async (e) => {
                    try { setAppSettings(await api.updateSettings({ openAtLogin: e.target.checked })) }
                    catch (error) { notify(apiErrorText(error, '更改启动设置失败')) }
                  }} />
                </label>
              )}
              {appSettings?.loginItem?.approval === 'requires-approval' && <p className="fieldTip">请在系统设置的「登录项」中批准。</p>}
            </div>
            <div className="settingGroup">
              <h4>外观主题</h4>
              <div className="segRow">
                <button
                  type="button"
                  className={'segBtn ' + (s.theme === 'light' ? 'on' : '')}
                  onClick={() => changeTheme('light')}
                >
                  <Sun />
                  浅色纸墨
                </button>
                <button
                  type="button"
                  className={'segBtn ' + (s.theme === 'dark' ? 'on' : '')}
                  onClick={() => changeTheme('dark')}
                >
                  <Moon />
                  深色夜间
                </button>
              </div>
            </div>

            <div className="settingGroup">
              <h4>播放与缓存策略</h4>
              <div className="switchRow">
                <div>
                  <b>边看边缓存</b>
                  <small>在线播放时自动按需分片缓存，拖进度条与二次回看更顺滑</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="miniSwitch"
                  aria-label="边看边缓存"
                  aria-checked={Boolean(appSettings?.progressivePlayback)}
                  onClick={() => toggleAppSetting('progressivePlayback', '边看边缓存')}
                >
                  <i />
                </button>
              </div>
              <div className="switchRow">
                <div>
                  <b>导出后自动释放分片</b>
                  <small>完整 MP4 导出完成后回收临时分片，避免重复占用磁盘</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="miniSwitch"
                  aria-label="导出后自动释放分片"
                  aria-checked={Boolean(appSettings?.releaseChunksAfterExport)}
                  onClick={() => toggleAppSetting('releaseChunksAfterExport', '导出后自动释放分片')}
                >
                  <i />
                </button>
              </div>
              <div className="switchRow">
                <div>
                  <b>自动播放下一讲</b>
                  <small>当前课时结束时自动衔接下一讲</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="miniSwitch"
                  aria-label="自动播放下一讲"
                  aria-checked={appSettings ? appSettings.autoplayNext !== false : s.auto}
                  onClick={() => toggleAppSetting('autoplayNext', '自动播放下一讲')}
                >
                  <i />
                </button>
              </div>
            </div>

            <div className="settingGroup">
              <h4>下载与临时缓存</h4>
              <div className="dirBox">
                <div className="dirInfo">
                  <FolderOpen />
                  <span title={storage?.downloadDir || ''}>{storage?.downloadDir || '尚未配置下载目录'}</span>
                </div>
                <div className="dirBtns">
                  <button type="button" className="pillBtn" onClick={() => api?.openDownloadDir?.()}>{openFolderLabel}</button>
                  <button type="button" className="pillBtn" onClick={handleChooseDir}>更改目录</button>
                </div>
              </div>
              <div className="switchRow">
                <div>
                  <b className="num">临时缓存：{formatBytes(cache.bytes || 0)}</b>
                  <small className="num">{cache.files || 0} 项资产 · {cache.chunkCount || 0} 分片 · 临时 {cache.ephemeralCount || 0}</small>
                </div>
                <button type="button" className="pillBtn accent" disabled={cleaning} onClick={handleCleanup}>
                  {cleaning ? '清理中…' : '清理临时缓存'}
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'ai' && (
          <form
            className="settingsSection"
            onSubmit={(e) => {
              e.preventDefault()
              saveAi(false).catch(() => {})
            }}
          >
            <div className="settingGroup">
              <div className="execModeRow">
                <h4>AI 执行位置</h4>
                <span className={'stateChip ' + relayBadge.cls}>{relayBadge.label}</span>
              </div>
              <label className="fieldCol">
                <select
                  className="fieldSelect"
                  aria-label="AI 执行位置"
                  value={appSettings?.aiExecution || 'local'}
                  onChange={async (e) => {
                    const nextVal = e.target.value
                    try {
                      const next = await api.updateSettings({ aiExecution: nextVal })
                      setAppSettings(next)
                      setAiExecution?.(next?.aiExecution || nextVal)
                    } catch (error) {
                      notify(apiErrorText(error, '更改 AI 执行位置失败'))
                    }
                  }}
                >
                  <option value="local">本机</option>
                  <option value="campus">校园主机</option>
                </select>
              </label>
              {(appSettings?.aiExecution || 'local') === 'campus' && !relayConnected && !relayIsHost && (
                <div className="visionWarnHint" role="status">
                  <AlertCircle />
                  <span>当前未连接到校园主机，新建任务可能无法提交。请先前往「双机绑定」检查连接或切回本机。</span>
                  <button type="button" className="pillBtn mini push" onClick={() => setTab('relay')}>
                    前往双机绑定
                  </button>
                </div>
              )}
              <p className="fieldTip">
                影响新建的转写、摘要和知识库任务。单次最多 300 讲；含本机专属笔记或截图的知识库任务将自动在本机整理。
              </p>
            </div>
            <div className="settingGroup">
              <div className="groupHead">
                <h4>文本生成模型</h4>
                <div className="presetRow">
                  {PROVIDER_PRESETS.map((p) => (
                    <button
                      type="button"
                      key={p.key}
                      className={'presetChip ' + (ai.textProvider === p.provider && ai.textBaseUrl.startsWith(p.baseUrl.slice(0, 22)) ? 'on' : '')}
                      onClick={() => applyPreset('text', p)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="formGrid2">
                <label className="fieldCol">
                  <span>提供方</span>
                  <select
                    className="fieldSelect"
                    value={ai.textProvider}
                    onChange={(e) => setAi((old) => ({ ...old, textProvider: e.target.value }))}
                  >
                    <option value="deepseek">DeepSeek</option>
                    <option value="magpie">Magpie</option>
                    <option value="openai-compatible">OpenAI 兼容（含百炼 DashScope）</option>
                  </select>
                </label>
                <label className="fieldCol">
                  <span>Base URL</span>
                  <input
                    className="fieldInput"
                    type="url"
                    value={ai.textBaseUrl}
                    onChange={(e) => setAi((old) => ({ ...old, textBaseUrl: e.target.value }))}
                    placeholder="https://api.deepseek.com"
                  />
                  <small className="fieldHint">仅允许 https:// 或本机 http://localhost / 127.0.0.1</small>
                </label>
                <label className="fieldCol">
                  <span>模型名</span>
                  <input
                    className="fieldInput"
                    list="inkTextModels"
                    value={ai.textModel}
                    onChange={(e) => setAi((old) => ({ ...old, textModel: e.target.value }))}
                    placeholder="例如 deepseek-chat / qwen-plus"
                  />
                  <datalist id="inkTextModels">
                    {textModels.map((m) => (
                      <option key={m.id} value={m.id}>{m.displayName || m.id}</option>
                    ))}
                  </datalist>
                </label>
                <label className="fieldCol">
                  <span>API Key {ai.hasTextApiKey ? '（已保存）' : ''}</span>
                  <input
                    className="fieldInput"
                    type="password"
                    value={ai.textApiKey}
                    onChange={(e) => setAi((old) => ({ ...old, textApiKey: e.target.value }))}
                    placeholder={ai.hasTextApiKey ? '留空保留原 Key' : '可选，本机网关无需填写'}
                  />
                </label>
                <label className="fieldCol span2">
                  <span>单次模型请求超时（秒）</span>
                  <input
                    className="fieldInput num"
                    type="number"
                    min="30"
                    max="600"
                    value={ai.timeoutSec}
                    onChange={(e) => setAi((old) => ({ ...old, timeoutSec: e.target.value }))}
                  />
                  <small className="fieldHint">单次模型请求超时 30–600 秒（默认 180 秒）</small>
                </label>
              </div>
              <div className="inlineBtns">
                <button type="button" className="pillBtn" disabled={aiBusy} onClick={() => handleLoadModels('text')}>加载模型</button>
                <button type="button" className="pillBtn" disabled={aiBusy} onClick={() => handleTestProvider('text')}>测试连接</button>
              </div>
            </div>

            <div className="settingGroup">
              <div className="groupHead">
                <h4>视觉关键帧识别</h4>
                <button
                  type="button"
                  role="switch"
                  className="miniSwitch"
                  aria-label="启用视觉识别"
                  aria-checked={ai.visionEnabled}
                  onClick={() => setAi((old) => ({ ...old, visionEnabled: !old.visionEnabled }))}
                >
                  <i />
                </button>
              </div>
              {ai.visionEnabled && (
                <>
                  <div className="presetRow">
                    {PROVIDER_PRESETS.filter((p) => p.key !== 'deepseek').map((p) => (
                      <button
                        type="button"
                        key={p.key}
                        className={'presetChip ' + (ai.visionProvider === p.provider && ai.visionBaseUrl.startsWith(p.baseUrl.slice(0, 22)) ? 'on' : '')}
                        onClick={() => applyPreset('vision', p)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="formGrid2">
                    <label className="fieldCol">
                      <span>提供方</span>
                      <select
                        className="fieldSelect"
                        value={ai.visionProvider}
                        onChange={(e) => setAi((old) => ({ ...old, visionProvider: e.target.value }))}
                      >
                        <option value="magpie">Magpie</option>
                        <option value="openai-compatible">OpenAI 兼容（含百炼 DashScope）</option>
                        <option value="deepseek">DeepSeek</option>
                      </select>
                    </label>
                    <label className="fieldCol">
                      <span>Base URL</span>
                      <input
                        className="fieldInput"
                        type="url"
                        value={ai.visionBaseUrl}
                        onChange={(e) => setAi((old) => ({ ...old, visionBaseUrl: e.target.value }))}
                      />
                      <small className="fieldHint">仅允许 https:// 或本机 http://localhost / 127.0.0.1</small>
                    </label>
                    <label className="fieldCol">
                      <span>视觉模型</span>
                      <input
                        className="fieldInput"
                        list="inkVisionModels"
                        value={ai.visionModel}
                        onChange={(e) => setAi((old) => ({ ...old, visionModel: e.target.value }))}
                        placeholder="例如 qwen-vl-max"
                      />
                      <datalist id="inkVisionModels">
                        {visionModels.map((m) => (
                          <option key={m.id} value={m.id}>{m.displayName || m.id}</option>
                        ))}
                      </datalist>
                    </label>
                    <label className="fieldCol">
                      <span>API Key {ai.hasVisionApiKey ? '（已保存）' : ''}</span>
                      <input
                        className="fieldInput"
                        type="password"
                        value={ai.visionApiKey}
                        onChange={(e) => setAi((old) => ({ ...old, visionApiKey: e.target.value }))}
                        placeholder={ai.hasVisionApiKey ? '留空保留原 Key' : '可选'}
                      />
                    </label>
                    {ai.visionProvider === 'deepseek' && (
                      <div className="visionWarnHint span2" role="status">
                        <AlertCircle />
                        <span>DeepSeek 官方接口暂不支持图片输入，建议使用支持视觉的模型或关闭画面理解。</span>
                      </div>
                    )}
                    <label className="fieldCol">
                      <span>最大关键帧数</span>
                      <input
                        className="fieldInput num"
                        type="number"
                        min="6"
                        max="240"
                        value={ai.maxFrames}
                        onChange={(e) => setAi((old) => ({ ...old, maxFrames: e.target.value }))}
                      />
                      <small className="fieldHint">范围 6–240 帧</small>
                    </label>
                    <label className="fieldCol">
                      <span>抽帧间隔（秒）</span>
                      <input
                        className="fieldInput num"
                        type="number"
                        min="0"
                        max="1800"
                        value={ai.frameIntervalSec}
                        onChange={(e) => setAi((old) => ({ ...old, frameIntervalSec: e.target.value }))}
                      />
                      <small className="fieldHint">0 为自动，否则 5–1800 秒</small>
                    </label>
                  </div>
                  <div className="switchRow compact">
                    <span>智能切镜检测（优先保留板书与 PPT 翻页帧）</span>
                    <button
                      type="button"
                      role="switch"
                      className="miniSwitch"
                      aria-label="智能切镜检测"
                      aria-checked={ai.sceneDetect}
                      onClick={() => setAi((old) => ({ ...old, sceneDetect: !old.sceneDetect }))}
                    >
                      <i />
                    </button>
                  </div>
                  <div className="inlineBtns">
                    <button type="button" className="pillBtn" disabled={aiBusy} onClick={() => handleLoadModels('vision')}>加载视觉模型</button>
                    <button type="button" className="pillBtn" disabled={aiBusy} onClick={() => handleTestProvider('vision')}>测试连接</button>
                  </div>
                </>
              )}
            </div>

            <div className="settingGroup">
              <h4>语音转写（ASR）</h4>
              <div className="formGrid2">
                <label className="fieldCol span2">
                  <span>转写引擎</span>
                  <select
                    className="fieldSelect"
                    value={ai.asrProvider}
                    onChange={(e) => setAi((old) => ({ ...old, asrProvider: e.target.value }))}
                  >
                    {ASR_OPTIONS.map(([val, label]) => (
                      <option key={val} value={val}>{label}</option>
                    ))}
                  </select>
                </label>
                {requiredOfflineModel && (
                  <div className="asrReadinessRow span2">
                    <span className={'stateChip ' + (requiredOfflineModel.status?.ready ? 'completed' : requiredOfflineModel.status?.status === 'downloading' ? 'running' : 'failed')}>
                      {requiredOfflineModel.status?.ready
                        ? '离线模型已就绪'
                        : requiredOfflineModel.status?.status === 'downloading'
                          ? `离线模型下载中 ${requiredOfflinePct}%`
                          : '离线模型未下载'}
                    </span>
                    <span>
                      {requiredOfflineModel.status?.ready
                        ? `${requiredOfflineModel.label} 已保存在本机，可直接离线转写`
                        : `${requiredOfflineModel.label} 尚未就绪，开始转写前请先下载`}
                    </span>
                    {!requiredOfflineModel.status?.ready && (
                      <button
                        type="button"
                        className="pillBtn mini accent push"
                        onClick={() => setTab('models')}
                      >
                        前往离线模型管理
                      </button>
                    )}
                  </div>
                )}
                {remoteAsr && (
                  <>
                    <label className="fieldCol">
                      <span>ASR Base URL</span>
                      <input
                        className="fieldInput"
                        type="url"
                        value={ai.asrBaseUrl}
                        onChange={(e) => setAi((old) => ({ ...old, asrBaseUrl: e.target.value }))}
                        placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                      />
                      <small className="fieldHint">仅允许 https:// 或本机 http://localhost / 127.0.0.1</small>
                    </label>
                    <label className="fieldCol">
                      <span>ASR 模型</span>
                      <input
                        className="fieldInput"
                        disabled={asrModelDisabled}
                        value={ai.asrModel}
                        onChange={(e) => setAi((old) => ({ ...old, asrModel: e.target.value }))}
                        placeholder={asrModelDisabled ? '自动使用校订模式' : '例如 paraformer-v2'}
                      />
                    </label>
                    <label className="fieldCol span2">
                      <span>ASR API Key {ai.hasAsrApiKey ? '（已保存）' : ''}</span>
                      <input
                        className="fieldInput"
                        type="password"
                        value={ai.asrApiKey}
                        onChange={(e) => setAi((old) => ({ ...old, asrApiKey: e.target.value }))}
                        placeholder={ai.hasAsrApiKey ? '留空保留原 Key' : '填入云端转写 API Key'}
                      />
                    </label>
                    {ai.asrProvider === 'openai-compatible' && (
                      <div className="presetRow span2">
                        <small>百炼快捷预设：</small>
                        {DASHSCOPE_ASR_PRESETS.map((m) => (
                          <button
                            type="button"
                            key={m}
                            className="presetChip"
                            onClick={() => setAi((old) => ({
                              ...old,
                              asrBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
                              asrModel: m,
                            }))}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
              <label className="clearKeyRow">
                <input
                  type="checkbox"
                  checked={ai.clearApiKey}
                  onChange={(e) => setAi((old) => ({ ...old, clearApiKey: e.target.checked }))}
                />
                <span>保存时清除所有已存储的 API Key</span>
              </label>
            </div>

            {aiStatus.text && (
              <p className={'aiStatusLine ' + aiStatus.type}>
                {aiStatus.type === 'ok' ? <Check /> : aiStatus.type === 'error' ? <AlertCircle /> : null}
                {aiStatus.text}
              </p>
            )}

            <div className="modalFoot">
              <small>API Key 仅保存在本机主进程加密存储中</small>
              <div className="footBtns">
                <button type="button" className="quiet" onClick={close}>关闭</button>
                <button type="submit" className="primary" disabled={aiBusy}>
                  {aiBusy ? '保存中…' : '保存 AI 配置'}
                </button>
              </div>
            </div>
          </form>
        )}

        {tab === 'models' && (
          <div className="settingsSection">
            <p className="fieldTip">
              离线模型保存在本机用户目录，无需 API Key 或联网即可完成课堂语音转写，支持断点续传下载。
            </p>
            <ModelCard
              title="SenseVoice Small（推荐）"
              hint="约 158 MiB + VAD · 精度高，中文混合英文术语表现优秀"
              status={svStatus}
              onDownload={() => handleModelAction('sensevoice', 'download')}
              onCancel={() => handleModelAction('sensevoice', 'cancel')}
              onRefresh={loadModelsStatus}
            />
            <ModelCard
              title="TinyASR（轻量快速）"
              hint="约 35.5 MiB + VAD · 最多 2 个低优先级线程，适合轻薄本快速初转"
              status={tinyStatus}
              onDownload={() => handleModelAction('tinyasr', 'download')}
              onCancel={() => handleModelAction('tinyasr', 'cancel')}
              onRefresh={loadModelsStatus}
            />
          </div>
        )}
      </div>
    </Modal>
  )
}
