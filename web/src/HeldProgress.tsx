import { useLayoutEffect, useRef } from 'react'
import { FileDiff, ListChecks } from 'lucide-react'
import { exactTurn } from './CommandLinks'
import type { HubGate, Row } from './ControlHub'
import { useFeed } from './feed'
import { fullDate, pad, states, when, type Board, type Task } from './model'
import { sameSwitchAccess } from './SwitchRights'
import { temporaryMember } from './TemporaryControl'
import './HeldProgress.css'

const count = (n: number) => Number.isSafeInteger(n) && n >= 0
const time = (n: number) => count(n) && n > 0 && Number.isFinite(new Date(n).getTime())

// Never use free-form labels, commands, approvals, or a detail request here.
// The task map used to build rows cannot disambiguate duplicate identifiers.
export function useHeldProgress(
  board: Board,
  gate: HubGate,
  candidates: Row[],
  turnKey: (row: Row) => string,
) {
  const { view, computer } = useFeed()
  const { data } = gate
  const valid =
    gate.fresh &&
    !gate.busy &&
    gate.current() &&
    data?.serverTime &&
    time(data.serverTime) &&
    !computer &&
    !!view &&
    board.view === view &&
    !board.warning &&
    !board.profileWarning
  // Losing a pin moves a row between sections and remounts its card. Keep
  // just its identity across that move, never its counters, title or ticket.
  const seen = useRef(new Map<string, string>())
  useLayoutEffect(() => {
    const next = new Map<string, string>()
    if (valid)
      for (const row of candidates) {
        if (row.turn.selectable || !row.member.rights?.includes('execute')) continue
        next.set(row.task.id, seen.current.get(row.task.id) ?? turnKey(row))
      }
    seen.current = next
  })
  return (row: Row) => {
    const { member, task, turn, project } = row
    const prior = seen.current.get(task.id)
    if (
      !valid ||
      gate.phase === 'slow' ||
      gate.epoch !== row.epoch ||
      (prior && turnKey(row) !== prior) ||
      project.profile?.archived ||
      !sameSwitchAccess(data, member, member) ||
      (member.mode === 'temporary' && temporaryMember(data) !== member) ||
      turn.selectable !== false ||
      turn.current !== false ||
      turn.state !== task.state ||
      !task.id ||
      !time(task.started) ||
      !count(task.number) ||
      !task.number ||
      board.projects.filter((p) => p.id === project.id).length !== 1 ||
      board.tasks.filter((t) => t.id === task.id).length !== 1 ||
      data.projects.filter((p) => p.project === member.project).length !== 1 ||
      data.projects.some((m) => m.tasks.some((t) => t !== turn && t.task === task.id)) ||
      exactTurn(board, task) !== task
    )
      return null
    return <HeldProgress task={task} />
  }
}

function HeldProgress({ task }: { task: Task }) {
  const { brief, files, added, removed, updated } = task
  const plan =
    brief && count(brief.total) && brief.total > 0 && count(brief.completed) && brief.completed <= brief.total
  const changed = count(files) && files > 0 && count(added) && count(removed)
  const stamp = new Date(updated)
  return (
    <div
      className="qh-progress"
      role="group"
      aria-label="本轮进度"
      data-paused={task.state === 'interrupted'}
    >
      <div className="qh-state">
        <strong>{states[task.state]}</strong>
        {time(updated) && updated >= task.started && (
          <time dateTime={stamp.toISOString()} title={fullDate(updated)}>
            {pad(stamp.getMonth() + 1)}/{pad(stamp.getDate())} {when(updated)} 更新
          </time>
        )}
      </div>
      {plan && (
        <div className="qh-plan">
          <ListChecks size={15} aria-hidden />
          计划 {brief.completed} / {brief.total} 步
          <progress aria-label="计划已完成" value={brief.completed} max={brief.total} />
        </div>
      )}
      {changed && (
        <div className="qh-files">
          <FileDiff size={14} aria-hidden />
          本轮改动 {files} 个文件
          <span aria-label={'新增 ' + added + ' 行，删除 ' + removed + ' 行'}>
            <em>+{added}</em> −{removed} 行
          </span>
        </div>
      )}
    </div>
  )
}
