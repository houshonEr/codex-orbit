import { useCallback, useEffect, useRef, useState } from 'react'
import { HttpError, type Task } from './model'
import { useFeed } from './feed'

export type Mode = 'new' | 'resume' | 'fork'
export type ControlSeed = {
  project?: string
  task?: string
  mode?: Mode
  image?: string
  box?: { x: number; y: number; w: number; h: number }
  prompt?: string
  compose?: boolean
  inspect?: boolean
}
export type Right = 'execute' | 'interrupt' | 'approve'
export const rights: Record<Right, string> = {
  execute: '执行任务',
  interrupt: '中断与排队',
  approve: '操作审批',
}
export const desktopRights: Record<Right, string> = {
  execute: '选取 · 追加 · 恢复',
  interrupt: '暂停本轮',
  approve: '单次审批',
}
export const modes: Record<Mode, string> = { new: '新对话', resume: '继续对话', fork: '创建分支' }
export const states = {
  queued: '等待执行',
  starting: '启动中',
  running: '执行中',
  waiting: '等待确认',
  stopping: '正在中断',
  interrupted: '已中断',
  paused: '已暂停',
  done: '已完成',
  failed: '执行失败',
  cancelled: '已取消',
}
export const questionTypes = {
  command: '执行命令',
  file: '修改文件',
  network: '网络访问',
  permissions: '临时权限',
  input: '回答问题',
}

export type Question = {
  id: string
  kind: keyof typeof questionTypes
  title: string
  detail: string
  options: string[]
}
export type Job = {
  id: string
  thread: string
  task: string
  mode: Mode | 'attach'
  point?: string
  shared?: boolean
  background?: boolean
  handoff?: boolean
  recovered?: boolean
  recoverable?: boolean
  title: string
  prompt: string
  caption: string
  write: boolean
  created: number
  updated: number
  mobile: boolean
  state: keyof typeof states
  text: string
  question: Question | null
}
export type NativeMessage = {
  id: string
  task: string
  text: string
  checkable?: boolean
  created: number
  state: 'sending' | 'queued' | 'gone' | 'checking' | 'removing' | 'uncertain' | 'failed'
  mobile: boolean
}
export type LiveStatus = {
  host: 'off' | 'starting' | 'online' | 'offline' | 'other'
  supported: boolean
  tasks: Record<string, 'running' | 'input' | 'approval'>
  note: string
  nativeAllowed: boolean
  messages: NativeMessage[]
}
export type DesktopStatus = {
  supported: boolean
  selectable: boolean
  lockAccess?: boolean
  lockReady?: boolean
  mobile: boolean
  state: 'off' | 'checking' | 'ready' | 'blocked' | 'sending' | 'paused' | 'ended'
  task: string
  token: string
  note: string
  condition?: string
  background?: 'checking' | 'available' | 'offline' | 'external' | 'restricted' | 'idle'
  backgroundNote?: string
  capabilities: (
    | 'steer'
    | 'suspend'
    | 'recover'
    | 'approve'
    | 'locate'
    | 'restore'
    | 'reveal'
    | 'probe'
    | 'join'
    | 'handoff'
    | 'message'
  )[]
  approval?: { id: string; detail: string } | null
  receipt?: {
    state: 'pending' | 'confirmed' | 'uncertain' | 'failed'
    text: string
    created: number
  }
}
export type Status = {
  trust: { id: string; project: string; device: string; rights: Right[]; until: number } | null
  resumed: boolean
  desktop?: DesktopStatus
  live?: LiveStatus
  project: string
  local: boolean
  enabled: boolean
  devices: { id: string; name: string; os: string }[]
  device: string
  other: string
  until: number
  serverTime: number
  channel: string
  rights: Right[]
  paused: boolean
  jobs: Job[]
  log: { created: number; label: string; mobile: boolean }[]
  rev: string
}
export type Preview = { ticket: string; id: string; prompt: string; caption: string; until: number }

export function latestThreads(tasks: Task[], project: string) {
  const threads = new Map<string, Task>()
  for (const t of tasks) {
    if (t.project !== project || !t.thread) continue
    const last = threads.get(t.thread)
    if (!last || last.number < t.number || (last.number === t.number && last.updated < t.updated))
      threads.set(t.thread, t)
  }
  return Array.from(threads.values()).sort((a, b) => b.updated - a.updated)
}
export function active(job: Job) {
  return ['starting', 'running', 'waiting', 'stopping'].includes(job.state)
}
function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  )
}

