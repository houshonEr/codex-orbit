import { useContext, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  Ban,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clock3,
  FileImage,
  GitFork,
  GripVertical,
  History,
  Inbox,
  ListOrdered,
  LayoutGrid,
  LockKeyhole,
  MessageSquarePlus,
  Monitor,
  OctagonPause,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCw,
  Server,
  ShieldCheck,
  Smartphone,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import { fullDate, pad, relative, when, type Board, type Project, type Task, type TaskActions } from './model'
import { Empty, ProjectMark, Spinner } from './ui'
import {
  active,
  picking,
  desktopRights,
  latestThreads,
  modes,
  questionTypes,
  rights,
  states,
  useControl,
  type Gate,
  type Job,
  type Right,
  type ControlSeed,
  type Question,
  type Status,
  type InboxItem,
  matchesInbox,
} from './controlState'
import { Choice, OrbitPlate, Sheet } from './ControlParts'
import { ControlForm } from './ControlForm'
import { CommandContext } from './CommandLinks'
import { SteerDrafts, useDraftStatus } from './SteerDraft'
import { useFeed } from './feed'
import './control.css'
import './ControlFocus.css'
import { LiveSheet, LiveTasks } from './LiveTasks'
import { TerminalCard, MessagePermission, ResumePoint } from './LiveTools'
import {
  DesktopCard,
  DesktopPermission,
  MobileCodex,
  OfficialGuide,
  DesktopReview,
  permits,
  type Selection,
} from './Desktop'
import { AutoProgress, DesktopTrust, trustedPhone } from './DesktopTrust'
import { DesktopPicker, canPick } from './DesktopPicker'
import { ControlHub, type HubFilter } from './ControlHub'
import { ControlGuide } from './ControlGuide'
import { emptyPins, type PinProps } from './HubPins'
import { useRecent, type Recent } from './recentTurns'
import { Alongside, useAccessContext, useDeviceStampReview } from './Alongside'
import { deviceStamp, deviceTitle } from './DeviceIdentity'
import { currentOffer } from './controlState'
import { QuickSwitch } from './QuickSwitch'
import { ArrowRightLeft } from 'lucide-react'
import { TemporaryBanner, ExpiryNotice } from './TemporaryControl'
import { ReturnControl, rememberControl, type ReturnTarget } from './ReturnControl'
import { InboxEntry, inboxSources, type InboxFilter } from './ControlInbox'
import { ReceiptDesk, ReceiptEntry, Recheck } from './ControlReceipts'
import { DialogueReply } from './DialogueReply'
import { InboxNext } from './InboxNext'
import { InboxTurnChanged, useInboxTurn } from './InboxTurn'
import { projectTitle, useOpenedProject } from './ProjectTitle'

export type { ControlSeed } from './controlState'

type Props = {
  board: Board
  actions: TaskActions
  seed: ControlSeed
  consumeTarget: () => void
  local: boolean
  refresh: () => Promise<void>
  onChange: () => void
}

export default function Control(props: Props) {
  const { view } = useFeed()
  const page = <ControlPage {...props} />
  if (props.local) return page
  return <SteerDrafts key={view}>{page}</SteerDrafts>
}

function ControlPage(props: Props) {
  const route = useContext(CommandContext)
  const trusted = route?.projects.filter((p) => p.trusted) ?? []
  const projects = props.board.projects.filter((p) => p.id !== 'unassigned')
  const [hub, showHub] = useState(
    () =>
      !!props.seed.hubOnly ||
      !!(
        route?.hub &&
        !props.local &&
        props.seed.suggested &&
        !(
          trusted.length === 1 &&
          trusted[0].automatic &&
          !route.projects.some((p) => p.parked || (p.enabled && p.project !== trusted[0].project))
        )
      ),
  )
  const [received, receive] = useState<Status>()
  const recent = useRecent()
  const [revision, revise] = useState(0)
  const [pins, setPins] = useState(emptyPins)
  const [manual, setManual] = useState(false)
  const [inbox, changeInbox] = useState<InboxFilter | undefined>(() =>
    props.seed.list?.kind === 'inbox'
      ? { project: props.seed.list.project, query: '', category: 'all' }
      : undefined,
  )
  function showInbox(next?: InboxFilter) {
    receive(undefined)
    changeInbox(next)
    window.scrollTo(0, 0)
  }
  const [filters, change] = useState<HubFilter>({ project: '', query: '', state: 'all' })
  const [seed, open] = useState<ControlSeed & { returnTo?: ReturnTarget }>(() => ({
    ...props.seed,
    target: undefined,
    list: undefined,
    project:
      props.seed.project ||
      props.board.tasks.find((t) => t.id === props.seed.task)?.project ||
      props.board.archive?.items.find((i) => i.id === props.seed.image)?.project ||
      projects.find((p) => !p.profile?.archived)?.id ||
      projects[0]?.id,
  }))
  const project = projects.find((p) => p.id === seed.project)
  // Losing the summary (including while hidden) must never turn a pending
  // project choice into an implicit visit to the first automatic project.
  const multiple = !props.local && !!seed.suggested && trusted.length > 1 && trusted.some((p) => p.automatic)
  const [awaitingChoice, requireChoice] = useState(multiple)
  useEffect(() => {
    if (multiple) requireChoice(true)
    else if (!seed.suggested) requireChoice(false)
  }, [multiple, seed.suggested])
  const followUp = inbox?.item && inbox.item.action !== 'join' && (
    <InboxNext board={props.board} local={props.local} filter={inbox} change={showInbox} />
  )
  if (inbox?.item?.source === 'dialogue')
    return (
      <DialogueReply
        key={inbox.item.id}
        item={inbox.item}
        board={props.board}
        local={props.local}
        onChange={props.onChange}
        next={followUp}
        back={() => showInbox({ ...inbox, item: undefined, reviewed: undefined })}
      />
    )
  if (inbox?.item)
    return (
      <InboxDetail
        key={inbox.item.id}
        {...props}
        item={inbox.item}
        next={followUp}
        back={() => showInbox({ ...inbox, item: undefined, reviewed: undefined })}
      />
    )
  if (inbox || (hub && (route?.hub || props.seed.hubOnly)))
    return (
      <ControlHub
        target={props.seed.target}
        list={props.seed.list}
        consumeTarget={props.consumeTarget}
        recent={recent}
        pins={pins}
        setPins={setPins}
        inbox={inbox}
        showInbox={showInbox}
        board={props.board}
        local={props.local}
        filter={filters}
        change={change}
        onChange={props.onChange}
        open={(id, result, fromPin = false) => {
          setManual(fromPin)
          open({ project: id })
          receive(result)
          showHub(false)
          window.scrollTo(0, 0)
        }}
      />
    )
  if (seed.suggested && (multiple || awaitingChoice)) {
    const choices = projects.filter((p) => trusted.some((t) => t.project === p.id))
    return (
      <div className="content subpage ct-page">
        <section className="ct-panel dt-return ct-pass">
          <h2>
            <ShieldCheck size={19} />
            选择接管项目
          </h2>
          <p className="ct-note">一次只接管一个项目。选择标有「自动接管」的项目后，手机会尝试连接原轮次。</p>
          {!choices.length && (
            <>
              <p role="status" className="ct-note">
                暂时没有可选项目。请重新核对电脑连接和项目信任。
              </p>
              <button className="secondary" onClick={props.onChange}>
                <RotateCw size={15} />
                重新核对项目
              </button>
            </>
          )}
          {choices.map((p) => {
            const status = trusted.find((t) => t.project === p.id)
            return (
              <button key={p.id} className="secondary dt-project" onClick={() => open({ project: p.id })}>
                <ProjectMark project={p} />
                <b>{projectTitle(p)}</b>
                <span>{status?.enabled ? '接管中' : status?.automatic ? '自动接管' : '已信任'}</span>
                <ArrowUpRight size={15} />
              </button>
            )
          })}
        </section>
      </div>
    )
  }
  if (!project)
    return (
      <Empty title="暂无可控制的项目" text="请先在电脑 Codex 中打开项目，并在当前账号下完成首次同步。">
        {route?.hub && (
          <button
            className="secondary hb-back"
            onClick={() => {
              showHub(true)
              window.scrollTo(0, 0)
            }}
          >
            <LayoutGrid size={16} />
            全项目任务台
          </button>
        )}
        {projects.length > 0 && (
          <button className="secondary" onClick={() => open({ project: projects[0].id })}>
            查看其他项目
          </button>
        )}
      </Empty>
    )
  return (
    <div className="content subpage ct-page">
      <ControlProject
        key={project.id + '-' + revision}
        recent={recent}
        pins={pins}
        setPins={setPins}
        switchTo={(id, result, viewOnly = false) => {
          if (!result && !viewOnly) return
          setManual(viewOnly)
          open({ project: id })
          receive(result)
          revise((n) => n + 1)
          window.scrollTo(0, 0)
        }}
        {...props}
        manual={manual}
        project={project}
        seed={seed}
        returnTo={seed.returnTo}
        inspected={
          seed.inspect
            ? () => open((current) => (current === seed ? { ...current, inspect: false } : current))
            : undefined
        }
        received={received}
        showInbox={showInbox}
        dashboard={
          route?.hub
            ? (focus?: string) => {
                receive(undefined)
                if (focus) {
                  change({ project: focus, query: '', state: 'all' })
                  setPins((p) => ({ ...p, only: false }))
                }
                showHub(true)
                window.scrollTo(0, 0)
              }
            : undefined
        }
        choose={(id, compose = false, manual = false, returnTo) => {
          setManual(manual)
          receive(undefined)
          open({ project: id, compose, returnTo })
        }}
      />
    </div>
  )
}

function InboxDetail({
  item,
  back,
  next,
  board,
  local,
  refresh,
  onChange,
  actions,
}: Props & { item: InboxItem; back: () => void; next: ReactNode }) {
  const control = useControl(item.project, local, onChange, refresh, false, undefined, item)
  const { status, busy, error, offline, read } = control
  const [result, receipt] = useState('')
  const [expired, expire] = useState(false)
  const project = board.projects.find((p) => p.id === item.project)
  const { task, stale } = useInboxTurn(board, item)
  const valid = useOpenedProject(project) && project && status && matchesInbox(item, status)
  useEffect(() => {
    if (status && !valid) expire(true)
  }, [status, valid])
  const gate: Gate | undefined = status && {
    ...control,
    status,
    act: async (op, fields, hint) => {
      if (stale) return false
      const ok = await control.act(op, fields, hint)
      if (ok) {
        receipt(
          item.action === 'join'
            ? '已提交接入请求。请返回待办同步最新请求，再逐项核对。'
            : hint || '决定已提交，请在电脑核对处理结果。',
        )
        onChange()
      }
      return ok
    },
  }
  if (control.ledger !== undefined && project)
    return (
      <div className="content subpage ct-page">
        <ReceiptDesk gate={control} project={project} board={board} />
      </div>
    )
  return (
    <div className="content subpage ct-page ib-detail">
      <div className="ct-between">
        <button className="secondary" disabled={busy} onClick={back}>
          <ArrowLeft size={15} />
          返回待办
        </button>
        {project && <ReceiptEntry gate={control} />}
        <button className="icon-btn" aria-label="重新核对待办" disabled={busy} onClick={read}>
          <RotateCw size={17} />
        </button>
      </div>
      {project && <Recheck gate={control} project={project} />}
      {!control.delivery && (
        <section className="ct-panel ib-paper">
          <div className="ct-between">
            {project && (
              <span className="ct-route">
                <ProjectMark project={project} />
                <b>{projectTitle(project)}</b>
              </span>
            )}
            <span className="ct-note">
              {inboxSources[item.source]}
              {item.created > 0 && ' · ' + when(item.created)}
            </span>
          </div>
          <h1 tabIndex={-1}>
            {item.action === 'join' ? '需先接入' : item.action === 'answer' ? '答复问题' : '核对审批'}
          </h1>
          {task && (
            <p className="ct-note">
              第 {task.number} 轮 · {task.title}
            </p>
          )}
          {error && (
            <p className="ct-alert" role="alert">
              {error}
            </p>
          )}
          {result ? (
            <p className="ct-receipt" role="status">
              <CircleCheck size={17} />
              {result}
            </p>
          ) : stale ? (
            busy ? (
              <Spinner label="正在等待电脑回执" />
            ) : (
              <InboxTurnChanged />
            )
          ) : offline ? (
            <p role="alert" className="ct-alert">
              {offline} 将重新核对原请求。
            </p>
          ) : !gate ? (
            <Spinner label="正在核对原请求" />
          ) : !valid || expired || !project ? (
            <InboxStale />
          ) : (
            <InboxAction item={item} gate={gate} task={task} project={project} actions={actions} />
          )}
        </section>
      )}
      {project &&
        result &&
        !stale &&
        control.reviewed &&
        !control.delivery &&
        !busy &&
        !error &&
        !offline &&
        next}
    </div>
  )
}
function InboxStale() {
  return (
    <div className="ib-stale ct-stack" role="alert">
      <CircleAlert size={25} />
      <h2>这条待办已失效</h2>
      <p>原请求已处理，或任务与权限已变化。请返回待办重新选择和核对。</p>
    </div>
  )
}
function InboxAction({
  item,
  gate,
  project,
  task,
  actions,
}: {
  item: InboxItem
  gate: Gate
  project: Project
  task?: Task
  actions: TaskActions
}) {
  const { status, desktop, busy, clear } = gate
  const [selection, select] = useState<Selection>()
  const [joined, join] = useState(false)
  const [decision, ask] = useState<{ kind: Decision; request?: string; value?: string }>()
  const waiting = status.jobs.filter((j) => j.state === 'waiting' && j.question)
  const job = waiting.length === 1 ? waiting[0] : undefined
  const q = job?.question
  const terminal = item.source === 'terminal'
  const live = task && status.live?.tasks[task.id]
  const attached = !!(task && desktop && desktop.task === task.id)
  const proof = JSON.stringify([
    status.channel,
    item.action === 'join'
      ? terminal
        ? live
        : desktop?.task
      : item.source === 'desktop'
        ? desktop?.approval
        : [job?.id, q],
  ])
  const [original] = useState(proof)
  if (proof !== original || (!status.local && !gate.enabled)) return <InboxStale />
  if (item.action === 'join') {
    if (!task || task.archived || !['terminal', 'background'].includes(item.source)) return <InboxStale />
    const allowed =
      gate.can(item.kind === 'approval' ? 'approve' : 'execute') &&
      (status.local || !status.resumed) &&
      (terminal
        ? status.live?.host === 'online' && live === item.kind && !desktop && !status.jobs.some(active)
        : attached && desktop && permits(gate, 'join', desktop))
    return (
      <>
        <div className="ib-join ct-stack">
          <h2>
            <Radio size={17} />
            {item.kind === 'input' ? '这轮任务正在等你答复' : '这轮任务正在等待审批'}
          </h2>
          <p>请先核对并接入{terminal ? '共享终端' : 'Codex 后台'}中的原轮次。接入不会发送答复或批准操作。</p>
          <p>接入后返回待办，重新打开对应请求，核对内容再决定。</p>
        </div>
        {allowed ? (
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              clear()
              if (terminal) join(true)
              else if (desktop) select({ action: 'join', snapshot: desktop })
            }}
          >
            核对接入
            <ArrowUpRight size={16} />
          </button>
        ) : (
          <p className="ct-note">当前设备无法接入，请在电脑原窗口核对处理。</p>
        )}
        {allowed && joined && (
          <LiveSheet
            gate={gate}
            task={task}
            project={project}
            linked
            actions={actions}
            close={() => join(false)}
          />
        )}
        {allowed && selection && (
          <DesktopReview
            gate={gate}
            project={project}
            task={task}
            selection={selection}
            close={() => select(undefined)}
          />
        )}
      </>
    )
  }
  if (item.source === 'desktop') {
    if (
      !desktop?.approval?.detail.trim() ||
      !attached ||
      item.action !== 'approve' ||
      item.kind !== 'approval'
    )
      return <InboxStale />
    const review = (action: 'accept' | 'decline') => {
      clear()
      select({ action, snapshot: desktop })
    }
    return (
      <>
        <div className="ct-pending">
          <h3>
            <ShieldCheck size={17} />
            桌面请求
          </h3>
          <pre className="ct-command" dir="ltr">
            {desktop.approval.detail}
          </pre>
          {permits(gate, 'accept', desktop) ? (
            <div className="ct-actions">
              <button className="secondary" disabled={busy} onClick={() => review('decline')}>
                拒绝本次
              </button>
              <button className="primary" disabled={busy} onClick={() => review('accept')}>
                <ShieldCheck size={15} />
                核对并批准
              </button>
            </div>
          ) : (
            <p className="ct-note">请在电脑原窗口核对并处理这次请求。</p>
          )}
        </div>
        {selection && (
          <DesktopReview
            gate={gate}
            project={project}
            task={task}
            selection={selection}
            close={() => select(undefined)}
          />
        )}
      </>
    )
  }
  if (
    !job ||
    !q ||
    (!status.local && status.resumed) ||
    (q.kind === 'input') !== (item.action === 'answer') ||
    (q.kind === 'input') !== (item.kind === 'input')
  )
    return <InboxStale />
  return (
    <>
      {!task && <h2>{job.title}</h2>}
      <Pending
        gate={gate}
        job={job}
        question={q}
        submit={(kind, _, value) => {
          clear()
          ask({ kind, request: q.id, value })
        }}
      />
      {decision && gate.can(item.action === 'answer' ? 'execute' : 'approve') && (
        <DecisionSheet gate={gate} project={project} job={job} {...decision} close={() => ask(undefined)} />
      )}
    </>
  )
}

