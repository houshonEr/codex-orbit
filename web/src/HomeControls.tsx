import { ChevronRight, Layers3, MonitorSmartphone, PanelsTopLeft } from 'lucide-react'
import type { Summary } from './CommandLinks'
import type { HomeList } from './controlState'
import type { Board } from './model'
import './HomeControls.css'

type Show = (list?: HomeList) => void

// Display-only labels. The board order changes as projects receive updates.
// Keep the same namesake number on both sides of a navigation.
export function homeProjectLabels(board: Board) {
  const groups = new Map<string, string[]>()
  for (const p of board.projects) {
    const key = p.name.normalize('NFKC').toLowerCase().trim()
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p.id)
  }
  const ranks = new Map<string, number>()
  for (const ids of groups.values()) if (ids.length > 1) ids.sort().forEach((id, i) => ranks.set(id, i + 1))
  return (id: string, name: string) => (ranks.has(id) ? '同名 ' + ranks.get(id) + ' · ' + name : name)
}

function ControlRow({ row, name, show }: { row: Summary; name: string; show: Show }) {
  const label = row.parked ? '临时控制已保留' : '桌面接管'
  const Icon = row.parked ? Layers3 : MonitorSmartphone
  const queue = (
    <>
      排队 <b>{row.queued}</b>
      {row.paused && <em>已暂停</em>}
    </>
  )
  const waiting = (
    <>
      待确认 <b>{row.waiting}</b>
    </>
  )
  function open(kind: HomeList['kind']) {
    show({
      kind,
      project: row.project,
      ...(row.parked ? { temporaryUntil: row.temporaryUntil } : { thread: row.activeThread }),
    })
  }
  return (
    <div role="group" aria-label={label + ' · ' + name} className="hc-row">
      <span className="hc-mode">
        <Icon size={15} aria-hidden />
        {label}
      </span>
      <strong title={name}>{name}</strong>
      {row.parked && (row.queued > 0 || row.paused) ? (
        <button
          className="hc-queue"
          aria-label={name + ' · 执行与队列 · 排队 ' + row.queued + (row.paused ? ' · 已暂停' : '')}
          onClick={() => open('work')}
        >
          {queue}
          <ChevronRight size={14} aria-hidden />
        </button>
      ) : (
        <span className="hc-queue">{queue}</span>
      )}
      {row.waiting > 0 ? (
        <button
          className="hc-wait"
          data-waiting="true"
          aria-label={name + ' · 审批与待办 · 待确认 ' + row.waiting}
          onClick={() => open('inbox')}
        >
          {waiting}
          <ChevronRight size={14} aria-hidden />
        </button>
      ) : (
        <span className="hc-wait">{waiting}</span>
      )}
    </div>
  )
}

// The summary is already scoped to the requesting phone. Never infer an active
// grant from stored trust, a task, or the project that happens to have a queue.
export function homeControls(rows: Summary[], board: Board, openHub: Show) {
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
  const label = homeProjectLabels(board)
  const show: Show = (list) => {
    if (document.hidden) return
    if (
      list &&
      (!kept.temporaryUntil ||
        kept.temporaryUntil <= Date.now() ||
        kept.observedAt === undefined ||
        performance.now() - kept.observedAt >= 10000)
    )
      return
    openHub(list)
  }
  return (
    <section className="command-strip hc-dual" aria-label="电脑控制">
      <div className="hc-pair">
        <ControlRow row={focus} name={label(focus.project, current)} show={show} />
        <ControlRow row={kept} name={label(kept.project, previous)} show={show} />
      </div>
      <button className="secondary" onClick={() => show()}>
        <PanelsTopLeft size={16} aria-hidden />
        全项目任务台
        <ChevronRight size={15} aria-hidden />
      </button>
    </section>
  )
}
