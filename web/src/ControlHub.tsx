import { flushSync } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  Eye,
  ArrowRight,
  Check,
  CircleAlert,
  Clock3,
  Layers3,
  LockKeyhole,
  ListOrdered,
  MonitorSmartphone,
  Radio,
  ScanLine,
  RotateCw,
  Search,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import { useFeed } from './feed'
import { HttpError, fullDate, when, type Board, type Project, type Task } from './model'
import { desktopRights, type Right, type Status, type InboxItem } from './controlState'
import { InboxEntry, InboxList, type InboxFilter } from './ControlInbox'
import { type Dialogue, useDialogue } from './DialogueDeadline'
import { Choice, OrbitPlate, Sheet } from './ControlParts'
import { ProjectMark, Spinner } from './ui'
import { TrustManager, PhoneTrust, canManage, type TrustRule, type TrustChange } from './ControlTrust'
import { useBatchPick } from './BatchPick'
import './ControlHub.css'
import { usePreviousTurn, type Recent } from './recentTurns'
import { Preview, usePreview } from './HubPreview'
import { usePreviewLocate } from './PreviewLocate'
import { Readiness, type ReadinessReport } from './Readiness'
import { PinShelf, PinButton, usePinned, rowAction, type PinProps } from './HubPins'
import { TemporaryBanner, TemporaryNote, temporaryMember } from './TemporaryControl'
import { HubWork, WorkSummary, workGroups, type Work } from './HubWork'
import { ListTools, ListInfo, ListTitle, useHubList, moveWithinList } from './HubList'
import { Attention, useAttention, age, lastUpdate, stepPlan } from './HubAttention'
import { HubStart } from './HubStart'
import { ControlGuide } from './ControlGuide'
import { useSwitchReceipt } from './SwitchReceipt'
import { SwitchRights, accessStamp, sameSwitchAccess } from './SwitchRights'
import { useSwitchIdentity } from './SwitchIdentity'
import { HubSync, hubDeadline, useHubEvents, type SyncPhase } from './HubSync'
import { exactTurn } from './CommandLinks'
import type { HomeList, TurnTarget } from './controlState'
import { homeProjectLabels, projectStamp, projectTitle } from './ProjectTitle'
import { turnHint, turnSearch } from './turnSearch'

type Turn = {
  task: string
  state: 'running' | 'interrupted'
  current: boolean
  approval: boolean
  selectable: boolean
}
type Member = {
  switchRef?: string
  trustedUntil?: number
  trustedRights?: Right[]
  project: string
  rights: Right[]
  until: number
  mode: 'available' | 'trusted' | 'active' | 'temporary' | 'blocked'
  reason: string
  tasks: Turn[]
  ticket: string
}
export type Hub = {
  lastSwitch?: { ref: string; project: string; task: string; received: number }
  work?: Work[]
  temporaryProject?: string
  temporaryUntil?: number
  readiness?: ReadinessReport
  dialogue?: Dialogue | null
  serverTime?: number
  management?: { ticket: string; rules: TrustRule[] }
  inbox?: InboxItem[]
  local: boolean
  projects: Member[]
  activeProject: string
  activeTask: string
  devices: { id: string; name: string; os: string }[]
  setup: string
  free: number
}
export type Row = { project: Project; member: Member; turn: Turn; task: Task; source: string; epoch: number }
const sourceOf = (hub: Hub) => {
  const temp = temporaryMember(hub)
  return JSON.stringify([
    hub.activeProject,
    hub.activeTask,
    hub.temporaryProject,
    hub.temporaryUntil,
    accessStamp(temp),
    accessStamp(hub.projects.find((m) => m.project === hub.activeProject)),
  ])
}
const visible = () => !document.hidden && document.visibilityState === 'visible'
type Batch = {
  ticket: string
  projects: string[]
  device: string
  rights: Right[]
  days: number
  confirm: true
}
const tabs = { all: '全部', running: '进行中', interrupted: '已中断', approval: '待审批' }
const modes = {
  available: '可添加',
  trusted: '已信任',
  active: '接管中',
  temporary: '临时授权',
  blocked: '受限',
}
export type HubFilter = { project: string; query: string; state: keyof typeof tabs }
type Props = PinProps & {
  target?: TurnTarget
  list?: HomeList
  consumeTarget: () => void
  recent: Recent
  inbox?: InboxFilter
  showInbox: (filter?: InboxFilter) => void
  board: Board
  local: boolean
  filter: HubFilter
  change: (f: HubFilter) => void
  open: (project: string, status?: Status, fromPin?: boolean) => void
  onChange: () => void
}

