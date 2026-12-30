import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { NotebookPen, RotateCcw, Timer, Trash2 } from 'lucide-react'
import { CommandContext } from './CommandLinks'
import { useFeed } from './feed'
import type { Gate, Status } from './controlState'
import type { Board, Task } from './model'
import './SteerDraft.css'

const limit = 4
const lifetime = 10 * 60_000
type Draft = {
  project: string
  task: string
  turn: string
  scope: string
  trusted: boolean
  temporary: string
  until: number
  saved: number
  clock: number
  ttl: number
  text: string
}
function turn(task?: Task) {
  if (
    !task?.thread ||
    !task.id ||
    !task.project ||
    !task.number ||
    !task.started ||
    task.archived ||
    task.state !== 'running'
  )
    return ''
  return JSON.stringify([task.project, task.thread, task.number, task.started, task.id])
}
function current(board: Board, task?: Task) {
  return (
    !!task &&
    !!turn(task) &&
    !board.warning &&
    board.projects.some((p) => p.id === task.project && !p.profile?.archived) &&
    !board.tasks.some(
      (t) =>
        t !== task &&
        (t.id === task.id ||
          (t.thread === task.thread && t.project === task.project && t.number >= task.number)),
    )
  )
}
function remaining(d: Draft) {
  const elapsed = Date.now() - d.saved
  return elapsed < 0 ? 0 : d.ttl - Math.max(elapsed, performance.now() - d.clock)
}

// Only a temporary lease keeps the same channel when another project takes
// the desktop. This comparison stays in memory and never authorizes retrieval.
function temporaryKey(s: Status) {
  if (s.resumed || !s.channel || s.temporaryProject !== s.project || s.temporaryUntil !== s.until) return ''
  return JSON.stringify([
    s.channel,
    s.until,
    [...s.rights].sort(),
    s.desktop?.selectable,
    s.desktop?.lockAccess,
  ])
}

function retain(d: Draft, s: Status) {
  if (!s.enabled || s.local || d.trusted !== s.resumed || !s.rights.includes('execute')) return false
  if (!d.trusted && (!d.temporary || d.temporary !== temporaryKey(s))) return false
  if (!s.parked) return s.draftScope === d.scope
  // A read-only visit to the parked project intentionally has no draftScope.
  // Keep it hidden until the active desktop supplies the original scope again.
  return !d.trusted && s.draftScope === undefined && s.desktop?.state === 'off' && s.desktop.task === ''
}

const Book = createContext<{
  items: Draft[]
  epoch: number
  save: (d: Draft) => void
  remove: (d: Draft) => void
  reconcile: (status: Status | undefined, offline: string, now: number) => void
} | null>(null)

