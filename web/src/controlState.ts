import { useCallback, useEffect, useRef, useState } from 'react'
import { HttpError, type Task } from './model'
import { useFeed } from './feed'

export type Mode = 'new' | 'resume' | 'fork'
export type TurnTarget = Pick<Task, 'project' | 'id' | 'thread' | 'number' | 'started' | 'state' | 'title'>
export type HomeList = {
  kind: 'work' | 'inbox'
  project: string
  temporaryUntil?: number
  thread?: string
}
export type ControlSeed = {
  hubOnly?: boolean
  list?: HomeList
  target?: TurnTarget
  suggested?: boolean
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
export type AutoAccess = {
  enabled: boolean
  paused: boolean
  state:
    | 'off'
    | 'paused'
    | 'choose'
    | 'idle'
    | 'stale'
    | 'busy'
    | 'resume'
    | 'connect'
    | 'watch'
    | 'reveal'
    | 'checking'
    | 'ready'
    | 'manual'
  ticket: string
  task: string
}
export type TaskPick = {
  ticket: string
  tasks: string[]
  fromProject: string
  fromTask: string
  phase: '' | 'checking' | 'reveal' | 'locate' | 'ready' | 'manual'
  target: string
}
export function picking(pick?: TaskPick | null) {
  return !!pick && ['checking', 'reveal', 'locate'].includes(pick.phase)
}
export type InboxItem = {
  id: string
  project: string
  task: string
  source: 'desktop' | 'control' | 'terminal' | 'background'
  kind: 'approval' | 'input'
  action: 'approve' | 'answer' | 'join'
  created: number
}
export type InboxCount = Record<InboxItem['action'], number>
export function matchesInbox(item: InboxItem, status: Status) {
  return (
    status.project === item.project &&
    status.inbox?.some(
      (i) =>
        i.id === item.id &&
        i.project === item.project &&
        i.task === item.task &&
        i.source === item.source &&
        i.action === item.action &&
        i.kind === item.kind,
    )
  )
}
export const receiptActions = {
  send: '提交任务',
  attach: '接入共享终端',
  recover: '恢复任务',
  steer: '追加指令',
  interrupt: '中断轮次',
  suspend: '暂停任务',
  respond: '处理审批或答复',
  'desktop/steer': '桌面追加指令',
  'desktop/suspend': '暂停桌面任务',
  'desktop/recover': '恢复桌面任务',
  'desktop/decide': '桌面审批',
  'desktop/join': '接入后台',
  'desktop/branch': '创建后台分支',
  'desktop/handoff': '转到后台',
  'desktop/reveal': '唤起并核对',
  'desktop/locate': '定位原对话',
  'desktop/restore': '还原窗口',
}
export type Receipt = {
  id: string
  op: keyof typeof receiptActions
  task: string
  state: 'received' | 'pending' | 'confirmed' | 'uncertain' | 'failed'
  created: number
  updated: number
}

export const receiptLabels: Record<Receipt['state'], string> = {
  received: '已收到',
  pending: '核对中',
  confirmed: '已核实',
  uncertain: '未核实',
  failed: '未送达',
}

export function validReceipt(r: Receipt) {
  const timestamp = (value: number) =>
    Number.isSafeInteger(value) && value > 0 && Number.isFinite(new Date(value).getTime())
  return (
    typeof r?.id === 'string' &&
    /^[0-9a-f]{32}$/.test(r.id) &&
    typeof r.op === 'string' &&
    Object.hasOwn(receiptActions, r.op) &&
    typeof r.state === 'string' &&
    Object.hasOwn(receiptLabels, r.state) &&
    typeof r.task === 'string' &&
    timestamp(r.created) &&
    timestamp(r.updated)
  )
}

// The server assigns each operation a unique reference in this channel.
// Never pick a winner by row order, display suffix, state or operation.
function matchReceipt(entries: Receipt[] | undefined, id: string, op: string, task?: string) {
  if (!entries || !id) return
  const matches = entries.filter((entry) => entry?.id === id)
  if (matches.length !== 1) return
  const row = matches[0]
  if (!validReceipt(row) || row.op !== op || (task && row.task && task !== row.task)) return
  return row
}

export type AlongsideOffer = {
  project: string
  device: string
  until: number
  ticket: string
  expires: number
}

export function currentOffer(status: Status, now: number) {
  const proof = status.alongside
  if (
    !status.local ||
    !proof ||
    status.enabled ||
    status.temporaryProject ||
    status.trust ||
    !proof.ticket ||
    !proof.project ||
    status.project === proof.project ||
    status.other !== proof.project ||
    !(proof.until > now && proof.expires > now) ||
    !status.devices.some((d) => d.id === proof.device)
  )
    return
  return proof
}

export type Status = {
  draftScope?: string
  alongside?: AlongsideOffer | null
  parked?: boolean
  temporaryProject?: string
  temporaryUntil?: number
  receipts?: Receipt[]
  inbox?: InboxItem[]
  pick?: TaskPick | null
  auto?: AutoAccess | null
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
type LostReceipt = Pick<Receipt, 'op' | 'id'> & { channel: string; expires: number; item?: string }
// Keep only opaque correlation references in tab memory, never operation payloads.
const lost = new Map<string, LostReceipt>()
window.addEventListener('pagehide', () => {
  awaiting = undefined
  lost.clear()
})
export function useControl(
  project: string,
  local: boolean,
  onChange: () => void,
  refresh: () => Promise<void>,
  selected: boolean,
  received?: Status,
  item?: InboxItem,
) {
  const { api, view } = useFeed()
  const scope = JSON.stringify([view, local, project])
  const [reference, remember] = useState(() => lost.get(scope))
  const [decision, recordDecision] = useState<{ channel: string; op: string; track: string }>()
  const [ledger, inspectReceipts] = useState<string>()
  const [checkedAt, checked] = useState(0)
  const [checking, checkingNow] = useState(false)
  const [status, accept] = useState<Status | undefined>(received)
  const [busy, lock] = useState(false)
  const [notice, tell] = useState('')
  const [error, fail] = useState('')
  const [offline, disconnect] = useState('')
  const [autoFailure, hold] = useState('')
  const sent = useRef(new Set<string>())
  const foreground = useRef(0)
  const fresh = useRef(false)
  const conflict = useRef<AutoAccess | null>(null)
  const [time, tick] = useState(() => received?.serverTime ?? Date.now())
  const previous = useRef<Status | undefined>(received)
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
      if (!data.auto?.enabled || data.auto.paused) hold('')
      const pending = conflict.current
      if (pending) {
        conflict.current = null
        // A different tab may have completed this exact step. Only continue
        // with evidence of progress, never replay a conflicting ticket.
        const advanced =
          pending.state === 'resume'
            ? data.enabled
            : data.desktop?.task === pending.task &&
              (pending.state === 'connect' || data.auto?.state === 'ready' || data.auto?.state === 'checking')
        if (!advanced && data.auto?.enabled && !data.auto.paused)
          hold('接管状态已变化，已停止自动操作。请核对电脑状态后手动接管。')
      }
      clock.current = data.serverTime - Date.now()
      tick(data.serverTime)
      const last = previous.current
      if (
        data.enabled !== last?.enabled ||
        data.parked !== last?.parked ||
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
      const ref = lost.get(scope)
      if (
        ref &&
        (ref.expires <= Date.now() ||
          ref.channel !== data.channel ||
          (!local && (!data.enabled || data.until <= data.serverTime)) ||
          !Array.isArray(data.receipts))
      ) {
        lost.delete(scope)
        remember(undefined)
      }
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
    const visit = foreground.current
    try {
      const known = fresh.current && !conflict.current && previous.current?.rev
      const result = await api<Status | { same: true; serverTime: number }>(
        'control/status',
        { project, ...(known ? { known } : {}) },
        AbortSignal.timeout(12000),
      )
      if (seq !== version.current || visit !== foreground.current || document.hidden) return
      fresh.current = true
      if ('same' in result) {
        clock.current = result.serverTime - Date.now()
        tick(result.serverTime)
      } else acceptStatus(result)
      checked(result.serverTime)
    } catch (e) {
      if (seq === version.current) {
        if (e instanceof HttpError && [401, 403].includes(e.status)) {
          lost.delete(scope)
          remember(undefined)
        }
        previous.current = undefined
        accept(undefined)
        disconnect(e instanceof HttpError ? e.message : '电脑暂时离线，自动重连中。')
      }
    } finally {
      reads.current = false
      if (visit === foreground.current) checkingNow(false)
      if (seq === version.current && visit !== foreground.current && !document.hidden) void read()
    }
  }, [api, project, acceptStatus, scope])
  useEffect(() => {
    void read()
    const timer = window.setInterval(() => tick(Date.now() + clock.current), 1000)
    function revisit() {
      foreground.current++
      fresh.current = false
      void read()
    }
    document.addEventListener('visibilitychange', revisit)
    window.addEventListener('online', revisit)
    window.addEventListener('pageshow', revisit)
    return () => {
      version.current++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', revisit)
      window.removeEventListener('online', revisit)
      window.removeEventListener('pageshow', revisit)
    }
  }, [read])
  const running =
    picking(status?.pick) ||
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
  const permittedReceipts = !!status && Array.isArray(status.receipts) && (local || enabled)
  const receipts = permittedReceipts ? status?.receipts : undefined
  const resolved = reference && matchReceipt(receipts, reference.id, reference.op, item?.task)
  // Only continue from this view's acknowledged decision. A different channel,
  // an ambiguous POST, pending observation or attachment cannot advance it.
  const observation = decision && matchReceipt(receipts, decision.track, decision.op, item?.task)
  const reviewed = !!(
    decision &&
    item &&
    status &&
    status.channel === decision.channel &&
    can(item.action === 'approve' ? 'approve' : 'execute') &&
    status.inbox &&
    !matchesInbox(item, status) &&
    (decision.track
      ? observation?.state === 'received' || observation?.state === 'confirmed'
      : !status.receipts)
  )
  const delivery =
    reference &&
    lost.get(scope) === reference &&
    reference.expires > Date.now() &&
    (!status || (permittedReceipts && status.channel === reference.channel)) &&
    (!item || reference.item === item.id)
      ? {
          ...reference,
          receipt: resolved,
          state: !status ? ('offline' as const) : (resolved?.state ?? ('unknown' as const)),
        }
      : undefined
  const recheck = () => {
    if (writes.current || document.hidden) return
    checkingNow(true)
    fresh.current = false
    if (reads.current) foreground.current++
    else void read()
  }
  const receiptsPage = (open: boolean) => {
    inspectReceipts(open ? (status?.channel ?? delivery?.channel) : undefined)
    window.scrollTo(0, 0)
    if (open) recheck()
  }

  // Only this mounted project page can return. A ticket never carries user
  // input, desktop tokens or a command; the host rechecks the exact step.
  useEffect(() => {
    const rule = status?.trust
    const auto = status?.auto
    if (
      local ||
      !selected ||
      ledger !== undefined ||
      delivery ||
      !status ||
      status !== previous.current ||
      status.parked ||
      (!!status.temporaryProject && !status.enabled) ||
      status.pick?.phase ||
      (status.pick?.fromProject && status.pick.fromProject !== project) ||
      status.other ||
      !rule ||
      rule.project !== project ||
      rule.until <= time ||
      !auto?.enabled ||
      auto.paused ||
      !auto.ticket ||
      !['resume', 'connect', 'reveal'].includes(auto.state) ||
      (auto.state === 'resume' ? status.enabled : !enabled) ||
      busy ||
      !fresh.current ||
      reads.current ||
      writes.current ||
      autoFailure ||
      error ||
      document.hidden ||
      document.visibilityState !== 'visible' ||
      document.querySelector('dialog[open],.pk-switch:focus-within') ||
      sent.current.has(auto.ticket)
    )
      return
    if (
      auto.state === 'reveal' &&
      (status.desktop?.condition !== 'locked' ||
        !status.desktop.lockAccess ||
        status.desktop.task !== auto.task ||
        !status.desktop.capabilities.includes('reveal'))
    )
      return
    sent.current.add(auto.ticket)
    const seq = ++version.current
    writes.current = true
    lock(true)
    void (async () => {
      let reread = false
      try {
        const data = await api<Status>(
          'control/trust/return',
          { project, id: rule.id, ticket: auto.ticket },
          AbortSignal.timeout(25000),
        )
        if (seq !== version.current) return
        acceptStatus(data)
        if (data.auto?.ticket === auto.ticket) hold('请手动核对当前状态，未重复提交自动操作。')
      } catch (e) {
        if (seq !== version.current) return
        if (e instanceof HttpError && e.status === 409) conflict.current = auto
        else
          hold(
            auto.state === 'reveal'
              ? '窗口唤起结果未确认，请核对原窗口，系统不会重复唤起。'
              : '自动接管未确认，已停止自动操作。请核对当前状态后手动接管。',
          )
        reread = true
      } finally {
        writes.current = false
        if (seq === version.current) {
          lock(false)
          if (reread || !fresh.current) void read()
        }
      }
    })()
  }, [
    api,
    selected,
    busy,
    local,
    status,
    time,
    enabled,
    autoFailure,
    error,
    project,
    acceptStatus,
    read,
    ledger,
    delivery,
  ])

  async function request(op: string, fields: object, hint: string, receipt?: string) {
    if (writes.current || !status || ledger !== undefined) return
    // A retained temporary grant may run ordinary jobs, but moving desktop
    // control across its boundary requires a fresh hub selection.
    const last = previous.current
    if (
      ((status.parked || last?.parked) && (op === 'desktop/connect' || op === 'trust/pick')) ||
      (op === 'trust/resume' && (status.temporaryProject || last?.temporaryProject)) ||
      (op === 'trust/pick' &&
        status.temporaryProject &&
        status.pick?.fromProject === status.temporaryProject &&
        status.temporaryProject !== project)
    ) {
      fail('请回全项目任务台选择要接管的任务。临时授权不变。')
      return
    }
    if (
      item &&
      (!fresh.current ||
        document.hidden ||
        document.visibilityState !== 'visible' ||
        previous.current !== status ||
        !matchesInbox(item, status) ||
        !['desktop/decide', 'respond', 'attach', 'desktop/join'].includes(op))
    ) {
      fail('待办或连接状态已变化，请重新核对。未提交操作。')
      void read()
      return
    }
    const alongside = op === 'enable/alongside'
    if (alongside) {
      const { ticket, focus, device, focusUntil, until, confirm } = fields as {
        ticket: string
        focus: string
        device: string
        focusUntil: number
        until: number
        confirm: boolean
      }
      const current = last && currentOffer(last, time)
      if (
        !local ||
        !fresh.current ||
        document.hidden ||
        document.visibilityState !== 'visible' ||
        !current ||
        !ticket ||
        status.alongside?.ticket !== ticket ||
        current.ticket !== ticket ||
        current.project !== focus ||
        current.until !== focusUntil ||
        current.device !== device ||
        !Number.isSafeInteger(until) ||
        until <= time ||
        confirm !== true
      ) {
        fail('原桌面授权或连接已变化。请关闭此页，重新核对。')
        void read()
        return
      }
    }
    const resume = op === 'trust/resume'
    const pickingTask = op === 'trust/pick'
    if (pickingTask) {
      const { task, ticket, confirm } = fields as { task?: string; ticket?: string; confirm?: boolean }
      // A poll can replace the status object between painting the button and
      // its click. Check the offer and its source rather than object identity.
      const latest = previous.current?.pick
      if (
        local ||
        document.hidden ||
        document.visibilityState !== 'visible' ||
        !fresh.current ||
        !task ||
        !ticket ||
        confirm !== true ||
        status.pick?.ticket !== ticket ||
        latest?.ticket !== ticket ||
        latest.fromProject !== status.pick.fromProject ||
        latest.fromTask !== status.pick.fromTask ||
        last?.temporaryProject !== status.temporaryProject ||
        last?.temporaryUntil !== status.temporaryUntil ||
        !latest.tasks.includes(task) ||
        picking(latest)
      ) {
        fail('接管目标或授权已变化，请重新选择任务。')
        return
      }
      fields = { task, ticket, confirm: true }
    } else if (resume) {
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
        'trust/pick',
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
    const track = Array.isArray(status.receipts) && Object.hasOwn(receiptActions, op) ? nonce() : ''
    if (receipt && !track)
      awaiting = { scope, channel: status.channel, id: receipt, expires: Date.now() + 600000 }
    try {
      const admin = op === 'enable' || op === 'disable' || alongside
      const data = await api<Status | Preview>(
        'control/' + op,
        {
          project,
          ...(!admin && !resume && !pickingTask && { channel: status.channel }),
          ...(!admin && !pickingTask && op !== 'preview' && op !== 'send' && { nonce: nonce() }),
          ...fields,
          ...(track && { track }),
        },
        AbortSignal.timeout(25000),
      )
      if (seq !== version.current) return
      if (alongside) {
        const target = fields as { device: string; until: number; rights: Right[] }
        if (
          'ticket' in data ||
          !data.local ||
          !data.parked ||
          !data.enabled ||
          data.project !== project ||
          data.device !== target.device ||
          data.until !== target.until ||
          data.rights.length !== target.rights.length ||
          !data.rights.every((r) => target.rights.includes(r))
        )
          throw new Error()
      }
      if ('ticket' in data) return data
      if (receipt) awaiting = undefined
      acceptStatus(data)
      if (item && (op === 'respond' || op === 'desktop/decide') && data.channel === status.channel)
        recordDecision({ op, channel: status.channel, track })
      if (
        [
          'trust/pick',
          'trust/resume',
          'desktop/connect',
          'desktop/reveal',
          'trust/end',
          'desktop/disconnect',
        ].includes(op)
      )
        hold('')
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
        if (track) {
          const ref: LostReceipt = {
            id: track,
            op: op as Receipt['op'],
            channel: status.channel,
            item: item?.id,
            expires: Date.now() + Math.min(1800000, local ? Infinity : status.until - time),
          }
          lost.set(scope, ref)
          remember(ref)
        } else
          fail(
            pickingTask
              ? e instanceof HttpError && e.status === 409
                ? '接管目标或授权已变化，请重新选择任务。'
                : '未收到接管回执，请核对当前任务。系统不会自动重发。'
              : '未收到回执，请核对最新记录。系统不会自动重发。',
          )
        window.setTimeout(() => {
          if (seq === version.current) void read()
        }, 150)
      }
    } finally {
      writes.current = false
      lock(false)
      if (seq === version.current && !fresh.current) void read()
    }
  }
  return {
    status,
    receipts,
    ledger,
    checkedAt,
    reviewed,
    checking,
    receiptsPage,
    recheck,
    delivery,
    dismissDelivery: () => {
      lost.delete(scope)
      remember(undefined)
    },
    desktop: !status?.parked && status?.desktop?.state !== 'off' ? status?.desktop : undefined,
    enabled,
    busy,
    notice,
    error,
    offline,
    autoFailure,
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
