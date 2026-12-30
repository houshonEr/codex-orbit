import { useState } from 'react'
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  LockKeyhole,
  Radio,
  CirclePause,
  RotateCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { fullDate, type Project, type Task } from './model'
import { projectStamp, useProjectReview } from './ProjectTitle'
import { deviceStamp, deviceTitle } from './DeviceIdentity'
import { useDeviceStampReview } from './Alongside'
import { desktopRights, type Gate, type AutoAccess } from './controlState'
import { Sheet } from './ControlParts'
import { LiveRoute } from './LiveTools'
import { canPick } from './DesktopPicker'

const choices = {
  save: ['信任此手机', '确认信任', '已保存手机信任，本次授权时长不变。'],
  forget: ['移除信任', '确认移除', '已移除此项目的手机信任。'],
  resume: ['恢复桌面接管', '确认恢复接管', '已恢复桌面权限，请选择要接管的任务。'],
  end: ['结束本次接管', '确认结束', '已结束接管，此手机仍受信任。'],
  allow: ['开启自动接管', '确认开启', '已为本项目的可信手机开启自动接管。'],
  deny: ['关闭自动接管', '确认关闭', '自动接管已关闭，已连接的任务不受影响。'],
} as const
const instructions: Record<AutoAccess['state'], [string, string]> = {
  off: ['已关闭', '可手动接管本项目的桌面任务。'],
  paused: ['自动接管已暂停', '手动恢复桌面接管或连接任务后，才会重新尝试自动接管。'],
  choose: ['请选择桌面任务', '有多条任务正在运行。手动连接一条对话，之后只跟随这一轮。'],
  idle: ['等待桌面任务', '首次接管时，仅在本项目有唯一执行中的任务时自动连接。'],
  stale: ['原轮次已结束或不可用', '不会改接其他任务。请手动连接，指定新的轮次。'],
  busy: ['暂时无法接管', '请在全项目任务台核对可选任务，或等待当前操作完成。'],
  resume: ['正在恢复桌面权限', '仅恢复本项目的桌面控制，最长 8 小时。'],
  connect: ['正在连接原轮次', '核对项目和执行中的任务，不会新建对话。'],
  watch: ['等待手机打开控制页', '请在可信手机上打开本项目的远程控制页，保持该页面在前台。'],
  reveal: ['正在唤起原窗口', '仅尝试一次，不会解锁 Windows。解锁后可能看到窗口内容。'],
  checking: ['正在核对原窗口', '正在核对原轮次和桌面控件。'],
  ready: ['原轮次已连接', '指令、暂停、恢复及审批仍由你确认。'],
  manual: ['需要手动核对', '请检查下方窗口状态。不会自动切换对话或恢复任务。'],
}
export function AutoProgress({ gate, task }: { gate: Gate; task?: Task }) {
  const { status, autoFailure, enabled } = gate
  const auto = status.auto
  if (!auto?.enabled) return null
  const state = auto.paused ? 'paused' : auto.state
  const [title, text] = instructions[state] ?? instructions.manual
  const warn = !!autoFailure || ['busy', 'manual', 'stale', 'paused'].includes(state)
  const Icon = state === 'paused' ? CirclePause : warn ? CircleAlert : Radio
  const linked = !!gate.desktop && !['ended', 'off'].includes(gate.desktop.state)
  const steps = [enabled, linked, linked && state === 'ready']
  return (
    <section className="dt-auto" data-warn={warn} role="status" aria-label="自动接管状态">
      <div className="dt-auto-title">
        <Icon size={17} />
        <strong>{autoFailure ? '请手动核对' : title}</strong>
        {state !== 'paused' && <small>自动接管</small>}
      </div>
      {!autoFailure && !warn && (
        <div className="dt-auto-stages">
          {['桌面授权', '连接原轮次', '核对窗口'].map((label, index) => (
            <span key={label} data-done={steps[index]}>
              {steps[index] ? <Check size={13} /> : <i />}
              {label}
            </span>
          ))}
        </div>
      )}
      {task && !linked && (
        <b className="dt-binding">
          第 {task.number} 轮 · {task.title}
        </b>
      )}
      <p className="ct-note">{autoFailure || text}</p>
    </section>
  )
}
type Props = { gate: Gate; project: Project; other?: Project; choose: (id: string) => void }

