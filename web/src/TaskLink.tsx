import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, EyeOff, QrCode, Smartphone, Timer } from 'lucide-react'
import { CommandContext } from './CommandLinks'
import { useFeed } from './feed'
import { copyText, type Task } from './model'
import { projectStamp } from './ProjectTitle'
import { Close, Modal, ProjectLabel, Spinner } from './ui'
import './TaskLink.css'

type Link = { url: string; qr: string }
const duration = 60
const foreground = () => !document.hidden && document.hasFocus() && navigator.onLine !== false
const opening = (scope: string) =>
  scope && foreground() ? { scope, until: Date.now() + duration * 1000 } : undefined

function matches(link: Link, id: string) {
  if (typeof link?.url !== 'string' || !link.qr?.startsWith('data:image/png;base64,')) return false
  const url = new URL(link.url)
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    url.pathname === '/' &&
    url.hash === '#task=' + id
  )
}

export default function TaskLink({ task, close }: { task: Task; close: () => void }) {
  const { api, view, computer } = useFeed()
  const route = useContext(CommandContext)
  const board = route?.board
  const projects = board?.projects.filter((p) => p.id === task.project)
  const project = projects?.length === 1 ? projects[0] : undefined
  // A new progress update is not a new turn. Renames (including a changed
  // same-name label), ambiguous rows and scope changes do invalidate a reveal.
  const scope =
    route?.local &&
    board &&
    !board.warning &&
    !computer &&
    view &&
    board.view === view &&
    project &&
    board.tasks.includes(task) &&
    board.tasks.filter((t) => t.id === task.id).length === 1
      ? JSON.stringify([
          view,
          projectStamp(project),
          task.id,
          task.thread,
          task.number,
          task.started,
          task.title,
        ])
      : ''
  const [request, reveal] = useState(() => opening(scope))
  const [link, setLink] = useState<Link>()
  const [failed, fail] = useState(false)
  const [seconds, tick] = useState(duration)
  const active = request?.scope === scope ? request : undefined
  const waiting = useRef<AbortController | null>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const hide = useCallback(() => {
    waiting.current?.abort()
    if (panel.current?.contains(document.activeElement)) toggle.current?.focus({ preventScroll: true })
    reveal(undefined)
    setLink(undefined)
  }, [])

  useLayoutEffect(() => {
    if (!request) return
    if (!active || !foreground()) return hide()
    const controller = new AbortController()
    waiting.current = controller
    const valid = () => {
      if (controller.signal.aborted) return false
      if (foreground() && Date.now() < active.until) return true
      hide()
      return false
    }
    const update = () => {
      if (valid()) tick(Math.min(duration, Math.ceil((active.until - Date.now()) / 1000)))
    }
    const timer = window.setInterval(update, 1000)
    const limit = window.setTimeout(hide, Math.max(0, active.until - Date.now()))
    window.addEventListener('blur', hide)
    window.addEventListener('pagehide', hide)
    window.addEventListener('offline', hide)
    document.addEventListener('visibilitychange', hide)
    // Count from the opening gesture, including the time waiting for the server.
    api<Link>('mobile-link/' + task.id, undefined, controller.signal)
      .then((value) => {
        if (!valid()) return
        if (!matches(value, task.id)) throw Error()
        setLink(value)
      })
      .catch(() => {
        if (!valid()) return
        hide()
        fail(true)
      })
    return () => {
      controller.abort()
      waiting.current = null
      clearInterval(timer)
      clearTimeout(limit)
      window.removeEventListener('blur', hide)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('offline', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [request, active, api, task.id, hide])

  return (
    <Modal label="在手机上查看" className="popup task-link-popup" close={close}>
      <div
        className="popup-inside tl-sheet"
        onKeyDown={(event) => {
          if (active && event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            hide()
          }
        }}
      >
        <header>
          <h2>
            <Smartphone size={19} />
            在手机上查看
          </h2>
          <Close action={close} label="关闭任务二维码" />
        </header>
        <div className="tl-body">
          <div className="tl-subject">
            <div>
              {project && <ProjectLabel project={project} />}
              <b>第 {task.number} 轮</b>
            </div>
            <strong>{task.title}</strong>
          </div>
          <div className="tl-state">
            {active ? (
              <span aria-hidden="true">
                <Timer size={14} />
                {seconds} 秒后隐藏
              </span>
            ) : (
              <span>
                <EyeOff size={15} />
                二维码已隐藏
              </span>
            )}
            <button
              className="tl-toggle"
              type="button"
              ref={toggle}
              aria-controls={id}
              aria-expanded={!!active}
              disabled={!scope}
              onClick={() => {
                if (active) return hide()
                if (!scope || !foreground()) return
                fail(false)
                tick(duration)
                reveal(opening(scope))
              }}
            >
              {active ? <EyeOff size={15} /> : <QrCode size={16} />}
              {active ? '隐藏任务二维码' : '显示任务二维码'}
            </button>
          </div>
          <div id={id} ref={panel} className="tl-panel" hidden={!active}>
            {active &&
              (link ? (
                <>
                  <img
                    className="link-qr"
                    alt="当前任务的外出访问二维码"
                    src={link.qr}
                    width="198"
                    height="198"
                    draggable={false}
                    onError={hide}
                  />
                  <span>请用已授权的手机连接 Tailscale，扫码打开本轮任务。</span>
                  <CopyLink url={link.url} until={active.until} hide={hide} />
                </>
              ) : (
                <Spinner label="正在检查外出访问" />
              ))}
          </div>
          {(!scope || failed) && (
            <span role="alert" className="form-error">
              {scope
                ? '暂时无法获取二维码，请核对当前账号、手机授权和 Tailscale 连接后重试。'
                : '请返回任务详情，重新核对项目和轮次。'}
            </span>
          )}
          <div className="tl-note">
            <span>切换窗口或 60 秒后自动隐藏。</span>
            <span>链接不含登录凭据，不会授权新设备。</span>
            <span>隐藏不会撤销链接，也不会清空剪贴板。</span>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function CopyLink({ url, until, hide }: { url: string; until: number; hide: () => void }) {
  const [state, update] = useState<'ready' | 'copying' | 'done' | 'error'>('ready')
  async function copy() {
    if (!foreground() || Date.now() >= until) return hide()
    if (state === 'copying') return
    update('copying')
    try {
      // Only use the legacy fallback synchronously, never after a late rejection.
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        update('done')
      } else update((await copyText(url)) ? 'done' : 'error')
    } catch {
      update('error')
    }
  }
  return (
    <button className="primary" type="button" onClick={() => void copy()} aria-disabled={state === 'copying'}>
      {state === 'done' ? <Check size={15} /> : <Copy size={15} />}
      <span aria-live="polite">
        {state === 'done'
          ? '已复制链接'
          : state === 'error'
            ? '复制失败，请重试'
            : state === 'copying'
              ? '正在复制…'
              : '复制任务链接'}
      </span>
    </button>
  )
}
