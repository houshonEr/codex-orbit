import { projectTitle, useOpenedProject, projectStamp, useProjectReview } from './ProjectTitle'
import { deviceStamp, deviceTitle } from './DeviceIdentity'
import { useDeviceStampReview } from './Alongside'
import { useEffect, useLayoutEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  ExternalLink,
  Folder,
  GitFork,
  Link2,
  LockKeyhole,
  MapPin,
  Maximize2,
  MessageSquarePlus,
  MessagesSquare,
  Monitor,
  MonitorSmartphone,
  Pause,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Unlink,
  XCircle,
} from 'lucide-react'
import { active, desktopRights, rights, type DesktopStatus, type Gate } from './controlState'
import { copyText, fullDate, when, type Detail, type Project, type Task, type TaskActions } from './model'
import { useFeed } from './feed'
import { ProjectMark } from './ui'
import { Choice, Sheet } from './ControlParts'
import { LiveRoute, queueRisk } from './LiveTools'
import { DraftBar, DraftTime, useSteerDraft } from './SteerDraft'
import './Desktop.css'

type Setup = { gate: Gate; project: Project; candidates: Task[] }
type Props = Setup & { task?: Task; actions: TaskActions; grant: () => void }
const occupied = (gate: Gate) => gate.status.jobs.some((j) => active(j) || j.state === 'queued')
const labels = {
  off: '未连接',
  checking: '正在核对',
  ready: '已连接',
  sending: '正在提交',
  blocked: '需要检查',
  paused: '已暂停',
  ended: '本轮结束',
}
const receipts = {
  pending: ['等待核实', Clock3],
  confirmed: ['已确认', CheckCircle2],
  uncertain: ['结果待核实', CircleAlert],
  failed: ['未完成', XCircle],
} as const

export function OfficialGuide() {
  return (
    <a
      className="text-link"
      href="https://learn.chatgpt.com/docs/remote-connections"
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      <ExternalLink size={15} />
      查看官方连接指南
    </a>
  )
}

export function DesktopPair() {
  return (
    <a className="text-link" href="codex://settings/connections/computer" referrerPolicy="no-referrer">
      <Smartphone size={15} />
      打开官方配对设置
    </a>
  )
}

export function MobileCodex() {
  // The public iOS QR on the Remote connections guide opens the host picker.
  // Never put a thread ID, project, pairing code or a prompt into the URL.
  return (
    <a className="text-link" href="chatgpt://codex" referrerPolicy="no-referrer">
      <Smartphone size={15} />
      打开手机 Codex
    </a>
  )
}

export function DesktopPermission({ gate, project }: Pick<Props, 'gate' | 'project'>) {
  const { status, enabled } = gate
  if (!status.desktop?.supported || !enabled) return null
  if (!status.local)
    return status.desktop.lockAccess ? (
      <p className="ct-note">
        <LockKeyhole size={15} />
        {status.parked
          ? '锁屏接管许可仍在有效期内，需要回到任务台选取任务并确认。'
          : '本设备已获锁屏接管许可，操作范围以原对话和上方权限为准。'}
      </p>
    ) : null
  return (
    <>
      {status.rights.includes('execute') && <DesktopOption gate={gate} project={project} lock={false} />}
      {typeof status.desktop.lockAccess === 'boolean' && <DesktopOption gate={gate} project={project} lock />}
    </>
  )
}

