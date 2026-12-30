import { projectTitle } from './ProjectTitle'
import { deviceStamp, deviceTitle } from './DeviceIdentity'
import { useDeviceStampReview } from './Alongside'
import { useState } from 'react'
import {
  Check,
  CircleAlert,
  Cpu,
  Folder,
  LockKeyhole,
  MessagesSquare,
  Monitor,
  Pause,
  Play,
  Power,
  Radio,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { type Gate, type Job, active } from './controlState'
import { fullDate, type Project } from './model'
import { ProjectMark } from './ui'
import { Sheet } from './ControlParts'

type ToolProps = { gate: Gate; project: Project }
export const queueRisk =
  '原生队列按原客户端权限自动执行。星轨关闭、撤权、中断或到期不会自动撤回，须在开跑前主动撤回。'

export function LiveRoute({ project }: { project: Project }) {
  return (
    <div className="ct-route">
      <ProjectMark project={project} />
      <b>{projectTitle(project)}</b>
    </div>
  )
}

const connection = {
  off: '未开启',
  starting: '正在启动',
  online: '已连接',
  offline: '已断开',
  other: '其他项目正在使用',
}

export function TerminalCard({ gate, project }: ToolProps) {
  const { status, busy, clear, act } = gate
  const { live, local } = status
  const [dialog, select] = useState<'start' | 'close'>()
  if (!live || !local || (gate.desktop && live.host === 'off')) return null
  const { host, supported, note } = live
  const running = Object.keys(live.tasks).length > 0 || status.jobs.some(active)
  const start = dialog === 'start'
  const valid = start ? host === 'off' && supported : ['online', 'offline'].includes(host) && !running
  const close = () => {
    clear()
    select(undefined)
  }
  const launch = async () => {
    if (!valid || busy || !dialog) return
    const ok = await act(
      'terminal/' + dialog,
      { confirm: true },
      start ? '已请求在电脑打开共享终端，等待连接。' : '已结束本项目的终端共享。',
    )
    if (ok) select(undefined)
  }
  return (
    <section className="ct-panel lv-terminal">
      <div className="ct-between">
        <h2>
          <Terminal size={18} />
          共享终端
        </h2>
        <span className="ct-state" data-lit={host === 'online'}>
          {connection[host]}
        </span>
      </div>
      <p className="ct-note">
        {note ||
          (!supported
            ? '需要电脑上可用的兼容版 Codex CLI。'
            : host === 'online'
              ? '在共享终端内发起任务，授权手机即可接入当前轮次。请保持星轨与终端运行。'
              : host === 'other'
                ? '请先在另一个项目结束终端共享。'
                : host === 'offline'
                  ? '请核对电脑端进度，关闭共享后再重新启动。'
                  : host === 'starting'
                    ? '请在电脑确认是否已打开 Codex 终端窗口。'
                    : '在电脑打开专用 Codex 终端，手机可在同一轮追加指令、暂停任务或处理审批。')}
      </p>
      {host === 'off' && supported && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            clear()
            select('start')
          }}
        >
          <Monitor size={15} />
          打开共享终端
        </button>
      )}
      {(host === 'online' || host === 'offline') && (
        <button
          className="secondary"
          disabled={busy || running}
          onClick={() => {
            clear()
            select('close')
          }}
        >
          <Power size={15} />
          {running ? '任务结束后可关闭共享' : '关闭终端共享'}
        </button>
      )}
      {dialog && (
        <Sheet
          title={start ? '打开共享终端' : '关闭终端共享'}
          icon={Terminal}
          close={close}
          busy={busy}
          error={gate.error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {valid && (
                <button className="primary" disabled={busy} onClick={launch}>
                  {start ? '确认打开' : '确认关闭'}
                </button>
              )}
            </>
          }
        >
          <LiveRoute project={project} />
          {!valid ? (
            <p role="alert">终端状态已变化，请返回核对。</p>
          ) : start ? (
            <>
              <div className="lv-guide">
                <div>
                  <Monitor size={18} />
                  <div>
                    <b>在电脑打开 Codex CLI</b>
                    <p>启动独立终端窗口，在这个项目下输入任务。已有桌面窗口保持原样。</p>
                  </div>
                </div>
                <div>
                  <Radio size={18} />
                  <div>
                    <b>在手机接入同一轮</b>
                    <p>打开「控制」，找到共享任务，核对轮次后接入。使用此项目已有的手机控制权限。</p>
                  </div>
                </div>
                <div>
                  <ShieldCheck size={18} />
                  <div>
                    <b>两端均可操作</b>
                    <p>
                      请先核对设备授权和电脑权限设置。已授权设备可按权限追加指令、中断任务或处理本轮审批。
                    </p>
                  </div>
                </div>
              </div>
              <div className="ct-alert">
                <CircleAlert size={16} />
                离开网页不影响运行。请保持星轨和终端开启，退出星轨或切换账号可能打断任务。
              </div>
            </>
          ) : (
            <p>将关闭本项目的共享服务。请先保存工作，确认终端已空闲。重新开启时需再次在电脑上操作。</p>
          )}
        </Sheet>
      )}
    </section>
  )
}

