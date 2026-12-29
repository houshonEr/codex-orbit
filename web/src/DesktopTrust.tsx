import { useState } from 'react'
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  LockKeyhole,
  RotateCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { fullDate, type Project } from './model'
import { desktopRights, type Gate } from './controlState'
import { Sheet } from './ControlParts'
import { LiveRoute } from './LiveTools'

const choices = {
  save: ['信任此手机', '确认信任', '已保存手机信任，本次授权时长不变。'],
  forget: ['移除信任', '确认移除', '已移除此项目的手机信任。'],
  resume: ['恢复桌面接管', '确认恢复接管', '已恢复桌面权限，请选择要接管的任务。'],
  end: ['结束本次接管', '确认结束', '已结束接管，此手机仍受信任。'],
} as const
type Props = { gate: Gate; project: Project; other?: Project; choose: (id: string) => void }

export function trustedPhone({ status, time }: Gate) {
  return status.trust?.project === status.project && status.trust.until > time ? status.trust : null
}
export function DesktopTrust({ gate, project, other, choose }: Props) {
  const { status, busy, enabled, clear, act, read, error, notice } = gate
  const { local, desktop } = status
  const [days, duration] = useState(30)
  const [review, confirm] = useState<{ stamp: string; mode: keyof typeof choices }>()
  const trust = trustedPhone(gate)
  const peer = status.devices.find((d) => d.id === (trust?.device || status.device))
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
  if (!trust && !save)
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
  const blocked = waiting && !!(status.enabled || status.other || other)
  const [title, label, hint] = choices[mode]
  const access = trust?.rights ?? status.rights
  const stamp = JSON.stringify([
    primary,
    enabled,
    status.channel,
    status.device,
    status.until,
    trust?.id,
    trust?.until,
    access,
    days,
  ])
  const name = local ? peer?.name || peer?.os || '已授权手机' : '本设备'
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
    const fields = mode === 'save' ? { device: status.device, until: status.until, days } : { id: trust?.id }
    if (await act('trust/' + mode, { ...fields, confirm: true }, hint)) confirm(undefined)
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
          <b>{waiting ? '此手机已受信任' : save ? '信任时长' : '已信任 · ' + name}</b>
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
      {trust && rights}
      <p className="ct-note">
        {primary === 'end'
          ? '仅限本项目桌面对话。结束本次接管后可切换到其他已信任的项目。'
          : blocked
            ? '一次仅可接管一个项目。请先结束已有控制，再检查授权。'
            : save
              ? '本次授权到期或服务重启后，这台手机可手动恢复本项目的桌面接管。'
              : '每次手动恢复最多 8 小时，仅限本项目桌面对话。可在锁屏时选取任务，不会自动执行操作。'}
      </p>
      {waiting && !review && error && (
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
            confirm({ stamp, mode: 'end' })
          }}
        >
          结束本次接管
        </button>
      )}
      {blocked ? (
        other && (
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
            confirm({ stamp, mode: primary })
          }}
        >
          {waiting && <LockKeyhole size={16} />}
          {choices[primary][0]}
        </button>
      )}
      {waiting && (
        <p className="ct-note">
          请保持电脑唤醒、联网，确认星轨与 Codex 正在运行。断线重连只同步状态，不会重发指令。
        </p>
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
              {mode === 'forget' ? (
                <p>
                  结束关联的手机控制，取消手机排队项。已交给桌面的任务可能继续。查看授权保留，再次接管需电脑重新授权。
                </p>
              ) : mode === 'end' ? (
                <p>
                  结束本项目的手机控制并取消手机排队项，保留手机信任。已交给桌面的任务可能继续，已提交的操作不会撤销。需要时可再次手动恢复。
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