function DesktopOption({ gate, project, lock }: Pick<Props, 'gate' | 'project'> & { lock: boolean }) {
  const { status, enabled, busy, clear, act } = gate
  const [intent, setIntent] = useState<{
    device: string
    peer: string
    until: number
    allowed: boolean
    selection: string
  }>()
  const sameProject = useProjectReview(intent?.selection, project)
  const peer = status.devices.find((d) => d.id === status.device)
  const samePeer = useDeviceStampReview(intent?.peer, peer)
  if (!status.local || !status.desktop || !enabled) return null
  const { selectable, mobile, lockAccess } = status.desktop
  const allowed = lock ? lockAccess : selectable
  const { device, until } = status
  const close = () => {
    clear()
    setIntent(undefined)
  }
  const valid =
    sameProject &&
    samePeer &&
    intent &&
    peer &&
    intent.device === device &&
    intent.until === until &&
    intent.allowed !== allowed
  async function confirm() {
    if (!intent || !valid || busy) return
    if (
      await act(
        lock ? 'desktop/locked' : 'desktop/allow',
        { device: intent.device, until: intent.until, allowed: intent.allowed, confirm: true },
        lock
          ? intent.allowed
            ? '已允许本设备限时接管锁屏中的桌面对话。'
            : '已关闭锁屏接管。'
          : intent.allowed
            ? '已允许手机选择本项目的桌面任务。'
            : '已关闭手机选任务。',
      )
    )
      setIntent(undefined)
  }
  const name = lock ? '锁屏接管' : '手机选任务'
  const title = (allowed ? '关闭' : '允许') + name
  const Icon = lock ? LockKeyhole : MonitorSmartphone
  return (
    <div className="lv-permission">
      <div className="ct-between">
        <span className="ct-line">
          <Icon size={16} />
          <b>{lock ? '锁屏接管' : '桌面接管'}</b>
        </span>
        <button
          className="text-link"
          disabled={busy}
          onClick={() => {
            clear()
            setIntent({
              device,
              peer: deviceStamp(peer),
              until,
              allowed: !allowed,
              selection: projectStamp(project),
            })
          }}
        >
          {title}
        </button>
      </div>
      <p className="ct-note">
        {lock
          ? allowed
            ? '锁屏后仍需核对原对话和控件。'
            : '单独允许这台手机在 Windows 锁定时操作原对话。'
          : selectable
            ? '手机可在有效期内选择本项目的桌面对话。'
            : status.parked
              ? '请在手机任务台选择本项目的任务后再切回。'
              : '只需接管一条对话时，在电脑连接该任务即可。'}
      </p>
      {intent && (
        <Sheet
          title={(intent.allowed ? '允许' : '关闭') + name}
          icon={Icon}
          close={close}
          error={gate.error}
          busy={busy}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {valid && (
                <button className="primary" disabled={busy} onClick={confirm}>
                  {intent.allowed ? '确认允许' : '确认关闭'}
                  {lock ? '锁屏接管' : '选任务'}
                </button>
              )}
            </>
          }
        >
          <LiveRoute project={project} />
          {!valid ? (
            <p role="alert">授权已变化，请返回重新核对。</p>
          ) : (
            <>
              <h3>
                <Smartphone size={16} />
                {deviceTitle(peer) || peer.os} · {when(until)} 到期
              </h3>
              {lock && (
                <div className="ct-pills">
                  {status.rights.map((r) => (
                    <span key={r}>
                      <Check size={13} />
                      {status.resumed ? desktopRights[r] : rights[r]}
                    </span>
                  ))}
                </div>
              )}
              {!intent.allowed && status.trust?.project === project.id && (
                <div className="ct-alert">
                  <CircleAlert size={16} />
                  同时移除此项目的手机信任，手机将无法自行恢复接管。{status.resumed && '本次接管将结束。'}
                </div>
              )}
              {status.resumed && !intent.allowed ? (
                <p>本次接管将断开，已提交的操作不会撤销。已在桌面运行的任务可能继续。</p>
              ) : lock && intent.allowed ? (
                <>
                  <div className="dt-lock">
                    <LockKeyhole size={18} />
                    <div>
                      <b>Windows 保持锁定</b>
                      <p>仅在能核对原对话、轮次和控件时使用。授权到期或撤销后失效。</p>
                    </div>
                  </div>
                  <p>
                    {status.parked
                      ? '保留的临时授权不会自动切回桌面。请在手机任务台选择本项目的可用任务并确认。'
                      : selectable
                        ? '已允许手机选任务。锁屏后，手机可在此项目选择一条正在运行的桌面对话。'
                        : '请在电脑点「连接桌面任务」指定一条对话。' +
                          (status.rights.includes('execute')
                            ? '想在锁屏后再选，可另行开启「允许手机选任务」。'
                            : '')}
                  </p>
                  <div className="ct-alert">
                    <CircleAlert size={16} />
                    锁屏期间，持有这台手机的人仍可使用以上权限。操作沿用原桌面应用权限，可能包括完全访问。请仅授权本人保管的设备。
                  </div>
                </>
              ) : lock ? (
                <p>
                  关闭后，手机将无法在锁屏期间操作桌面窗口。已提交的操作、正在执行的任务和其他授权保持不变。
                </p>
              ) : intent.allowed ? (
                <>
                  <p>
                    这台手机可在授权期内自行选择本项目当前或随后运行的桌面对话，一次连接一条。手机可按已授予的权限操作，也可让电脑切换到所选对话。
                  </p>
                  <p>
                    {lockAccess
                      ? '已开启锁屏接管，手机也可在锁屏时操作能核对的对话。'
                      : '锁屏接管需单独授权。'}
                    撤销选任务许可会断开由手机建立的窗口连接，已开始的后台任务仍会运行。
                  </p>
                  <div className="ct-alert">
                    <CircleAlert size={16} />
                    操作沿用桌面当前权限，可能包括完全访问，也会使用账号额度。仅对可信设备开启。
                  </div>
                </>
              ) : (
                <p>
                  {mobile ? '将断开由手机建立的接管。' : '电脑已连接的对话不受影响。'}
                  手机无法再自行连接其他桌面对话，已开始的任务保持运行。
                </p>
              )}
            </>
          )}
        </Sheet>
      )}
    </div>
  )
}

function useConversationName(task: Task) {
  const { api } = useFeed()
  const [title, setTitle] = useState('')
  useEffect(() => {
    const ctl = new AbortController()
    void api<Detail>('task/' + task.id, undefined, ctl.signal)
      .then((d) => {
        if (!ctl.signal.aborted && d.id === task.id && d.thread === task.thread && d.project === task.project)
          setTitle(d.conversation)
      })
      .catch(() => {})
    return () => ctl.abort()
  }, [api, task.id, task.thread, task.project])
  return title
}

export function DetailTitle({ task }: { task: Task }) {
  const title = useConversationName(task)
  const [copied, set] = useState<boolean>()
  const Icon = copied ? Check : Copy
  return (
    <div className="lv-clipboard">
      <b>{title || task.title}</b>
      <button className="text-link" onClick={async () => set(await copyText(title || task.title))}>
        <Icon size={14} />
        {copied
          ? '已复制'
          : copied === false
            ? '请长按上方文字复制'
            : title
              ? '复制对话标题'
              : '复制任务标题'}
      </button>
    </div>
  )
}

