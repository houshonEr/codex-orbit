import { projectTitle } from './ProjectTitle'
import { useEffect, useRef, useState } from 'react'
import { Bell, ChevronRight, Moon, SlidersHorizontal } from 'lucide-react'
import { useFeed } from './feed'
import { getPref, pref, type Task, type Project, type Board } from './model'
import { useCollaboration } from './Collab'

const types = {
  question: '需要回复',
  done: '任务完成',
  failed: '失败或中断',
  image: '新增快照',
  idle: '20 分钟无进展',
  note: '新协作待办',
  control: '待审批或答复',
}
type Kind = keyof typeof types
type Setting = {
  messages: Kind[]
  muted: string[]
  quiet: boolean
  start: string
  end: string
  system: boolean
}
const initial: Setting = {
  messages: Object.keys(types) as Kind[],
  muted: [],
  quiet: false,
  start: '22:00',
  end: '08:00',
  system: false,
}
const key = (view: string) => 'signals.' + (view || 'computer')
function settings(view: string) {
  const s = getPref<Setting>(key(view), initial)
  return Array.isArray(s?.messages) &&
    Array.isArray(s?.muted) &&
    typeof s.start === 'string' &&
    typeof s.end === 'string'
    ? s
    : initial
}
export function backgroundAlerts(view: string) {
  return (
    settings(view).system &&
    window.isSecureContext &&
    'Notification' in window &&
    Notification.permission === 'granted'
  )
}
export function stalled(t: Task, now: number) {
  return t.state === 'running' && t.news.kind !== 'question' && now - t.updated >= 1200000
}
function quiet(s: Setting) {
  const now = new Date()
  const time = now.toTimeString().slice(0, 5)
  return (
    s.quiet &&
    (s.start === s.end ||
      (s.start < s.end ? time >= s.start && time < s.end : time >= s.start || time < s.end))
  )
}

export function SignalSettings({ projects }: { projects: Project[] }) {
  const { view } = useFeed()
  const [s, set] = useState(() => settings(view))
  const [warning, warn] = useState('')
  function update(p: Partial<Setting>) {
    const next = { ...s, ...p }
    set(next)
    pref(key(view), next)
  }
  const allowed = window.isSecureContext && 'Notification' in window
  async function system() {
    if (s.system) {
      update({ system: false })
      warn('')
      return
    }
    try {
      if (allowed && (await Notification.requestPermission()) === 'granted') {
        const n = new Notification('星轨 · 提醒已开启', {
          body: '浏览器运行且允许后台刷新时接收提醒。',
          tag: 'orbit-opt-in',
        })
        setTimeout(() => n.close(), 5000)
        update({ system: true })
        warn('')
        return
      }
    } catch {
      /* Some mobile browsers only expose a permission dialog. */
    }
    warn('浏览器未允许系统提醒，仍可查看站内消息。')
  }
  return (
    <details className="signal-settings">
      <summary>
        <SlidersHorizontal size={15} />
        消息偏好与免打扰
        <ChevronRight size={15} />
      </summary>
      <div className="signal-options">
        <div>
          {(Object.keys(types) as Kind[]).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={s.messages.includes(k)}
                onChange={() =>
                  update({
                    messages: s.messages.includes(k) ? s.messages.filter((t) => t !== k) : [...s.messages, k],
                  })
                }
              />
              {types[k]}
            </label>
          ))}
        </div>
        <label>
          <input type="checkbox" checked={s.quiet} onChange={() => update({ quiet: !s.quiet })} />
          <Moon size={15} />
          定时免打扰
        </label>
        {s.quiet && (
          <div className="signal-time">
            <input
              aria-label="开始时间"
              type="time"
              value={s.start}
              onChange={(e) => update({ start: e.target.value || initial.start })}
            />
            至
            <input
              aria-label="结束时间"
              type="time"
              value={s.end}
              onChange={(e) => update({ end: e.target.value || initial.end })}
            />
            {s.start === s.end && <small>全天静音</small>}
          </div>
        )}
        {!!projects.length && (
          <details>
            <summary>按项目接收提醒</summary>
            {projects.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={!s.muted.includes(p.id)}
                  onChange={() =>
                    update({
                      muted: s.muted.includes(p.id)
                        ? s.muted.filter((id) => id !== p.id)
                        : [...s.muted, p.id],
                    })
                  }
                />
                {projectTitle(p)}
              </label>
            ))}
          </details>
        )}
        {allowed && (
          <button className="secondary" onClick={system}>
            <Bell size={15} />
            {s.system ? '关闭系统提醒' : '开启系统提醒'}
          </button>
        )}
        {warning && <p role="alert">{warning}</p>}
        <p>
          只影响这台设备的弹出提醒，未读记录仍保留。
          {allowed
            ? '系统提醒只显示类别，不显示任务内容。浏览器需保持运行且可刷新。'
            : '当前浏览器只支持站内提醒。'}
        </p>
      </div>
    </details>
  )
}