// The provider lives across ControlProject remounts, never across pages or accounts.
// The server supplies an equality marker only. No draft data leaves this component tree.
export function SteerDrafts({ children }: { children: ReactNode }) {
  const route = useContext(CommandContext)
  const [items, set] = useState<Draft[]>([])
  const [epoch, bump] = useState(0)
  useLayoutEffect(() => {
    function clear() {
      set([])
      bump((n) => n + 1)
    }
    function hide() {
      if (document.hidden) clear()
    }
    window.addEventListener('pagehide', clear)
    window.addEventListener('offline', clear)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', clear)
      window.removeEventListener('offline', clear)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  useLayoutEffect(() => {
    if (!items.length) return
    const kept = items.filter((d) => {
      if (!route || route.local || remaining(d) <= 0) return false
      const row = route.projects.find((p) => p.project === d.project)
      const task = route.board.tasks.find((t) => t.id === d.task)
      return (
        (d.trusted ? row?.trusted : row?.enabled && (!row.parked || row.temporaryUntil === d.until)) &&
        d.turn === turn(task) &&
        current(route.board, task)
      )
    })
    if (kept.length !== items.length) {
      set(kept)
      return
    }
    const timer = window.setTimeout(
      () => set((all) => all.filter((d) => remaining(d) > 0)),
      Math.min(...items.map(remaining)) + 1,
    )
    return () => clearTimeout(timer)
  }, [items, route])
  function reconcile(status: Status | undefined, offline: string, now: number) {
    if (!items.length) return
    if (offline) {
      set([])
      return
    }
    if (!status) return
    const kept = items.filter(
      (d) =>
        remaining(d) > 0 &&
        d.until > now &&
        (d.trusted || (status.temporaryProject === d.project && status.temporaryUntil === d.until)) &&
        (d.project !== status.project || retain(d, status)),
    )
    if (kept.length !== items.length) set(kept)
  }
  return (
    <Book.Provider
      value={{
        items,
        epoch,
        save: (d) =>
          set((all) => (all.length >= limit || all.some((x) => x.task === d.task) ? all : [...all, d])),
        remove: (d) => set((all) => all.filter((x) => x !== d)),
        reconcile,
      }}
    >
      {children}
    </Book.Provider>
  )
}

export function useDraftStatus(status: Status | undefined, offline: string, now: number) {
  const book = useContext(Book)
  useLayoutEffect(() => book?.reconcile(status, offline, now), [book, status, offline, now])
}

export function useSteerDraft(gate: Gate, task?: Task) {
  const book = useContext(Book)
  const route = useContext(CommandContext)
  const { view } = useFeed()
  const { status: s, time } = gate
  const row = route?.projects.find((p) => p.project === s.project)
  const scope = s.draftScope
  const target = turn(task)
  const valid =
    book &&
    route &&
    !route.local &&
    !s.local &&
    s.enabled &&
    !s.parked &&
    scope &&
    s.channel &&
    gate.enabled &&
    !gate.offline &&
    s.rights.includes('execute') &&
    s.desktop?.task === task?.id &&
    task?.project === s.project &&
    current(route.board, task) &&
    view &&
    (s.resumed
      ? row?.trusted && s.trust?.project === s.project && s.trust.until > time
      : row?.enabled && s.temporaryProject === s.project && s.temporaryUntil === s.until)
  const available = () =>
    !document.hidden && navigator.onLine && time < s.until && time - (gate.checkedAt || s.serverTime) < 10_000
  const binding = JSON.stringify([
    view,
    book?.epoch,
    s.channel,
    scope,
    s.resumed,
    target,
    !!valid && available(),
  ])
  if (!valid || !task || !scope) return { binding }
  const saved = book.items.find(
    (d) => d.turn === target && d.scope === scope && retain(d, s) && d.until > time && remaining(d) > 0,
  )
  // The existing gate clock ticks once per second. Switching projects must
  // not restart the local lifetime or extend the original authorization.
  const deadline = Math.min(s.until, s.resumed && s.trust ? s.trust.until : Infinity)
  const left = saved && available() ? Math.min(remaining(saved), saved.until - time, deadline - time) : 0
  const drop = () => {
    if (saved) book.remove(saved)
  }
  return {
    binding,
    draft: {
      saved: !!saved,
      seconds: Math.max(0, Math.ceil(left / 1000)),
      full: book.items.length >= limit,
      available: available(),
      drop,
      take() {
        if (!saved || !available() || remaining(saved) <= 0) return
        drop()
        return saved.text
      },
      save(text: string) {
        if (!available() || saved || book.items.length >= limit || !text.trim() || text.length > 500)
          return false
        book.save({
          task: task.id,
          project: s.project,
          turn: target,
          scope,
          trusted: s.resumed,
          temporary: temporaryKey(s),
          until: s.until,
          ttl: Math.min(lifetime, s.until - time),
          saved: Date.now(),
          clock: performance.now(),
          text,
        })
        return true
      },
    },
  }
}

type Actions = NonNullable<ReturnType<typeof useSteerDraft>['draft']>
export function DraftTime({ seconds }: { seconds: number }) {
  const soon = seconds <= 60
  return (
    <span className="sd-time" role="timer" data-soon={soon}>
      <Timer size={14} aria-hidden />
      {soon
        ? seconds + ' 秒后清除'
        : '剩余 ' + Math.floor(seconds / 60) + ' 分 ' + String(seconds % 60).padStart(2, '0') + ' 秒'}
    </span>
  )
}

export function DraftBar({
  draft,
  text,
  busy,
  ready,
  restore,
  close,
}: {
  draft: Actions
  text: string
  busy: boolean
  ready: boolean
  restore: (value: string) => void
  close: () => void
}) {
  const blocked = busy || !draft.available
  const [review, ask] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const confirming = review && draft.saved && !blocked
  useLayoutEffect(() => {
    if (review && !confirming) ask(false)
  }, [review, confirming])
  if (draft.saved && !draft.seconds) return null
  return (
    <section
      className="sd-bar"
      aria-label="本轮草稿"
      onKeyDown={(event) => {
        if (confirming && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          ask(false)
          cancel.current?.focus({ preventScroll: true })
        }
      }}
    >
      <div>
        <div className="sd-title">
          <b>
            <NotebookPen size={15} />
            {confirming ? '丢弃本轮草稿？' : draft.saved ? '本轮有暂存指令' : '本轮草稿'}
          </b>
          {draft.saved && <DraftTime seconds={draft.seconds} />}
        </div>
        <small>
          {confirming
            ? '丢弃后无法取回，输入框内容不变。'
            : draft.saved
              ? text
                ? '先清空输入框再取回。'
                : '取回后需重新预览。'
              : draft.full
                ? '暂存已满，请回原任务取回或丢弃一份。'
                : '本页最多保留 10 分钟，授权到期或切后台即清除。'}
        </small>
      </div>
      {draft.saved ? (
        <div className="sd-actions">
          {confirming ? (
            <button
              type="button"
              className="sd-confirm"
              onClick={() => {
                ask(false)
                draft.drop()
              }}
            >
              <Trash2 size={15} />
              确认丢弃
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={blocked || !!text}
              onClick={() => {
                if (text) return
                const value = draft.take()
                if (value) restore(value)
              }}
            >
              <RotateCcw size={15} />
              取回
            </button>
          )}
          <button
            ref={cancel}
            type="button"
            className={confirming ? 'secondary' : 'sd-drop'}
            disabled={blocked}
            onClick={() => ask(!confirming)}
          >
            {confirming ? (
              '保留草稿'
            ) : (
              <>
                <Trash2 size={15} />
                丢弃
              </>
            )}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="secondary"
          disabled={blocked || !ready || draft.full}
          onClick={() => {
            if (ready && draft.save(text)) close()
          }}
        >
          暂存并关闭
        </button>
      )}
    </section>
  )
}
