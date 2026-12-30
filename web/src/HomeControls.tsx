import { ChevronRight, Layers3, MonitorSmartphone, PanelsTopLeft } from 'lucide-react'
import type { Summary } from './CommandLinks'
import type { Board } from './model'
import './HomeControls.css'

function ControlRow({ row, name }: { row: Summary; name: string }) {
  const label = row.parked ? '临时控制已保留' : '桌面接管'
  const Icon = row.parked ? Layers3 : MonitorSmartphone
  return (
    <div role="group" aria-label={label + ' · ' + name} className="hc-row">
      <span className="hc-mode">
        <Icon size={15} aria-hidden />
        {label}
      </span>
      <strong title={name}>{name}</strong>
      <span className="hc-queue">
        排队 <b>{row.queued}</b>
        {row.paused && <em>已暂停</em>}
      </span>
      <span className="hc-wait" data-waiting={row.waiting > 0}>
        待确认 <b>{row.waiting}</b>
      </span>
    </div>
  )
}

// The summary is already scoped to the requesting phone. Never infer an active
// grant from stored trust, a task, or the project that happens to have a queue.
export function homeControls(rows: Summary[], board: Board, openHub: () => void) {
  const enabled = rows.filter((p) => p.enabled === true)
  if (enabled.length !== 2 || board.warning || document.hidden) return null
  const focus = enabled.find(
    (p) => p.parked === false && p.trusted === true && p.desktop === true && p.activeThread,
  )
  const kept = enabled.find((p) => p.parked === true && p.desktop === false)
  if (
    !focus ||
    !kept ||
    !kept.temporaryUntil ||
    !Number.isSafeInteger(kept.temporaryUntil) ||
    kept.temporaryUntil <= Date.now() ||
    kept.observedAt === undefined ||
    performance.now() - kept.observedAt >= 10000
  )
    return null
  const name = (row: Summary) => {
    if (
      !row.project ||
      row.project === 'unassigned' ||
      rows.filter((r) => r.project === row.project).length !== 1 ||
      ![row.queued, row.waiting].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return
    return board.projects.find((p) => p.id === row.project && !p.profile?.archived)?.name
  }
  const current = name(focus)
  const previous = name(kept)
  if (!current || !previous) return null
  return (
    <section className="command-strip hc-dual" aria-label="电脑控制">
      <div className="hc-pair">
        <ControlRow row={focus} name={current} />
        <ControlRow row={kept} name={previous} />
      </div>
      <button className="secondary" onClick={openHub}>
        <PanelsTopLeft size={16} aria-hidden />
        全项目任务台
        <ChevronRight size={15} aria-hidden />
      </button>
    </section>
  )
}
