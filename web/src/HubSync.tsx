import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { CircleCheck, RefreshCw, WifiOff } from 'lucide-react'
import type { Hub } from './ControlHub'
import './HubSync.css'

// One expired grant can change the set of switchable tasks in other projects.
// Use the beginning of the exchange as the conservative local time anchor.
export function hubDeadline(hub: Hub, sampled: number) {
  const now = hub.serverTime
  if (!now) return Infinity
  let until = Infinity
  const include = (time?: number) => {
    if (time && time > now) until = Math.min(until, time)
  }
  include(hub.temporaryUntil)
  for (const row of hub.projects) {
    include(row.until)
    include(row.trustedUntil)
  }
  return sampled + (until - now)
}

// Stop only the read loop. Command submissions and receipt checks retain their
// own lifetimes even if a browser backgrounds or caches this page.
export function useHubEvents(
  read: () => Promise<void>,
  invalidate: (reason: 'returning' | 'offline' | 'expired') => void,
  snapshot: Hub | undefined,
  deadline: number,
) {
  useEffect(() => {
    let hidden = false
    const poll = () => {
      if (!hidden && !document.hidden) void read()
    }
    const hide = () => {
      hidden = true
      invalidate('returning')
    }
    const refresh = () => {
      if (document.hidden) return hide()
      hidden = false
      invalidate('returning')
      poll()
    }
    const show = (e: PageTransitionEvent) => {
      if (e.persisted || hidden) refresh()
    }
    const offline = () => invalidate('offline')
    // Network Information is optional. Ignore ordinary RTT fluctuations.
    const connection = (
      navigator as Navigator & { connection?: EventTarget & { type?: string; effectiveType?: string } }
    ).connection
    const link = () => connection?.type || connection?.effectiveType
    let transport = link()
    const changed = () => {
      const next = link()
      if (next && next === transport) return
      transport = next
      refresh()
    }
    poll()
    const timer = window.setInterval(poll, 3500)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    connection?.addEventListener?.('change', changed)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      connection?.removeEventListener?.('change', changed)
    }
  }, [read, invalidate])
  useEffect(() => {
    if (!snapshot || deadline - performance.now() > 60000) return
    const timer = window.setTimeout(
      () => invalidate('expired'),
      Math.max(1, Math.ceil(deadline - performance.now())),
    )
    return () => clearTimeout(timer)
  }, [snapshot, deadline, invalidate])
}

const labels = {
  loading: '正在核对项目',
  ready: '',
  slow: '网络较慢，正在同步',
  returning: '正在重新核对任务与授权',
  offline: '暂时离线，等待重连',
  expired: '授权到期，正在重新核对',
  restored: '已重新核对',
}
export type SyncPhase = keyof typeof labels
type Props = { phase: SyncPhase; fresh: boolean; children?: ReactNode }
export function HubSync({ phase, fresh, children }: Props) {
  // Store the scroll offset only while this same scoped screen is mounted.
  const label = useRef<HTMLSpanElement>(null)
  const top = useRef(0)
  useLayoutEffect(() => {
    if (!fresh) return
    const box = label.current?.closest<HTMLElement>('.popup-body')
    const target = box ?? window
    const save = () => {
      top.current = box ? box.scrollTop : window.scrollY
    }
    if (top.current) target.scrollTo(0, top.current)
    target.addEventListener('scroll', save, { passive: true })
    return () => target.removeEventListener('scroll', save)
  }, [fresh])
  const Icon = phase === 'offline' ? WifiOff : phase === 'restored' ? CircleCheck : RefreshCw
  return (
    <span ref={label} className="ct-note hy-sync" data-sync={phase} role="status">
      {phase === 'ready' ? (
        children
      ) : (
        <>
          <Icon size={14} aria-hidden />
          {labels[phase]}
          {!fresh && phase === 'slow' && <small>正在核对授权，旧任务已隐藏。</small>}
        </>
      )}
    </span>
  )
}
