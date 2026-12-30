import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  CirclePause,
  CirclePlus,
  MonitorSmartphone,
  Radio,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react'
import { useFeed } from './feed'
import { useDialogue, type Dialogue } from './DialogueDeadline'
import { projectFor, type Board, type Task, type ArchiveItem } from './model'
import type { ControlSeed } from './Control'
import type { InboxCount, TurnTarget } from './controlState'
import { backgroundAlerts } from './Signals'
import { homeControls } from './HomeControls'
import { homeProjectLabels } from './ProjectTitle'
import './command-links.css'

export type Summary = {
  parked?: boolean
  temporaryUntil?: number
  observedAt?: number
  hub?: boolean
  project: string
  trusted?: boolean
  automatic?: boolean
  enabled: boolean
  canExecute: boolean
  desktop?: boolean
  activeThread: string
  inspect?: string
  available?: number
  waiting: number
  running: number
  queued: number
  paused: boolean
  rev: string
}
function preferredProject(projects: Summary[]) {
  return (
    projects.find((p) => p.waiting) ||
    projects.find((p) => p.enabled && !p.parked && p.desktop) ||
    projects.find((p) => p.available && p.enabled) ||
    projects.find((p) => p.enabled) ||
    projects.find((p) => p.trusted && p.running) ||
    projects.find((p) => p.trusted) ||
    projects.find((p) => p.available || p.running || p.queued || p.paused)
  )
}
type Route = {
  open?: (s: ControlSeed) => void
  projects: Summary[]
  hub: boolean
  inbox?: number
  local: boolean
  board: Board
}
export const CommandContext = createContext<Route | null>(null)
export function useCommands(project = '') {
  const route = useContext(CommandContext)
  const status = route?.projects.find((p) => p.project === project)
  return {
    open: route?.open,
    board: route?.board,
    status,
    canSend:
      !!route?.open &&
      !!project &&
      project !== 'unassigned' &&
      !status?.desktop &&
      !!(route.local || status?.canExecute),
  }
}
type Snapshot = { projects: Summary[]; hub?: boolean; inbox?: InboxCount; dialogue?: Dialogue | null }
const emptyProjects: Summary[] = []
export function useCommandSummary(allowed: boolean, auto: boolean) {
  const { api, view } = useFeed()
  const [snapshot, set] = useState<Snapshot>()
  const projects = snapshot?.projects ?? emptyProjects
  const [ready, setReady] = useState(false)
  const [hub, setHub] = useState(false)
  const counts = snapshot?.inbox
  const requests = counts ? counts.approve + counts.answer + counts.join : undefined
  const dialogue = useDialogue(snapshot?.dialogue)
  const inbox = dialogue ? (requests ?? 0) + 1 : requests
  const version = useRef(0)
  const pending = useRef(false)
  const scope = useRef<typeof api | undefined>(undefined)
  const refresh = useCallback(() => {
    if (!allowed || scope.current !== api) return
    const serial = ++version.current
    const started = performance.now()
    pending.current = true
    void api<Snapshot>('control/summary', {}, AbortSignal.timeout(10000))
      .then((r) => {
        if (version.current === serial) {
          setHub(r.hub === true || r.projects.some((p) => p.hub === true))
          const rows = r.projects.map((row) =>
            row.parked && row.temporaryUntil
              ? { ...row, observedAt: document.hidden ? undefined : started }
              : row,
          )
          set((prev) => ({
            ...r,
            projects: prev && JSON.stringify(prev.projects) === JSON.stringify(rows) ? prev.projects : rows,
          }))
        }
      })
      .catch(() => {
        if (version.current === serial) set(undefined)
      })
      .finally(() => {
        if (version.current === serial) {
          pending.current = false
          setReady(true)
        }
      })
  }, [allowed, api])
  useLayoutEffect(() => {
    const kept = projects.find((row) => row.enabled && row.parked)
    if (!kept?.temporaryUntil || kept.observedAt === undefined) return
    if (!projects.some((p) => p.enabled && !p.parked && p.trusted && p.desktop && p.activeThread)) return
    // The global count can't be split by lease. Retire the whole reading together.
    const age = performance.now() - kept.observedAt
    const remaining = Math.min(10000 - age, kept.temporaryUntil - Date.now())
    const expire = () => set((s) => (s === snapshot ? undefined : s))
    if (remaining <= 0) return expire()
    const timer = window.setTimeout(expire, remaining)
    return () => clearTimeout(timer)
  }, [projects, snapshot])
  useLayoutEffect(() => {
    scope.current = allowed ? api : undefined
    set(undefined)
    setHub(false)
    if (!allowed) setReady(false)
    return () => {
      scope.current = undefined
    }
  }, [api, allowed, view])
  useLayoutEffect(() => {
    if (!allowed) return
    let timer: number
    const cancel = () => {
      ++version.current
      pending.current = false
      clearTimeout(timer)
    }
    const poll = () => {
      clearTimeout(timer)
      if (!auto) return
      if (!pending.current && (!document.hidden || backgroundAlerts(view))) refresh()
      timer = window.setTimeout(poll, document.hidden ? 45000 : 5500)
    }
    // Keep the detected hub capability during rechecks so an open hub stays mounted.
    const suspend = () => {
      cancel()
      set(undefined)
    }
    const recheck = () => {
      // When the user enabled system alerts, keep their previous revisions for
      // the hidden comparison. Re-reading an existing approval isn't a new alert.
      if (document.hidden && auto && backgroundAlerts(view)) cancel()
      else suspend()
      if (!auto && !document.hidden) refresh()
      poll()
    }
    const cache = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      if (event.type === 'pagehide') suspend()
      else recheck()
    }
    if (!auto && !document.hidden) refresh()
    poll()
    window.addEventListener('online', recheck)
    window.addEventListener('offline', suspend)
    window.addEventListener('pagehide', cache)
    window.addEventListener('pageshow', cache)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      cancel()
      window.removeEventListener('online', recheck)
      window.removeEventListener('offline', suspend)
      window.removeEventListener('pagehide', cache)
      window.removeEventListener('pageshow', cache)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [refresh, allowed, auto, view])
  const first = preferredProject(projects)
  return {
    ready,
    projects,
    refresh,
    first,
    hub,
    dialogue,
    inbox,
    waiting: inbox ?? projects.reduce((n, p) => n + p.waiting, 0),
  }
}

