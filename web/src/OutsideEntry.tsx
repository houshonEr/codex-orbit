import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Clipboard, EyeOff, QrCode, ShieldCheck, Timer } from 'lucide-react'
import { useFeed } from './feed'
import { copyText, type RemoteInfo } from './model'
import './OutsideEntry.css'

const duration = 60
const foreground = () => !document.hidden && navigator.onLine !== false

// Polls can reorder peers or update their last-used times. Only changes to
// account, access policy or the entry itself should invalidate a reveal.
export function OutsideEntry({
  info,
  fresh,
  blocked,
}: {
  info: RemoteInfo
  fresh: boolean
  blocked: boolean
}) {
  const { view, computer } = useFeed()
  const approved = info.devices.filter((device) => device.approved)
  const policy = JSON.stringify(approved.map(({ id, mode, unavailable }) => [id, mode, !!unavailable]).sort())
  const valid = !!(
    fresh &&
    info.enabled &&
    info.account &&
    (computer || info.account === view) &&
    info.state === 'ready' &&
    !info.error &&
    info.url &&
    info.qr &&
    info.approved &&
    approved.length === info.approved &&
    approved.every((device) => device.mode === 'device' || device.mode === 'chatgpt') &&
    approved.some((device) => !device.unavailable)
  )
  const scope = useMemo(() => ({ url: info.url, qr: info.qr }), [info.account, info.url, info.qr, policy])
  const id = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [opening, setOpening] = useState<{ scope: typeof scope; until: number }>()
  const [remaining, setRemaining] = useState(duration)
  const shown = !!opening && opening.scope === scope && valid && !blocked
  const hide = useCallback(() => {
    if (panel.current?.contains(document.activeElement)) opener.current?.focus({ preventScroll: true })
    setOpening(undefined)
  }, [])

  useLayoutEffect(() => {
    if (!opening) return
    if (!shown || !foreground()) {
      hide()
      return
    }
    // Count from the click, never from the latest six-second device poll.
    const tick = () => {
      const seconds = Math.ceil((opening.until - Date.now()) / 1000)
      if (seconds <= 0 || !foreground()) hide()
      else setRemaining(Math.min(duration, seconds))
    }
    const timer = window.setInterval(tick, 1000)
    const limit = window.setTimeout(hide, Math.max(0, opening.until - Date.now()))
    window.addEventListener('blur', hide)
    window.addEventListener('pagehide', hide)
    window.addEventListener('offline', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearInterval(timer)
      clearTimeout(limit)
      window.removeEventListener('blur', hide)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('offline', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [shown, opening, hide])

  return (
    <section
      className="outside-entry ep-entry"
      onKeyDown={(event) => {
        if (shown && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          hide()
        }
      }}
    >
      <div className="ep-heading">
        <strong>
          <ShieldCheck size={17} />
          {valid ? '外出访问已开启' : '外出访问待核对'}
        </strong>
        {shown ? (
          <span aria-hidden="true">
            <Timer size={13} />
            {remaining} 秒后隐藏
          </span>
        ) : (
          <span>
            <EyeOff size={13} />
            地址已隐藏
          </span>
        )}
      </div>
      <p>
        {valid
          ? '在已授权的手机上连接 Tailscale，扫码打开看板并收藏网址。'
          : '请先核对当前账号、手机授权和 Tailscale 连接。'}
      </p>
      <div className="ep-actions">
        <button
          type="button"
          className="ep-toggle"
          ref={opener}
          aria-expanded={shown}
          aria-controls={id}
          disabled={!valid || blocked}
          onClick={() => {
            if (shown) return hide()
            if (!valid || blocked || !foreground()) return
            setRemaining(duration)
            setOpening({ scope, until: Date.now() + duration * 1000 })
          }}
        >
          {shown ? <EyeOff size={16} /> : <QrCode size={16} />}
          {shown ? '隐藏地址和二维码' : '显示地址和二维码'}
        </button>
        <small>{shown ? '隐藏不影响手机连接' : '切换窗口或 60 秒后自动隐藏'}</small>
      </div>
      <div id={id} ref={panel} hidden={!shown} className="ep-panel">
        {shown && <EntryAddress url={scope.url!} qr={scope.qr!} until={opening.until} hide={hide} />}
      </div>
    </section>
  )
}

function EntryAddress({
  url,
  qr,
  until,
  hide,
}: {
  url: string
  qr: string
  until: number
  hide: () => void
}) {
  const [result, setResult] = useState<'ready' | 'pending' | 'copied' | 'failed'>('ready')
  async function copy() {
    if (!foreground() || Date.now() >= until) return hide()
    if (result === 'pending') return
    setResult('pending')
    try {
      // Never invoke a delayed clipboard fallback after the entry was hidden.
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        setResult('copied')
      } else setResult((await copyText(url)) ? 'copied' : 'failed')
    } catch {
      setResult('failed')
    }
  }
  return (
    <>
      <img src={qr} alt="外出访问二维码" width="128" height="128" draggable={false} />
      <div className="ep-address">
        <code>{url}</code>
        <button
          type="button"
          className="copy-url"
          aria-label="复制外出地址"
          aria-disabled={result === 'pending'}
          onClick={() => void copy()}
        >
          {result === 'copied' ? <Check size={15} /> : <Clipboard size={15} />}
          {result === 'copied' ? '已复制网址' : '复制外出地址'}
        </button>
        <small role="status">
          {result === 'failed'
            ? '复制失败，请手动选择网址复制。'
            : result === 'copied'
              ? '隐藏后，剪贴板仍保留网址。'
              : '请勿将私网地址分享给他人。'}
        </small>
      </div>
    </>
  )
}
