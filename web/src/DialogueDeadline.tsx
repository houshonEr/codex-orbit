import { useEffect, useMemo, useState } from 'react'
import { Clock3 } from 'lucide-react'
import './DialogueDeadline.css'

export type Attention = { id: string; project: string; task: string; created: number; until: number }
export type Dialogue = Attention & { serverTime: number }
export type DialogueItem = Dialogue & {
  kind: 'input'
  action: 'answer'
  source: 'dialogue'
  deadline: number
}
export function useDialogue(value?: Dialogue | null) {
  const item = useMemo<DialogueItem | undefined>(
    () =>
      value && value.until > value.serverTime
        ? {
            ...value,
            kind: 'input',
            action: 'answer',
            source: 'dialogue',
            deadline: Date.now() + value.until - value.serverTime,
          }
        : undefined,
    [value],
  )
  const [, update] = useState(0)
  useEffect(() => {
    if (!item) return
    const refresh = () => update((n) => n + 1)
    const timer = window.setTimeout(refresh, Math.max(0, item.deadline - Date.now()) + 5)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [item])
  return item && item.deadline > Date.now() ? item : undefined
}
export function Deadline({ deadline }: { deadline: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(timer)
  }, [deadline])
  const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  return (
    <time role="timer" className="dl-countdown" data-urgent={left <= 60}>
      <Clock3 size={14} />
      {left ? '剩余 ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : '已到时限'}
    </time>
  )
}