export function CommandStrip() {
  const route = useContext(CommandContext)
  if (!route?.open || !route.board.projects.some((p) => p.id !== 'unassigned')) return null
  const { open, projects, board, local } = route
  const pair =
    route.hub &&
    homeControls(projects, board, (list) => open({ hubOnly: true, list, project: list?.project }))
  if (pair) return pair
  const active = preferredProject(projects)
  const pick =
    !local &&
    !active?.enabled &&
    projects.filter((p) => p.trusted).length > 1 &&
    projects.some((p) => p.automatic)
  const count = projects.reduce((n, p) => n + p.waiting, 0)
  const summary =
    active &&
    [
      active.waiting > 0 && active.waiting + ' 项待确认',
      active.parked ? '临时控制已保留' : active.desktop && '桌面接管',
      active.trusted &&
        !active.enabled &&
        (active.automatic ? '已开启自动接管' : local ? '已信任手机' : '可恢复桌面接管'),
      !active.waiting && !!active.available && active.available + ' 项可接入',
      active.running > 0 && active.running + ' 项执行中',
      active.queued > 0 && active.queued + ' 项排队',
      active.paused && '队列已暂停',
    ]
      .filter(Boolean)
      .join(' · ')
  const Icon = count ? ShieldCheck : active?.paused ? CirclePause : Radio
  const create = !active?.desktop && (local || active?.canExecute)
  const inspect = () =>
    open(
      pick
        ? { suggested: true }
        : { project: active?.project, task: active?.inspect, inspect: !!active?.inspect },
    )
  return (
    <section className={'command-strip' + (count ? ' awaiting' : '')} aria-label="电脑控制">
      <button className="command-state" onClick={inspect}>
        <i>
          <Icon size={17} />
        </i>
        <span>
          <strong>
            {pick
              ? '选择已信任项目'
              : active
                ? homeProjectLabels(board)(active.project, projectFor(board.projects, active.project).name)
                : local
                  ? '本机 Codex'
                  : '电脑已连接'}
          </strong>
          <small>
            {pick
              ? '选择一个项目后再接管'
              : summary ||
                (active?.enabled ? '手机控制已开启' : local ? '任务队列与手机授权' : '仅查看 · 设置远程控制')}
          </small>
        </span>
        <ChevronRight size={15} />
      </button>
      <button
        className={'command-launch ' + (count || create ? 'primary' : 'secondary')}
        onClick={() =>
          count || active?.desktop || pick
            ? inspect()
            : open({ project: active?.project, compose: !!create, mode: 'new' })
        }
      >
        {count ? (
          <ShieldCheck size={16} />
        ) : create ? (
          <CirclePlus size={16} />
        ) : (
          <SlidersHorizontal size={16} />
        )}
        {pick
          ? '选择项目'
          : count
            ? '待确认 ' + count
            : active?.desktop
              ? '查看接管'
              : create
                ? '新建任务'
                : active?.trusted && !active.enabled
                  ? active.automatic
                    ? '进入接管'
                    : '恢复接管'
                  : '控制设置'}
      </button>
    </section>
  )
}
// A link describes the turn the reader actually opened. Never resolve it to
// another turn from the same conversation, even when only the latter is live.
export function exactTurn(board: Board, target: TurnTarget) {
  const t = board.tasks.find((item) => item.id === target.id)
  return t &&
    !t.archived &&
    t.thread &&
    t.thread === target.thread &&
    t.project === target.project &&
    t.number === target.number &&
    t.started === target.started &&
    t.title === target.title &&
    t.state === target.state &&
    (t.state === 'running' || t.state === 'interrupted') &&
    !board.tasks.some((other) => other.thread === t.thread && other.id !== t.id && other.number >= t.number)
    ? t
    : undefined
}
export function ContinueTask({ task }: { task: Task }) {
  const route = useContext(CommandContext)
  const status = route?.projects.find((p) => p.project === task.project)
  const open = route?.open
  const turn =
    !route?.local &&
    route?.hub &&
    open &&
    (status?.trusted || status?.enabled) &&
    !task.archived &&
    task.project !== 'unassigned' &&
    exactTurn(route.board, task)
  if (!turn || !open) return <ContinueDialogue task={task} />
  const { project, id, thread, number, started, state, title } = turn
  const paused = state === 'interrupted'
  return (
    <>
      <button
        className="command-target"
        onClick={() =>
          open({
            project,
            hubOnly: true,
            target: { project, id, thread, number, started, state, title },
          })
        }
      >
        <MonitorSmartphone size={18} />
        <span>
          <strong>{paused ? '核对定位本轮' : '核对接管本轮'}</strong>
          <small>
            第 {number} 轮 · {paused ? '只定位，不恢复执行' : '先核对，确认后再接管'}
          </small>
        </span>
        <ChevronRight size={16} />
      </button>
      <ContinueDialogue task={task} />
    </>
  )
}
function ContinueDialogue({ task }: { task: Task }) {
  const { canSend, status, open, board } = useCommands(task.project)
  if (!open || !board || task.project === 'unassigned' || task.archived) return null
  const linked = status?.activeThread === task.thread
  const current = board.tasks.find((t) => t.thread === task.thread && t.state === 'running')
  if (!linked && current)
    return (
      <button
        className="secondary command-continue"
        onClick={() => open({ project: task.project, task: current.id, inspect: true })}
      >
        <Radio size={15} />
        {status?.inspect === current.id ? '接入本轮' : '电脑任务 · 查看控制方式'}
      </button>
    )
  if (!linked && !canSend) return null
  return (
    <button
      className="secondary command-continue"
      onClick={() =>
        open(
          linked
            ? { project: task.project }
            : { project: task.project, task: task.id, mode: 'resume', compose: true },
        )
      }
    >
      <ArrowUpRight size={15} />
      {linked ? '控制当前任务' : '继续原对话'}
    </button>
  )
}
export function useImageCommand(project: string) {
  const { canSend, board, open } = useCommands(project)
  if (!canSend || !board || !open) return
  return (image?: ArchiveItem, prompt = '', taskId = image?.task, box?: ControlSeed['box']) => {
    const task = board.tasks.find((t) => t.project === project && t.id === taskId)
    const resume =
      task && !task.archived && !board.tasks.some((t) => t.thread === task.thread && t.state === 'running')
    open({
      project,
      task: resume ? task.id : undefined,
      mode: resume ? 'resume' : 'new',
      image: image?.id,
      box: image ? box : undefined,
      prompt,
      compose: true,
    })
  }
}
export function ImageCommand({ image }: { image: ArchiveItem }) {
  const launch = useImageCommand(image.project)
  if (!launch) return null
  return (
    <button className="secondary command-image" onClick={() => launch(image)}>
      <ArrowUpRight size={16} />
      基于此版发起任务
    </button>
  )
}
