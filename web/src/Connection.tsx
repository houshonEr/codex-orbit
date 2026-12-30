import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, ShieldAlert, WifiOff } from 'lucide-react'
import { api, HttpError, type Info, getPref, pref } from './model'
import { FeedContext, createFeed } from './feed'
import { Pair } from './Device'
import { Brand, Empty, Spinner } from './ui'
import { SignIn } from './Account'
import { MobileSignIn } from './Remote'
import App from './App'
import { PhoneReturn, ReturnNotice } from './PhoneReturn'
import { pageVersion } from './VersionNotice'

const pairing = location.hash.match(/^#pair=([\w-]{24,64})$/)?.[1] || ''
if (pairing) history.replaceState(null, '', location.pathname)
const clearTask = () => {
  if (location.hash.startsWith('#task=')) history.replaceState(null, '', location.pathname)
}
const stampOf = (info?: Info) => info?.account?.stamp || info?.view || ''

// A restarted server can answer 200 guest without an intervening network
// error. Do not let the last account's #control link run on sign-in again.
// A newly opened link may pass through its first verification unchanged.
function staleControl(prev: Info, next: Info) {
  if (prev.transport !== next.transport || prev.verification !== next.verification) return true
  if (prev.role === 'guest') return next.role === 'local' || pageVersion(prev) !== pageVersion(next)
  return prev.role !== next.role || (!!stampOf(prev) && stampOf(prev) !== stampOf(next))
}

export default function Connection() {
  const [info, setInfo] = useState<Info>()
  const [openingVersion, rememberVersion] = useState<string>()
  const [memory] = useState(() => new PhoneReturn())
  const [returnTo, startAt] = useState<ReturnType<PhoneReturn['take']>>()
  const [status, changeStatus] = useState<'connecting' | 'connected' | 'offline' | 'denied' | 'stopped'>(
    'connecting',
  )
  const [library, setLibrary] = useState<string>()
  const [switching, setSwitching] = useState(false)
  const latest = useRef<Info | undefined>(undefined)
  const stopped = useRef(false)
  const request = useRef<AbortController | undefined>(undefined)
  const connected = status === 'connected'
  const stamp = stampOf(info)
  const computer = !!info?.account && info.role === 'local' && library === (stamp || info.account.state)
  const [lite, setLite] = useState(() => getPref('lite', false))
  const phone = info?.role === 'mobile'
  const feed = useMemo(
    () =>
      createFeed(computer, computer ? '' : stamp, phone && lite, () => {
        pref('lite', !lite)
        setLite(!lite)
      }),
    [computer, stamp, phone, lite],
  )

  const refreshInfo = useCallback(
    async (scheduled = false) => {
      if (stopped.current || (scheduled && request.current)) return
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      const timeout = setTimeout(() => controller.abort(), 12000)
      try {
        const data = await api<Info>('info', undefined, controller.signal)
        if (request.current !== controller || stopped.current) return
        // Keep the first successful sample for this document, even if a later
        // disconnect temporarily unmounts App. Empty means the original is unknown.
        rememberVersion((previous) => previous ?? pageVersion(data))
        const prev = latest.current
        if (prev && location.hash === '#control' && staleControl(prev, data))
          history.replaceState(null, '', location.pathname + location.search)
        if (prev && (stampOf(prev) !== stampOf(data) || prev.role !== data.role)) {
          setLibrary(undefined)
          const entering =
            prev.role === 'guest' &&
            data.role === 'mobile' &&
            prev.transport === 'tailnet' &&
            data.transport === 'tailnet'
          if (!entering) clearTask()
        }
        if (data.account?.state === 'login') setSwitching(false)
        startAt(memory.take(prev, data))
        latest.current = data
        setInfo(data)
        changeStatus('connected')
        if (document.hidden && data.role === 'mobile') document.documentElement.dataset.shield = 'on'
        else delete document.documentElement.dataset.shield
      } catch (error) {
        if (request.current !== controller || stopped.current) return
        const denied = error instanceof HttpError && [401, 403, 409].includes(error.status)
        memory.disconnect(latest.current, denied)
        startAt(undefined)
        setInfo(undefined)
        changeStatus(denied ? 'denied' : 'offline')
        delete document.documentElement.dataset.shield
      } finally {
        clearTimeout(timeout)
        if (request.current === controller) request.current = undefined
      }
    },
    [memory],
  )
  const stop = () => {
    memory.forget()
    startAt(undefined)
    delete document.documentElement.dataset.shield
    stopped.current = true
    request.current?.abort()
    request.current = undefined
    changeStatus('stopped')
    clearTask()
  }
  const recover = () => {
    stopped.current = false
    changeStatus('connecting')
    void refreshInfo()
  }

  const pending = info?.account?.state === 'checking' || info?.account?.state === 'login'
  useEffect(() => {
    void refreshInfo()
    const hide = () => {
      if (!stopped.current && latest.current?.role === 'mobile')
        document.documentElement.dataset.shield = 'on'
    }
    const resume = () => {
      if (document.hidden) hide()
      else void refreshInfo()
    }
    const disconnected = () => {
      if (stopped.current || latest.current?.role !== 'mobile') return
      request.current?.abort()
      request.current = undefined
      memory.disconnect(latest.current)
      startAt(undefined)
      setInfo(undefined)
      changeStatus('offline')
      delete document.documentElement.dataset.shield
    }
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) resume()
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    window.addEventListener('online', resume)
    window.addEventListener('offline', disconnected)
    return () => {
      request.current?.abort()
      request.current = undefined
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('online', resume)
      window.removeEventListener('offline', disconnected)
    }
  }, [memory, refreshInfo])
  useEffect(() => {
    if (status === 'stopped') return
    const interval = pending ? 1000 : !connected || info?.role !== 'local' ? 4000 : 8000
    const timer = setInterval(() => {
      if (!document.hidden) void refreshInfo(true)
    }, interval)
    return () => clearInterval(timer)
  }, [connected, status, info?.role, pending, refreshInfo])

  const gate =
    !connected ||
    !info ||
    info.role === 'guest' ||
    (info.account && (switching || (info.account.state !== 'ready' && !computer)))
  useEffect(() => {
    if (gate) document.title = '星轨 · 连接 Codex'
  }, [gate])

  const choose = (all: boolean) => {
    clearTask()
    setLibrary(all ? stamp || info?.account?.state : undefined)
    setSwitching(false)
  }
  if (status === 'stopped') {
    const mobile = info?.role === 'mobile'
    const privateNet = info?.transport === 'tailnet'
    return (
      <main className="center-page">
        <Brand />
        <Empty
          title={mobile ? '已退出当前设备' : '本地服务已停止'}
          text={
            privateNet
              ? '本次会话已结束。设备授权可在电脑上撤销。'
              : mobile
                ? '请在电脑上重新生成二维码。'
                : '需要查看任务时，重新打开星轨即可。'
          }
        >
          {privateNet && (
            <button className="primary" onClick={recover}>
              重新进入
            </button>
          )}
        </Empty>
      </main>
    )
  }
  if (status === 'offline' || status === 'denied') {
    const denied = status === 'denied'
    return (
      <main className="center-page">
        <Brand />
        <Empty
          title={denied ? '此设备的访问权限已失效' : '暂时连不上电脑'}
          icon={denied ? ShieldAlert : WifiOff}
          text={
            denied
              ? '请在电脑上查看登录状态和设备授权。'
              : '请确认电脑已唤醒、星轨正在运行，外出时两端都要连接 Tailscale。网络恢复后会自动重连。'
          }
        >
          <button className="primary" onClick={() => void refreshInfo()}>
            <RefreshCw size={16} /> 重新连接
          </button>
          {!denied && <ReturnNotice memory={memory} />}
        </Empty>
      </main>
    )
  }
  if (!connected || !info)
    return (
      <main className="center-page">
        <Brand />
        <Spinner label="正在连接星轨" />
      </main>
    )
  if (info.role === 'guest') {
    return info.transport === 'tailnet' ? (
      <MobileSignIn
        verification={info.verification}
        resume={info.resumeVerification}
        connected={refreshInfo}
      />
    ) : (
      <Pair pairKey={pairing} connected={refreshInfo} />
    )
  }
  if (info.account && (switching || (info.account.state !== 'ready' && !computer))) {
    return <SignIn account={info.account} refresh={refreshInfo} replacing={switching} choose={choose} />
  }
  return (
    <FeedContext.Provider value={feed}>
      <App
        key={[info.role, info.transport, info.verification, computer ? 'computer' : 'scoped', stamp].join(
          '.',
        )}
        info={info}
        openingVersion={openingVersion || ''}
        returnTo={returnTo}
        noteSection={memory.remember}
        refreshInfo={refreshInfo}
        choose={choose}
        changeAccount={() => {
          choose(false)
          setSwitching(true)
        }}
        stop={stop}
      />
    </FeedContext.Provider>
  )
}
