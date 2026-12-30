import { useEffect, useState } from 'react'
import { ArrowRight, Bookmark, Clock3, FolderKanban, Images, PanelsTopLeft } from 'lucide-react'
import type { Info, View } from './model'
import './PhoneReturn.css'

const entries = {
  history: ['任务记录', Clock3],
  projects: ['项目一览', FolderKanban],
  archive: ['成果画廊', Images],
  saved: ['我的收藏', Bookmark],
  control: ['全项目任务台', PanelsTopLeft],
} as const
type Section = keyof typeof entries
const duration = 5 * 60_000
type ReturnPoint = { section: Section; wall: number; elapsed: number }
function current(point: ReturnPoint) {
  const age = Date.now() - point.wall
  return age >= 0 && age < duration && performance.now() - point.elapsed < duration
}

function verified(info?: Info) {
  return (
    info?.role === 'mobile' &&
    info.transport === 'tailnet' &&
    !!info.view &&
    (info.verification === 'device' || info.verification === 'chatgpt')
  )
}

// Owned by the current Connection. Keep one top-level destination only.
// Never hold a task, project, image, filter, pending command or account here.
export class PhoneReturn {
  private section: Section | undefined
  point: ReturnPoint | undefined
  remember = (view: View) => {
    const name = view === 'project' ? 'projects' : view
    this.section = name === 'home' ? undefined : name
  }
  forget = () => {
    this.point = undefined
    this.section = undefined
  }
  disconnect(info?: Info, denied = false) {
    if (verified(info)) {
      // The previous hash can contain a specific task or an auto-control entry.
      if (location.hash.startsWith('#task=') || location.hash === '#control')
        history.replaceState(null, '', location.pathname + location.search)
      if (denied) this.forget()
      if (this.section && !this.point)
        this.point = { section: this.section, wall: Date.now(), elapsed: performance.now() }
      this.section = undefined
    } else this.forget()
  }
  take(previous: Info | undefined, next: Info) {
    const point = this.point
    if (!point) return
    this.forget()
    if (
      verified(previous) &&
      verified(next) &&
      previous?.view === next.view &&
      previous?.verification === next.verification &&
      current(point) &&
      !location.hash
    )
      return point.section
  }
}

export function ReturnNotice({ memory }: { memory: PhoneReturn }) {
  const [cancelled, cancel] = useState(false)
  const point = memory.point
  useEffect(() => {
    if (!point) return
    const remaining = Math.max(
      0,
      duration - Math.max(Date.now() - point.wall, performance.now() - point.elapsed),
    )
    const id = setTimeout(() => {
      if (memory.point === point) {
        memory.forget()
        cancel(true)
      }
    }, remaining + 1)
    return () => clearTimeout(id)
  }, [memory, point])
  if (cancelled || !point || !current(point)) return null
  const [name, Icon] = entries[point.section]
  return (
    <section className="phone-return" aria-label="重连后的位置">
      <div>
        <Icon size={18} />
        <span>重连后</span>
        <ArrowRight size={14} />
        <strong>{name}</strong>
      </div>
      <p>
        五分钟内重新验证通过，将返回这里。
        {point.section === 'control'
          ? '只查看状态，不自动接管或重发操作。'
          : '不会重新打开原来的详情或弹窗。'}
      </p>
      <button
        className="secondary"
        type="button"
        onClick={() => {
          memory.forget()
          cancel(true)
        }}
      >
        改回任务总览
      </button>
    </section>
  )
}
