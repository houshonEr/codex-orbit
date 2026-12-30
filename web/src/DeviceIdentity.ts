type Peer = { id: string; name: string; os: string; label?: string }

// The computer numbers a device against the complete list, before filtering
// it to approved devices. Keep the original fields for review and requests.
export const deviceTitle = (d?: Peer) => d?.label || d?.name || ''
export const deviceStamp = (d?: Peer) => (d ? JSON.stringify([d.id, d.name, d.os, d.label ?? '']) : '')