type Signal = { id: string; kind: Kind; project: string }
export function Signals({
  board,
  now,
  ready,
  pulse,
  controls,
  open,
}: {
  board: Board
  now: number
  ready: boolean
  pulse: string
  controls: { project: string; waiting: number; rev: string }[]
  open: (project?: string) => void
}) {
  const { view } = useFeed()
  const { projects } = useCollaboration()
  const [message, show] = useState('')
  const pending = useRef('')
  const seen = useRef<Set<string> | null>(null)
  const summary = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    if (!ready || board.mode === 'loading' || board.warning) return
    const list: Signal[] = []
    for (const t of board.tasks) {
      const kind = t.news?.kind
      if (kind === 'question' || kind === 'done' || kind === 'failed' || kind === 'interrupted')
        list.push({
          id: t.id + t.news.rev,
          kind: kind === 'interrupted' ? 'failed' : kind,
          project: t.project,
        })
      if (stalled(t, now)) list.push({ id: 'stall' + t.id + t.updated, kind: 'idle', project: t.project })
    }
    for (const p of controls)
      if (p.waiting) list.push({ id: 'approval' + p.project + p.rev, kind: 'control', project: p.project })
    if (pulse.endsWith('-waiting')) list.push({ id: pulse, kind: 'question', project: pulse.split('-')[0] })
    for (const pic of board.archive?.items ?? [])
      list.push({ id: 'photo' + pic.id, kind: 'image', project: pic.project })
    const before = seen.current
    seen.current = new Set(list.map((item) => item.id))
    const changes = before ? list.filter((item) => !before.has(item.id)) : []
    if (projects.length) {
      const counts = summary.current
      for (const project of projects)
        if (counts && project.open > (counts.get(project.project) ?? 0))
          changes.push({ id: project.rev, kind: 'note', project: project.project })
      summary.current = new Map(projects.map((p) => [p.project, p.open]))
    }
    if (!changes.length) return
    const options = settings(view)
    if (quiet(options)) return
    const allowed = changes.filter(
      (item) => options.messages.includes(item.kind) && !options.muted.includes(item.project),
    )
    const kinds = allowed.map((item) => item.kind)
    if (!kinds.length) return
    const content = [...new Set(kinds)].map((k) => types[k]).join(' · ')
    if (!document.hidden) {
      pending.current = allowed.find((item) => item.kind === 'control')?.project || ''
      show(content)
    } else if (backgroundAlerts(view)) {
      try {
        const n = new Notification('星轨 · 项目更新', { body: content, tag: 'orbit-notice' })
        n.onclick = () => {
          window.focus()
          n.close()
        }
        setTimeout(() => n.close(), 15000)
      } catch {
        /* The unread list continues to work. */
      }
    }
  }, [board, view, ready, pulse, projects, now, controls])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => show(''), 6000)
    return () => clearTimeout(timer)
  }, [message])
  return message ? (
    <button
      className="signal-toast"
      aria-live="polite"
      onClick={() => {
        show('')
        open(pending.current)
      }}
    >
      <Bell size={16} />
      {message}
      <ChevronRight size={14} />
    </button>
  ) : null
}
