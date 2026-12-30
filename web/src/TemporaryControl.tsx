import { projectTitle } from './ProjectTitle'
import { ArrowRight, Clock3, Layers3, ShieldCheck, ChevronDown, Timer } from 'lucide-react'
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
type Access = { project: Project; until: number; now?: number }

// Informational only. Expiry and cancellation are managed by the computer.
// Use the same clock as the caller's access checks, never a phone's wall clock.
export function ExpiryNotice({ until, now }: Pick<Access, 'until' | 'now'>) {
  if (!Number.isSafeInteger(until) || !now || !Number.isFinite(now)) return null
  const left = until - now
  if (left <= 0 || left > 600_000) return null
  const bucket = left <= 60_000 ? '1 分钟内到期' : '约 ' + Math.ceil(left / 60_000) + ' 分钟后到期'
  return (
    <details key={until} className="kp-expiry" data-urgent={left <= 120_000}>
      <summary>
        <Timer size={16} aria-hidden="true" />
        <strong>临时控制 · {bucket}</strong>
        <span>
          到期影响
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </summary>
      <p>
        此授权下排队中的星轨任务将取消，正在执行的星轨任务会请求中断。已接入的共享终端会断开。桌面原对话不会因此暂停。切换项目不延长授权。
      </p>
    </details>
  )
}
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
  now,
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
            {state === 'current' || state === 'other' ? '临时控制' : '临时控制已保留'} ·{' '}
            {projectTitle(project)}
          </b>
          <span>
            <Clock3 size={13} />
            {fullDate(until)} 到期
          </span>
        </div>
        {!compact && <p>{text}</p>}
        {summary}
        <ExpiryNotice until={until} now={now} />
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
export function TemporaryNote({ project, until, returning, now }: { returning: boolean } & Access) {
  return (
    <div className="kp-note">
      <ShieldCheck size={17} />
      <div>
        <b>
          {returning ? '沿用原临时授权' : '保留原临时授权'} · {projectTitle(project)}
        </b>
        <p>
          {fullDate(until)} 到期，权限和期限不变。
          {returning
            ? '切回本项目的桌面对话，已有任务和队列保留。'
            : '已有任务、队列和审批仍可按原权限处理。'}
        </p>
        <ExpiryNotice until={until} now={now} />
      </div>
    </div>
  )
}
