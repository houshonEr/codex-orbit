import { projectTitle } from './ProjectTitle'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { CornerUpLeft } from 'lucide-react'
import { CommandContext, exactTurn } from './CommandLinks'
import { useFeed } from './feed'
import { HttpError, type Board } from './model'
import type { Gate, Status, TurnTarget } from './controlState'
import type { Hub } from './ControlHub'
import './ReturnControl.css'

// A back link belongs to one journey, never to the first project in a summary.
// Keep no tickets, window tokens or action parameters.
export type ReturnTarget = TurnTarget & {
  channel: string
  until: number
  rule: string
  trustedUntil: number
  temporaryProject: string
  temporaryUntil: number
}

export function rememberControl(status: Status, board: Board, now: number): ReturnTarget | undefined {
  const { project, channel, until, trust, temporaryProject, temporaryUntil, desktop } = status
  if (
    status.local !== false ||
    !status.enabled ||
    !status.resumed ||
    status.parked ||
    !channel ||
    !trust?.id ||
    trust.project !== project ||
    !(trust.until > now && until > now) ||
    !temporaryProject ||
    temporaryProject === project ||
    !temporaryUntil ||
    temporaryUntil <= now ||
    !desktop?.task ||
    !['checking', 'ready', 'blocked', 'sending', 'paused'].includes(desktop.state)
  )
    return
  const task = board.tasks.find((t) => t.project === project && t.id === desktop.task)
  if (!task || !exactTurn(board, task)) return
  const { id, thread, number, started, state, title } = task
  return {
    project,
    channel,
    until,
    rule: trust.id,
    trustedUntil: trust.until,
    temporaryProject,
    temporaryUntil,
    id,
    thread,
    number,
    started,
    state,
    title,
  }
}

function matches(hub: Hub, status: Status, target: ReturnTarget, elapsed: number) {
  if (!hub.serverTime || !status.serverTime) return false
  const now = Math.max(hub.serverTime, status.serverTime) + elapsed
  const active = hub.projects.find((p) => p.project === target.project)
  const parked = hub.projects.find((p) => p.project === target.temporaryProject)
  return (
    hub.local === false &&
    hub.activeProject === target.project &&
    hub.activeTask === target.id &&
    active?.mode === 'active' &&
    active.until === target.until &&
    active.until > now &&
    active.tasks.some((t) => t.current && t.task === target.id && t.state === target.state) &&
    hub.temporaryProject === target.temporaryProject &&
    hub.temporaryUntil === target.temporaryUntil &&
    parked?.mode === 'temporary' &&
    parked.until === target.temporaryUntil &&
    parked.until > now &&
    status.local === false &&
    status.enabled &&
    status.resumed &&
    !status.parked &&
    status.project === target.project &&
    status.channel === target.channel &&
    status.until === target.until &&
    status.trust?.id === target.rule &&
    status.trust.project === target.project &&
    status.trust.until === target.trustedUntil &&
    status.trust.until > now &&
    status.temporaryProject === target.temporaryProject &&
    status.temporaryUntil === target.temporaryUntil &&
    status.desktop?.task === target.id &&
    ['checking', 'ready', 'blocked', 'sending', 'paused'].includes(status.desktop.state)
  )
}

const foreground = () =>
  !document.hidden && document.visibilityState === 'visible' && navigator.onLine !== false
export function ReturnControl({
  gate,
  target,
  open,
}: {
  gate: Gate
  target: ReturnTarget
  open: (result: Status) => void
}) {
  const { api } = useFeed()
  const route = useContext(CommandContext)
  const { status, time } = gate
  const [after, reset] = useState(0)
  const [phase, change] = useState<'idle' | 'checking' | 'changed' | 'offline'>('idle')
  const request = useRef<AbortController | null>(null)
  const project = route?.board.projects.find((p) => p.id === target.project && !p.profile?.archived)
  const summary = route?.projects.filter((p) => p.enabled && !p.parked)
  const parked = route?.projects.find((p) => p.project === target.temporaryProject && p.enabled && p.parked)
  const observed = parked?.observedAt
  const eligible = !!(
    route?.hub &&
    !route.local &&
    project &&
    exactTurn(route.board, target) &&
    gate.enabled &&
    !gate.offline &&
    status.local === false &&
    status.channel &&
    status.parked &&
    !status.resumed &&
    status.project === target.temporaryProject &&
    status.temporaryProject === status.project &&
    status.until === target.temporaryUntil &&
    status.temporaryUntil === target.temporaryUntil &&
    Math.min(target.until, target.trustedUntil) > time &&
    parked?.temporaryUntil === target.temporaryUntil &&
    observed !== undefined &&
    observed >= after &&
    performance.now() - observed < 10000 &&
    summary?.length === 1 &&
    summary[0].project === target.project &&
    summary[0].trusted &&
    summary[0].desktop &&
    summary[0].activeThread === target.thread &&
    foreground()
  )
  const blocked = gate.busy || !!gate.delivery
  useLayoutEffect(() => {
    function invalidate() {
      request.current?.abort()
      reset(performance.now())
    }
    document.addEventListener('visibilitychange', invalidate)
    window.addEventListener('pagehide', invalidate)
    window.addEventListener('offline', invalidate)
    return () => {
      request.current?.abort()
      document.removeEventListener('visibilitychange', invalidate)
      window.removeEventListener('pagehide', invalidate)
      window.removeEventListener('offline', invalidate)
    }
  }, [])
  useLayoutEffect(() => {
    if (!eligible || blocked) request.current?.abort()
  }, [eligible, blocked])

  async function back() {
    if (
      request.current ||
      blocked ||
      !eligible ||
      !foreground() ||
      observed === undefined ||
      performance.now() - observed >= 10000 ||
      document.querySelector('dialog[open]')
    )
      return
    const controller = new AbortController()
    request.current = controller
    const start = performance.now()
    const timer = window.setTimeout(() => controller.abort('timeout'), 8000)
    change('checking')
    try {
      // Both requests are reads. Verify the actual desktop binding and the
      // same mobile lease, then enter the existing manual-only page.
      const [hub, result] = await Promise.all([
        api<Hub>('control/hub', {}, controller.signal),
        api<Status>('control/status', { project: target.project }, controller.signal),
      ])
      if (controller.signal.aborted || !foreground() || document.querySelector('dialog[open]'))
        return change('idle')
      if (!matches(hub, result, target, performance.now() - start)) return change('changed')
      open(result)
    } catch (error) {
      if (!controller.signal.aborted)
        change(error instanceof HttpError && [401, 403, 409].includes(error.status) ? 'changed' : 'offline')
    } finally {
      clearTimeout(timer)
      request.current = null
      if (controller.signal.aborted) change(controller.signal.reason === 'timeout' ? 'offline' : 'idle')
    }
  }
  if (!eligible || !project) return null
  return (
    <div className="kp-return" data-warning={phase === 'changed' || phase === 'offline'}>
      {phase !== 'changed' && (
        <button type="button" onClick={back} disabled={blocked || phase === 'checking'}>
          <CornerUpLeft size={16} aria-hidden="true" />
          <span>
            返回接管页 · <bdi>{projectTitle(project)}</bdi>
          </span>
        </button>
      )}
      <span role="status">
        {phase === 'checking'
          ? '正在核对原接管…'
          : phase === 'changed'
            ? '接管状态有变化，请到任务台核对。'
            : phase === 'offline'
              ? '暂时无法核对，请稍后重试。'
              : '只返回页面，不切换桌面或续期。'}
      </span>
    </div>
  )
}
