import { useState, useEffect, type Dispatch, type SetStateAction } from 'react'
import type { Hub, Row } from './ControlHub'
import type { Board } from './model'

import { baseline } from './Away'
export type TurnKey = {
  project: string
  task: string
  thread: string
  number: number
  counts: ReturnType<typeof baseline>
}
export type Recent = { keys: TurnKey[]; update: Dispatch<SetStateAction<TurnKey[]>> }
export function useRecent(): Recent {
  const [keys, update] = useState<TurnKey[]>([])
  return { keys, update }
}

const allowed = (member: Hub['projects'][number]) => ['temporary', 'trusted', 'active'].includes(member.mode)

export function recentIndex(keys: TurnKey[], row: Row) {
  return keys.findIndex(
    (k) =>
      k.project === row.project.id &&
      k.task === row.task.id &&
      k.number === row.task.number &&
      k.thread === row.task.thread,
  )
}

// Keep its identity and aggregate counters only after a confirmed switch.
// Titles, rights and tickets must be looked up separately on every visit.
export function usePreviousTurn(recent: Recent, data: Hub | undefined, board: Board, fresh: boolean) {
  const { keys, update } = recent
  useEffect(() => {
    if (!keys.length || !data || !fresh) return
    const valid = keys.filter((k) => {
      const member = data.projects.find((m) => m.project === k.project)
      const task = board.tasks.find((t) => t.id === k.task)
      return (
        member &&
        allowed(member) &&
        (!data.serverTime || member.until > data.serverTime) &&
        task &&
        task.project === k.project &&
        task.number === k.number &&
        task.thread === k.thread &&
        !task.archived &&
        ['interrupted', 'running', 'done', 'failed'].includes(task.state) &&
        board.projects.some((p) => p.id === k.project)
      )
    })
    if (valid.length !== keys.length) update((old) => (old === keys ? valid : old))
  }, [data, board, keys, update, fresh])
  return (live: Hub, next: Row) => {
    if (live.local) return
    const member = live.projects.find((m) => m.project === live.activeProject)
    const prior = member?.tasks.find((t) => t.current && t.task === live.activeTask)
    const task = prior && board.tasks.find((t) => t.id === prior.task && t.project === live.activeProject)
    const previous =
      task &&
      prior &&
      member &&
      allowed(member) &&
      !task.archived &&
      task.state === prior.state &&
      task.id !== next.task.id
        ? {
            project: task.project,
            task: task.id,
            number: task.number,
            thread: task.thread,
            counts: baseline(task, board),
          }
        : undefined
    update((old) => {
      const others = old.filter((k) => k.task !== next.task.id && k.task !== previous?.task)
      return previous ? [previous, ...others].slice(0, 4) : others
    })
  }
}
