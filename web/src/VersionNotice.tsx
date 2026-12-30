import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, CircleArrowDown, CircleArrowUp, FilePenLine, ReceiptText, RefreshCw } from 'lucide-react'
import type { Info } from './model'
import { Close, Modal } from './ui'
import './VersionNotice.css'

// Same numeric format as a packaged release. Never echo a string from an
// unrelated service, a build label, a path or a partially parsed version.
const release = /^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}$/
export function pageVersion(data: Info) {
  return data &&
    typeof data === 'object' &&
    'app' in data &&
    data.app === 'codex-orbit' &&
    typeof data.version === 'string' &&
    release.test(data.version)
    ? data.version
    : ''
}

export function useVersionNotice(base: string, info: Info, offline: boolean) {
  const value = pageVersion(info)
  const target = !offline && base && value !== base ? value : ''
  const [later, postpone] = useState('')
  const [request, review] = useState('')
  const [offscreen, away] = useState(false)
  const banner = useRef<HTMLElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const restore = useRef(false)
  const folded = !!target && later === target
  const confirming = !!target && request === target
  useLayoutEffect(() => {
    // A confirmation applies to one observed release only.
    postpone('')
    review('')
    away(false)
    restore.current = false
  }, [target])
  useLayoutEffect(() => {
    if (!target) return
    if (folded) {
      if (restore.current) button.current?.focus({ preventScroll: true })
      restore.current = false
      return
    }
    if (!banner.current || typeof IntersectionObserver === 'undefined') return
    const toolbar = banner.current.closest('.workspace')?.querySelector('.topbar')
    const seen = new IntersectionObserver(([entry]) => away(!entry.isIntersecting), {
      rootMargin: '-' + (toolbar?.clientHeight || 0) + 'px 0px 0px 0px',
    })
    seen.observe(banner.current)
    return () => seen.disconnect()
  }, [target, folded])
  useLayoutEffect(() => {
    if (!confirming) return
    const cancel = () => review('')
    const hide = () => {
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('offline', cancel)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('offline', cancel)
    }
  }, [confirming])

  if (!target) return {}
  const from = base.split('.').map(Number),
    to = target.split('.').map(Number)
  const changed = from.findIndex((v, i) => to[i] !== v)
  const upgrade = to[changed] > from[changed]
  const Icon = upgrade ? CircleArrowUp : CircleArrowDown
  const title = upgrade ? '电脑上的星轨已更新' : '电脑上的星轨已回退'
  const show = () => {
    if (!document.hidden && !document.querySelector('dialog[open]')) review(target)
  }
  const close = () => review('')
  const reload = () => {
    if (!confirming || document.hidden) return
    // Never replay a control deep link just because the user refreshed.
    if (location.hash === '#control') history.replaceState(null, '', location.pathname + location.search)
    window.location.reload()
  }
  const versions = (
    <span className="vn-versions">
      <b>v{base}</b>
      <ArrowRight size={14} aria-label="变为" />
      <b>v{target}</b>
    </span>
  )
  return {
    badge: (folded || offscreen) && (
      <button
        ref={button}
        className="vn-badge"
        aria-haspopup="dialog"
        aria-label="查看版本变更"
        title={title + ' · v' + target}
        onClick={show}
      >
        <Icon size={16} />
        <span>版本变更</span>
      </button>
    ),
    message: (
      <>
        {!folded && (
          <section ref={banner} className="vn-note" aria-label="星轨版本变更">
            <i>
              <Icon size={20} />
            </i>
            <div role="status">
              <div className="vn-line">
                <strong>{title}</strong>
                {versions}
              </div>
              <p>刷新前，请先核对操作回执，保存未提交的文字。</p>
            </div>
            <div className="vn-actions">
              <button
                onClick={() => {
                  restore.current = true
                  postpone(target)
                }}
              >
                稍后
              </button>
              <button aria-haspopup="dialog" onClick={show}>
                <RefreshCw size={14} />
                刷新网页
              </button>
            </div>
          </section>
        )}
        {confirming && (
          <Modal label="刷新星轨网页" className="popup vn-dialog" close={close}>
            <div className="popup-inside">
              <header>
                <h2>
                  <RefreshCw size={18} />
                  刷新星轨网页？
                </h2>
                <Close action={close} label="取消刷新" />
              </header>
              <div className="popup-body">
                <div className="vn-line">
                  <strong>{title}</strong>
                  {versions}
                </div>
                <div className="vn-check">
                  <ReceiptText size={17} />
                  <div>
                    <b>先核对操作回执</b>
                    <p>若不确定电脑是否收到操作，请返回控制页核对，避免重复提交。</p>
                  </div>
                  <FilePenLine size={17} />
                  <div>
                    <b>保存未提交的文字</b>
                    <p>请先复制或保存草稿。刷新后，本页未提交的内容可能丢失。</p>
                  </div>
                </div>
                <p>刷新后将回到任务看板，不会自动接管或重发操作。</p>
                <div className="button-row">
                  <button className="secondary" onClick={close}>
                    返回检查
                  </button>
                  <button className="primary" onClick={reload}>
                    确认刷新
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        )}
      </>
    ),
  }
}