type Current = Props &
  PinProps & {
    inspected?: () => void
    recent: Recent
    switchTo: (id: string, result?: Status, viewOnly?: boolean) => void
    manual: boolean
    project: Project
    choose: (id: string, compose?: boolean, manual?: boolean, returnTo?: ReturnTarget) => void
    returnTo?: ReturnTarget
    received?: Status
    dashboard?: (focus?: string) => void
    showInbox: (f?: InboxFilter) => void
  }
function ControlProject(props: Current) {
  const { project, local, onChange, refresh } = props
  const route = useContext(CommandContext)
  const selected =
    !props.seed.suggested || !!route?.projects.some((p) => p.trusted && p.project === project.id)
  // A view-only shortcut must not let an automatic return ticket choose a
  // different desktop turn. Ordinary project navigation keeps its own policy.
  const control = useControl(project.id, local, onChange, refresh, selected && !props.manual, props.received)
  const { status, offline, read } = control
  const [tools, place] = useState<HTMLDivElement | null>(null)
  useDraftStatus(status, offline, control.time)
  if (control.ledger !== undefined)
    return <ReceiptDesk gate={control} project={project} board={props.board} />
  if (!status && !offline && !control.delivery) return <Spinner label="正在核对电脑与项目权限" />
  const lost = !status && !!control.delivery
  const focused =
    !!status && (local || control.enabled) && !status.parked && !!(control.desktop || picking(status.pick))
  // Keep the static guide in this project's header across reconnects. Only
  // the controls in the actions slot belong to the current channel.
  const heading = (
    <div className={lost ? 'ct-stack rc-lost' : undefined}>
      <header className={'ct-hero ct-project-hero' + (focused ? ' fc-hero' : '')}>
        <div className="ct-title">
          <div>
            <span className="eyebrow">
              <span className="strokes" /> {lost ? 'DELIVERY LOG' : 'MISSION CONTROL'}
            </span>
            <div className="cg-title">
              <h1>{lost ? '断线核对' : '远程控制'}</h1>
              <ControlGuide />
            </div>
          </div>
          {status && (
            <div className="ct-live">
              <i />
              电脑在线
            </div>
          )}
        </div>
        <OrbitPlate />
        <div className="ct-line" ref={place}>
          {lost && <ReceiptEntry gate={control} />}
        </div>
      </header>
      {lost && (
        <>
          <Recheck gate={control} project={project} />
          <section className="ct-panel">
            <h2>
              <Radio size={17} />
              等候原连接恢复
            </h2>
            <p>保持此页打开。电脑恢复连接后，会用原操作编号查询当前项目的回执。</p>
            <p className="ct-note">如果长时间未连接，请确认电脑处于唤醒状态、星轨仍在运行，且网络可用。</p>
          </section>
        </>
      )}
    </div>
  )
  if (!status)
    return (
      <>
        {heading}
        {!lost && (
          <Empty icon={Radio} title="暂时无法连接任务控制" text={offline}>
            <button className="secondary" onClick={read}>
              <RotateCw size={15} />
              重新检查
            </button>
          </Empty>
        )}
      </>
    )
  const display: Status =
    props.manual && status.auto?.ticket
      ? { ...status, auto: { ...status.auto, state: 'manual', ticket: '' } }
      : status
  return (
    <>
      {heading}
      <Console
        key={status.channel}
        {...props}
        tools={tools}
        focused={focused}
        gate={{ ...control, status: display }}
      />
    </>
  )
}

