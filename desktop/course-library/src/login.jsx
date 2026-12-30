import { useState, useEffect } from 'react'
import { api } from './library.js'

export function Login({ success }) {
  const [qr, show] = useState(''), [tip, say] = useState('正在获取二维码…'), [nonce, renew] = useState(0)
  useEffect(() => {
    let stopped = false, timer
    async function poll() {
      try {
        const { guid, dataUrl, ttl } = await api.startQr()
        if (stopped) return
        show(dataUrl)
        say('请用手机端智慧课堂扫码登录')
        const end = Date.now() + 1000 * ttl
        while (!stopped && Date.now() < end) {
          await new Promise(resolve => { timer = setTimeout(resolve, 1800) })
          if (stopped) return
          const result = await api.pollQr(guid)
          if (stopped) return
          if (result.status === 'Success') return success(result.user)
          if (result.status === 'Expired') break
          if (result.status === 'WaitingConfirm') say('请在手机上确认登录')
        }
        if (!stopped) { show(''); say('二维码已过期，请刷新') }
      } catch {
        if (!stopped) { show(''); say('暂时无法连接学校，请检查网络后重试') }
      }
    }
    poll()
    return () => { stopped = true; clearTimeout(timer) }
  }, [nonce])
  return <div className="about" style={{textAlign:'center'}}>
    {qr && <img width="236" height="236" src={qr} alt="智慧课堂登录二维码" />}
    <p>{tip}</p>
    <button className="quiet" onClick={() => { show(''); say('正在获取二维码…'); renew(n => n+1) }}>刷新二维码</button>
  </div>
}
