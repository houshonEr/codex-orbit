import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ExternalLink,
  Link2,
  MapPin,
  MessageSquarePlus,
  Monitor,
  MonitorSmartphone,
  Pause,
  Play,
  ShieldCheck,
  Smartphone,
  Unlink,
  XCircle,
} from 'lucide-react'
import { active, rights, type DesktopStatus, type Gate } from './controlState'
import { fullDate, when, type Detail, type Project, type Task, type TaskActions } from './model'
import { useFeed } from './feed'
import { Choice, Sheet } from './ControlParts'
import { LiveRoute } from './LiveTools'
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

export function DesktopPermission({ gate, project }: Pick<Props, 'gate' | 'project'>) {
  const { status, enabled, busy, clear, act } = gate
  const [intent, setIntent] = useState<{ device: string; until: number; allowed: boolean }>()
  if (!status.local || !status.desktop?.supported || !enabled || !status.rights.includes('execute'))
    return null
  const { selectable, mobile } = status.desktop
  const { device, until } = status
  const peer = status.devices.find((d) => d.id === device)
  const close = () => {
    clear()
    setIntent(undefined)
  }
  const valid =
    intent && peer && intent.device === device && intent.until === until && intent.allowed !== selectable
  async function confirm() {
    if (!intent || !valid || busy) return
    if (
      await act(
        'desktop/allow',
        { ...intent, confirm: true },
        intent.allowed ? '已允许手机选择本项目的桌面任务。' : '已关闭手机选任务。',
      )
    )
      setIntent(undefined)
  }
  const title = selectable ? '关闭手机选任务' : '允许手机选任务'
  return (
    <div className="lv-permission">
      <div className="ct-between">
        <span className="ct-line">
          <MonitorSmartphone size={16} />
          <b>桌面接管</b>
        </span>
        <button
          className="text-link"
          disabled={busy}
          onClick={() => {
            clear()
            setIntent({ device, until, allowed: !selectable })
          }}
        >
          {title}
        </button>
      </div>
      <p className="ct-note">
        {selectable ? '手机可在有效期内选择本项目的桌面对话。' : '只需接管一条对话时，在电脑连接该任务即可。'}
      </p>
      {intent && (
        <Sheet
          title={intent.allowed ? '允许手机选任务' : '关闭手机选任务'}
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
                <button className="primary" disabled={busy} onClick={confirm}>
                  {intent.allowed ? '确认允许选任务' : '确认关闭选任务'}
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
                {peer.name || peer.os} · {when(until)} 到期
              </h3>
              {intent.allowed ? (
                <>
                  <p>
                    这台手机可在授权期内自行选择本项目当前或随后运行的桌面对话，一次连接一条。手机可按已授予的权限操作，也可让电脑切换到所选对话。
                  </p>
                  <p>
                    请让 Windows
                    保持解锁，桌面应用窗口可见。撤销这项许可会断开由手机建立的接管，电脑连接的任务不受影响。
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

export function useConversationName(task: Task) {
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

function SelectedTask({ task }: { task: Task }) {
  const title = useConversationName(task)
  return (
    <div className="ct-stack">
      {title && title !== task.title && <p className="ct-note">原对话 · {title}</p>}
      <TaskHeader task={task} />
    </div>
  )
}

function TaskHeader({ task }: { task: Task }) {
  return (
    <div className="dt-heading">
      <h3>{task.title}</h3>
      <div className="ct-meta">
        <span>第 {task.number} 轮</span>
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
  const valid =
    enabled &&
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
          <div className="dt-device ct-stack">
            <div className="ct-between">
              <b className="ct-line">
                <Smartphone size={16} />
                {status.local ? device?.name || device?.os : '本设备'}
              </b>
              <span className="ct-muted">{when(grant.until)} 到期</span>
            </div>
            <div className="ct-pills">
              {status.rights.map((r) => (
                <span key={r}>{rights[r]}</span>
              ))}
            </div>
          </div>
          <div className="lv-guide">
            <div>
              <Monitor size={18} />
              <div>
                <b>{status.local ? '在桌面应用里打开这条对话' : '核对原窗口和轮次'}</b>
                <p>
                  保持 Windows
                  解锁、对话可见、输入框为空。星轨将核对并操作原窗口中的控件。建议把后续消息设为「引导」，避免进入队列。
                </p>
              </div>
            </div>
            <div>
              <Link2 size={18} />
              <div>
                <b>只连接这条对话</b>
                <p>
                  {status.local
                    ? '开启执行权限后，手机可按需让电脑切回此对话。'
                    : '如果电脑显示其他会话，可在连接后按提示切回。'}
                  断开后，桌面任务仍会运行。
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
  disconnect: ['断开桌面接管', '确认断开', Unlink],
} as const
type Command = keyof typeof commands
type Selection = { action: Command; snapshot: DesktopStatus }

function permits(gate: Gate, action: Command, target: DesktopStatus) {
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
    desktop.receipt?.state === 'pending'
  )
    return false
  const available = desktop.capabilities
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

function DesktopReview({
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
  const compose = action === 'steer' || action === 'recover'
  const [text, edit] = useState(
    action === 'recover' ? '请核对已完成的工作和文件改动，从暂停处继续。不要重复执行已完成的操作。' : '',
  )
  const message = text.trim()
  const [review, verify] = useState(false)
  const valid = permits(gate, action, snapshot) && (action === 'disconnect' || task?.id === snapshot.task)
  const editing = compose && !review
  const plain = !message.startsWith('/') && !/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(text)
  const ready = valid && !busy && (!compose || (!!message && text.length <= 500 && plain))
  async function send() {
    if (!ready) return
    if (editing) return verify(true)
    const args = {
      task: snapshot.task,
      confirm: true,
      ...(action !== 'disconnect' && { token: snapshot.token }),
      ...(compose && { text: message }),
      ...(approval && { request: snapshot.approval?.id, decision: action }),
    }
    if (
      await act(
        'desktop/' + (approval ? 'decide' : action),
        args,
        action === 'disconnect' ? '桌面接管已断开，原对话保留。' : '',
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
              {editing ? '预览指令' : label}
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
          {compose ? (
            <>
              {editing ? (
                <label className="ct-stack">
                  <span className="ct-between">
                    <b>{action === 'steer' ? '补充本轮要求' : '在原对话继续'}</b>
                    <small className="ct-muted">单行 · {text.length} / 500</small>
                  </span>
                  <textarea
                    rows={4}
                    aria-label="桌面指令"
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
              <p>
                {action === 'steer'
                  ? '将通过桌面输入框发送。若后续消息设为排队，指令可能进入原生队列。请核对回执和原对话，避免重复发送。'
                  : '将在原对话中另起一轮，保留已完成的操作。其他排队任务仍按各自队列处理。'}
              </p>
              <p className="ct-note">沿用桌面当前权限和账号额度。请保持对话可见、输入框为空。</p>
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
            <p>电脑上的 Codex 将切换到这条对话。此操作会改变电脑当前显示的内容，不会发送消息。</p>
          ) : (
            <p>将断开与这个对话的连接，已提交的操作不会撤销。桌面任务继续运行，手机的其他授权保持不变。</p>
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

export function DesktopCard(props: Props) {
  const { gate, project, candidates, task, actions, grant } = props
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
  const open = (action: Command) => {
    clear()
    select({ action, snapshot: desktop })
  }
  const can = (action: Command) => !!task && permits(gate, action, desktop)
  const canDecide = can('accept')
  const needsReview = !!approval?.id && !!approval.detail.trim() && desktop.capabilities.includes('approve')
  const intro =
    state === 'off' &&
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
                ? '选择正在运行的对话，连接后可直接操作桌面应用。'
                : enabled
                  ? '在 Codex 桌面应用里选中对话，即可从手机操作当前任务。'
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
            aria-label="桌面接管"
          >
            <div className="ct-between">
              <h2>
                <MonitorSmartphone size={19} />
                桌面接管
              </h2>
              <span className="ct-stage" role="status">
                <i />
                {needsReview ? '等待审批' : labels[state]}
              </span>
            </div>
            {task ? <TaskHeader task={task} /> : <p className="ct-note">正在核对原对话的轮次…</p>}
            {!needsReview && progress && progress !== task?.title && (
              <div className="ct-progress">
                <Activity size={16} />
                <p>{progress}</p>
              </div>
            )}
            {!!note && <p className={state === 'blocked' ? 'ct-alert' : 'ct-note'}>{note}</p>}
            {state === 'ended' && (
              <p className="ct-note">
                {local || desktop.mobile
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
            {(can('steer') || can('suspend') || can('recover') || can('locate')) && (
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
              </div>
            )}
            {!local &&
              task &&
              !needsReview &&
              ['ready', 'paused'].includes(state) &&
              !can('steer') &&
              !can('suspend') &&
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
            {state === 'blocked' && (
              <div className="dt-alt">
                <p className="ct-note">也可通过 ChatGPT 手机应用配对，在 Codex 或「远程」中找到原对话。</p>
                <div className="ct-between">
                  <OfficialGuide />
                  {local && <DesktopPair />}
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