export function trustedPhone({ status, time }: Gate) {
  return status.trust?.project === status.project && status.trust.until > time ? status.trust : null
}
export function DesktopTrust({ gate, project, other, choose }: Props) {
  const { status, busy, enabled, clear, act, read, error, notice } = gate
  const { local, desktop } = status
  const [days, duration] = useState(30)
  const [review, confirm] = useState<{
    stamp: string
    peer: string
    mode: keyof typeof choices
    selection: string
  }>()
  const selection = projectStamp(project)
  const sameProject = useProjectReview(review?.selection, project)
  const trust = trustedPhone(gate)
  const peer = status.devices.find((d) => d.id === (trust?.device || status.device))
  const samePeer = useDeviceStampReview(review?.peer, peer)
  const save =
    local &&
    !trust &&
    !status.trust &&
    enabled &&
    !status.resumed &&
    !!peer &&
    desktop?.lockAccess &&
    desktop.selectable &&
    status.rights.includes('execute')
  if (!trust && !save && !review)
    return local && enabled && status.rights.includes('execute') && desktop?.supported ? (
      <p className="ct-note">
        <ShieldCheck size={15} />
        开启手机选任务和锁屏接管后，可单独信任此手机 30 天或 90 天。
      </p>
    ) : null
  const primary = local ? (trust ? 'forget' : 'save') : enabled ? 'end' : 'resume'
  if (primary === 'end' && !status.resumed) return null
  const waiting = primary === 'resume'
  const mode = review?.mode ?? primary
  const automatic = status.auto?.enabled
  const change = mode === 'allow' || mode === 'deny'
  const blocked =
    (!trust && !save) ||
    !sameProject ||
    !samePeer ||
    (waiting && !!(status.enabled || status.other || other || status.temporaryProject))
  const [title, label, hint] = choices[mode]
  const access = trust?.rights ?? status.rights
  const stamp = JSON.stringify([
    status.temporaryProject,
    status.temporaryUntil,
    status.parked,
    primary,
    enabled,
    status.channel,
    status.device,
    status.until,
    trust?.id,
    trust?.until,
    automatic,
    access,
    days,
  ])
  const name = local ? deviceTitle(peer) || peer?.os || '已授权手机' : '本设备'
  const rights = (
    <div className="ct-pills">
      {access.map((r) => (
        <span key={r}>
          <Check size={13} />
          {desktopRights[r]}
        </span>
      ))}
    </div>
  )
  function close() {
    clear()
    confirm(undefined)
  }
  async function apply() {
    if (busy || review?.stamp !== stamp || blocked) return
    const fields =
      mode === 'save'
        ? { device: status.device, until: status.until, days }
        : { id: trust?.id, ...(change && { allowed: mode === 'allow' }) }
    if (await act('trust/' + (change ? 'auto' : mode), { ...fields, confirm: true }, hint)) confirm(undefined)
  }
  return (
    <section
      className={
        'dt-trust ct-stack' + (waiting ? ' ct-panel dt-return' : primary === 'end' ? ' ct-panel ct-pass' : '')
      }
      aria-label="手机信任"
    >
      <div className="ct-between">
        <div className="ct-line">
          <ShieldCheck size={waiting ? 22 : 17} />
          <b>{waiting ? '此手机已受信任' : !trust ? '信任时长' : '已信任 · ' + name}</b>
        </div>
        {waiting && (
          <button className="icon-btn" disabled={busy} onClick={read} aria-label="检查授权">
            <RotateCw size={16} />
          </button>
        )}
      </div>
      {trust ? (
        <p className="ct-note">
          <Clock3 size={14} />
          信任至 {fullDate(trust.until)}
        </p>
      ) : (
        <div role="group" aria-label="信任时长" className="dt-days">
          {[30, 90].map((n) => (
            <button
              key={n}
              disabled={busy}
              className="secondary"
              aria-pressed={n === days}
              onClick={() => duration(n)}
            >
              {n} 天
            </button>
          ))}
        </div>
      )}
      {waiting && <LiveRoute project={project} />}
      {waiting && !status.temporaryProject && !canPick(gate) && !status.pick?.phase && (
        <AutoProgress gate={gate} />
      )}
      {trust && rights}
      {local && trust && status.auto && (
        <button
          className={'secondary dt-auto-toggle'}
          aria-pressed={automatic}
          disabled={busy}
          onClick={() => {
            clear()
            confirm({ stamp, peer: deviceStamp(peer), selection, mode: automatic ? 'deny' : 'allow' })
          }}
        >
          <Radio size={16} />
          {automatic ? '关闭自动接管' : '开启自动接管'}
          <i aria-hidden="true" />
        </button>
      )}
      <p className="ct-note">
        {primary === 'end'
          ? status.temporaryProject
            ? '可在全项目任务台选取其他可用轮次。结束本次接管不会撤销原项目的临时授权。'
            : status.pick !== undefined
              ? '切换控制项目后，可直接换选已信任项目的运行任务。'
              : '仅限本项目桌面对话。结束本次接管后可切换到其他已信任的项目。'
          : waiting && canPick(gate)
            ? '可直接选择任务并确认接管。每次最多 8 小时，同时只连接一条桌面对话。'
            : blocked
              ? status.temporaryProject
                ? '请在全项目任务台选择已信任项目中可接管的任务。原临时授权按原期限保留。'
                : '一次仅可接管一个项目。请先结束已有控制，再检查授权。'
              : save
                ? '本次授权到期或服务重启后，这台手机可手动恢复本项目的桌面接管。'
                : automatic
                  ? '每次接管最多 8 小时，限本项目桌面对话。手动结束或断开后，自动接管暂停。'
                  : '每次手动恢复最多 8 小时，仅限本项目桌面对话。可在锁屏时选取任务，不会自动执行操作。'}
      </p>
      {waiting && !review && error && !canPick(gate) && (
        <div className="ct-alert" role="alert">
          {error}
        </div>
      )}
      {waiting && notice && (
        <div className="ct-receipt" role="status">
          {notice}
        </div>
      )}
      {local && trust && enabled && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            clear()
            confirm({ stamp, peer: deviceStamp(peer), selection, mode: 'end' })
          }}
        >
          结束本次接管
        </button>
      )}
      {blocked ? (
        other &&
        other.id !== status.temporaryProject && (
          <button className="secondary" disabled={busy} onClick={() => choose(other.id)}>
            前往已授权项目
            <ArrowUpRight size={15} />
          </button>
        )
      ) : (
        <button
          className={waiting ? 'primary' : primary === 'forget' ? 'text-link' : 'secondary'}
          disabled={busy}
          onClick={() => {
            clear()
            confirm({ stamp, peer: deviceStamp(peer), selection, mode: primary })
          }}
        >
          {waiting && <LockKeyhole size={16} />}
          {choices[primary][0]}
        </button>
      )}
      {waiting && (
        <p className="ct-note">请保持电脑唤醒、联网，确认星轨与 Codex 正在运行。断线重连不会重发指令。</p>
      )}
      {review && (
        <Sheet
          title={title}
          icon={ShieldCheck}
          close={close}
          busy={busy}
          error={error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {review.stamp === stamp && !blocked && (
                <button
                  className={'primary' + (mode === 'forget' ? ' danger' : '')}
                  disabled={busy}
                  onClick={apply}
                >
                  {label}
                </button>
              )}
            </>
          }
        >
          <LiveRoute project={project} />
          {review.stamp !== stamp || blocked ? (
            <p role="alert">授权已变化，请返回重新核对。</p>
          ) : (
            <>
              <div className="dt-device ct-stack">
                <div className="ct-between">
                  <b className="ct-line">
                    <Smartphone size={16} />
                    {name}
                  </b>
                  <span className="ct-muted">
                    {trust ? '信任至 ' + fullDate(trust.until) : '信任 ' + days + ' 天'}
                  </span>
                </div>
                {rights}
              </div>
              {mode === 'allow' ? (
                <>
                  <div className="dt-lock">
                    <Radio size={18} />
                    <div>
                      <b>仅当手机在前台打开本项目控制页</b>
                      <p>
                        自动恢复桌面接管，最长 8 小时。首次无记录时只连接唯一执行中的任务，多条任务需手选。
                      </p>
                    </div>
                  </div>
                  <p>
                    记住最近连接的原轮次。该轮结束后不会改接其他任务，手动连接新任务会更新记录。暂停后需主动确认恢复，核验新一轮成功后才会更新绑定。手动结束或断开会暂停自动接管。
                  </p>
                  <div className="ct-alert">
                    <LockKeyhole size={16} />
                    仅当电脑已锁屏且 Codex 最小化时，尝试唤起一次。解锁后窗口内容可能可见。
                  </div>
                  <p className="ct-note">沿用桌面权限，不自动切换对话、恢复执行、处理审批或发送指令。</p>
                </>
              ) : mode === 'deny' ? (
                <p>仅关闭后续自动接管。已有连接和本次授权继续有效，手机仍可手动接管。</p>
              ) : mode === 'forget' ? (
                <p>
                  结束关联的手机控制，取消手机排队项。已交给桌面的任务可能继续。查看授权保留，再次接管需电脑重新授权。
                </p>
              ) : mode === 'end' ? (
                <p>
                  结束本项目的手机控制并取消手机排队项，保留手机信任。已交给桌面的任务可能继续，已提交的操作不会撤销。需要时可再次手动恢复。
                  {status.parked
                    ? '其他项目的桌面接管不受影响。'
                    : status.temporaryProject &&
                      status.temporaryProject !== project.id &&
                      '原项目的临时授权保留至原到期时间。'}
                  {automatic && '自动接管将暂停，直至手动恢复。'}
                </p>
              ) : (
                <>
                  <div className="dt-lock">
                    <LockKeyhole size={18} />
                    <div>
                      <b>仅桌面接管 · 每次最多 8 小时</b>
                      <p>包含手机选任务和锁屏接管。不会恢复新建任务、队列或后台控制。</p>
                    </div>
                  </div>
                  <p>
                    {save
                      ? '本次授权时长不变。即使授权到期或星轨重启，这台手机也可在信任期内手动恢复接管。可随时在电脑移除信任。'
                      : automatic
                        ? '手动恢复后会重新启用自动接管。仅连接原轮次或首次唯一任务，不会启动任务或处理审批。'
                        : '恢复后请单独选择并核对正在执行的任务。不会自动连接、启动任务或处理审批。'}
                  </p>
                  <div className="ct-alert">
                    <CircleAlert size={16} />
                    操作沿用桌面权限，可能包含完全访问。
                    {save ? '请仅信任本人保管的手机。' : '请确认项目和设备无误。'}
                  </div>
                </>
              )}
            </>
          )}
        </Sheet>
      )}
    </section>
  )
}
