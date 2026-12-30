import { projectTitle } from './ProjectTitle'
import { useState, useEffect, useLayoutEffect } from 'react'
import { deviceStamp } from './DeviceIdentity'
import { ShieldCheck, ArrowRight, Clock3 } from 'lucide-react'
import { fullDate, type Project } from './model'
import { currentOffer, type Gate, type AlongsideOffer } from './controlState'
import { ProjectMark } from './ui'
import './Alongside.css'

// Invalidate the open review even if a removed device reappears with
// its original label. Reordering the list leaves the selected peer intact.
export function useDeviceStampReview(expected: string | undefined, peer: Parameters<typeof deviceStamp>[0]) {
  const [expired, expire] = useState(false)
  const changed = expected !== undefined && expected !== deviceStamp(peer)
  useLayoutEffect(() => {
    if (expected === undefined) expire(false)
    else if (changed) expire(true)
  }, [expected, changed])
  return !changed && !expired
}

// Freeze the grant context at dialog open. No new device, project, or
// ordinary grant can be substituted when the status refreshes mid-review.
export function useAccessContext(gate: Gate, focus?: Project) {
  const { status, time } = gate
  const current = currentOffer(status, time)
  const active = deviceStamp(status.devices.find((d) => d.id === status.device))
  const [origin] = useState(() => ({
    other: status.other,
    device: status.device,
    active,
    until: status.until,
    enabled: status.enabled,
    project: status.project,
    offer: current && current.project === focus?.id ? current : undefined,
    focusName: focus?.name,
    focusTitle: projectTitle(focus),
    peer: current && status.devices.find((d) => d.id === current.device),
  }))
  const [stale, invalidate] = useState(false)
  const { offer, peer } = origin
  useEffect(() => {
    if (!offer) return
    const lose = () => invalidate(true)
    document.addEventListener('visibilitychange', lose)
    window.addEventListener('offline', lose)
    return () => {
      document.removeEventListener('visibilitychange', lose)
      window.removeEventListener('offline', lose)
    }
  }, [offer])
  const valid =
    !!current &&
    !!offer &&
    !!peer &&
    offer.ticket === current.ticket &&
    current.project === offer.project &&
    current.device === offer.device &&
    offer.until === current.until &&
    current.expires === offer.expires &&
    focus?.id === offer.project &&
    focus.name === origin.focusName &&
    projectTitle(focus) === origin.focusTitle &&
    deviceStamp(status.devices.find((d) => d.id === peer.id)) === deviceStamp(peer)
  const changed =
    origin.other !== status.other ||
    origin.enabled !== status.enabled ||
    origin.device !== status.device ||
    origin.active !== active ||
    origin.until !== status.until ||
    origin.project !== status.project ||
    (!!offer && (!valid || !!gate.offline))
  useEffect(() => {
    if (changed) invalidate(true)
  }, [changed])
  return { offer, stale: stale || changed }
}

export function Alongside({
  focus,
  offer,
  grant,
  until,
  target,
}: {
  focus: Project
  target: Project
  offer: AlongsideOffer
  grant?: () => void
  until?: number
}) {
  return (
    <section className="ag-panel" aria-label="保留原桌面授权">
      <h3>
        <ShieldCheck size={16} />
        保留原桌面授权
      </h3>
      <span className="ag-origin">
        <ProjectMark project={focus} />
        <strong>{projectTitle(focus)}</strong>
      </span>
      <span className="ag-deadline">
        <Clock3 size={14} />
        原授权至 {fullDate(offer.until)}
      </span>
      <p>同一台手机可在本项目另开临时控制，原项目的任务和桌面连接保持不变。</p>
      {until && (
        <p className="ag-until">
          {projectTitle(target)} · 临时授权至 {fullDate(until)}
        </p>
      )}
      {grant && (
        <button className="secondary" onClick={grant}>
          另开临时控制
          <ArrowRight size={14} />
        </button>
      )}
    </section>
  )
}
