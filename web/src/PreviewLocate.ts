import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { previewKey, type usePreview } from './HubPreview'
import type { HubGate, Row } from './ControlHub'
import './PreviewLocate.css'

// Attach the ref only to the preview button for this exact turn and grant.
// The switcher's list unmounts while reading; both lists can reorder on poll.
export function usePreviewLocate(
  preview: ReturnType<typeof usePreview>,
  gate: Pick<HubGate, 'current' | 'epoch'>,
) {
  const [target, set] = useState<{ epoch: number; key: string; id: string }>()
  const button = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  useLayoutEffect(() => {
    if (!target) return
    const trigger = button.current
    if (
      preview.deck ||
      !trigger?.isConnected ||
      trigger.disabled ||
      !gate.current() ||
      target.epoch !== gate.epoch
    ) {
      set(undefined)
      return
    }
    if (!pending.current) return
    pending.current = false
    trigger.focus({ preventScroll: true })
    trigger.scrollIntoView({ block: 'center', inline: 'nearest' })
  })
  useEffect(() => {
    if (!target) return
    const timer = window.setTimeout(() => set(undefined), 2400)
    return () => window.clearTimeout(timer)
  }, [target])

  function locate(row: Row) {
    const deck = preview.deck
    if (
      !gate.current() ||
      !deck ||
      deck.epoch !== gate.epoch ||
      row.epoch !== gate.epoch ||
      deck.key !== previewKey(row)
    )
      return false
    pending.current = true
    set({ epoch: deck.epoch, key: deck.key, id: row.task.id })
    preview.close()
    return true
  }
  function trigger(row: Row) {
    if (target?.id !== row.task.id || target.epoch !== row.epoch || target.key !== previewKey(row)) return
    return { ref: button, 'data-located': true }
  }
  return { locate, trigger }
}
