import {
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from 'react'
import type { Hub, Row } from './ControlHub'
import type { Board } from './model'
import { accessStamp } from './SwitchRights'
import { temporaryMember } from './TemporaryControl'
import { baseline } from './Away'
export type TurnKey = {
  project: string
  task: string
  thread: string
  number: number
  started: number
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
      k.started === row.task.started &&
      k.thread === row.task.thread,
  )
}

function visibleTurn(board: Board, k: TurnKey) {
  const task = board.tasks.find((t) => t.id === k.task)
  return (
    task &&
    task.project === k.project &&
    task.number === k.number &&
    task.thread === k.thread &&
    task.started === k.started &&
    !task.archived &&
    ['interrupted', 'running', 'done', 'failed'].includes(task.state) &&
    board.projects.some((p) => p.id === k.project)
  )
}

type Departure = {
  key: TurnKey
  access: string
  view: Board['view']
  keys: TurnKey[]
}

// A trust-based lease returns to its original rule when we leave the project.
// Temporary leases and switches within the same project retain their scope.
function afterLeaving(member: Row['member'], next: Row) {
  if (member.mode !== 'active' || member.project === next.project.id) return accessStamp(member)
  return accessStamp({
    ...member,
    mode: 'trusted',
    until: member.trustedUntil ?? member.until,
    rights: member.trustedRights ?? member.rights,
  })
}

function sameAccess(saved: Departure, next: Row, hub: Hub) {
  const prior = hub.projects.find((m) => m.project === saved.key.project)
  const current = hub.projects.find((m) => m.project === next.project.id)
  if (
    !prior ||
    !current ||
    !hub.serverTime ||
    prior.until <= hub.serverTime ||
    prior.tasks.some((t) => t.task === saved.key.task && t.current) ||
    (prior.mode === 'temporary' && temporaryMember(hub) !== prior) ||
    (current.mode === 'temporary' && temporaryMember(hub) !== current) ||
    !prior.rights.includes('execute') ||
    accessStamp(prior) !== saved.access
  )
    return false
  const offered = next.member
  // The newly issued lease can be shorter than the original trust period.
  if (offered.mode === 'trusted' && current.mode === 'active' && current.until <= offered.until)
    return accessStamp({ ...current, mode: 'trusted', until: offered.until }) === accessStamp(offered)
  return accessStamp(current) === accessStamp(offered)
}

// Keep only the turn identity and aggregate counters in the recent list.
// Never move a title, grant or ticket into it.
export function usePreviousTurn(
  recent: Recent,
  data: Hub | undefined,
  board: Board,
  fresh: boolean,
  missing?: Row,
) {
  const { keys, update } = recent
  const pending = useRef<Departure | undefined>(undefined)
  const forget = useCallback(() => {
    pending.current = undefined
  }, [])
  useLayoutEffect(() => {
    const saved = pending.current
    if (!saved) return
    if (
      saved.keys !== keys ||
      saved.view !== board.view ||
      !visibleTurn(board, saved.key) ||
      (missing && fresh && data && !sameAccess(saved, missing, data))
    )
      forget()
  }, [board, keys, data, fresh, missing, forget])
  useEffect(() => {
    if (!keys.length || !data || !fresh) return
    const valid = keys.filter((k) => {
      const member = data.projects.find((m) => m.project === k.project)
      return (
        member &&
        allowed(member) &&
        (!data.serverTime || member.until > data.serverTime) &&
        visibleTurn(board, k)
      )
    })
    if (valid.length !== keys.length) update((old) => (old === keys ? valid : old))
  }, [data, board, keys, update, fresh])
  function capture(live: Hub, next: Row) {
    if (live.local) return
    const member = live.projects.find((m) => m.project === live.activeProject)
    const prior = member?.tasks.find((t) => t.current && t.task === live.activeTask)
    const task = prior && board.tasks.find((t) => t.id === prior.task && t.project === live.activeProject)
    if (
      !task ||
      !prior ||
      !member ||
      !allowed(member) ||
      task.archived ||
      task.state !== prior.state ||
      task.id === next.task.id
    )
      return
    const access = afterLeaving(member, next)
    if (!access) return
    pending.current = {
      view: board.view,
      access,
      keys,
      key: {
        project: task.project,
        task: task.id,
        number: task.number,
        thread: task.thread,
        started: task.started,
        counts: baseline(task, board),
      },
    }
  }
  function remember(next: Row, recovered = false) {
    const saved = pending.current
    forget()
    if (
      recovered &&
      (!saved ||
        next !== missing ||
        !data ||
        !fresh ||
        !sameAccess(saved, next, data) ||
        saved.view !== board.view ||
        !visibleTurn(board, saved.key))
    )
      return
    const previous = saved?.key
    update((old) => {
      if (recovered && old !== saved?.keys) return old
      const others = old.filter((k) => k.task !== next.task.id && k.task !== previous?.task)
      return previous ? [previous, ...others].slice(0, 4) : others
    })
  }
  return { capture, remember, forget }
}