export function useHub({
  local,
  open,
  onChange,
  recent,
  board,
}: Pick<Props, 'local' | 'open' | 'onChange' | 'recent' | 'board'>) {
  const { api } = useFeed()
  const [data, set] = useState<Hub>()
  const [busy, lock] = useState(false)
  const [error, fail] = useState('')
  const [offline, unavailable] = useState(false)
  const [notice, tell] = useState('')
  const [missing, missed] = useState<Row>()
  const sampled = useRef(0)
  const [fresh, mark] = useState(false)
  const previous = usePreviousTurn(recent, data, board, fresh, missing)
  const serial = useRef(0)
  const epoch = useRef(0)
  const reading = useRef<AbortController | undefined>(undefined)
  const writing = useRef(false)
  const current = useRef<Hub | undefined>(undefined)
  const [phase, signal] = useState<SyncPhase>('loading')
  const cutoff = useRef(Infinity)
  const cancelRead = useCallback(() => {
    const previous = reading.current
    reading.current = undefined
    previous?.abort()
  }, [])
  const invalidate = useCallback(
    (reason: 'offline' | 'returning' | 'expired') => {
      cancelRead()
      epoch.current++
      current.current = undefined
      mark(false)
      unavailable(reason === 'offline')
      signal(reason)
    },
    [cancelRead],
  )
  const read = useCallback(async () => {
    if (!visible() || reading.current || writing.current) return
    const request = new AbortController()
    const started = performance.now()
    reading.current = request
    const slow = window.setTimeout(() => {
      if (reading.current === request) signal((s) => (s === 'offline' ? s : 'slow'))
    }, 1500)
    const timeout = window.setTimeout(() => {
      if (reading.current === request) invalidate('offline')
    }, 12000)
    try {
      const result = await api<Hub>('control/hub', {}, request.signal)
      if (reading.current !== request || !visible()) return
      if (result.local !== local) throw new Error()
      // The board may contain projects this phone can only view. Its control
      // menu, quick switcher and setup guide use only the scoped hub reply.
      if (!local)
        result.projects = result.projects.filter(
          (m) =>
            ['temporary', 'active', 'trusted'].includes(m.mode) &&
            (!result.serverTime || m.until > result.serverTime),
        )
      const until = hubDeadline(result, started)
      if (performance.now() >= until) {
        invalidate('expired')
        return
      }
      // Publish the snapshot and its buttons in the same turn. Otherwise a
      // click between a poll and React’s commit can fail the identity check.
      flushSync(() => {
        cutoff.current = until
        sampled.current = started
        current.current = result
        set(result)
        mark(true)
        unavailable(false)
        signal((s) => (s === 'ready' || s === 'loading' ? 'ready' : 'restored'))
      })
    } catch {
      if (reading.current === request) invalidate('offline')
    } finally {
      clearTimeout(slow)
      clearTimeout(timeout)
      if (reading.current === request) reading.current = undefined
    }
  }, [api, local, invalidate])
  useHubEvents(read, invalidate, fresh ? data : undefined, cutoff.current)
  useEffect(
    () => () => {
      serial.current++
      cancelRead()
    },
    [cancelRead],
  )
  useEffect(() => {
    if (phase === 'restored') {
      const timer = window.setTimeout(() => signal('ready'), 2400)
      return () => clearTimeout(timer)
    }
    if (phase === 'expired') {
      // Coalesce grants which share the same deadline, then check the new scope.
      const timer = window.setTimeout(read, 250)
      return () => clearTimeout(timer)
    }
  }, [phase, read])
  const refresh = useCallback(() => {
    cancelRead()
    return read()
  }, [cancelRead, read])
  const clear = () => {
    previous.forget()
    missed(undefined)
    fail('')
    tell('')
  }
  async function submit(action: Batch | Row | TrustChange) {
    const live = current.current
    if (!visible() || writing.current || !live) return false
    if (performance.now() >= cutoff.current) {
      invalidate('expired')
      return false
    }
    const batch = 'projects' in action
    const member = !batch && live.projects.find((p) => p.project === action.project.id)
    const valid =
      'action' in action
        ? local && canManage(live, action)
        : batch
          ? local &&
            !!action.ticket &&
            action.ticket === live.setup &&
            action.projects.length > 0 &&
            action.projects.length <= live.free &&
            action.projects.every((id) =>
              live.projects.some((p) => p.project === id && p.mode === 'available'),
            ) &&
            live.devices.some((d) => d.id === action.device)
          : !local &&
            action.epoch === epoch.current &&
            action.source === sourceOf(live) &&
            member &&
            member.ticket &&
            sameSwitchAccess(live, member, action.member) &&
            (!live.serverTime || member.until > live.serverTime + performance.now() - sampled.current) &&
            member.ticket === action.member.ticket &&
            member.switchRef === action.member.switchRef &&
            member.tasks.some(
              (t) => t.task === action.task.id && t.selectable && t.state === action.turn.state,
            )
    if (!valid) {
      fail('任务或授权已变化，请返回重新选择。')
      return false
    }
    cancelRead()
    const id = ++serial.current
    const started = performance.now()
    writing.current = true
    lock(true)
    clear()
    try {
      if (batch) {
        const manage = 'action' in action
        const result = await api<Hub>(
          manage ? 'control/trust/manage' : 'control/trust/batch',
          action,
          AbortSignal.timeout(24000),
        )
        if (id !== serial.current) return false
        if (!result.local || (manage && !result.management)) throw new Error()
        if (current.current === live && visible()) {
          cutoff.current = hubDeadline(result, started)
          if (performance.now() >= cutoff.current) invalidate('expired')
          else {
            sampled.current = started
            set(result)
            current.current = result
            signal('ready')
          }
        }
        if (manage) {
          onChange()
          return result
        }
        tell('已为 ' + action.projects.length + ' 个项目设置手机信任。')
      } else {
        previous.capture(live, action)
        const result = await api<Status>(
          'control/trust/switch',
          { project: action.project.id, task: action.task.id, ticket: action.member.ticket, confirm: true },
          AbortSignal.timeout(24000),
        )
        if (id !== serial.current) return false
        if (
          result.local ||
          result.project !== action.project.id ||
          !result.enabled ||
          (result.pick?.target || result.desktop?.task) !== action.task.id
        )
          throw new Error()
        previous.remember(action)
        open(action.project.id, result)
      }
      onChange()
      return true
    } catch (e) {
      if (id === serial.current) {
        if (!batch && !(e instanceof HttpError && e.status < 500)) missed(action)
        else previous.forget()
        fail(
          e instanceof HttpError && e.status < 500 ? e.message : '未收到回执，请核对最新状态。不会自动重发。',
        )
        invalidate('returning')
      }
      return false
    } finally {
      writing.current = false
      if (id === serial.current) {
        lock(false)
        if (!current.current) void read()
      }
    }
  }
  return {
    data,
    phase,
    missing,
    sampled: sampled.current,
    visibleProject: (id: string) => board.projects.find((p) => p.id === id && id !== 'unassigned'),
    forgetDeparture: previous.forget,
    viewOnly: (row: Row) => {
      if (row !== missing) return
      previous.remember(row, true)
      open(row.project.id, undefined, true)
    },
    epoch: epoch.current,
    current: () =>
      !!data &&
      current.current === data &&
      visible() &&
      !writing.current &&
      performance.now() < cutoff.current,
    busy,
    fresh,
    offline,
    error: error || (offline ? '暂时无法同步任务台。连接恢复后会重新核对权限。' : ''),
    notice,
    clear,
    read: refresh,
    submit,
  }
}
type Gate = ReturnType<typeof useHub>
export type HubGate = Gate
function matches(turn: Turn, state: HubFilter['state']) {
  return state === 'all' || (state === 'approval' ? turn.approval : turn.state === state)
}
export function hubRows(data: Hub, projects: Map<string, Project>, tasks: Map<string, Task>, epoch: number) {
  const all: Row[] = []
  const source = sourceOf(data)
  for (const member of data.projects) {
    const project = projects.get(member.project)
    if (!project || project.id === 'unassigned') continue
    for (const turn of member.tasks) {
      const task = tasks.get(turn.task)
      if (task && task.project === project.id && !task.archived)
        all.push({ project, member, task, turn, source, epoch })
    }
  }
  return all
}
function checkTarget(target: TurnTarget, board: Board, gate: Gate): Row | string {
  const hub = gate.data
  if (!hub || !gate.current()) return '暂时无法连接电脑。请返回任务台，重新连线后再选择。'
  const member = hub.projects.find((m) => m.project === target.project)
  const project = gate.visibleProject(target.project)
  if (
    hub.local ||
    !member ||
    !project ||
    !hub.serverTime ||
    !(member.until > hub.serverTime + performance.now() - gate.sampled) ||
    !member.rights?.includes('execute')
  )
    return '当前手机没有有效的项目执行权限。请返回任务台，在电脑上重新核对授权。'
  const task = exactTurn(board, target)
  const turn = member.tasks.find((t) => t.task === target.id)
  if (!task || !turn || turn.state !== target.state)
    return '原轮次已变化或不再可用。请返回任务台重新选择，不会改选其他轮次。'
  if (!turn.selectable || !member.ticket) {
    if (turn.current) return '本轮已在接管中。请返回任务台查看当前控制。'
    if (member.reason) return member.reason + '请返回任务台核对。'
    return '本轮暂不可接管。请返回任务台检查共享终端、正在执行的任务或队列。'
  }
  return { member, project, task, turn, source: sourceOf(hub), epoch: gate.epoch }
}
// A summary count is a navigation hint, not a grant. Never substitute a
// trusted project, a renewed temporary grant or a different desktop.
function sameHomeProject(list: HomeList, hub: Hub, board: Board) {
  const { project, temporaryUntil, thread } = list
  if (!hub.serverTime || !board.projects.some((p) => p.id === project && !p.profile?.archived)) return false
  if (temporaryUntil) {
    const held = temporaryMember(hub)
    return held?.project === project && held.until === temporaryUntil && hub.temporaryUntil === temporaryUntil
  }
  return (
    list.kind === 'inbox' &&
    hub.activeProject === project &&
    !!thread &&
    hub.projects.some((p) => p.project === project && p.mode === 'active' && p.until > hub.serverTime!) &&
    board.tasks.some(
      (t) => t.project === project && t.id === hub.activeTask && t.thread === thread && !t.archived,
    )
  )
}
export function ControlHub(props: Props) {
  const { board, local, filter, change, open } = props
  const [target, resolve] = useState<TurnTarget | string | undefined>(props.target)
  const gate = useHub({ ...props, open: (id, result, manual) => open(id, result, !!target || manual) })
  const { data, busy, fresh, read, notice, error, clear } = gate
  const [batch, setup] = useState(false)
  const [manage, admin] = useState(false)
  const [checking, inspect] = useState(false)
  const [home, setHome] = useState(props.list)
  const [scope, showWork] = useState<string | undefined>(
    props.list?.kind === 'work' ? props.list.project : undefined,
  )
  const [lost, stop] = useState(false)
  const hubTitle = useRef<HTMLHeadingElement>(null)
  const workEntry = useRef<HTMLButtonElement>(null)
  const [review, select] = useState<Row>()
  // Consume the navigation intent before waiting for the first hub read. A
  // remount or a later successful poll must never replay a dismissed choice.
  useLayoutEffect(() => {
    if (props.target || props.list) props.consumeTarget()
  }, [props.target, props.list, props.consumeTarget])
  useEffect(() => {
    if (!target || typeof target === 'string' || review || (!fresh && !gate.offline)) return
    const result = checkTarget(target, board, gate)
    if (typeof result === 'string') resolve(result)
    else select(result)
  }, [target, review, fresh, gate, board])
  const search = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const dialogue = useDialogue(data?.dialogue)
  const saved = usePinned(props, gate)
  const preview = usePreview()
  const location = usePreviewLocate(preview, gate)
  const layout = useHubList()
  const focus = useAttention()
  const inbox = dialogue ? [dialogue, ...(data?.inbox ?? [])] : data?.inbox
  const changed = !!(home && fresh && data && !sameHomeProject(home, data, board))
  useLayoutEffect(() => {
    if (changed) stop(true)
  }, [changed])
  const homeNames = home ? homeProjectLabels(board) : undefined
  function backHome() {
    setHome(undefined)
    props.showInbox()
    showWork(undefined)
    requestAnimationFrame(() => hubTitle.current?.focus({ preventScroll: true }))
  }
  if (home && (changed || lost))
    return (
      <div className="content subpage ct-page hb-page">
        <section className="ct-panel hb-empty hc-lost" role="status">
          <CircleAlert size={23} />
          <h2>原项目或授权已变化</h2>
          <p className="ct-note">未打开其他项目。请返回任务台重新核对。</p>
          <button className="secondary" autoFocus onClick={backHome}>
            返回任务台
          </button>
        </section>
      </div>
    )
  if (props.inbox)
    return (
      <InboxList
        board={board}
        items={home && !fresh ? undefined : inbox}
        loaded={!!data && (!home || fresh)}
        homeNames={homeNames}
        filter={props.inbox}
        change={(next) => {
          if (home && !next) return backHome()
          if (home && next?.project !== home.project) setHome(undefined)
          props.showInbox(next)
        }}
        offline={gate.offline}
        fresh={fresh}
        read={() => {
          props.onChange()
          void read()
        }}
      />
    )
  const projects = board.projects.filter((p) => p.id !== 'unassigned')
  const byId = new Map(projects.map((p) => [p.id, p]))
  if (manage && local && data?.management)
    return (
      <TrustManager
        gate={gate}
        data={data}
        projects={byId}
        back={() => {
          admin(false)
          clear()
          window.scrollTo(0, 0)
        }}
      />
    )
  const tasks = new Map(board.tasks.map((t) => [t.id, t]))
  const members = fresh ? (data?.projects ?? []).filter((m) => byId.has(m.project)) : []
  const temporary = data && temporaryMember(data)
  const temporaryProject = temporary && byId.get(temporary.project)
  const retained = !!temporary && data?.activeProject !== temporary.project
  const groups = fresh ? workGroups(data, byId) : []
  const activeWork = groups.find((row) => row.project.id === temporary?.project)?.work
  const queue = (id: string) => {
    if (!gate.current()) return
    showWork(id)
    void read()
    window.scrollTo(0, 0)
  }
  if (scope !== undefined)
    return (
      <HubWork
        gate={gate}
        groups={groups}
        scope={scope}
        homeNames={homeNames}
        leaveHome={() => setHome(undefined)}
        tasks={tasks}
        back={() => {
          if (home) return backHome()
          showWork(undefined)
          window.scrollTo(0, 0)
          requestAnimationFrame(() => workEntry.current?.focus({ preventScroll: true }))
        }}
        control={(id) => open(id, undefined, true)}
        inbox={(next) => {
          setHome(undefined)
          props.showInbox(next)
        }}
      />
    )
  if (checking && data?.readiness)
    return (
      <Readiness
        data={data}
        sampled={gate.sampled}
        report={data.readiness}
        selected={filter.project}
        projects={byId}
        tasks={tasks}
        fresh={fresh}
        offline={gate.offline}
        read={read}
        back={(project) => {
          if (project) {
            saved.showAll()
            focus.clear()
            change({ project, query: '', state: 'all' })
          }
          inspect(false)
          window.scrollTo(0, 0)
        }}
      />
    )
  const all = fresh && data ? hubRows(data, byId, tasks, gate.epoch) : []
  const match = turnSearch(filter.query, 'hub')
  const pinned = saved.rows(all)
  const found = (saved.only ? pinned : all).filter(
    (row) => (!filter.project || filter.project === row.project.id) && match(row),
  )
  const scoped = found.filter(({ turn }) => matches(turn, filter.state))
  const missingProject = !!filter.project && !members.some((m) => m.project === filter.project)
  const now = data?.serverTime
  const rows = layout.arrange(
    scoped
      .filter((row) => focus.matches(row, now))
      .sort(
        (a, b) =>
          Number(b.turn.approval) - Number(a.turn.approval) ||
          Number(b.turn.current) - Number(a.turn.current) ||
          b.task.updated - a.task.updated,
      ),
    now,
  )
  const active = all.find((r) => r.turn.current)
  const showGuide =
    !all.length ||
    (local && !!scoped.length && members.every((m) => m.mode === 'available' || m.mode === 'blocked'))
  const ordinary = (id: string) => {
    if (gate.current() && members.some((m) => m.project === id))
      open(id, undefined, showGuide || (retained && id === temporary?.project))
  }
  const configure = () => {
    if (!local || !gate.current()) return
    clear()
    setup(true)
  }
  const currentShortcut =
    active && !saved.collapsed && pinned.includes(active) && !rowAction(active, local).action
  function chooseRow(row: Row, fromPin = false) {
    if (!gate.current() || row.epoch !== gate.epoch) return
    clear()
    if (rowAction(row, local).action) select(row)
    else
      open(
        row.project.id,
        undefined,
        (fromPin && !local) || (retained && row.project.id === temporary?.project),
      )
  }
  const update = (changes: Partial<HubFilter>) => change({ ...filter, ...changes })
  function move(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (layout.list && moveWithinList(e, grid.current, search.current)) return
    if (e.key === 'Escape') {
      update({ query: '' })
      search.current?.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    const options = Array.from(
      grid.current?.querySelectorAll<HTMLButtonElement>('.hb-entry:not(:disabled)') ?? [],
    )
    const current = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? Math.min(current + 1, options.length - 1) : current - 1
    e.preventDefault()
    if (next < 0) search.current?.focus()
    else options[next]?.focus()
  }
  const close = () => {
    resolve(undefined)
    select(undefined)
    setup(false)
    clear()
  }
  return (
    <div className="content subpage ct-page hb-page">
      <header className="ct-hero hb-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" />
            MISSION CONTROL
          </span>
          <div className="cg-title">
            <h1 ref={hubTitle} tabIndex={-1}>
              全项目任务台
            </h1>
            <ControlGuide />
          </div>
          <HubSync phase={gate.phase} fresh={fresh}>
            {!local && !members.length
              ? '手机查看已连接'
              : members.length + ' 个项目 · ' + all.length + ' 个任务'}
          </HubSync>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          {inbox && (
            <InboxEntry count={fresh ? inbox.length : 0} show={props.showInbox} busy={busy || !fresh} />
          )}
          {!!groups.length && (
            <button
              className="secondary wq-open"
              ref={workEntry}
              aria-label="执行与队列"
              disabled={!fresh || busy}
              onClick={() => queue('')}
            >
              <ListOrdered size={16} />
              执行与队列<b>{groups.length}</b>
            </button>
          )}
          {data?.readiness && (
            <button
              className="secondary rd-open"
              disabled={busy}
              onClick={() => {
                inspect(true)
                void read()
                window.scrollTo(0, 0)
              }}
            >
              <ScanLine size={16} />
              接管检查
            </button>
          )}
          {local && data?.management && (
            <button
              className="secondary tm-open"
              disabled={busy}
              onClick={() => {
                clear()
                admin(true)
                window.scrollTo(0, 0)
              }}
            >
              <LockKeyhole size={16} />
              管理信任
            </button>
          )}
          <button className="icon-btn" aria-label="同步任务台" onClick={read} disabled={busy}>
            <RotateCw size={17} />
          </button>
          {local && (
            <button className="primary" disabled={!fresh || busy} onClick={configure}>
              <ShieldCheck size={16} />
              批量信任项目
            </button>
          )}
        </div>
      </header>
      {!review && !batch && error && !gate.offline && (
        <p className="ct-alert" role="alert">
          <CircleAlert size={16} />
          {error}
        </p>
      )}
      {notice && (
        <p className="ct-receipt" role="status">
          <Check size={16} />
          {notice}
        </p>
      )}
      {!data && !error && <Spinner label="正在核对项目信任和任务状态" />}
      {fresh && temporary && temporaryProject && (
        <TemporaryBanner
          project={temporaryProject}
          until={temporary.until}
          now={data?.serverTime ? data.serverTime + Math.max(0, performance.now() - gate.sampled) : undefined}
          state={retained ? 'retained' : 'current'}
          summary={
            activeWork && <WorkSummary busy={busy} work={activeWork} show={() => queue(temporary.project)} />
          }
          busy={busy}
          review={() => gate.current() && open(temporary.project, undefined, true)}
        />
      )}
      <PinShelf key={gate.epoch} saved={saved} rows={pinned} choose={chooseRow} local={local} />
      {!local && fresh && data && <PhoneTrust data={data} projects={byId} />}
      <div className="hb-grid" data-alone={!members.length}>
        <section className="hb-main ct-stack" aria-label="跨项目任务">
          {(gate.offline || (fresh && showGuide)) && (
            <HubStart
              local={local}
              members={members}
              data={data}
              busy={busy}
              offline={gate.offline}
              read={read}
              configure={configure}
              control={ordinary}
            />
          )}
          {active && !currentShortcut && (
            <button
              className="hb-current"
              disabled={busy || !fresh}
              onClick={() => gate.current() && open(active.project.id)}
            >
              <Radio size={18} />
              <span>
                <small>当前接管 · {projectTitle(active.project)}</small>
                <b>{active.task.title}</b>
              </span>
              <span>查看控制</span>
              <ArrowRight size={14} />
            </button>
          )}
          {!!all.length && (
            <>
              <div className="hb-tools hl-tools" data-list={layout.list}>
                <div className="pk-search">
                  <Search size={16} />
                  <input
                    ref={search}
                    type="search"
                    aria-label="搜索全项目任务"
                    aria-description={turnHint}
                    title={turnHint}
                    value={filter.query}
                    placeholder="多词用空格分隔"
                    onKeyDown={move}
                    onChange={(e) => update({ query: e.target.value })}
                  />
                  {filter.query && (
                    <button
                      className="icon-btn"
                      aria-label="清空搜索"
                      onClick={() => {
                        update({ query: '' })
                        search.current?.focus()
                      }}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
                <Choice
                  title="筛选任务项目"
                  selected={missingProject ? 'removed' : filter.project}
                  select={(id) => update({ project: id })}
                >
                  <option value="">全部项目</option>
                  {missingProject && (
                    <option value="removed" disabled>
                      项目已不在范围内
                    </option>
                  )}
                  {members.map((m) => (
                    <option key={m.project} value={m.project}>
                      {projectTitle(byId.get(m.project))}
                    </option>
                  ))}
                </Choice>
                <ListTools layout={layout} />
              </div>
              <Attention
                focus={focus}
                state={filter.state}
                now={now}
                count={rows.length}
                total={scoped.length}
              >
                <div className="hb-tabs" role="group" aria-label="筛选任务状态">
                  {(Object.keys(tabs) as HubFilter['state'][]).map((state) => (
                    <button
                      key={state}
                      aria-label={tabs[state]}
                      aria-pressed={filter.state === state}
                      onClick={() => {
                        focus.selectState(state)
                        update({ state })
                      }}
                    >
                      {tabs[state]}
                      <small>{found.filter((row) => matches(row.turn, state)).length}</small>
                    </button>
                  ))}
                </div>
              </Attention>
              <div className={layout.list ? 'hl-rows' : 'hb-tasks'} ref={grid} onKeyDown={move}>
                {rows.map((row, index) => {
                  const { task, turn, project } = row
                  const interrupted = turn.state === 'interrupted'
                  const { action, label } = rowAction(row, local)
                  const progress = stepPlan(task)
                  const duration = age(task, now)
                  const since =
                    focus.minutes || (layout.list && layout.order === 'oldest')
                      ? lastUpdate(duration)
                      : undefined
                  return (
                    <article
                      key={task.id}
                      className={layout.list ? 'hl-row' : 'ct-panel hb-card'}
                      data-divider={
                        (layout.list &&
                          layout.order === 'project' &&
                          index > 0 &&
                          rows[index - 1].project.id !== project.id) ||
                        undefined
                      }
                      data-current={turn.current}
                      data-pinned={saved.has(row)}
                      data-tone={turn.approval ? 'ask' : interrupted ? 'wait' : 'run'}
                    >
                      {layout.list ? (
                        <ListInfo row={row} now={now} />
                      ) : (
                        <div className="ct-between">
                          <span className="hb-project">
                            <ProjectMark project={project} />
                            {projectTitle(project)}
                          </span>
                          <span className="hb-state">
                            {turn.approval ? '待审批' : interrupted ? '已中断' : '进行中'}
                          </span>
                        </div>
                      )}
                      <h2>
                        <button
                          className="pv-trigger"
                          {...location.trigger(row)}
                          type="button"
                          aria-label={
                            '任务速览 · ' +
                            projectTitle(project) +
                            ' · 第 ' +
                            task.number +
                            ' 轮 · ' +
                            task.title
                          }
                          disabled={
                            busy ||
                            !fresh ||
                            row.task.state !== turn.state ||
                            (!local && !['trusted', 'temporary', 'active'].includes(row.member.mode))
                          }
                          onClick={() => {
                            if (gate.current()) preview.show(rows, row)
                          }}
                        >
                          {layout.list ? (
                            <ListTitle task={task} since={since} />
                          ) : (
                            <>
                              <span>{task.title}</span>
                              <small>
                                <Eye size={15} />
                                速览
                              </small>
                            </>
                          )}
                        </button>
                      </h2>
                      {!layout.list && (
                        <p className="ct-note">{task.step || task.brief?.focus || task.summary}</p>
                      )}
                      {!layout.list && progress && (
                        <progress value={progress.completed} max={progress.total} aria-label="本轮进度" />
                      )}
                      <div className={layout.list ? 'hl-actions' : 'ct-between hb-foot'}>
                        {!layout.list && (
                          <span
                            className="ct-meta"
                            title={duration === undefined ? undefined : fullDate(task.updated)}
                          >
                            <Clock3 size={13} />第 {task.number} 轮 ·{' '}
                            {since ?? (duration === undefined ? '待同步' : when(task.updated))}
                          </span>
                        )}
                        <PinButton row={row} saved={saved} />
                        <button
                          className={'hb-entry ' + (action ? 'primary' : 'secondary')}
                          disabled={busy || !fresh}
                          aria-label={
                            label +
                            ' · ' +
                            (projectTitle(project) !== project.name ? projectTitle(project) + ' · ' : '') +
                            task.title
                          }
                          onClick={() => chooseRow(row)}
                        >
                          {label}
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
              {!rows.length && (
                <section className="ct-panel hb-empty">
                  <Layers3 size={28} />
                  <h2>暂无匹配任务</h2>
                  <p className="ct-note">
                    {focus.active && scoped.length
                      ? '清除专注筛选，可保留项目、状态和搜索条件。'
                      : '调整项目或任务状态，或清空搜索。'}
                  </p>
                  <button
                    className="secondary"
                    onClick={() => {
                      saved.showAll()
                      focus.clear()
                      change({ state: 'all', project: '', query: '' })
                      search.current?.focus()
                    }}
                  >
                    重置筛选
                  </button>
                </section>
              )}
            </>
          )}
        </section>
        {!!members.length && (
          <aside className="ct-panel hb-rail">
            <h2>
              <MonitorSmartphone size={18} />
              单项目控制
            </h2>
            <Choice
              title="切换控制项目"
              locked={busy || !fresh}
              selected=""
              select={(id) => {
                if (id) ordinary(id)
              }}
            >
              <option value="">选择项目进入控制页</option>
              {members.map((m) => (
                <option key={m.project} value={m.project}>
                  {projectTitle(byId.get(m.project))}
                </option>
              ))}
            </Choice>
            {members.map((m) => {
              const p = byId.get(m.project)!
              return (
                <button
                  key={p.id}
                  className="hb-member"
                  disabled={busy || !fresh}
                  onClick={() => ordinary(p.id)}
                >
                  <ProjectMark project={p} />
                  <span>
                    <b>{projectTitle(p)}</b>
                    <small>
                      {m.reason || (m.until ? '到期 · ' + fullDate(m.until) : m.tasks.length + ' 个任务')}
                    </small>
                  </span>
                  <small>{retained && temporary?.project === m.project ? '临时保留' : modes[m.mode]}</small>
                </button>
              )
            })}
            <p className="ct-note">
              <LockKeyhole size={14} />
              {local
                ? '仅为已批准的手机添加项目信任。'
                : !all.length
                  ? '进入控制页后，请手动选择需要的操作。'
                  : '浏览不会自动接管任务。进入单项目控制页后，沿用该项目的自动接管设置。'}
            </p>
          </aside>
        )}
      </div>
      {preview.deck && (
        <Preview
          board={board}
          preview={preview}
          list={layout.list}
          rows={rows}
          gate={gate}
          valid={fresh && !busy}
          local={local}
          locate={location.locate}
        />
      )}
      {batch && data && local && (
        <BatchGrant
          gate={gate}
          data={data}
          projects={byId}
          label={homeProjectLabels(board)}
          close={() => setup(false)}
        />
      )}
      {target && !review && (
        <Sheet
          title="核对本轮"
          icon={MonitorSmartphone}
          busy={false}
          close={close}
          footer={
            <button className="secondary" onClick={close}>
              返回任务台
            </button>
          }
        >
          {typeof target === 'string' ? (
            <p role="alert">{target}</p>
          ) : (
            <Spinner label="正在核对电脑授权与原轮次" />
          )}
        </Sheet>
      )}
      {review && data && !local && (
        <Switch
          gate={gate}
          row={review}
          data={data}
          close={close}
          active={active}
          temporaryProject={temporaryProject}
          sourceProject={byId.get(data.activeProject)}
          latestTask={exactTurn(board, review.task)}
        />
      )}
    </div>
  )
}

export function Switch({
  latestTask,
  temporaryProject,
  sourceProject,
  gate,
  row,
  data,
  close,
  active: previous,
}: {
  gate: Gate
  row: Row
  data: Hub
  close: (returnToRow: boolean) => void
  active?: Row
  sourceProject?: Project
  latestTask?: Task
  temporaryProject?: Project
}) {
  const { task, project, member, turn } = row
  const latest = data.projects.find((m) => m.project === project.id)
  const temporary = temporaryMember(data)
  const leavingTemp = !!temporary && temporary.project === data.activeProject
  const returning = !!temporary && temporary.project === project.id && !leavingTemp
  const receipt = useSwitchReceipt(gate, row, data, latestTask)
  const [selection] = useState(() => projectStamp(project, sourceProject, temporaryProject))
  const [expired, expire] = useState(false)
  useEffect(() => {
    if (!data.serverTime || !latest) return
    const wait = gate.sampled + latest.until - data.serverTime - performance.now()
    if (wait > 30000) return
    const timer = window.setTimeout(() => expire(true), Math.max(0, Math.ceil(wait)))
    return () => window.clearTimeout(timer)
  }, [latest, gate.sampled, data.serverTime])
  const valid =
    gate.fresh &&
    !expired &&
    row.epoch === gate.epoch &&
    row.source === sourceOf(data) &&
    gate.visibleProject(project.id)?.name === project.name &&
    selection === projectStamp(gate.visibleProject(project.id), sourceProject, temporaryProject) &&
    latestTask?.project === project.id &&
    latestTask.thread === task.thread &&
    latestTask.started === task.started &&
    latestTask.title === task.title &&
    latestTask.state === turn.state &&
    !latestTask.archived &&
    latestTask.number === task.number &&
    latest?.switchRef === member.switchRef &&
    latest?.ticket === member.ticket &&
    !!latest?.ticket &&
    sameSwitchAccess(data, latest, member) &&
    latest.tasks.some((t) => t.task === task.id && t.state === turn.state && t.selectable)
  useEffect(() => {
    if (!valid) expire(true)
  }, [valid])
  const paused = turn.state === 'interrupted'
  const title = paused ? '定位已中断的任务' : '确认接管任务'
  const { active, identity } = useSwitchIdentity(
    row,
    data,
    previous,
    valid && !receipt ? latestTask : undefined,
    gate.sampled,
  )
  const leave = () => close(!!valid && !receipt && gate.current())
  return (
    <Sheet
      title={title}
      icon={MonitorSmartphone}
      busy={gate.busy}
      close={leave}
      error={receipt ? undefined : gate.error}
      footer={
        <>
          <button className="secondary" disabled={gate.busy} onClick={leave}>
            返回
          </button>
          {receipt
            ? receipt.actions
            : valid && (
                <button className="primary" disabled={gate.busy} onClick={() => void gate.submit(row)}>
                  {paused ? '确认定位' : '确认接管'}
                </button>
              )}
        </>
      }
    >
      {receipt ? (
        receipt.body
      ) : !valid ? (
        <p role="alert">
          {gate.offline
            ? '原确认已失效。请返回任务台，连接恢复后重新选择。'
            : '任务或授权已变化，请返回重新核对。'}
        </p>
      ) : (
        <>
          <div className="xr-target">
            {identity ?? (
              <>
                <div className="ct-route">
                  <ProjectMark project={project} />
                  <strong>
                    {projectTitle(project)} · 第 {task.number} 轮
                  </strong>
                </div>
                <div className="pk-preview pk-selected">
                  <strong>{task.title}</strong>
                  <p className="ct-note">{task.step || task.brief?.focus || task.summary}</p>
                </div>
              </>
            )}
            <SwitchRights hub={data} member={latest} />
          </div>
          <div className="xr-effects">
            {active && active.task.id !== task.id ? (
              <p>
                {!identity && (
                  <>
                    将从「{projectTitle(active.project)}」的「{active.task.title}」切换到所选任务。
                  </>
                )}
                {active.turn.state === 'interrupted' ? '原任务会保持中断。' : '原任务不会暂停。'}
                {active.project.id !== project.id &&
                  !leavingTemp &&
                  (temporary ? '原项目只结束本次桌面接管，长期信任保留。' : '原项目的本次手机控制将结束。')}
              </p>
            ) : data.activeProject && data.activeProject !== project.id ? (
              <p>
                {leavingTemp
                  ? '将切换到所选桌面任务。'
                  : temporary
                    ? '「' +
                      (projectTitle(sourceProject) || '原项目') +
                      '」只结束本次桌面接管，长期信任保留。'
                    : '切换后将结束「' + (projectTitle(sourceProject) || '原项目') + '」的本次手机控制。'}
                原任务执行状态不变。
              </p>
            ) : data.activeTask && data.activeTask !== task.id ? (
              <p>切换到所选任务时，原任务执行状态不变。</p>
            ) : (
              data.activeTask === task.id && <p>重新定位当前对话并核对原轮次。</p>
            )}
            {temporary && temporaryProject && (returning || temporary.project !== project.id) && (
              <TemporaryNote
                project={temporaryProject}
                until={temporary.until}
                now={
                  data.serverTime
                    ? data.serverTime + Math.max(0, performance.now() - gate.sampled)
                    : undefined
                }
                returning={returning}
              />
            )}
            {paused && (
              <div className="ct-alert">
                <CircleAlert size={16} />
                只定位原对话，不会恢复执行。核对完成后，需另外提交恢复指令才能开启新一轮。
              </div>
            )}
            <div className="dt-lock">
              <LockKeyhole size={17} />
              <div>
                <b>仅锁屏时自动定位</b>
                <p>按需展开并切换窗口，不会解锁 Windows。解锁后窗口内容可能直接可见。</p>
              </div>
            </div>
            <p className="ct-note">操作沿用桌面权限，可能包含完全访问。不会自动发送指令或处理审批。</p>
          </div>
        </>
      )}
    </Sheet>
  )
}

function BatchGrant({
  gate,
  data,
  projects,
  label,
  close,
}: {
  gate: Gate
  data: Hub
  projects: Map<string, Project>
  label: (id: string, name: string) => string
  close: () => void
}) {
  const selection = useBatchPick(data, projects, label, gate.fresh)
  const { device, scope } = selection
  const [days, duration] = useState(30)
  const [rights, grant] = useState<Right[]>([])
  const [review, verify] = useState<{ request: Batch; proof: string; epoch: number; expired?: boolean }>()
  const allowed =
    selection.valid &&
    rights.includes('execute') &&
    (!review ||
      (!review.expired &&
        review.proof === selection.proof &&
        review.request.ticket === data.setup &&
        review.epoch === gate.epoch &&
        review.request.device === device &&
        review.request.projects.length === scope.length &&
        review.request.projects.every((id, i) => id === scope[i])))
  useLayoutEffect(() => {
    if (review && !review.expired && !allowed) verify({ ...review, expired: true })
  }, [review, allowed])
  const submit = async () => {
    if (!allowed || gate.busy || !gate.current()) return
    if (!review) {
      gate.clear()
      verify({
        proof: selection.proof,
        epoch: gate.epoch,
        request: { ticket: data.setup, projects: scope, device, days, rights, confirm: true },
      })
      return
    }
    if (await gate.submit(review.request)) close()
  }
  return (
    <Sheet
      key={review ? 'review' : 'pick'}
      title={review ? '核对项目信任' : '批量信任项目'}
      icon={ShieldCheck}
      busy={gate.busy}
      wide
      close={close}
      error={gate.error}
      footer={
        <>
          <button
            className="secondary"
            disabled={gate.busy}
            onClick={() => {
              if (review) {
                gate.clear()
                verify(undefined)
              } else close()
            }}
          >
            {review ? '返回修改' : '取消'}
          </button>
          <button className="primary" disabled={gate.busy || !allowed} onClick={submit}>
            {review ? '确认批量信任' : '核对设置'}
          </button>
        </>
      }
    >
      {review ? (
        !allowed ? (
          <p role="alert">项目范围、设备或授权已变化，请返回重新核对。</p>
        ) : (
          <>
            <div className="dt-device ct-stack">
              <div className="ct-between">
                <b className="ct-line">
                  <Smartphone size={17} />
                  {selection.name}
                </b>
                <b>
                  {days} 天 · {scope.length} 个项目
                </b>
              </div>
              <div className="ct-pills">
                {rights.map((r) => (
                  <span key={r}>
                    <Check size={13} />
                    {desktopRights[r]}
                  </span>
                ))}
              </div>
            </div>
            {selection.summary}
            <p>
              这台手机可选择上述项目的桌面任务，也可在 Windows 锁屏时接管。每次最多 8
              小时。不会自动打开任务或批准请求。
            </p>
            <div className="ct-alert">
              <CircleAlert size={16} />
              桌面操作沿用当前权限，可能包括完全访问。请只信任本人保管的设备。
            </div>
          </>
        )
      ) : !gate.fresh ? (
        <p className="ct-note" role="status">
          正在重新核对项目和已批准的设备。
        </p>
      ) : (
        <>
          {selection.fields}
          <div className="ct-between">
            <b>手机权限</b>
            <span className="ct-muted">所有选中项目采用相同权限</span>
          </div>
          <div className="hb-permissions">
            {(['execute', 'interrupt', 'approve'] as Right[]).map((r) => (
              <label className="ct-check" key={r}>
                <input
                  type="checkbox"
                  checked={rights.includes(r)}
                  onChange={(e) => grant(e.target.checked ? [...rights, r] : rights.filter((v) => v !== r))}
                />
                <span>
                  <b>{r === 'execute' ? '执行 · 必选' : desktopRights[r]}</b>
                  <small>
                    {r === 'execute'
                      ? '选择、追加与恢复'
                      : r === 'interrupt'
                        ? '允许中断本轮'
                        : '仅处理单次请求'}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <div className="ct-between">
            <b>信任时长</b>
            <div className="dt-days">
              {[30, 90].map((n) => (
                <button className="secondary" aria-pressed={days === n} key={n} onClick={() => duration(n)}>
                  {n} 天
                </button>
              ))}
            </div>
          </div>
          <p className="ct-note">保留已有授权。手机可选任务并在锁屏时接管。自动接管需逐项目开启。</p>
        </>
      )}
    </Sheet>
  )
}
