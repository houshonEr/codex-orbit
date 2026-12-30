import { projectTitle } from './ProjectTitle'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction, type KeyboardEvent } from 'react'
import { Pin, PinOff, ChevronDown, ArrowUpRight, X, Check, Filter, Radio, AlertCircle } from 'lucide-react'
import type { HubGate, Row, Hub } from './ControlHub'
import type { Board, Task } from './model'
import { ProjectMark } from './ui'
import './HubPins.css'

const limit = 4
type Key = Pick<Task, 'project' | 'thread' | 'number' | 'started'> & { task: string }
type Pins = { keys: Key[]; collapsed: boolean; only: boolean }
export const emptyPins: Pins = { keys: [], collapsed: false, only: false }
export type PinProps = { pins: Pins; setPins: Dispatch<SetStateAction<Pins>> }

const same = (p: Key, t: Task) =>
  p.project === t.project &&
  p.task === t.id &&
  p.thread === t.thread &&
  p.number === t.number &&
  p.started === t.started
const allowed = (local: boolean, m: Hub['projects'][number]) =>
  local || ['temporary', 'active', 'trusted'].includes(m.mode)
const matches = (row: Row, local: boolean) => allowed(local, row.member) && row.task.state === row.turn.state
const caption = (row: Row) =>
  projectTitle(row.project) + ' · 第 ' + row.task.number + ' 轮 · ' + row.task.title
const without = (s: Pins, keys: Key[]): Pins => (keys.length ? { ...s, keys } : emptyPins)

export function rowAction(row: Row, local: boolean) {
  const { turn, member } = row
  const action = !local && turn.selectable && !!member.ticket
  const label = action
    ? turn.state === 'interrupted'
      ? '定位原对话'
      : turn.current
        ? '重新定位'
        : '接管任务'
    : local
      ? '项目控制'
      : turn.current
        ? '查看控制'
        : '查看项目'
  return { action, label }
}

