import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, CheckCheck, Sparkles } from 'lucide-react'
import type { ArchiveItem, Board } from './model'
import type { Group } from './ArchiveViews'
import './ArchiveArrivals.css'

const token = (id: string) => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id)
const positive = (n: number) => Number.isSafeInteger(n) && n > 0

// This is a per-visit comparison with one authorized manifest, never a
// comparison with a device clock. No paths, names or image bytes are retained.
export function useArrivals(scope: string, board: Board, photos: Map<string, ArchiveItem>) {
  const [baseline, setBaseline] = useState<{ scope: string; seen: Set<string> }>()
  const valid = !!(
    scope &&
    board.archive &&
    !board.warning &&
    !board.archive.warning &&
    !board.profileWarning &&
    board.mode &&
    !['loading', 'unavailable', 'missing', 'empty'].includes(board.mode) &&
    board.tasks.length &&
    (photos.size ||
      (!board.archive.items.length &&
        board.archive.files === 0 &&
        board.archive.bytes === 0 &&
        board.archive.enabled))
  )
  const current = valid && baseline?.scope === scope ? baseline : undefined
  useLayoutEffect(() => {
    if (!valid) setBaseline(undefined)
    else if (!current) setBaseline({ scope, seen: new Set(photos.keys()) })
  }, [scope, valid, current, photos])

  const fresh = useMemo(() => {
    const ids = new Set<string>()
    if (!current) return ids
    const seen = new Set<string>()
    for (const p of board.archive?.items || []) {
      const shot = p?.snapshot
      if (!p?.id || current.seen.has(p.id)) continue
      // Duplicate IDs cannot identify a single snapshot. A title, digest,
      // new task or different ordering never substitutes for a new ID.
      if (seen.has(p.id)) {
        ids.delete(p.id)
        continue
      }
      seen.add(p.id)
      if (
        shot &&
        photos.get(p.id) === p &&
        token(p.id) &&
        token(shot.digest) &&
        token(shot.series) &&
        [shot.captured, shot.version, shot.width, shot.height].every(positive)
      )
        ids.add(p.id)
    }
    return ids
  }, [current, photos, board.archive?.items])

  function mark(groups: Group[]) {
    if (!current) return
    const seen = new Set(current.seen)
    for (const group of groups) for (const item of group.matches) seen.add(item.id)
    setBaseline({ scope, seen })
  }
  return { ready: !!current, fresh, mark }
}

export function newMatches(groups: Group[], fresh: Set<string>) {
  const items: Group[] = []
  let count = 0
  if (fresh.size)
    for (const group of groups) {
      const matches = group.matches.filter((p) => fresh.has(p.id))
      if (!matches.length) continue
      count += matches.length
      // Only narrow the listing. The inspector still owns the entire series.
      items.push({ ...group, matches, cover: matches[0] })
    }
  return { items, count }
}

export function ArrivalSwitch({
  active,
  count,
  total,
  enter,
  leave,
}: {
  active: boolean
  count: number
  total: number
  enter: () => void
  leave: (mark: boolean) => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const saved = useRef(0)
  const restore = useRef(false)
  useLayoutEffect(() => {
    if (active || !restore.current) return
    restore.current = false
    trigger.current?.focus({ preventScroll: true })
    window.scrollTo({ top: saved.current || 0, behavior: 'instant' })
  }, [active])
  const back = (mark: boolean) => {
    restore.current = true
    leave(mark)
  }
  const remaining = total - count
  return (
    <div className="aa-wrap" data-active={active} data-fresh={!!count}>
      <button
        type="button"
        ref={trigger}
        className="aa-toggle"
        title={active ? '恢复进入前的项目、筛选和选图' : '只看打开画廊后收到的新版本，离开画廊后重新计数'}
        onClick={() => {
          if (active) back(false)
          else {
            saved.current = window.scrollY
            enter()
          }
        }}
      >
        {active ? (
          <>
            <ArrowLeft size={15} />
            返回原筛选
          </>
        ) : (
          <>
            <Sparkles size={15} />
            本次新增<b>{count}</b>
          </>
        )}
      </button>
      {active && (
        <>
          <p role="status">
            <strong>本次新增 {count} 个版本</strong>
            {remaining > 0 ? ' · 筛选外还有 ' + remaining + ' 个' : ''}
          </p>
          {count > 0 && (
            <button
              type="button"
              className="aa-mark"
              onClick={() => back(true)}
              title="仅标记当前筛选命中的新增版本，然后返回原筛选"
            >
              <CheckCheck size={15} />
              标记 {count} 个为已查看
            </button>
          )}
          <small>仅统计打开画廊后收到的快照，离开后重置。点开图片可查看完整版本记录。</small>
        </>
      )}
    </div>
  )
}