function SelectedTask({ task }: { task: Task }) {
  const title = useConversationName(task)
  return (
    <div className="ct-stack">
      {title && title !== task.title && <p className="ct-note">原对话 · {title}</p>}
      <TaskHeader task={task} />
    </div>
  )
}

function TaskHeader({ task, current }: { task: Task; current?: boolean }) {
  return (
    <div className="dt-heading">
      <h3>{task.title}</h3>
      <div className="ct-meta">
        <span>第 {task.number} 轮</span>
        {current && task.brief && task.brief.total > 0 && (
          <span className="fc-plan">
            计划 {task.brief.completed}/{task.brief.total} 步
          </span>
        )}
        <time title={fullDate(task.started)}>{when(task.started, true)} 开始</time>
        {task.files > 0 && <span>已改动 {task.files} 个文件</span>}
      </div>
    </div>
  )
}

export function DesktopConnect({ gate, project, candidates, close }: Setup & { close: () => void }) {
  const { status, enabled, busy } = gate
  // A polling update may change the device or end a turn while this sheet is open.
  const [grant] = useState({ device: status.local ? status.device : '', until: status.until })
  const [id, pick] = useState(() => (candidates.length === 1 ? candidates[0].id : ''))
  const task = candidates.find((t) => t.id === id)
  const device = status.devices.find((d) => d.id === grant.device)
  const [peer] = useState(() => (status.local ? deviceStamp(device) : undefined))
  const samePeer = useDeviceStampReview(peer, device)
  const valid =
    useOpenedProject(project) &&
    samePeer &&
    enabled &&
    !status.parked &&
    status.desktop?.supported &&
    status.desktop.state === 'off' &&
    (status.local
      ? device && grant.device === status.device
      : status.desktop.selectable && gate.can('execute')) &&
    grant.until === status.until &&
    !occupied(gate) &&
    (!id || task) &&
    candidates.length > 0
  async function connect() {
    if (!valid || !task || busy) return
    if (await gate.act('desktop/connect', { ...grant, task: task.id, confirm: true }, '')) close()
  }
  return (
    <Sheet
      title="连接桌面任务"
      icon={MonitorSmartphone}
      close={close}
      error={gate.error}
      busy={busy}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={close}>
            返回
          </button>
          {valid && (
            <button className="primary" disabled={busy || !task} onClick={connect}>
              确认连接
            </button>
          )}
        </>
      }
    >
      <LiveRoute project={project} />
      {!valid ? (
        <p role="alert">设备授权或本轮状态已变化，请返回重新核对。</p>
      ) : (
        <>
          {(candidates.length > 1 || !task) && (
            <Choice title="要接管的对话" label="选择正在执行的任务" selected={id} select={pick}>
              <option value="">选择一项任务</option>
              {candidates.map((t) => (
                <option key={t.id} value={t.id}>
                  第 {t.number} 轮 · {t.title}
                </option>
              ))}
            </Choice>
          )}
          {task && <SelectedTask key={task.id} task={task} />}
          {status.auto?.enabled && (
            <p className="ct-note">手动连接后，自动接管将记住这条任务的原轮次，不会跟随下一轮。</p>
          )}
          <div className="dt-device ct-stack">
            <div className="ct-between">
              <b className="ct-line">
                <Smartphone size={16} />
                {status.local ? deviceTitle(device) || device?.os : '本设备'}
              </b>
              <span className="ct-muted">{when(grant.until)} 到期</span>
            </div>
            <div className="ct-pills">
              {status.rights.map((r) => (
                <span key={r}>{status.resumed ? desktopRights[r] : rights[r]}</span>
              ))}
            </div>
          </div>
          <div className="lv-guide">
            <div>
              <Monitor size={18} />
              <div>
                <b>{status.local ? '在桌面应用里打开这条对话' : '核对原窗口和轮次'}</b>
                <p>
                  保留一个 Codex 主窗口，展开侧栏，确保对话标题唯一、输入框为空。建议把后续消息设为「引导」。
                </p>
              </div>
            </div>
            <div>
              <LockKeyhole size={18} />
              <div>
                <b>{status.desktop?.lockAccess ? '已允许锁屏接管' : '锁屏接管未开启'}</b>
                <p>
                  {status.desktop?.lockAccess
                    ? 'Windows 锁定时会重新核对原对话和控件，核对通过后可按授权操作。'
                    : '需要锁屏操作时，请在电脑「手机控制」单独开启「允许锁屏接管」。'}
                  电脑需保持唤醒、联网，且星轨和 Codex 正在运行。
                </p>
              </div>
            </div>
          </div>
          <div className="ct-alert">
            <CircleAlert size={16} />
            手机操作沿用桌面应用当前权限，可能包括完全访问，也会使用当前账号额度。请核对设备和项目后再连接。
          </div>
        </>
      )}
    </Sheet>
  )
}

