import { useLayoutEffect, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import type { Board, Task } from './model'

type Link = { project: string; task: string }

// A project-level request can precede its board record. Distinguish that
// absence from an ambiguous, archived or cross-project record.
export function inboxTurn(board: Board, item: Link) {
  if (!item.task) return
  const rows = board.tasks.filter((t) => t.id === item.task)
  const task = rows[0]
  return rows.length > 1 || (task && (task.archived || task.project !== item.project)) ? null : task
}

// Progress, state and summaries can change without replacing the turn.
export const turnStamp = (task: Task) =>
  JSON.stringify([task.id, task.project, task.thread, task.number, task.started, task.title])

export function useInboxTurn(board: Board, item: Link) {
  const current = inboxTurn(board, item)
  const stamp = current && turnStamp(current)
  const [opened] = useState(stamp)
  const [retired, retire] = useState(false)
  const changed = current === null || opened === null || (opened !== undefined && opened !== stamp)
  useLayoutEffect(() => {
    if (changed) retire(true)
  }, [changed])
  const stale = changed || retired
  // A previously unlinked request must never acquire a new task mid-review.
  return { task: !stale && opened && current ? current : undefined, stale }
}

export function InboxTurnChanged({ dialogue = false }: { dialogue?: boolean }) {
  return (
    <div className={'ib-stale ct-stack' + (dialogue ? ' dl-stale' : '')} role="alert">
      <CircleAlert size={24} />
      <h2>无法核实原任务</h2>
      <p>任务信息已变化或原轮次不再可见。请返回待办重新核对。</p>
    </div>
  )
}
