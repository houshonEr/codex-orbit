import { useLayoutEffect, useState } from 'react'
import { deviceStamp } from './DeviceIdentity'
import { projectStamp } from './ProjectTitle'
import type { Project } from './model'

type Peer = NonNullable<Parameters<typeof deviceStamp>[0]>
type Access = {
  local: boolean
  devices: Peer[]
  device: string
  enabled: boolean
  other: string
  until: number
  channel?: string
}
type Choice = { id: string; stamp: string; implicit?: boolean; confirm?: 'enable' | 'disable' }

// Bind selection and confirmation to the same project and peer. A refresh
// may reorder devices, but a removed choice must not revive on a later poll.
export function usePeerReview(project: Project, status?: Access, single = false) {
  const [choice, set] = useState<Choice | 'expired'>()
  const target = choice === 'expired' ? undefined : choice
  const active = status?.enabled
  const sole = single && status?.devices.length === 1 ? status.devices[0] : undefined
  const id = active ? status.device : (target?.id ?? sole?.id)
  const find = (value?: string) => status?.devices.find((d) => d.id === value)
  const device = find(id)
  const stamp = (d?: Peer) =>
    JSON.stringify([
      projectStamp(project),
      deviceStamp(d),
      status?.device,
      active,
      status?.channel,
      status?.until,
    ])
  const changed =
    !!target &&
    (!status?.local || !!status.other || (target.implicit && !sole) || target.stamp !== stamp(device))
  useLayoutEffect(() => {
    if (changed) set('expired')
  }, [changed])
  const expired = changed || choice === 'expired'
  const peer = expired && !active ? undefined : device
  const reset = () => set(undefined)
  const pick = (id: string) => set(id ? { id, stamp: stamp(find(id)) } : undefined)
  function begin() {
    if (!id || (!active && !peer)) return
    set({ id, stamp: stamp(peer), implicit: !active && !target, confirm: active ? 'disable' : 'enable' })
  }
  const cancel = () => (target && !target.implicit && !active ? pick(target.id) : reset())
  return { peer, expired, confirm: expired ? undefined : target?.confirm, pick, begin, cancel, reset }
}