// Hold only a delivery reference in this tab. A connection loss must never
// replay a job, an approval or a queue change, even if no response arrived.
let awaiting: { scope: string; channel: string; id: string; expires: number } | undefined
window.addEventListener('pagehide', () => {
  awaiting = undefined
})
export function useControl(
  project: string,
  local: boolean,
  onChange: () => void,
  refresh: () => Promise<void>,
) {
  const { api, view } = useFeed()
  const scope = view + ':' + project
  const [status, accept] = useState<Status>()
  const [busy, lock] = useState(false)
  const [notice, tell] = useState('')
  const [error, fail] = useState('')
  const [offline, disconnect] = useState('')
  const [time, tick] = useState(Date.now)
  const previous = useRef<Status | undefined>(undefined)
  const clock = useRef(0)
  const reads = useRef(false)
  const writes = useRef(false)
  const version = useRef(0)
  const callbacks = useRef({ onChange, refresh })
  useEffect(() => {
    callbacks.current = { onChange, refresh }
  }, [onChange, refresh])

  const acceptStatus = useCallback(
    (data: Status) => {
      if (data.project !== project || data.local !== local) throw new Error('任务范围已变化')
      clock.current = data.serverTime - Date.now()
      tick(data.serverTime)
      const last = previous.current
      if (
        data.enabled !== last?.enabled ||
        data.resumed !== last?.resumed ||
        data.channel !== last?.channel ||
        data.trust?.id !== last?.trust?.id
      ) {
        tell('')
        // A failed write clears the old status before re-reading. Keep its
        // delivery warning visible until the user checks the new state.
        if (last) fail('')
      }
      previous.current = data
      accept(data)
      disconnect('')
      if (awaiting?.scope === scope) {
        if (data.channel !== awaiting.channel || awaiting.expires < Date.now()) awaiting = undefined
        else if (data.jobs.some((j) => j.id === awaiting?.id)) {
          fail('')
          tell('已核实电脑收到了任务 · ' + awaiting.id.slice(-8).toUpperCase())
          awaiting = undefined
        } else {
          fail('尚未查到任务回执，请检查队列与历史记录，避免重复提交。')
        }
      }
      if (last && data.rev !== last.rev) {
        callbacks.current.onChange()
        const old = last.jobs.find(active)
        const current = data.jobs.find(active)
        if (
          old?.id !== current?.id ||
          current?.thread !== old?.thread ||
          last.desktop?.task !== data.desktop?.task ||
          (last.desktop?.state !== data.desktop?.state &&
            ['paused', 'ended'].includes(data.desktop?.state || ''))
        )
          void callbacks.current.refresh()
      }
    },
    [project, local, scope],
  )
  const read = useCallback(async () => {
    if (reads.current || writes.current || document.hidden) return
    reads.current = true
    const seq = version.current
    try {
      const known = previous.current?.rev
      const result = await api<Status | { same: true; serverTime: number }>(
        'control/status',
        { project, ...(known ? { known } : {}) },
        AbortSignal.timeout(12000),
      )
      if (seq !== version.current) return
      if ('same' in result) {
        clock.current = result.serverTime - Date.now()
        tick(result.serverTime)
      } else acceptStatus(result)
    } catch (e) {
      if (seq === version.current) {
        previous.current = undefined
        accept(undefined)
        disconnect(e instanceof HttpError ? e.message : '电脑暂时离线，自动重连中。')
      }
    } finally {
      reads.current = false
    }
  }, [api, project, acceptStatus])
  useEffect(() => {
    void read()
    const timer = window.setInterval(() => tick(Date.now() + clock.current), 1000)
    document.addEventListener('visibilitychange', read)
    window.addEventListener('online', read)
    return () => {
      version.current++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
      window.removeEventListener('online', read)
    }
  }, [read])
  const running =
    status?.jobs.some(active) ||
    (status?.desktop && !['off', 'ended'].includes(status.desktop.state)) ||
    status?.live?.host === 'online' ||
    status?.live?.host === 'starting' ||
    status?.live?.messages?.some((m) => ['checking', 'removing', 'sending'].includes(m.state))
  useEffect(() => {
    const timer = window.setInterval(read, running || offline ? 1800 : 4000)
    return () => clearInterval(timer)
  }, [running, offline, read])

  const enabled = !!status?.enabled && time < status.until
  const can = (right: Right) => !!status && (local || (enabled && status.rights.includes(right)))

  async function request(op: string, fields: object, hint: string, receipt?: string) {
    if (writes.current || !status) return
    const resume = op === 'trust/resume'
    if (resume) {
      if (
        local ||
        status.enabled ||
        status.other ||
        status.trust?.project !== project ||
        status.trust.until <= time
      )
        return
    } else if (!local && !enabled) return
    if (
      !local &&
      status.resumed &&
      ![
        'trust/end',
        'desktop/connect',
        'desktop/disconnect',
        'desktop/reveal',
        'desktop/restore',
        'desktop/locate',
        'desktop/steer',
        'desktop/suspend',
        'desktop/recover',
        'desktop/decide',
      ].includes(op)
    )
      return
    writes.current = true
    const seq = ++version.current
    lock(true)
    fail('')
    tell('')
    if (receipt) awaiting = { scope, channel: status.channel, id: receipt, expires: Date.now() + 600000 }
    try {
      const admin = op === 'enable' || op === 'disable'
      const data = await api<Status | Preview>(
        'control/' + op,
        {
          project,
          ...(!admin && !resume && { channel: status.channel }),
          ...(!admin && op !== 'preview' && op !== 'send' && { nonce: nonce() }),
          ...fields,
        },
        AbortSignal.timeout(25000),
      )
      if (seq !== version.current) return
      if ('ticket' in data) return data
      if (receipt) awaiting = undefined
      acceptStatus(data)
      tell(hint)
      return data
    } catch (e) {
      if (seq !== version.current) return
      if (e instanceof HttpError && e.status < 500 && ![401, 403, 409].includes(e.status)) {
        if (receipt) awaiting = undefined
        fail(e.message)
      } else {
        previous.current = undefined
        accept(undefined)
        disconnect(e instanceof HttpError ? e.message : '连接中断，正在检查电脑上的最新记录。')
        fail('未收到回执，请核对最新记录。系统不会自动重发。')
        window.setTimeout(() => {
          if (seq === version.current) void read()
        }, 150)
      }
    } finally {
      writes.current = false
      lock(false)
    }
  }
  return {
    status,
    desktop: status?.desktop?.state !== 'off' ? status?.desktop : undefined,
    enabled,
    busy,
    notice,
    error,
    offline,
    time,
    read,
    can,
    clear: () => {
      fail('')
      tell('')
    },
    preview: async (fields: object) => {
      const data = await request('preview', fields, '')
      return data && 'ticket' in data ? data : undefined
    },
    act: async (op: string, fields: object, hint: string, receipt?: string) =>
      !!(await request(op, fields, hint, receipt)),
  }
}
export type Gate = ReturnType<typeof useControl> & { status: Status }
