import { Check, Clock3, Minus, Plus, ShieldCheck, X } from 'lucide-react'
import type { Hub } from './ControlHub'
import { desktopRights, type Right } from './controlState'
import { fullDate } from './model'
import './SwitchRights.css'

type Member = Hub['projects'][number]
const abilities: Right[] = ['execute', 'interrupt', 'approve']
const sorted = (rights?: Right[]) => (Array.isArray(rights) ? [...rights].sort() : null)

// The hub's rights and until are already resolved: a temporary lease wins
// over any stored rule. Keep the rule separate when checking for changes.
export function accessStamp(m?: Member) {
  return (
    m &&
    JSON.stringify([m.project, m.mode, m.until, sorted(m.rights), m.trustedUntil, sorted(m.trustedRights)])
  )
}

function known(member: Member) {
  return (
    Number.isSafeInteger(member.until) &&
    member.until > 0 &&
    Number.isFinite(new Date(member.until).getTime()) &&
    Array.isArray(member.rights) &&
    member.rights.length > 0 &&
    member.rights.every((r) => abilities.includes(r)) &&
    new Set(member.rights).size === member.rights.length
  )
}
export function sameSwitchAccess(hub: Hub, member: Member, selected: Member) {
  const source = hub.projects.find((m) => m.project === hub.activeProject)
  return (
    !hub.local &&
    known(member) &&
    member.rights.includes('execute') &&
    ['trusted', 'temporary', 'active'].includes(member.mode) &&
    (!hub.activeProject || (source && known(source) && ['active', 'temporary'].includes(source.mode))) &&
    (member.mode !== 'active' || member.project === hub.activeProject) &&
    (member.mode !== 'temporary' ||
      !hub.temporaryProject ||
      (hub.temporaryProject === member.project &&
        (!hub.temporaryUntil || hub.temporaryUntil === member.until))) &&
    accessStamp(member) === accessStamp(selected)
  )
}

export function SwitchRights({ hub, member }: { hub: Hub; member: Member }) {
  const source = hub.projects.find((m) => m.project === hub.activeProject)
  const temporary = member.mode === 'temporary'
  const start = member.mode === 'trusted'
  const dual = temporary && !!member.trustedUntil && member.trustedUntil > (hub.serverTime ?? 0)
  return (
    <section className="xr-card" aria-label="本次可用权限">
      <div className="xr-head">
        <strong>
          <ShieldCheck size={16} aria-hidden />
          本次可用权限
        </strong>
        <span>{temporary ? '临时控制' : start ? '长期信任' : '长期信任 · 沿用接管'}</span>
      </div>
      <dl>
        {abilities.map((right) => {
          const allowed = member.rights.includes(right)
          const change = source && source.rights.includes(right) !== allowed
          const Icon = change ? (allowed ? Plus : Minus) : allowed ? Check : X
          return (
            <div
              key={right}
              data-right={right}
              data-state={change ? (allowed ? 'more' : 'less') : allowed ? 'on' : 'off'}
            >
              <dt>{desktopRights[right]}</dt>
              <dd>
                <Icon size={14} aria-hidden />
                {change ? (allowed ? '新增可用' : '不再可用') : allowed ? '可用' : '未授权'}
              </dd>
            </div>
          )
        })}
      </dl>
      <div className="xr-limit">
        <Clock3 size={14} aria-hidden />
        <span>
          {start ? '信任至' : '本次至'}{' '}
          <time dateTime={new Date(member.until).toISOString()}>{fullDate(member.until)}</time>
        </span>
      </div>
      {start && <small>确认后接管最长 8 小时，不超过信任期限。</small>}
      {dual && <small>此项目也已设置信任，仅沿用临时控制权限。</small>}
    </section>
  )
}