const commands = {
  steer: ['追加指令', '确认追加', MessageSquarePlus],
  suspend: ['暂停桌面任务', '确认暂停任务', Pause],
  recover: ['恢复桌面任务', '确认恢复任务', Play],
  accept: ['核对桌面审批', '仅允许这一次', ShieldCheck],
  decline: ['拒绝桌面请求', '确认拒绝', XCircle],
  locate: ['在电脑打开原对话', '确认切换对话', MapPin],
  restore: ['还原最小化窗口', '确认还原窗口', Maximize2],
  reveal: ['唤起并核对', '确认唤起窗口', Maximize2],
  join: ['接入后台', '确认接入本轮', Server],
  handoff: ['转到后台继续', '确认转到后台', Server],
  message: ['下一轮留言', '确认提交留言', MessagesSquare],
  disconnect: ['断开桌面接管', '确认断开', Unlink],
} as const
type Command = keyof typeof commands
type Action = Command | 'probe'
export type Selection = { action: Command; snapshot: DesktopStatus }

function verifiedLock(desktop: DesktopStatus) {
  return desktop.condition === 'locked' && desktop.lockAccess === true && desktop.lockReady === true
}

export function permits(gate: Gate, action: Action, target: DesktopStatus) {
  const { status, enabled, can } = gate
  const desktop = status.desktop
  if (!desktop || desktop.state === 'off' || !desktop.task || desktop.task !== target.task) return false
  if (action === 'disconnect')
    return (
      desktop.token === target.token &&
      (status.local || (desktop.mobile && target.mobile && desktop.selectable && can('execute')))
    )
  if (
    !enabled ||
    !desktop.token ||
    desktop.token !== target.token ||
    desktop.state !== target.state ||
    desktop.condition !== target.condition ||
    desktop.lockAccess !== target.lockAccess ||
    desktop.lockReady !== target.lockReady ||
    desktop.receipt?.state === 'pending'
  )
    return false
  const available = desktop.capabilities
  if (status.resumed && !status.local && ['message', 'probe', 'join', 'handoff'].includes(action))
    return false
  if (action === 'reveal')
    return (
      desktop.condition === 'locked' &&
      desktop.state === 'blocked' &&
      !!desktop.lockAccess &&
      !desktop.lockReady &&
      can('execute') &&
      available.includes('reveal')
    )
  if (action === 'message')
    return (
      (desktop.condition === 'locked' || desktop.condition === 'minimized') &&
      desktop.background !== 'available' &&
      can('execute') &&
      available.includes('message')
    )
  if (action === 'probe' || action === 'join' || action === 'handoff')
    return (
      can('execute') &&
      available.includes(action) &&
      desktop.background === target.background &&
      (action !== 'join' || desktop.background === 'available')
    )
  if (
    desktop.condition === 'locked' &&
    (!desktop.lockAccess || (action !== 'locate' && !verifiedLock(desktop)))
  )
    return false
  if (action === 'restore')
    return desktop.condition === 'minimized' && can('execute') && available.includes('restore')
  if (desktop.condition === 'minimized') return false
  switch (action) {
    case 'accept':
    case 'decline': {
      const request = desktop.approval
      return (
        desktop.state === 'ready' &&
        can('approve') &&
        available.includes('approve') &&
        !!request?.id &&
        !!request.detail.trim() &&
        request.id === target.approval?.id &&
        request.detail === target.approval.detail
      )
    }
    case 'suspend':
      return desktop.state === 'ready' && can('interrupt') && available.includes('suspend')
    case 'locate':
      return desktop.state === 'blocked' && can('execute') && available.includes('locate')
    case 'steer':
      return desktop.state === 'ready' && !desktop.approval && can('execute') && available.includes('steer')
    case 'recover':
      return desktop.state === 'paused' && can('execute') && available.includes('recover')
  }
}