export function MessagePermission({ gate }: { gate: Gate }) {
  const { status, enabled, busy, clear, act } = gate
  const [intent, set] = useState<{ device: string; peer: string; until: number; allow: boolean }>()
  const device = status.devices.find((d) => d.id === status.device)
  const samePeer = useDeviceStampReview(intent?.peer, device)
  const allow = intent?.allow
  if (!status.live || !enabled || !status.rights.includes('execute')) return null
  const granted = status.live.nativeAllowed
  if (!status.local)
    return granted ? (
      <div className="ct-pills">
        <span>
          <Check size={13} />
          下一轮留言
        </span>
      </div>
    ) : null
  const close = () => {
    clear()
    set(undefined)
  }
  const valid =
    samePeer &&
    intent?.device === status.device &&
    intent?.until === status.until &&
    allow !== granted &&
    (!allow || !!device)
  return (
    <div className="lv-permission">
      <div className="ct-between">
        <span className="ct-line">
          <MessagesSquare size={16} />
          <b>下一轮留言</b>
        </span>
        <button
          className="text-link"
          disabled={busy}
          onClick={() => {
            clear()
            set({ device: status.device, peer: deviceStamp(device), until: status.until, allow: !granted })
          }}
        >
          {granted ? '关闭留言权限' : '允许手机留言'}
        </button>
      </div>
      <p className="ct-note">
        {granted ? '手机可提交到原客户端队列。已提交的内容须单独撤回。' : '独立客户端的队列需另行授权。'}
      </p>
      {allow !== undefined && (
        <Sheet
          title={allow ? '允许手机留言' : '关闭留言权限'}
          icon={MessagesSquare}
          close={close}
          busy={busy}
          error={gate.error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {valid && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={async () => {
                    if (!valid) return
                    const ok = await act(
                      'native/allow',
                      { allowed: allow, confirm: true, device: status.device, until: status.until },
                      allow ? '已允许手机提交下一轮留言。' : '已关闭留言权限。',
                    )
                    if (ok) set(undefined)
                  }}
                >
                  {allow ? '确认允许留言' : '确认关闭留言'}
                </button>
              )}
            </>
          }
        >
          {!valid ? (
            <p role="alert">设备或授权已变化，请返回核对。</p>
          ) : (
            <>
              <h3>
                {deviceTitle(device) || '当前已授权设备'} · {device?.os || '手机'}
              </h3>
              <p>
                {allow
                  ? '允许这台设备为当前项目中正在执行的独立对话提交后续要求。有效期不超过本次执行授权。'
                  : '此设备将不能继续提交或管理下一轮留言。已排队的内容请在电脑上核对。'}
              </p>
              <div className="ct-alert">
                <CircleAlert size={16} />
                {queueRisk}
              </div>
            </>
          )}
        </Sheet>
      )}
    </div>
  )
}

// Resuming is explicit because interruption ends the current turn, including its sandbox.
export function ResumePoint({ job, gate, project }: ToolProps & { job: Job }) {
  const [ready, show] = useState(false)
  const [write, enable] = useState(false)
  const [text, update] = useState(
    '请先核对上轮已完成的工作及当前文件改动，从暂停处继续。不要重复执行已完成的操作。',
  )
  const { busy, status, act, clear } = gate
  const valid = job.recoverable && !job.recovered && !status.jobs.some(active) && gate.can('execute')
  const close = () => {
    clear()
    show(false)
  }
  async function recover() {
    if (!valid || busy || !text.trim()) return
    const ok = await act(
      'recover',
      { id: job.id, text: text.trim(), write, confirm: true },
      '已提交恢复请求，正在核实新轮次。',
    )
    if (ok) show(false)
  }
  if (!ready && (!job.recoverable || job.recovered || !gate.can('execute'))) return null
  return (
    <>
      <button
        className="primary"
        disabled={!valid || busy}
        onClick={() => {
          clear()
          enable(false)
          show(true)
        }}
      >
        <Play size={15} />
        恢复任务
      </button>
      {ready && (
        <Sheet
          title="从暂停处恢复"
          icon={Pause}
          busy={busy}
          error={gate.error}
          close={close}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {valid && (
                <button className="primary" disabled={busy || !text.trim()} onClick={recover}>
                  确认恢复任务
                </button>
              )}
            </>
          }
        >
          <LiveRoute project={project} />
          {!valid ? (
            <p role="alert">暂停点或项目状态已变化。请返回检查原对话。</p>
          ) : (
            <>
              <div className="ct-stack">
                <h3>{job.title}</h3>
                <span className="ct-meta">
                  <Pause size={14} />
                  {fullDate(job.updated)} 暂停
                </span>
                <p className="ct-note">
                  将在同一对话开始下一轮，已执行的操作保留。{status.paused && '本项目队列仍会暂停。'}
                </p>
              </div>
              <label className="ct-stack">
                <b>续接要求</b>
                <textarea
                  aria-label="续接要求"
                  rows={4}
                  value={text}
                  maxLength={2000}
                  onChange={(e) => update(e.target.value)}
                />
              </label>
              <div className="ct-stack">
                <h3>
                  <Cpu size={16} />
                  执行范围
                </h3>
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
                <p className="ct-note">
                  {job.shared ? '模型与推理跟随电脑。' : '沿用原任务模型与推理设置。'}
                  确认后将使用当前账号额度。
                </p>
                <p className={write ? 'ct-alert' : 'ct-note'}>
                  {write && '允许修改项目文件。'}电脑可能读取项目外文件，本机插件、钩子和 MCP 也可能生效。
                </p>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  )
}