// Keep only identities in the parent Control page. Resolve titles, permissions,
// and switch tickets from the current hub and board on every render.
export function usePinned(
  { pins, setPins, board, local }: PinProps & { board: Board; local: boolean },
  gate: HubGate,
) {
  const { data, fresh, busy } = gate
  const { keys } = pins
  useEffect(() => {
    if (!keys.length || !data || !fresh) return
    const keep = keys.filter((p) => {
      const m = data.projects.find((m) => m.project === p.project)
      if (!m || !allowed(local, m) || !m.tasks.some((t) => t.task === p.task)) return false
      const t = board.tasks.find((t) => t.id === p.task)
      return (
        t &&
        same(p, t) &&
        !t.archived &&
        (t.state === 'running' || t.state === 'interrupted') &&
        board.projects.some((project) => project.id === p.project)
      )
    })
    if (keep.length !== keys.length) setPins((prev) => (prev.keys === keys ? without(prev, keep) : prev))
  }, [keys, data, fresh, board, local, setPins])
  const has = (row: Row) => keys.some((p) => same(p, row.task))
  const toggle = (row: Row) => {
    if (!gate.current() || row.epoch !== gate.epoch || !matches(row, local)) return
    setPins((prev) => {
      const remaining = prev.keys.filter((p) => !same(p, row.task))
      if (remaining.length !== prev.keys.length) return without(prev, remaining)
      if (remaining.length >= limit) return prev
      const { project, id: task, number, thread, started } = row.task
      return {
        ...prev,
        collapsed: false,
        keys: [...remaining, { project, task, number, thread, started }],
      }
    })
  }
  const rows = (all: Row[]) =>
    fresh
      ? keys.flatMap((p) => {
          const row = all.find((r) => same(p, r.task))
          return row && matches(row, local) ? [row] : []
        })
      : []
  const enabled = fresh && !busy
  return {
    ...pins,
    has,
    toggle,
    rows,
    enabled,
    limit,
    full: keys.length >= limit,
    canPin: (row: Row) => enabled && matches(row, local) && (keys.length < limit || has(row)),
    collapse: () => setPins((prev) => ({ ...prev, collapsed: !prev.collapsed })),
    filter: () => setPins((prev) => ({ ...prev, only: !prev.only, collapsed: !prev.only })),
    showAll: () => {
      if (pins.only) setPins((prev) => ({ ...prev, only: false, collapsed: false }))
    },
    clear: () => setPins(emptyPins),
  }
}
type Saved = ReturnType<typeof usePinned>
export function PinButton({
  row,
  saved,
  changed,
}: {
  row: Row
  saved: Saved
  changed?: (keyboard: boolean) => void
}) {
  const pinned = saved.has(row)
  const label = pinned ? '取消固定' : '固定任务'
  const title = !pinned && saved.full ? '已固定 4 项，请先移除一项。' : label + ' · ' + caption(row)
  return (
    <button
      className="hp-pin"
      aria-label={label + ' · ' + caption(row)}
      title={title}
      aria-pressed={pinned}
      onClick={(event) => {
        changed?.(event.detail === 0)
        saved.toggle(row)
      }}
      disabled={!saved.canPin(row)}
    >
      <Pin size={14} fill={pinned ? 'currentColor' : 'none'} />
      {pinned ? '已固定' : '固定'}
    </button>
  )
}
type ShelfProps = { saved: Saved; rows: Row[]; local: boolean; choose: (row: Row, fromPin: boolean) => void }
export function PinShelf({ saved, rows, local, choose }: ShelfProps) {
  const [clearing, ask] = useState<Key[]>()
  const list = useRef<HTMLDivElement>(null)
  const { keys, enabled } = saved
  const check = clearing === keys && enabled
  function step(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
    const entries = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('.hp-open:not(:disabled)') ?? [],
    )
    const current = entries.indexOf(e.target as HTMLButtonElement)
    if (current < 0) return
    const columns =
      entries.filter((el) => el.parentElement?.offsetTop === entries[0]?.parentElement?.offsetTop).length || 1
    const target: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current - columns,
      ArrowDown: current + columns,
      Home: 0,
      End: entries.length - 1,
    }
    if (!Object.hasOwn(target, e.key)) return
    e.preventDefault()
    entries[Math.min(entries.length - 1, Math.max(0, target[e.key]))]?.focus()
  }
  if (!keys.length) return null
  if (!rows.length)
    return (
      <p role="status" className="ct-note hp-hold">
        <AlertCircle size={16} />
        正在重新核对固定任务，暂时无法切换。
      </p>
    )
  return (
    <section className="hp-shelf" aria-label="快速切换" data-folded={saved.collapsed}>
      <div className="hp-head">
        <button className="hp-toggle" aria-expanded={!saved.collapsed} onClick={saved.collapse}>
          <Pin size={15} />
          快速切换
          <small>
            {keys.length}/{limit}
          </small>
          <ChevronDown size={15} />
        </button>
        <div className="hp-actions">
          {check ? (
            <>
              <button onClick={() => ask(undefined)}>取消</button>
              <button
                className="hp-confirm"
                onClick={() => {
                  ask(undefined)
                  saved.clear()
                }}
              >
                <Check size={14} />
                确认清空
              </button>
            </>
          ) : (
            <>
              <button className="hp-only" aria-pressed={saved.only} onClick={saved.filter}>
                <Filter size={14} />
                仅看固定
              </button>
              <button className="hp-clear" onClick={() => ask(keys)} disabled={!enabled}>
                <PinOff size={14} />
                清空
              </button>
            </>
          )}
        </div>
      </div>
      {!saved.collapsed && (
        <div className="hp-list" ref={list} onKeyDown={step}>
          {rows.map((row) => {
            const { task, turn, project } = row
            const { label, action } = rowAction(row, local)
            const stage = turn.approval ? '待审批' : turn.state === 'interrupted' ? '已中断' : '进行中'
            return (
              <div
                className="hp-cell"
                key={task.id}
                data-current={turn.current}
                data-approval={turn.approval}
              >
                <button
                  className="hp-open"
                  disabled={!enabled}
                  onClick={() => choose(row, true)}
                  title={caption(row)}
                  aria-label={
                    '快速切换 · ' +
                    caption(row) +
                    ' · ' +
                    (turn.current ? '当前 · ' : '') +
                    stage +
                    ' · ' +
                    label
                  }
                >
                  <span className="hp-project">
                    <ProjectMark project={project} />
                    <span>{projectTitle(project)}</span>
                    <small>第 {task.number} 轮</small>
                  </span>
                  <b>{task.title}</b>
                  <span className="hp-bottom">
                    <span>
                      {turn.current && (
                        <>
                          <Radio size={12} />
                          当前 ·{' '}
                        </>
                      )}
                      {stage}
                    </span>
                    <span data-action={action}>
                      {label}
                      <ArrowUpRight size={13} />
                    </span>
                  </span>
                </button>
                <button
                  className="hp-remove"
                  aria-label={'移除固定 · ' + caption(row)}
                  title="移除固定"
                  disabled={!enabled}
                  onClick={() => saved.toggle(row)}
                >
                  <X size={15} />
                </button>
              </div>
            )
          })}
        </div>
      )}
      {(!saved.collapsed || check) && (
        <span className="hp-note" role="status">
          {check
            ? '仅清空快速切换列表，原任务和接管状态不变。'
            : saved.full
              ? '已固定 4 项，先移除再添加。刷新后清空。'
              : '仅本次控制页可见，刷新后清空。固定不会接管任务。'}
        </span>
      )}
    </section>
  )
}