export function DesktopReview({
  gate,
  project,
  task,
  selection,
  close,
}: {
  gate: Gate
  project: Project
  task?: Task
  selection: Selection
  close: () => void
}) {
  const { busy, act } = gate
  const { action, snapshot } = selection
  const [title, label, Icon] = commands[action]
  const approval = action === 'accept' || action === 'decline'
  const handoff = action === 'handoff'
  const locked =
    snapshot.condition === 'locked' &&
    ['steer', 'suspend', 'recover', 'locate', 'reveal', 'accept', 'decline'].includes(action)
  const [branch, setBranch] = useState(true)
  const queued = action === 'message'
  const compose = action === 'steer' || action === 'recover' || handoff || queued
  const [write, enable] = useState(false)
  const [text, edit] = useState(
    action === 'recover' || handoff
      ? '请核对已完成的工作和文件改动，从暂停处继续。不要重复执行已完成的操作。'
      : '',
  )
  const message = text.trim()
  const duplicate =
    queued &&
    gate.status.live?.messages.some(
      (m) => m.task === snapshot.task && m.text === message && !['gone', 'failed'].includes(m.state),
    )
  const [review, verify] = useState(false)
  const steering = action === 'steer' && !gate.status.local
  const { draft, binding } = useSteerDraft(gate, steering ? task : undefined)
  const [original, invalidate] = useState(binding)
  const valid =
    useOpenedProject(project) &&
    permits(gate, action, snapshot) &&
    (action === 'disconnect' || task?.id === snapshot.task) &&
    (!steering || original === binding)
  useLayoutEffect(() => {
    if (steering && !valid) {
      invalidate('')
      edit('')
      verify(false)
    }
  }, [steering, valid])
  const editing = compose && !review
  const plain = !message.startsWith('/') && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(text)
  const ready = valid && !busy && !duplicate && (!compose || (!!message && text.length <= 500 && plain))
  async function send() {
    if (!ready) return
    if (editing) return verify(true)
    if (steering) draft?.drop()
    const args = {
      task: snapshot.task,
      confirm: true,
      ...(action !== 'disconnect' && { token: snapshot.token }),
      ...(compose && { text: message }),
      ...(handoff && { write }),
      ...(approval && { request: snapshot.approval?.id, decision: action }),
    }
    if (
      await act(
        'desktop/' + (approval ? 'decide' : handoff && branch ? 'branch' : action),
        args,
        action === 'disconnect'
          ? '桌面接管已断开，原对话保留。'
          : queued
            ? '已提交下一轮留言，请在下方核对队列状态。'
            : '',
      )
    )
      close()
  }
  return (
    <Sheet
      title={title}
      icon={Icon}
      close={close}
      busy={busy}
      error={gate.error}
      footer={
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => (valid && review ? verify(false) : close())}
          >
            {valid && review ? '返回修改' : '返回'}
          </button>
          {valid && (
            <button
              className={'primary' + (approval || action === 'suspend' ? ' danger' : '')}
              disabled={!ready}
              onClick={send}
            >
              {editing ? (queued ? '预览留言' : '预览指令') : label}
            </button>
          )}
        </>
      }
    >
      <LiveRoute project={project} />
      {!valid ? (
        <p role="alert">桌面任务、请求或授权已变化。请返回核对，原操作已失效。</p>
      ) : (
        <>
          {task && <TaskHeader task={task} />}
          {action === 'recover' && gate.status.auto?.enabled && (
            <p className="ct-note">
              确认恢复会在原对话启动新一轮。只有核验恢复成功后，自动接管才会绑定新轮次。
            </p>
          )}
          {locked && (
            <div className="dt-lock">
              <LockKeyhole size={18} />
              <div>
                <b>Windows 保持锁定</b>
                <p>
                  {action === 'locate'
                    ? '只定位并核对原对话，不会发送消息。'
                    : action === 'reveal'
                      ? '仅还原已核验的 Codex 窗口，重新核对对话和轮次。'
                      : '本次操作沿用原桌面应用权限。请核对项目、对话和轮次。'}
                </p>
              </div>
            </div>
          )}
          {compose ? (
            <>
              {handoff && (
                <div className="ct-stack">
                  {editing ? (
                    <div className="ct-tabs" role="group" aria-label="续接位置">
                      <button aria-pressed={branch} onClick={() => setBranch(true)}>
                        <GitFork size={15} />
                        新建对话分支
                      </button>
                      <button aria-pressed={!branch} onClick={() => setBranch(false)}>
                        <MessagesSquare size={15} />
                        原对话
                      </button>
                    </div>
                  ) : (
                    <h3>
                      {branch ? <GitFork size={16} /> : <MessagesSquare size={16} />}
                      {branch ? '新建对话分支' : '原对话'} · {write ? '允许写入项目' : '只读分析'}
                    </h3>
                  )}
                  <p className="ct-note">
                    {branch
                      ? '原窗口仍占用对话时，优先选分支。分支复制对话上下文，与原对话共用项目文件。'
                      : '在原对话开启新一轮。若原窗口仍占用对话，续接会失败，可返回原任务卡改选分支。'}
                  </p>
                </div>
              )}
              {editing ? (
                <label className="ct-stack">
                  <span className="ct-between">
                    <b>
                      {queued
                        ? '安排下一轮'
                        : handoff
                          ? '续接要求'
                          : action === 'steer'
                            ? '补充本轮要求'
                            : '在原对话继续'}
                    </b>
                    <small className="ct-muted">单行 · {text.length} / 500</small>
                  </span>
                  <textarea
                    rows={4}
                    autoComplete={steering ? 'off' : undefined}
                    aria-label={queued ? '留言内容' : '桌面指令'}
                    maxLength={500}
                    placeholder="例如，请先检查手机上的画面再导出。"
                    value={text}
                    onChange={(e) => edit(e.target.value)}
                  />
                  {!plain && <span role="alert">请输入单行普通文字，不支持斜杠命令或控制字符。</span>}
                </label>
              ) : (
                <div className="ct-preview">{message}</div>
              )}
              {editing && steering && draft && (
                <DraftBar
                  draft={draft}
                  text={text}
                  busy={busy}
                  ready={ready}
                  close={close}
                  restore={(value) => {
                    verify(false)
                    edit(value)
                  }}
                />
              )}
              {review && steering && draft?.saved && (
                <p className="ct-note">确认追加时将清除本轮另存的草稿。</p>
              )}
              {duplicate && <p role="alert">已有相同留言，先核对原生队列。</p>}
              {queued ? (
                <>
                  <p>本轮仍按原要求执行。结束后，原客户端将自动开始下一轮并使用账号额度。</p>
                  <div className="ct-alert">
                    <CircleAlert size={16} />
                    {queueRisk}
                  </div>
                </>
              ) : handoff ? (
                <>
                  {editing && (
                    <div className="ct-tabs" role="group" aria-label="执行范围">
                      <button aria-pressed={!write} onClick={() => enable(false)}>
                        <LockKeyhole size={15} />
                        只读分析
                      </button>
                      <button aria-pressed={write} onClick={() => enable(true)}>
                        <Folder size={15} />
                        允许写入项目
                      </button>
                    </div>
                  )}
                  <p>
                    原轮次已停止。星轨将在后台开启新一轮，使用当前账号额度。电脑保持唤醒、联网即可锁屏控制。
                  </p>
                  <p className={write ? 'ct-alert' : 'ct-note'}>
                    {write && '允许修改项目文件。'}电脑可能读取项目外文件，本机插件、钩子和 MCP 也可能生效。
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {action === 'steer'
                      ? '将通过桌面输入框发送。若后续消息设为排队，指令可能进入原生队列。请核对回执和原对话，避免重复发送。'
                      : '将在原对话中另起一轮，保留已完成的操作。其他排队任务仍按各自队列处理。'}
                  </p>
                  {!locked && (
                    <p className="ct-note">沿用桌面当前权限和账号额度。请保持对话可见、输入框为空。</p>
                  )}
                </>
              )}
            </>
          ) : approval ? (
            <>
              <pre className="ct-command" dir="ltr">
                {snapshot.approval?.detail}
              </pre>
              <div className="ct-alert">
                <CircleAlert size={16} />
                {action === 'accept'
                  ? '只允许上方这一次请求。若内容不完整或操作范围不清楚，请回原窗口核实。'
                  : '将拒绝这次请求。Codex 可能改用其他方式继续工作。'}
              </div>
            </>
          ) : action === 'suspend' ? (
            <>
              <p>在电脑端停止这一轮。已发生的改动保留，收到中断确认后可在原对话另起一轮继续。</p>
              <p className="ct-note">其他排队任务可能继续执行。请另行检查队列。</p>
            </>
          ) : action === 'locate' ? (
            <p>
              {locked
                ? '电脑上的 Codex 将尝试定位这条对话。解锁后可能显示其内容。请等星轨确认原轮次，再选择操作。'
                : '电脑上的 Codex 将切换到这条对话。此操作会改变电脑当前显示的内容，不会发送消息。'}
            </p>
          ) : action === 'reveal' ? (
            <>
              <p>不会自动发送指令、处理审批或启动任务。若窗口显示其他对话，需另行确认切换。</p>
              <div className="ct-alert">
                <CircleAlert size={16} />
                解锁电脑后，窗口可能显示在前台，其中的内容将直接可见。
              </div>
            </>
          ) : action === 'restore' ? (
            <>
              <p>电脑将显示最小化前的 Codex 窗口。不会切换对话或发送指令，还原后将重新核对当前任务。</p>
              <div className="ct-alert">
                <CircleAlert size={16} />
                窗口可能正在显示其他对话。请确认电脑周围无人能看到敏感内容。
              </div>
            </>
          ) : action === 'join' ? (
            <>
              <p>
                已在本机 Codex
                后台服务核对本轮。接入后可直接控制当前任务，无需显示原窗口，也不会重新发起任务。
              </p>
              <div className="ct-alert">
                <ShieldCheck size={16} />
                仅接入权限可核验的只读或项目写入任务。请保持电脑唤醒、联网。
              </div>
            </>
          ) : (
            <p>
              将断开与这个对话的连接，已提交的操作不会撤销。桌面任务继续运行，手机的其他授权保持不变。
              {gate.status.auto?.enabled && '自动接管将暂停，直至手动连接或恢复接管。'}
            </p>
          )}
        </>
      )}
    </Sheet>
  )
}

