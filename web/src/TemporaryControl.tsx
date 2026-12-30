import { ArrowRight, Clock3, Layers3, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Hub } from './ControlHub'
import { fullDate, type Project } from './model'
import './TemporaryControl.css'

// Older servers do not retain a second grant. Never infer retention solely
// from a project's original mode, or from the presence of a trust rule.
export function temporaryMember(hub: Hub) {
  if (!hub.temporaryProject) return
  return hub.projects.find(
    (m) =>
      m.project === hub.temporaryProject &&
      m.mode === 'temporary' &&
      m.until > (hub.serverTime ?? 0) &&
      (!hub.temporaryUntil || m.until === hub.temporaryUntil),
  )
}
type Access = { project: Project; until: number }
type Banner = Access & {
  state: 'current' | 'retained' | 'parked' | 'other'
  busy: boolean
  canReturn?: boolean
  compact?: boolean
  summary?: ReactNode
  locate?: () => void
  review?: () => void
}
export function TemporaryBanner({
  project,
  until,
  state,
  busy,
  canReturn,
  locate,
  review,
  summary,
  compact,
}: Banner) {
  const text =
    state === 'current'
      ? '这台手机可从任务台选择其他已信任项目。切换后保留本项目原有权限，不延长授权。'
      : state === 'parked'
        ? canReturn
          ? '原任务、队列和审批仍可按原权限处理。切回桌面对话时，请到任务台选取可用轮次并确认。'
          : '原任务、队列和审批仍可按原权限处理。切回桌面需在电脑核对执行、手机选任务和锁屏接管权限。'
        : state === 'other'
          ? '请在同一台已授权手机的任务台选择可接管轮次。原临时授权仍按原期限生效。'
          : '可继续处理原任务、队列和审批。查看临时控制不会切换桌面对话。'
  return (
    <section className="kp-banner" data-state={state} data-compact={!!compact} aria-label="临时控制">
      <i>
        <Layers3 size={19} />
      </i>
      <div className="kp-copy">
        <div className="kp-head">
          <b>
            {state === 'current' || state === 'other' ? '临时控制' : '临时控制已保留'} · {project.name}
          </b>
          <span>
            <Clock3 size={13} />
            {fullDate(until)} 到期
          </span>
        </div>
        {!compact && <p>{text}</p>}
        {summary}
      </div>
      {(review || locate) && (
        <div className="kp-actions">
          {review && (
            <button
              className="secondary"
              disabled={busy}
              onClick={review}
              title={compact ? '只查看临时控制，不切换桌面对话' : undefined}
            >
              查看临时控制
              <ArrowRight size={14} />
            </button>
          )}
          {locate && (
            <button className="secondary" disabled={busy} onClick={locate}>
              去任务台选任务
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
export function TemporaryNote({ project, until, returning }: { returning: boolean } & Access) {
  return (
    <div className="kp-note">
      <ShieldCheck size={17} />
      <div>
        <b>
          {returning ? '沿用原临时授权' : '保留原临时授权'} · {project.name}
        </b>
        <p>
          {fullDate(until)} 到期，权限和期限不变。
          {returning
            ? '切回本项目的桌面对话，已有任务和队列保留。'
            : '已有任务、队列和审批仍可按原权限处理。'}
        </p>
      </div>
    </div>
  )
}