function Console({
  gate,
  tools,
  focused,
  project,
  board,
  actions,
  seed,
  inspected,
  local,
  choose,
  dashboard,
  recent,
  pins,
  setPins,
  switchTo,
  returnTo,
  onChange,
  showInbox,
}: Current & { gate: Gate; tools: HTMLDivElement | null; focused: boolean }) {
  const { enabled, status, busy, notice, error, clear, can, time, desktop } = gate
  const [switching, quick] = useState(false)
  const limited = !local && status.resumed
  const trusted = trustedPhone(gate)
  const picker = !status.parked && (
    <DesktopPicker
      gate={gate}
      project={project}
      board={board}
      globalSwitch={!!dashboard && !local && enabled}
    />
  )
  const routing = picking(status.pick)
  const [form, compose] = useState<ControlSeed | undefined>(() =>
    !limited && seed.compose && !desktop && can('execute') && !notice && !error ? seed : undefined,
  )
  const route = useContext(CommandContext)
  const linked =
    status.other || route?.projects.find((p) => p.enabled && !p.parked && p.project !== project.id)?.project
  const temporary = board.projects.find(
    (p) => p.id === (status.temporaryProject || (status.parked ? project.id : '')),
  )
  const temporaryUntil = status.temporaryUntil || (status.parked ? status.until : 0)
  const retained =
    enabled &&
    status.resumed &&
    temporary &&
    temporary.id !== project.id &&
    status.temporaryUntil &&
    !gate.offline &&
    !document.hidden &&
    route?.local === status.local
      ? route.projects.find(
          (row) =>
            row.parked &&
            row.enabled &&
            row.project === temporary.id &&
            row.temporaryUntil === temporaryUntil &&
            row.observedAt !== undefined &&
            performance.now() - row.observedAt < 10000,
        )
      : undefined
  const activity =
    retained &&
    [
      retained.waiting > 0 && '待确认 ' + retained.waiting,
      retained.running > 0 && '执行中 ' + retained.running,
      retained.queued > 0 && '排队 ' + retained.queued,
      retained.paused && '队列已暂停',
    ]
      .filter(Boolean)
      .join(' · ')
  const granted = board.projects.find((p) => p.id === linked)
  const known = new Set(route?.projects.filter((p) => p.trusted).map((p) => p.project))
  const automatic = new Set(route?.projects.filter((p) => p.automatic).map((p) => p.project))
  if (status.auto?.enabled) automatic.add(project.id)
  else automatic.delete(project.id)
  if (trusted) known.add(project.id)
  else known.delete(project.id)
  const candidates = board.projects
    .filter((p) => p.id !== 'unassigned')
    .sort((a, b) => Number(known.has(b.id)) - Number(known.has(a.id)))
  const [access, grant] = useState(false)
  const [decision, ask] = useState<{ job?: string; request?: string; kind: Decision; value?: string }>()
  const [showLog, toggleLog] = useState(false)
  const [limit, more] = useState(5)
  const threads = useMemo(() => latestThreads(board.tasks, project.id), [board.tasks, project.id])
  const live = status.jobs.find(active)
  const queue = status.jobs.filter((j) => j.state === 'queued')
  const latest = status.jobs.filter((j) => !active(j) && j.state !== 'queued')
  const point = !live && !desktop ? latest.find((job) => job.state === 'paused' && !job.recovered) : undefined
  const history = latest.filter((j) => j !== point)
  const others = threads.filter((t) => t.state === 'running' && !t.archived && t.thread !== live?.thread)
  const desktopTask = desktop && board.tasks.find((t) => t.project === project.id && t.id === desktop.task)
  const external = (
    <LiveTasks
      gate={gate}
      project={project}
      tasks={others.filter((t) => t.id !== desktop?.task)}
      inspect={seed.inspect ? seed.task : undefined}
      actions={actions}
    />
  )
  const target = decision?.job ? status.jobs.find((j) => j.id === decision.job) : undefined
  const submit = (kind: Decision, job?: Job, value?: string) => {
    clear()
    ask({ kind, job: job?.id, request: job?.question?.id, value })
  }
  const open = (next: ControlSeed = {}) => {
    clear()
    compose(next)
  }
  const manage = () => {
    clear()
    grant(true)
  }
  const permitted = local || enabled
  // A task-detail link requests one inspection. Wait for access, then let
  // LiveTasks own its open sheet. Reconnection must not reopen it.
  useEffect(() => {
    if (permitted && !limited) inspected?.()
  }, [permitted, limited, inspected])
  const side = <AccessCard focus={granted} gate={gate} project={project} grant={manage} choose={choose} />
  const source = (job: Job) => (job.thread ? threads.find((t) => t.thread === job.thread) : undefined)
  const decisions = decision && (
    <DecisionSheet
      gate={gate}
      project={project}
      job={target}
      request={decision.request}
      kind={decision.kind}
      value={decision.value}
      close={() => ask(undefined)}
    />
  )
  const toolbar = (
    <div className="ct-toolbar">
      {route?.inbox !== undefined && <InboxEntry count={route.inbox} show={showInbox} busy={busy} />}
      <ReceiptEntry gate={gate} />
      {dashboard && (
        <button className="secondary hb-back" disabled={busy} onClick={() => dashboard()}>
          <LayoutGrid size={15} />
          全项目任务台
        </button>
      )}
      <Choice
        title="切换控制项目"
        selected={project.id}
        select={choose}
        locked={busy}
        before={<ProjectMark project={project} />}
      >
        {candidates.map((p) => (
          <option key={p.id} value={p.id}>
            {projectTitle(p)}
            {(
              p.id === project.id
                ? status.parked
                : route?.projects.some((entry) => entry.project === p.id && entry.parked)
            )
              ? ' · 临时控制已保留'
              : project.id === p.id && status.auto?.paused
                ? ' · 接管暂停'
                : automatic.has(p.id)
                  ? ' · 自动接管'
                  : known.has(p.id)
                    ? ' · 已信任'
                    : ''}
          </option>
        ))}
      </Choice>
      {permitted && (
        <div className="ct-line">
          {enabled && !local && (
            <span className="ct-meta">
              <Clock3 size={14} />
              {status.parked
                ? '临时控制 · ' + when(status.until) + ' 到期'
                : limited
                  ? '本次接管至 ' + when(status.until)
                  : Math.ceil((status.until - time) / 60000) + ' 分钟后到期'}
            </span>
          )}
          {limited ? (
            <span className="ct-meta">
              <ShieldCheck size={15} />
              仅桌面接管
            </span>
          ) : (
            <>
              <span className="ct-meta">
                <ListOrdered size={15} />
                {queue.length} 排队
              </span>
              <span className="ct-meta">
                <History size={14} />
                {history.length} 已结束
              </span>
            </>
          )}
          <button
            className="icon-btn"
            aria-label="同步控制状态"
            title="同步控制状态"
            disabled={busy}
            onClick={gate.read}
          >
            <RotateCw size={16} />
          </button>
        </div>
      )}
    </div>
  )
  const temporaryNotice = temporary &&
    temporaryUntil > time &&
    (status.parked || temporary.id !== project.id) && (
      <TemporaryBanner
        compact={focused}
        project={temporary}
        until={temporaryUntil}
        now={time}
        state={status.parked ? 'parked' : enabled ? 'retained' : 'other'}
        summary={
          !local && status.parked && returnTo ? (
            <ReturnControl
              gate={gate}
              target={returnTo}
              open={(result) => switchTo(returnTo.project, result, true)}
            />
          ) : (
            activity && (
              <div className="kp-status" data-waiting={!!retained?.waiting}>
                {activity}
              </div>
            )
          )
        }
        busy={busy}
        review={
          status.parked
            ? undefined
            : () => choose(temporary.id, false, true, rememberControl(status, board, time))
        }
        locate={dashboard && (status.parked || !enabled) ? () => dashboard(project.id) : undefined}
        canReturn={
          !!(status.desktop?.selectable && status.desktop.lockAccess && status.rights.includes('execute'))
        }
      />
    )
  const automaticStatus = !status.parked &&
    trusted &&
    status.auto?.enabled &&
    !status.pick?.phase &&
    !canPick(gate) && (
      <AutoProgress
        gate={gate}
        task={board.tasks.find((t) => t.project === project.id && t.id === status.auto?.task)}
      />
    )
  const readyAuto = focused && status.auto?.state === 'ready' && !gate.autoFailure
  return (
    <>
      {tools &&
        createPortal(
          <>
            {!local && dashboard && enabled && (
              <button
                className="primary qs-open"
                disabled={busy || !!gate.delivery}
                onClick={() => quick(true)}
              >
                <ArrowRightLeft size={16} />
                跨项目切换
              </button>
            )}
            {local && (enabled || !trusted) && (
              <button className="secondary ct-setup" onClick={manage} disabled={busy}>
                <ShieldCheck size={16} />
                手机授权
              </button>
            )}
            {!limited && !desktop && can('execute') && (
              <button className="primary" onClick={() => open()} disabled={busy}>
                <Plus size={17} />
                新建任务
              </button>
            )}
          </>,
          tools,
        )}
      {switching && !local && (
        <QuickSwitch
          showResult={(task) => {
            quick(false)
            actions.open(task, 'result')
          }}
          board={board}
          recent={recent}
          pins={pins}
          setPins={setPins}
          onChange={onChange}
          open={switchTo}
          close={() => quick(false)}
        />
      )}

      {!focused && toolbar}
      {!focused && temporaryNotice}
      {enabled && !status.resumed && !status.parked && <ExpiryNotice until={status.until} now={time} />}
      <Recheck gate={gate} project={project} />
      {!permitted && (canPick(gate) || status.pick?.phase) ? (
        <div className="ct-grid pk-grid">
          <div className="ct-stack">
            {error && (
              <div role="alert" className="ct-alert">
                {error}
              </div>
            )}
            {picker}
          </div>
          {trusted && <DesktopTrust gate={gate} project={project} other={granted} choose={choose} />}
        </div>
      ) : !permitted && trusted ? (
        <DesktopTrust gate={gate} project={project} other={granted} choose={choose} />
      ) : !permitted ? (
        <div className="ct-panel ct-locked">
          <Empty
            icon={LockKeyhole}
            title="此项目仅可查看"
            text="请在电脑的「远程控制」中选择本项目，点「手机授权」，核对设备、权限和时长。原有查看、对话和协作授权互相独立。"
          >
            {granted && (
              <button className="primary" onClick={() => choose(granted.id)}>
                前往已授权项目 <ArrowUpRight size={15} />
              </button>
            )}
            {!granted &&
              candidates
                .filter((p) => known.has(p.id))
                .slice(0, 1)
                .map((p) => (
                  <button key={p.id} className="primary" onClick={() => choose(p.id)}>
                    前往已信任项目 <ArrowUpRight size={15} />
                  </button>
                ))}
            <button className="secondary" onClick={gate.read}>
              <RotateCw size={15} />
              检查授权
            </button>
          </Empty>
          <div className="lv-locked-info">
            <p className="ct-note">
              锁屏接管需在电脑上单独开启。已与官方应用配对时，可打开手机 Codex 选择主机和原对话。
            </p>
            {!status.local && <MobileCodex />}
            <OfficialGuide />
          </div>
        </div>
      ) : (
        <>
          {error && !form && !access && !decision && (
            <div role="alert" className="ct-alert">
              <CircleAlert size={16} />
              {error}
              <button className="icon-btn" onClick={clear} aria-label="收起提示">
                <X size={16} />
              </button>
            </div>
          )}
          {notice && (
            <div className="ct-receipt" role="status">
              <BadgeCheck size={16} />
              {notice}
              <button className="icon-btn" onClick={clear} aria-label="收起回执">
                <X size={15} />
              </button>
            </div>
          )}
          <div className={'ct-grid' + (focused ? ' fc-grid' : '')}>
            <div className="ct-stack ct-main">
              {!readyAuto && automaticStatus}
              {!status.parked && !routing && (desktop || !canPick(gate)) && (
                <DesktopCard
                  gate={gate}
                  project={project}
                  task={desktopTask}
                  candidates={others.filter((t) => !status.live?.tasks[t.id])}
                  actions={actions}
                  grant={manage}
                />
              )}
              {picker}
              {readyAuto && automaticStatus}
              {focused && temporaryNotice}
              {focused && (
                <nav className="fc-nav" aria-label="项目与控制工具">
                  {toolbar}
                </nav>
              )}
              {limited ? (
                !desktop &&
                !canPick(gate) &&
                !routing &&
                !status.auto?.enabled &&
                !others.some((t) => !status.live?.tasks[t.id]) && (
                  <section className="ct-panel ct-ready">
                    <div className="ct-radar">
                      <Radio size={26} />
                    </div>
                    <div>
                      <h2>暂未发现桌面任务</h2>
                      <p className="ct-note">
                        请在电脑 Codex 中运行此项目的任务。星轨会同步状态，等待你选择对话。
                      </p>
                    </div>
                  </section>
                )
              ) : (
                <>
                  {live ? (
                    <Active
                      key={live.id}
                      job={live}
                      gate={gate}
                      submit={submit}
                      actions={actions}
                      task={source(live)}
                    />
                  ) : point ? (
                    <section className="ct-panel lv-point">
                      <Result
                        key={point.id}
                        job={point}
                        task={source(point)}
                        gate={gate}
                        actions={actions}
                        project={project}
                        open={open}
                      />
                    </section>
                  ) : (!others.length && !desktop) || status.paused || queue.length > 0 ? (
                    <section className="ct-panel ct-ready">
                      <div className="ct-radar">
                        <Radio size={26} />
                      </div>
                      <div>
                        <h2>
                          {status.paused ? '队列已暂停' : queue.length ? '等待电脑调度' : '当前项目空闲'}
                        </h2>
                        <p className="ct-note">
                          {status.paused
                            ? '恢复后，电脑将按顺序执行等待中的任务。'
                            : queue.length
                              ? '任务将在当前项目逐一启动。'
                              : status.live?.host === 'online'
                                ? '在共享终端发起对话，稍后可在这里接入执行中的任务。'
                                : '在这台电脑的 Codex 中执行任务，或从已有对话继续。'}
                        </p>
                      </div>
                      {!desktop && can('execute') && !status.paused && !queue.length && (
                        <button className="secondary" onClick={() => open({ mode: 'resume' })}>
                          <MessageSquarePlus size={15} />
                          继续对话
                        </button>
                      )}
                    </section>
                  ) : null}
                  {external}
                  {(!desktop || !!queue.length) && <Queue jobs={queue} gate={gate} submit={submit} />}
                  {(!desktop || !!history.length) && (
                    <section className="ct-panel ct-history">
                      <div className="ct-between">
                        <h2>
                          <History size={18} />
                          最近任务
                        </h2>
                        <span className="ct-muted">本次运行</span>
                      </div>
                      {!history.length && (
                        <p className="ct-note">
                          任务结束后在这里核对结果。已同步的 Codex 对话可在项目时间轴中回看。
                        </p>
                      )}
                      {history.slice(0, limit).map((job) => (
                        <Result
                          key={job.id}
                          project={project}
                          job={job}
                          task={source(job)}
                          gate={gate}
                          open={open}
                          actions={actions}
                        />
                      ))}
                      {history.length > limit && (
                        <button className="text-link" onClick={() => more(limit + 5)}>
                          查看更多
                          <ChevronDown size={15} />
                        </button>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
            <aside className="ct-stack ct-rail">
              {side}
              {!limited && <TerminalCard gate={gate} project={project} />}
              {!limited && (
                <section className="ct-panel">
                  <div className="ct-between">
                    <h2>
                      <Activity size={17} />
                      操作记录
                    </h2>
                    {status.log.length > 5 && (
                      <button className="text-link" onClick={() => toggleLog(!showLog)}>
                        {showLog ? '收起' : '全部记录'}
                      </button>
                    )}
                  </div>
                  {!status.log.length ? (
                    <p className="ct-note">本次运行还没有控制操作。</p>
                  ) : (
                    <ol className="ct-log">
                      {status.log.slice(0, showLog ? status.log.length : 5).map((entry, i) => (
                        <li key={i}>
                          {entry.mobile ? (
                            <Smartphone size={15} aria-label="手机" />
                          ) : (
                            <Monitor size={15} aria-label="电脑" />
                          )}
                          <span>{entry.label}</span>
                          <time title={fullDate(entry.created)}>{when(entry.created, true)}</time>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              )}
              <p className="ct-note ct-about">
                <LockKeyhole size={15} />
                {limited
                  ? status.pick?.phase
                    ? '确认接管后，电脑将继续核对所选任务。手机切到后台不会中止核对，返回后可查看结果。'
                    : status.auto?.enabled
                      ? '自动接管仅在手机前台打开本项目控制页时发起。指令和审批都需要你确认。'
                      : '断线后只同步状态，不会自动重发操作。授权到期或服务重启后，需在信任期内手动恢复接管。'
                  : '桌面接管仅对已连接的对话生效。无法核对的审批请回原窗口处理。重启会清空星轨队列、暂停点和操作记录。'}
              </p>
            </aside>
          </div>
          {!limited && form && !desktop && can('execute') && (
            <ControlForm
              gate={gate}
              project={project}
              seed={form}
              board={board}
              choose={(id) => choose(id, true)}
              close={() => compose(undefined)}
            />
          )}
          {access && local && (enabled || !trusted) && (
            <AccessSheet
              focus={granted}
              gate={gate}
              project={project}
              close={() => grant(false)}
              choose={(id) => {
                grant(false)
                choose(id)
              }}
            />
          )}
          {!limited && decisions}
        </>
      )}
    </>
  )
}

function AccessCard({
  focus,
  gate,
  project,
  grant,
  choose,
}: {
  gate: Gate
  project: Project
  focus?: Project
  grant: () => void
  choose: (id: string) => void
}) {
  const { status, enabled, busy, time } = gate
  const offer = currentOffer(status, time)
  const device = status.devices.find((d) => d.id === status.device)
  if (!status.local && status.resumed && trustedPhone(gate))
    return <DesktopTrust gate={gate} project={project} choose={choose} />
  return (
    <section className="ct-panel ct-pass">
      <div className="ct-between">
        <h2>
          <ShieldCheck size={18} />
          手机控制
        </h2>
        <span className="ct-state" data-lit={enabled}>
          {enabled ? (status.parked ? '临时控制已保留' : status.resumed ? '仅桌面接管' : '已授权') : '未开启'}
        </span>
      </div>
      {enabled ? (
        <>
          <div className="ct-line">
            <Smartphone size={16} />
            <b>{status.local ? deviceTitle(device) || '已授权设备' : '本设备'}</b>
            <span className="ct-muted">
              {when(status.until)} 到期 · 剩余 {Math.ceil((status.until - time) / 60000)} 分钟
            </span>
          </div>
          {!status.resumed && (
            <div className="ct-pills">
              {status.rights.map((r) => (
                <span key={r}>
                  <Check size={13} />
                  {rights[r]}
                </span>
              ))}
            </div>
          )}
          {status.local && (
            <button className="secondary" disabled={busy} onClick={grant}>
              管理授权
            </button>
          )}
          {(!status.resumed || status.local) && (
            <DesktopPermission
              gate={gate}
              project={project}
              key={'desktop:' + status.device + ':' + status.until}
            />
          )}
          {!status.resumed && <MessagePermission gate={gate} key={status.device + ':' + status.until} />}
        </>
      ) : status.other ? (
        <>
          {offer && focus && offer.project === focus.id ? (
            <Alongside target={project} focus={focus} offer={offer} grant={busy ? undefined : grant} />
          ) : (
            <p className="ct-note">
              {status.temporaryProject && trustedPhone(gate)
                ? '同一台手机可在全项目任务台选择可用任务。临时授权保留至原到期时间。'
                : '另一项目已开放手机控制。请前往已授权项目核对当前状态。'}
            </p>
          )}
          <button className="secondary" disabled={busy} onClick={() => choose(status.other)}>
            前往已授权项目
            <ArrowUpRight size={15} />
          </button>
        </>
      ) : trustedPhone(gate) ? (
        <p className="ct-note">
          {status.auto?.enabled
            ? '自动接管仅在手机前台打开本项目控制页时生效。'
            : '此手机可手动恢复桌面接管。'}
          如需更换设备或调整权限，请先移除信任。
        </p>
      ) : (
        <>
          <p className="ct-note">单独指定一台已批准的 Tailscale 设备，选择可以操作的内容和时长。</p>
          <button className="secondary" disabled={busy} onClick={grant}>
            <Smartphone size={15} />
            开启手机控制
          </button>
        </>
      )}
      <DesktopTrust gate={gate} project={project} choose={choose} />
    </section>
  )
}

const rightText: Record<Right, string> = {
  execute: '新建、续聊、分支、恢复任务、追加指令和答复',
  interrupt: '暂停或中断本轮，调整、暂停或取消排队',
  approve: '处理命令、文件等操作请求，可单次允许或拒绝',
}

function AccessSheet({
  project,
  focus,
  gate,
  close,
  choose,
}: {
  project: Project
  focus?: Project
  gate: Gate
  close: () => void
  choose: (id: string) => void
}) {
  const { busy, status, enabled, act } = gate
  const { offer, stale } = useAccessContext(gate, focus)
  const [deadline, freeze] = useState(0)
  const [peer, pick] = useState(() =>
    offer
      ? status.devices.find((d) => d.id === offer.device)
      : !enabled && status.devices.length === 1
        ? status.devices[0]
        : undefined,
  )
  const id = peer?.id ?? ''
  const [minutes, setDuration] = useState('30')
  const [selected, setRights] = useState<Right[]>(offer ? [] : ['execute'])
  const [verify, review] = useState(false)
  const available = status.devices.find((d) => d.id === id)
  const samePeer = useDeviceStampReview(peer && deviceStamp(peer), available)
  const activeDevice = status.devices.find((d) => d.id === status.device)
  const other = !offer && status.other
  const allowed = !!available && selected.length > 0 && !busy && (!offer || !verify || deadline > gate.time)
  const sameProject = useOpenedProject(project)
  if (stale || !sameProject || !samePeer)
    return (
      <Sheet
        icon={ShieldCheck}
        title="手机控制授权"
        busy={busy}
        close={close}
        footer={
          <button className="secondary" onClick={close} disabled={busy}>
            返回控制
          </button>
        }
      >
        <p role="alert">授权、设备或连接已变化，原确认已失效。请返回核对最新状态。</p>
      </Sheet>
    )
  return (
    <Sheet
      title="手机控制授权"
      icon={ShieldCheck}
      busy={busy}
      close={close}
      error={gate.error}
      footer={
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              gate.clear()
              if (verify) review(false)
              else close()
            }}
          >
            {verify ? '返回修改' : '取消'}
          </button>
          {enabled ? (
            <button
              className="primary danger"
              disabled={busy}
              onClick={async () => {
                if (await act('disable', {}, '已关闭控制，原有查看授权保留')) close()
              }}
            >
              关闭手机控制
            </button>
          ) : other ? (
            <button className="primary" onClick={() => choose(other)}>
              前往已授权项目
            </button>
          ) : (
            <button
              className="primary"
              disabled={!allowed}
              onClick={async () => {
                if (!verify) {
                  if (offer) freeze(gate.time + Number(minutes) * 60000)
                  return review(true)
                }
                if (offer) {
                  if (
                    await act(
                      'enable/alongside',
                      {
                        device: id,
                        minutes: Number(minutes),
                        rights: selected,
                        until: deadline,
                        confirm: true,
                        ticket: offer.ticket,
                        focus: offer.project,
                        focusUntil: offer.until,
                      },
                      '已开启临时控制，原桌面授权保留',
                    )
                  )
                    close()
                  return
                }
                if (
                  await act(
                    'enable',
                    { device: id, minutes: Number(minutes), rights: selected, confirm: true },
                    '已开启手机控制',
                  )
                )
                  close()
              }}
            >
              {verify ? (offer ? '确认另开临时控制' : '确认授权') : '核对权限'}
            </button>
          )}
        </>
      }
    >
      <div className="ct-route">
        <ProjectMark project={project} />
        <strong>{projectTitle(project)}</strong>
      </div>
      {enabled ? (
        <>
          <h3>
            <Smartphone size={16} />
            {deviceTitle(activeDevice) || '已授权设备'} · {when(status.until)} 到期
          </h3>
          <div className="ct-pills">
            {status.rights.map((r) => (
              <span key={r}>{status.resumed ? desktopRights[r] : rights[r]}</span>
            ))}
          </div>
          <div className="ct-alert">
            <CircleAlert size={16} />
            关闭后将请求中断本项目中手机发起的任务，并取消它在本项目的排队项。电脑发起的任务保留。
            {status.parked && '其他项目的桌面接管不受影响。'}
            {trustedPhone(gate) && '同时移除此项目的手机信任。'}
          </div>
        </>
      ) : other ? (
        <p>另一项目已启用手机控制，请先在对应项目中核对授权。</p>
      ) : !status.devices.length ? (
        <p>请先在电脑「手机访问 → 外出访问」批准自己的 Tailscale 设备。局域网临时配对只能查看。</p>
      ) : (
        <>
          {offer && focus && (
            <Alongside target={project} offer={offer} focus={focus} until={verify ? deadline : undefined} />
          )}
          {offer && offer.expires - gate.time < 30000 && (
            <p className="ct-note">
              本次核对还剩 {Math.max(1, Math.ceil((offer.expires - gate.time) / 1000))}{' '}
              秒。失效后请关闭并重新打开授权页。
            </p>
          )}
          {verify ? (
            <div className="ct-stack">
              {available ? (
                <h3>
                  <Smartphone size={16} />
                  {deviceTitle(available)} · {available.os} · {minutes} 分钟
                </h3>
              ) : (
                <p role="alert">选定设备已不可用，请返回重新选择。</p>
              )}
              {selected.map((r) => (
                <p key={r}>
                  <b>{rights[r]}　</b>
                  {rightText[r]}
                </p>
              ))}
            </div>
          ) : (
            <>
              <div className="ct-split">
                <Choice
                  title="控制设备"
                  label="控制设备"
                  selected={available ? id : ''}
                  locked={!!offer}
                  select={(value) => pick(status.devices.find((d) => d.id === value))}
                >
                  <option value="">选择外出设备</option>
                  {status.devices
                    .filter((d) => !offer || d.id === offer.device)
                    .map((d) => (
                      <option value={d.id} key={d.id}>
                        {deviceTitle(d)} · {d.os}
                      </option>
                    ))}
                </Choice>
                <Choice title="控制时长" label="有效期" selected={minutes} select={setDuration}>
                  <option value="30">30 分钟</option>
                  <option value="120">2 小时</option>
                  <option value="480">8 小时</option>
                </Choice>
              </div>
              <div className="ct-stack">
                {(Object.keys(rights) as Right[]).map((r) => (
                  <label className="ct-check" key={r}>
                    <input
                      type="checkbox"
                      checked={selected.includes(r)}
                      aria-label={rights[r]}
                      onChange={() =>
                        setRights(selected.includes(r) ? selected.filter((p) => p !== r) : [...selected, r])
                      }
                    />
                    <span>
                      <b>{rights[r]}</b>
                      <small>{rightText[r]}</small>
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="ct-alert">
            <CircleAlert size={16} />
            设备可查看本项目全部控制任务，也能接入共享终端，按授权操作电脑和手机发起的任务。电脑可能读取项目外文件，本机插件、钩子与
            MCP 也可能生效。
          </div>
          <p className="ct-note">
            到期或撤销后，手机发起的星轨执行会请求中断，排队任务会取消。桌面任务保持运行。桌面连接、手机选任务、锁屏接管和下一轮留言都需在电脑另行确认。
          </p>
        </>
      )}
    </Sheet>
  )
}

const decisions = {
  pause: ['暂停项目队列', '确认暂停', '已暂停后续排队，当前轮次继续执行'],
  resume: ['恢复项目队列', '确认恢复', '已恢复本项目队列'],
  cancel: ['取消排队任务', '确认取消排队', '已取消本次排队'],
  suspend: ['暂停当前任务', '确认暂停任务', '已请求暂停，等待电脑确认恢复点。'],
  interrupt: ['中断当前轮次', '确认中断', '中断请求已送达，请等待电脑确认'],
  steer: ['追加指令', '确认追加', '追加指令已送达'],
  accept: ['核对操作', '仅允许这一次', '已提交本次允许决定，请等待电脑处理'],
  decline: ['拒绝操作', '确认拒绝', '已提交拒绝决定，请等待电脑处理'],
  answer: ['核对答复', '确认答复', '答复已送达'],
}
type Decision = keyof typeof decisions
type Submit = (kind: Decision, job?: Job, value?: string) => void

function DecisionSheet({
  gate,
  project,
  job,
  kind,
  request,
  value,
  close,
}: {
  gate: Gate
  project: Project
  job?: Job
  kind: Decision
  request?: string
  value?: string
  close: () => void
}) {
  const { status, act, busy } = gate
  const [title, label, hint] = decisions[kind]
  const question = job?.question
  const review = ['accept', 'decline', 'answer'].includes(kind)
  const [text, edit] = useState(value || '')
  const [check, verify] = useState(false)
  const paused = kind === 'resume' || kind === 'pause'
  const valid =
    useOpenedProject(project) &&
    (paused
      ? status.paused === (kind === 'resume')
      : job &&
        (review
          ? question && question.id === request
          : kind === 'cancel'
            ? job.state === 'queued'
            : kind === 'suspend'
              ? !!job.point && ['running', 'waiting'].includes(job.state)
              : kind === 'steer'
                ? job.state === 'running'
                : active(job) && job.state !== 'stopping'))
  async function confirm() {
    if (!valid || busy) return
    if (kind === 'steer' && !check) {
      verify(true)
      return
    }
    let ok = false
    if (paused) ok = await act('pause', { paused: kind === 'pause' }, hint)
    else if (job && review)
      ok = await act(
        'respond',
        { id: job.id, request, decision: kind, answer: kind === 'answer' ? text.trim() : '' },
        hint,
      )
    else if (job) ok = await act(kind, { id: job.id, ...(kind === 'steer' && { text: text.trim() }) }, hint)
    if (ok) close()
  }
  return (
    <Sheet
      title={title}
      icon={review ? ShieldCheck : kind === 'steer' ? MessageSquarePlus : OctagonPause}
      close={close}
      busy={busy}
      error={gate.error}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={() => (check ? verify(false) : close())}>
            {check ? '返回修改' : '返回'}
          </button>
          {valid && (
            <button
              className={
                'primary' + (['interrupt', 'cancel', 'accept', 'decline'].includes(kind) ? ' danger' : '')
              }
              disabled={busy || (kind === 'steer' && !text.trim())}
              onClick={confirm}
            >
              {kind === 'steer' && !check ? '预览指令' : label}
            </button>
          )}
        </>
      }
    >
      <div className="ct-route">
        <ProjectMark project={project} />
        <b>{projectTitle(project)}</b>
        {job && <span> · {job.mobile ? '手机' : '电脑'}发起</span>}
      </div>
      {job && <h3>{job.title}</h3>}
      {!valid ? (
        <p role="alert">请求已处理或任务状态已变化。请返回查看最新进度。</p>
      ) : review && question ? (
        <>
          <QuestionBody question={question} />
          {kind === 'answer' ? (
            <div className="ct-preview">{text}</div>
          ) : kind === 'accept' ? (
            <div className="ct-alert">
              <CircleAlert size={16} />
              仅允许上方这次请求。沙箱外操作可能影响项目外的文件或服务。如无法核实全部操作，请返回并拒绝。
            </div>
          ) : (
            <p>本次请求将被拒绝。Codex 可能通过其他方式继续工作。</p>
          )}
        </>
      ) : kind === 'suspend' ? (
        <>
          <div className="ct-progress">
            <OctagonPause size={17} />
            <p>中断当前轮次并暂停本项目的星轨队列。收到中断确认后，星轨会保留一个恢复点。</p>
          </div>
          <p>已执行的操作不会撤销。恢复时将在同一对话另起一轮，无法冻结运行中的进程。</p>
          <p className="ct-note">重启星轨或原对话出现新进度后，恢复点会失效。原生队列中的留言须另行撤回。</p>
        </>
      ) : kind === 'interrupt' ? (
        <p>将请求中断当前轮次。已发生的更改不会自动撤销。中断完成后可核对进度，在原会话发起下一轮接着做。</p>
      ) : kind === 'cancel' ? (
        <p>这项任务将从队列移除，不影响已执行的工作。</p>
      ) : kind === 'pause' ? (
        <p>只暂停本项目后续的排队任务，当前轮次仍会继续执行。</p>
      ) : kind === 'resume' ? (
        <p>
          当项目空闲时，队列中的 {status.jobs.filter((j) => j.state === 'queued').length}{' '}
          项任务将按顺序自动启动，使用当前账号额度。
        </p>
      ) : check ? (
        <>
          <div className="ct-preview">{text}</div>
          <p className="ct-note">这条指令将直接加入当前执行的轮次。</p>
        </>
      ) : (
        <textarea
          aria-label="追加内容"
          value={text}
          onChange={(e) => edit(e.target.value)}
          rows={5}
          maxLength={2000}
          placeholder="补充本轮要求，例如保留现有配色…"
        />
      )}
    </Sheet>
  )
}

function QuestionBody({ question: q }: { question: Question }) {
  const Icon = q.kind === 'input' ? CircleHelp : q.kind === 'command' ? Terminal : ShieldCheck
  return (
    <div className="ct-stack">
      <div className="ct-line">
        <Icon size={16} />
        <b>{q.title || questionTypes[q.kind]}</b>
      </div>
      {!!q.detail && (
        <pre className="ct-command" dir="ltr">
          {q.detail}
        </pre>
      )}
    </div>
  )
}

function Pending({
  gate,
  question: q,
  job,
  submit,
}: {
  gate: Gate
  question: Question
  job: Job
  submit: Submit
}) {
  const [answer, edit] = useState('')
  const input = q.kind === 'input'
  const allowed = gate.can(input ? 'execute' : 'approve')
  return (
    <div className="ct-pending">
      <QuestionBody question={q} />
      {!allowed ? (
        <p>请在电脑处理，此设备没有{input ? '答复' : '审批'}权限。</p>
      ) : input ? (
        <div className="ct-stack">
          {!!q.options.length && (
            <div className="ct-line">
              {q.options.map((o, index) => (
                <button className="secondary" key={index} onClick={() => edit(o)} aria-pressed={answer === o}>
                  {o}
                </button>
              ))}
            </div>
          )}
          <textarea
            aria-label="补充答复"
            value={answer}
            onChange={(e) => edit(e.target.value)}
            maxLength={2000}
            rows={2}
            placeholder="补充说明，请勿发送口令或敏感信息"
          />
          <button
            className="primary"
            disabled={!answer.trim() || gate.busy || answer.length > 2000}
            onClick={() => submit('answer', job, answer)}
          >
            预览答复
          </button>
        </div>
      ) : (
        <div className="ct-actions">
          <button className="secondary" disabled={gate.busy} onClick={() => submit('decline', job)}>
            拒绝
          </button>
          <button className="primary" disabled={gate.busy} onClick={() => submit('accept', job)}>
            <ShieldCheck size={15} />
            核对并批准
          </button>
        </div>
      )}
    </div>
  )
}
function Metadata({ job }: { job: Job }) {
  return (
    <div className="ct-meta">
      <span>
        {job.mobile ? <Smartphone size={14} /> : <Monitor size={14} />}
        {job.mobile ? '手机' : '电脑'}
        {job.mode === 'attach' ? '接入' : '发起'}
      </span>
      <span>
        {job.background
          ? 'Codex 后台'
          : job.handoff
            ? job.mode === 'fork'
              ? '星轨后台分支'
              : '星轨后台续接'
            : job.mode === 'attach'
              ? '共享终端'
              : modes[job.mode]}
      </span>
      <span>
        {job.mode === 'attach'
          ? job.background
            ? '沿用原权限'
            : '沿用终端权限'
          : job.write
            ? '项目可写'
            : '只读分析'}
      </span>
      {job.caption && (
        <span>
          <FileImage size={14} />
          {job.caption}
        </span>
      )}
      <time title={fullDate(job.created)}>{when(job.created)}</time>
    </div>
  )
}

function Active({
  gate,
  job,
  submit,
  task,
  actions,
}: {
  gate: Gate
  job: Job
  submit: Submit
  task?: Task
  actions: TaskActions
}) {
  return (
    <section className="ct-panel ct-active" data-waiting={!!job.question}>
      <div className="ct-between">
        <h2>
          <span className="ct-stage">
            <i />
            {job.question ? (job.question.kind === 'input' ? '等待你答复' : '等待你确认') : states[job.state]}
          </span>
          {job.question && <small>{questionTypes[job.question.kind]}</small>}
        </h2>
        <time title={fullDate(job.updated)} className="ct-muted">
          {relative(job.updated, gate.time)}更新
        </time>
      </div>
      <div className="ct-stack">
        <h3>{job.title}</h3>
        <Metadata job={job} />
        {!job.shared && (job.mode !== 'attach' || job.background) && (
          <p className="ct-note">
            <Server size={15} />
            后台控制 · 可锁屏或最小化，请保持电脑唤醒、联网。操作 Windows 桌面仍需解锁。
          </p>
        )}
        {job.title !== job.prompt && (
          <details>
            <summary>查看完整要求</summary>
            <p className="ct-preview">{job.prompt}</p>
          </details>
        )}
      </div>
      {job.question ? (
        <Pending gate={gate} key={job.question.id} question={job.question} job={job} submit={submit} />
      ) : (
        <div className="ct-progress">
          <Activity size={17} />
          <p>{job.text || '等待读取本轮进展…'}</p>
        </div>
      )}
      <div className="ct-line lv-actions">
        {gate.can('execute') && job.state === 'running' && (
          <button className="primary" disabled={gate.busy} onClick={() => submit('steer', job)}>
            <MessageSquarePlus size={15} />
            追加指令
          </button>
        )}
        {gate.can('interrupt') && !!job.point && (job.state === 'running' || job.state === 'waiting') && (
          <button className="secondary" disabled={gate.busy} onClick={() => submit('suspend', job)}>
            <Pause size={15} />
            暂停任务
          </button>
        )}
        {gate.can('interrupt') && job.state !== 'stopping' && (
          <button className="secondary" disabled={gate.busy} onClick={() => submit('interrupt', job)}>
            <Square size={13} />
            中断本轮
          </button>
        )}
        {task && (
          <button className="text-link" onClick={() => actions.open(task, 'progress')}>
            查看原对话
            <ArrowUpRight size={14} />
          </button>
        )}
      </div>
    </section>
  )
}

function Result({
  job,
  task,
  gate,
  project,
  open,
  actions,
}: {
  job: Job
  task?: Task
  gate: Gate
  project: Project
  open: (seed: ControlSeed) => void
  actions: TaskActions
}) {
  const paused = job.state === 'paused'
  const stopped = job.state === 'interrupted'
  const [expanded, expand] = useState((paused && !job.recovered) || stopped || job.state === 'failed')
  const Icon =
    job.state === 'done'
      ? CircleCheck
      : stopped || paused
        ? OctagonPause
        : job.state === 'cancelled'
          ? Ban
          : CircleAlert
  return (
    <article className="ct-result" data-state={job.state}>
      <button className="ct-entry" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        <Icon size={16} />
        <span>{paused && job.recovered ? '已续接' : states[job.state]}</span>
        <b>{job.title}</b>
        <time>{relative(job.updated, gate.time)}</time>
        <ChevronDown size={15} />
      </button>
      {expanded && (
        <div className="ct-stack">
          <Metadata job={job} />
          <p className="ct-preview">{job.prompt}</p>
          {job.text && <p className="ct-output">{job.text}</p>}
          {stopped && <p className="ct-note">中断保留已产生的更改。请核对进展，在原对话中另起一轮继续。</p>}
          {!gate.desktop && paused && !job.recovered && (
            <p className="ct-note">
              {job.recoverable
                ? gate.can('execute')
                  ? '恢复后会从原对话另起一轮。已完成的操作仍然保留。'
                  : '请在电脑恢复，此设备需要执行权限。'
                : '暂时无法恢复。请检查原对话是否已同步、是否出现新轮次。' +
                  (job.shared ? '请保持共享终端在线。' : '')}
            </p>
          )}
          <div className="ct-line">
            {!gate.desktop && paused && <ResumePoint job={job} gate={gate} project={project} />}
            {task && (
              <button className="text-link" onClick={() => actions.open(task)}>
                查看原对话
                <ArrowUpRight size={14} />
              </button>
            )}
            {!gate.desktop &&
              gate.can('execute') &&
              !(paused && !job.recovered && job.recoverable) &&
              (task ? (
                <>
                  <button
                    className="secondary"
                    disabled={gate.busy}
                    onClick={() =>
                      open({
                        mode: 'resume',
                        task: task.id,
                        prompt: stopped
                          ? '请先检查上轮已完成的步骤和尚未确认的改动，避免重复执行，再继续完成原任务。'
                          : '',
                      })
                    }
                  >
                    <Play size={14} />
                    {stopped ? '继续工作' : '继续对话'}
                  </button>
                  <button
                    disabled={gate.busy}
                    className="secondary"
                    onClick={() => open({ mode: 'fork', task: task.id })}
                  >
                    <GitFork size={14} />
                    创建分支
                  </button>
                </>
              ) : job.thread ? (
                <span className="ct-muted">原对话同步至项目后可继续。</span>
              ) : (
                <button
                  className="text-link"
                  disabled={gate.busy}
                  onClick={() =>
                    open({
                      prompt: job.prompt,
                      task: job.task,
                      mode: job.mode === 'attach' ? 'resume' : job.mode,
                    })
                  }
                >
                  复用文字
                </button>
              ))}
            <span className="ct-serial">回执 {job.id.slice(-8).toUpperCase()}</span>
          </div>
        </div>
      )}
    </article>
  )
}

function Queue({ gate, jobs, submit }: { gate: Gate; jobs: Job[]; submit: Submit }) {
  const { status, busy, can } = gate
  const change = can('interrupt')
  const [over, hover] = useState('')
  const drag = useRef<{ id: string; pointer: number } | null>(null)
  const move = (id: string, direction: string) => gate.act('move', { id, direction }, '已调整队列顺序')
  const hit = (e: PointerEvent) =>
    document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-queued]')?.dataset.queued
  function drop(e: PointerEvent) {
    if (!drag.current || e.pointerId !== drag.current.pointer) return
    const destination = hit(e)
    const source = drag.current.id
    drag.current = null
    hover('')
    if (destination && destination !== source && jobs.some((j) => j.id === destination))
      void move(source, destination)
  }
  return (
    <section className="ct-panel ct-queue">
      <div className="ct-between">
        <h2>
          <ListOrdered size={18} />
          执行队列 <small>{pad(jobs.length)}</small>
        </h2>
        {change && (
          <button
            className="text-link"
            disabled={busy}
            onClick={() => submit(status.paused ? 'resume' : 'pause')}
          >
            {status.paused ? <Play size={14} /> : <Pause size={14} />}
            {status.paused ? '恢复队列' : '暂停队列'}
          </button>
        )}
      </div>
      {status.paused && (
        <div className="ct-alert">
          <OctagonPause size={16} />
          已暂停后续任务。核对顺序后再恢复。
        </div>
      )}
      {!jobs.length ? (
        <p className="ct-note">
          <Inbox size={15} />
          暂时没有排队任务。同一项目按顺序执行。
        </p>
      ) : (
        <ol>
          {jobs.map((j, i) => (
            <li key={j.id} data-queued={j.id} data-target={over === j.id}>
              <div className="ct-position">
                {change && jobs.length > 1 ? (
                  <span
                    className="ct-grip"
                    title="拖动排序"
                    aria-hidden="true"
                    onPointerDown={(e) => {
                      if (e.button !== 0 || busy || drag.current) return
                      drag.current = { id: j.id, pointer: e.pointerId }
                      e.currentTarget.setPointerCapture(e.pointerId)
                    }}
                    onPointerMove={(e) => {
                      if (e.pointerId === drag.current?.pointer) hover(hit(e) || '')
                    }}
                    onPointerUp={drop}
                    onLostPointerCapture={() => {
                      hover('')
                      drag.current = null
                    }}
                  >
                    <GripVertical size={16} />
                    {pad(i + 1)}
                  </span>
                ) : (
                  pad(i + 1)
                )}
              </div>
              <div>
                <details>
                  <summary>{j.title}</summary>
                  <p className="ct-preview">{j.prompt}</p>
                </details>
                <Metadata job={j} />
              </div>
              {change && (
                <div className="ct-move">
                  <button
                    aria-label="上移任务"
                    title="上移"
                    className="icon-btn"
                    disabled={busy || i === 0}
                    onClick={() => move(j.id, 'up')}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    aria-label="下移任务"
                    title="下移"
                    className="icon-btn"
                    disabled={busy || i === jobs.length - 1}
                    onClick={() => move(j.id, 'down')}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    aria-label="取消排队"
                    title="取消排队"
                    className="icon-btn"
                    disabled={busy}
                    onClick={() => submit('cancel', j)}
                  >
                    <X size={16} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