function Delivery({ receipt }: { receipt: NonNullable<DesktopStatus['receipt']> }) {
  const [caption, Icon] = receipts[receipt.state]
  return (
    <div className="dt-receipt" role="status" data-receipt={receipt.state}>
      <Icon size={16} />
      <span>
        <b>{caption} · </b>
        {receipt.text}
      </span>
      <time title={fullDate(receipt.created)}>{when(receipt.created, true)}</time>
    </div>
  )
}

const backgroundLabels = {
  available: '已核对后台轮次',
  checking: '正在核对后台轮次',
  offline: 'Codex 后台未连接',
  external: '后台未找到本轮',
  restricted: '后台接入受限',
  idle: '后台待检查',
}

function BackgroundPanel({
  desktop,
  gate,
  open,
}: {
  desktop: DesktopStatus
  gate: Gate
  open: (action: Command) => void
}) {
  const { background, backgroundNote, task, token } = desktop
  const handoff = permits(gate, 'handoff', desktop)
  const join = permits(gate, 'join', desktop)
  const probe = permits(gate, 'probe', desktop)
  const message = permits(gate, 'message', desktop)
  if (!handoff && !join && !probe && !message && (!background || background === 'idle')) return null
  const { busy } = gate
  const hint = handoff
    ? '原轮次已停止。可在新分支或原对话另起一轮，锁屏后仍可控制。'
    : join
      ? '直接接入当前任务，无需解锁或显示窗口。'
      : backgroundNote
  return (
    <div className="dt-background" data-available={handoff || join}>
      <div className="ct-between">
        <b className="ct-line">
          <Server size={16} />
          {handoff ? '可转到星轨后台' : backgroundLabels[background || 'idle']}
        </b>
        {probe && !handoff && (
          <button
            className="text-link"
            disabled={busy}
            onClick={() => gate.act('desktop/probe', { task, token, confirm: true }, '')}
          >
            <RefreshCw size={14} />
            重新检查
          </button>
        )}
      </div>
      {hint && <p className="ct-note">{hint}</p>}
      {!handoff && !join && ['external', 'offline', 'restricted'].includes(background || '') && (
        <p className="ct-note">
          星轨发起的任务仍可锁屏控制。
          {!gate.status.live?.nativeAllowed && !message && '出门前可在电脑单独开启「允许手机留言」。'}
        </p>
      )}
      {message && (
        <button className="secondary" disabled={busy} onClick={() => open('message')}>
          <MessagesSquare size={15} />
          下一轮留言
        </button>
      )}
      {(handoff || join) && (
        <button className="primary" disabled={busy} onClick={() => open(handoff ? 'handoff' : 'join')}>
          {handoff ? '转到后台继续' : '接入后台'}
          <ArrowUpRight size={15} />
        </button>
      )}
    </div>
  )
}

