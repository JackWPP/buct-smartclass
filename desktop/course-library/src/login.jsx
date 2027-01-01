import { useState, useEffect } from 'react'
import { api, apiErrorText } from './library.js'
import { RefreshCw, Upload } from './icons.jsx'

const loginErrors = {
  CAMPUS_RELAY_ERROR: '无法连接校园中转，请检查双机绑定和 Tailscale。',
  CAMPUS_RELAY_DISCONNECTED: '校园中转已断开，请重新连接。',
  CAMPUS_RELAY_TIMEOUT: '校园中转响应超时，请刷新二维码重试。',
  CAMPUS_RELAY_UPSTREAM: '校园电脑无法访问智慧课堂，请检查校内网络。',
  NETWORK_TIMEOUT: '智慧课堂请求超时，请刷新二维码重试。',
  DNS_ERROR: '暂时无法解析智慧课堂地址，请检查网络。',
}

export function Login({ success }) {
  const [qr, show] = useState(''),
    [tip, say] = useState('正在获取二维码…'),
    [nonce, renew] = useState(0),
    [importing, setImporting] = useState(false)
  useEffect(() => {
    let stopped = false, timer
    async function poll() {
      let phase = 'CreateGuid'
      let started = Date.now()
      try {
        const { guid, dataUrl, ttl } = await api.startQr()
        if (stopped) return
        show(dataUrl)
        say('请用手机端智慧课堂扫码登录')
        const end = Date.now() + 1000 * ttl
        while (!stopped && Date.now() < end) {
          await new Promise(resolve => { timer = setTimeout(resolve, 1800) })
          if (stopped) return
          phase = 'GetStatus'
          started = Date.now()
          const result = await api.pollQr(guid)
          if (stopped) return
          if (result.status === 'Success') return success(result.user)
          if (result.status === 'Expired') break
          if (result.status === 'WaitingConfirm') say('请在手机上确认登录')
          if (result.status === 'WaitingHostApproval') say('请在校园电脑的「双机绑定」确认更换账号')
        }
        if (!stopped) { show(''); say('二维码已过期，请刷新') }
      } catch (error) {
        if (stopped) return
        const code = /^[A-Z_]{1,48}$/.test(String(error?.code || '')) ? error.code : 'APP_ERROR'
        const message = loginErrors[code] || (phase === 'CreateGuid'
          ? '生成二维码失败，请刷新重试。' : '查询扫码结果失败，请刷新二维码重试。')
        const transportCode = /^[A-Z0-9_]{1,48}$/.test(String(error?.transportCode || '')) ? error.transportCode : undefined
        console.warn('[智慧课堂登录]', { phase, code, transportCode, elapsedMs: Date.now() - started, message })
        show('')
        say(message)
      }
    }
    poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [nonce])
  async function importCli() {
    if (importing || !api?.importSession) return
    setImporting(true)
    try {
      const result = await api.importSession()
      if (result?.cancelled) return
      const user = result?.user || result
      if (user) success(user)
    } catch (error) {
      say(apiErrorText(error, '导入 CLI 会话失败'))
    } finally {
      setImporting(false)
    }
  }
  return <div className="about loginBox">
    {qr && <img width="236" height="236" src={qr} alt="智慧课堂登录二维码" />}
    <p>{tip}</p>
    <div className="loginActions">
      <button className="quiet" onClick={() => { show(''); say('正在获取二维码…'); renew(n => n + 1) }}>
        <RefreshCw />
        刷新二维码
      </button>
      {api?.importSession && (
        <button className="quiet" disabled={importing} onClick={importCli}>
          <Upload />
          {importing ? '正在导入…' : '导入 CLI 会话'}
        </button>
      )}
    </div>
  </div>
}