export function DesktopCard(props: Props) {
  const { gate, project, candidates, task, actions, grant } = props
  const { draft } = useSteerDraft(gate, task)
  const { status, enabled, busy, clear } = gate
  const { desktop, local } = status
  const [setup, setSetup] = useState(false)
  const [selection, select] = useState<Selection>()
  const close = () => {
    clear()
    setSetup(false)
    select(undefined)
  }
  if (!desktop) return null
  const { state, approval, note, receipt } = desktop
  const locked = desktop.condition === 'locked'
  const minimized = desktop.condition === 'minimized'
  const open = (action: Command) => {
    clear()
    select({ action, snapshot: desktop })
  }
  const can = (action: Command) => !!task && permits(gate, action, desktop)
  const canDecide = can('accept')
  const direct = verifiedLock(desktop) && (canDecide || can('steer') || can('suspend') || can('recover'))
  const needsReview =
    (!locked || direct) &&
    !minimized &&
    !!approval?.id &&
    !!approval.detail.trim() &&
    desktop.capabilities.includes('approve')
  const intro =
    state === 'off' &&
    (enabled || !status.trust) &&
    (local || (desktop.selectable && gate.can('execute'))) &&
    desktop.supported &&
    candidates.length > 0 &&
    !status.other &&
    !occupied(gate)
  const progress = task?.step || task?.brief?.focus || task?.summary

  return (
    <>
      {intro ? (
        <section className="ct-panel dt-start" aria-label="桌面接管">
          <div className="dt-symbol">
            <MonitorSmartphone size={24} />
          </div>
          <div className="dt-heading">
            <h2>桌面接管</h2>
            <p className="ct-note">
              {!local
                ? desktop.lockAccess
                  ? '已获锁屏接管许可。选择正在执行的任务，核对原对话和轮次。'
                  : '选择正在运行的对话，检查原窗口和后台接入状态。'
                : enabled
                  ? desktop.lockAccess
                    ? '已允许锁屏接管。连接一条对话，或允许手机自行选取。'
                    : '连接正在执行的对话。需要锁屏接管时，在「手机控制」单独开启。'
                  : '先授权手机，再连接桌面应用中正在执行的对话。无需共享终端。'}
            </p>
          </div>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              clear()
              if (enabled) setSetup(true)
              else grant()
            }}
          >
            {enabled ? <Link2 size={16} /> : <Smartphone size={16} />}
            {enabled ? '连接桌面任务' : '为手机授权'}
          </button>
        </section>
      ) : (
        state !== 'off' && (
          <section
            className="ct-panel dt-card ct-active"
            data-waiting={needsReview || state === 'blocked'}
            data-desktop={state}
            data-lock={direct}
            aria-label="桌面接管"
          >
            <div className="ct-between fc-identity">
              <h2>
                <ProjectMark project={project} />
                {projectTitle(project)}
              </h2>
              <span className="ct-stage" role="status">
                <i />
                {state === 'checking' || state === 'sending' || state === 'ended'
                  ? labels[state]
                  : needsReview
                    ? '等待审批'
                    : direct
                      ? state === 'paused'
                        ? '已暂停'
                        : '锁屏接管中'
                      : locked
                        ? '桌面已锁定'
                        : minimized
                          ? '窗口已最小化'
                          : labels[state]}
              </span>
            </div>
            {task ? <TaskHeader task={task} current /> : <p className="ct-note">正在核对原对话的轮次…</p>}
            {direct ? (
              <div className="dt-lock">
                <LockKeyhole size={18} />
                <div>
                  <b>Windows 保持锁定</b>
                  <p>
                    {needsReview
                      ? '原对话正在等待单次审批。'
                      : state === 'paused'
                        ? '原轮次已中断。恢复将在同一对话开启下一轮。'
                        : '已核对原对话和轮次，操作沿用桌面权限。'}
                  </p>
                </div>
                <time title={fullDate(status.until)}>接管至 {when(status.until)}</time>
              </div>
            ) : locked ? (
              <div className="ct-alert">
                <LockKeyhole size={16} />
                <div>
                  {note || '电脑锁屏或桌面不可用。解锁后不会自动发送指令或处理审批。'}
                  {!desktop.lockAccess && state === 'blocked' && (
                    <p>锁屏接管需要在电脑「手机控制」中单独授权。</p>
                  )}
                </div>
              </div>
            ) : (
              !!note && <p className={state === 'blocked' ? 'ct-alert' : 'ct-note'}>{note}</p>
            )}
            {state === 'ended' && (
              <p className="ct-note">
                {status.resumed && !local
                  ? '断开接管后，可连接此项目中的其他桌面对话。'
                  : local || desktop.mobile
                    ? '断开接管后，可在本项目新建任务或连接其他对话。'
                    : '如需控制其他对话，请先在电脑断开接管。'}
              </p>
            )}
            {receipt && <Delivery receipt={receipt} />}
            {needsReview && (
              <div className="ct-pending">
                <h3>
                  <ShieldCheck size={17} />
                  桌面请求
                </h3>
                <pre className="ct-command" dir="ltr">
                  {approval.detail}
                </pre>
                {canDecide ? (
                  <div className="ct-line dt-actions">
                    <button className="secondary" disabled={busy} onClick={() => open('decline')}>
                      拒绝本次
                    </button>
                    <button className="primary" disabled={busy} onClick={() => open('accept')}>
                      <ShieldCheck size={15} />
                      核对并批准
                    </button>
                  </div>
                ) : (
                  <p className="ct-note">请在电脑原窗口核对并处理这次请求。</p>
                )}
              </div>
            )}
            {(can('steer') ||
              can('suspend') ||
              can('recover') ||
              can('locate') ||
              can('restore') ||
              can('reveal')) && (
              <div className="ct-line dt-actions">
                {can('steer') && (
                  <button className="primary" disabled={busy} onClick={() => open('steer')}>
                    <MessageSquarePlus size={16} />
                    追加指令
                  </button>
                )}
                {can('suspend') && (
                  <button className="secondary" disabled={busy} onClick={() => open('suspend')}>
                    <Pause size={15} />
                    暂停任务
                  </button>
                )}
                {can('recover') && (
                  <button className="primary" disabled={busy} onClick={() => open('recover')}>
                    <Play size={15} />
                    恢复任务
                  </button>
                )}
                {can('locate') && (
                  <button className="primary" disabled={busy} onClick={() => open('locate')}>
                    <MapPin size={15} />
                    在电脑打开原对话
                  </button>
                )}
                {can('restore') && (
                  <button className="primary" disabled={busy} onClick={() => open('restore')}>
                    <Maximize2 size={15} />
                    还原最小化窗口
                  </button>
                )}
                {can('reveal') && (
                  <button className="primary" disabled={busy} onClick={() => open('reveal')}>
                    <Maximize2 size={16} />
                    唤起并核对
                  </button>
                )}
              </div>
            )}
            {can('steer') && draft?.saved && draft.available && draft.seconds > 0 && (
              <p className="sd-saved">
                <span role="status">已暂存本轮草稿，点「追加指令」取回。</span>
                <DraftTime seconds={draft.seconds} />
              </p>
            )}
            {!needsReview && progress && progress !== task?.title && (
              <div className="ct-progress">
                <Activity size={16} />
                <p>{progress}</p>
              </div>
            )}
            {task && !direct && !can('reveal') && (local || !status.resumed) && state !== 'ended' && (
              <BackgroundPanel gate={gate} desktop={desktop} open={open} />
            )}
            {!local &&
              task &&
              !needsReview &&
              ['ready', 'paused'].includes(state) &&
              !can('steer') &&
              !can('suspend') &&
              !can('handoff') &&
              !can('join') &&
              !can('recover') && (
                <p className="ct-note">本设备当前无可用操作。请核对电脑授权和原窗口状态。</p>
              )}
            <div className="ct-between dt-foot">
              {task && (
                <button className="text-link" disabled={busy} onClick={() => actions.open(task, 'progress')}>
                  查看进度 <ArrowUpRight size={15} />
                </button>
              )}
              {permits(gate, 'disconnect', desktop) && (
                <button className="text-link" disabled={busy} onClick={() => open('disconnect')}>
                  <Unlink size={14} />
                  断开接管
                </button>
              )}
            </div>
            {state === 'blocked' && !can('reveal') && (
              <div className="dt-alt">
                <p className="ct-note">
                  已与官方应用配对？打开手机 ChatGPT 的 Codex
                  或「远程」，选择这台电脑和原对话。可用操作以官方应用为准。
                </p>
                {task && <DetailTitle key={task.id} task={task} />}
                <div className="ct-between">
                  <OfficialGuide />
                  {local ? <DesktopPair /> : <MobileCodex />}
                </div>
              </div>
            )}
          </section>
        )
      )}
      {setup && <DesktopConnect gate={gate} candidates={candidates} project={project} close={close} />}
      {selection && (
        <DesktopReview gate={gate} project={project} task={task} selection={selection} close={close} />
      )}
    </>
  )
}
