import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getPref, pref, type Board } from './model'

// Only public revisions and new archive IDs matter. Commands, re-generated
// thumbnails and edits to internal records must not become away events.
type Heads = Record<string, [time: number, revision: string]>
type Batch = { from: number; until: number; ids: Record<string, string>; images: string[] }
type Cursor = { at: number; ids: string[] }
type Checkpoint = { at: number; heads: Heads; batch: Batch; cursor?: Cursor }
const emptyBatch = (): Batch => ({ from: 0, until: 0, ids: {}, images: [] })
const load = (key: string) => {
  const item = getPref<Checkpoint | null>(key, null)
  if (!item?.heads || !item.batch?.ids || !Number.isFinite(item.at)) return
  if (!Array.isArray(item.batch.images)) item.batch.images = []
  if (!Array.isArray(item.cursor?.ids)) item.cursor = undefined
  return item
}

export function usable(board: Board) {
  return !board.warning && !['loading', 'missing', 'unavailable'].includes(board.mode)
}

function observe(
  previous: Checkpoint | undefined,
  { tasks, archive }: Board,
  at: number,
  away: boolean,
): Checkpoint {
  const heads: Heads = {}
  const batch = emptyBatch()
  let changed = false
  for (const task of tasks) {
    const { id, news } = task
    if (!news) continue
    const before = previous?.heads[id]
    heads[id] = [news.time, news.rev]
    if (!previous) continue
    const pending = previous.batch.ids[id]
    if (pending) batch.ids[id] = pending
    // An old thread can be indexed late. Likewise the adapter may reclassify
    // an idle task as "unknown" without receiving any new public message.
    if (!away || news.kind === 'unknown' || before?.[1] === news.rev) continue
    if (before ? news.time < before[0] : news.time < Math.floor(previous.at / 1000) * 1000) continue
    batch.ids[id] = news.rev
    changed = true
  }

  // Compare server capture times to each other, never to a phone's clock or
  // the image's original event date. Remember ties at the newest millisecond.
  const before = previous?.cursor
  let cursor = before
  const pending = new Set(previous?.batch.images)
  // A single image can fail to load while the other versions are available.
  // Only an empty error response should leave the previous cursor untouched.
  if (archive && (archive.items.length || !archive.warning)) {
    const ties = new Set(before?.ids)
    let newest = before?.at ?? 0
    const latest = new Set(ties)
    const images = new Set<string>()
    for (const {
      id,
      snapshot: { captured, origin },
    } of archive.items) {
      if (captured > newest) {
        newest = captured
        latest.clear()
      }
      if (captured === newest) latest.add(id)
      if (pending.has(id)) images.add(id)
      if (!away || !before || origin === 'baseline') continue
      if (captured > before.at || (captured === before.at && !ties.has(id))) {
        images.add(id)
        changed = true
      }
    }
    cursor = { at: newest, ids: [...latest] }
    batch.images = [...images]
  } else batch.images = [...pending]

  if (previous && (batch.images.length || Object.keys(batch.ids).length)) {
    batch.from = previous.batch.from || previous.at
    batch.until = changed ? at : previous.batch.until
  }
  return { at, heads, batch, cursor }
}

export function useRecap(
  key: string,
  board: Board,
  last: number,
  offline: boolean,
  auto: boolean,
  seen: Record<string, string> | null,
) {
  const [initial] = useState(() => load(key))
  const checkpoint = useRef(initial)
  const [batch, setBatch] = useState(initial?.batch ?? emptyBatch())
  const gap = useRef(true)
  const synced = useRef(0)
  const previousBoard = useRef<Board | null>(null)
  const write = useCallback(
    (value: Checkpoint) => {
      checkpoint.current = value
      setBatch(value.batch)
      pref(key, value)
    },
    [key],
  )

  useEffect(() => {
    const leave = () => {
      gap.current = true
    }
    const visibility = () => {
      if (document.hidden) leave()
    }
    const sync = (e: StorageEvent) => {
      if (e.key !== 'orbit.' + key && e.key !== null) return
      const latest = load(key)
      checkpoint.current = latest
      setBatch(latest?.batch ?? emptyBatch())
    }
    window.addEventListener('storage', sync)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('storage', sync)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', leave)
    }
  }, [key])

  useEffect(() => {
    if (!last || offline || document.hidden || !usable(board)) {
      gap.current = true
      return
    }
    if (last === synced.current) {
      if (!auto) gap.current = true
      return
    }
    synced.current = last
    const away = gap.current
    gap.current = !auto
    const old = checkpoint.current
    // Avoid serializing every task on each four-second no-change poll.
    if (old && !away && board === previousBoard.current && last - old.at < 60000) return
    previousBoard.current = board
    if (old && old.at > last) return
    write(observe(old, board, last, away))
  }, [last, board, auto, offline, write])

  const photos = useMemo(() => {
    if (!batch.images.length || !board.archive) return []
    const queued = new Set(batch.images)
    return board.archive.items
      .filter((p) => queued.delete(p.id))
      .sort((a, b) => b.snapshot.captured - a.snapshot.captured)
  }, [board.archive, batch.images])
  const photoTasks = useMemo(() => new Set(photos.map((p) => p.task)), [photos])
  const clear = useCallback(
    (ids?: string[]) => {
      const old = checkpoint.current
      if (!old?.batch.from) return
      const kept = { ...old.batch.ids }
      if (ids) for (const id of ids) delete kept[id]
      const images = new Set(old.batch.images)
      if (ids) {
        const read = new Set(ids)
        for (const photo of photos) if (read.has(photo.task)) images.delete(photo.id)
      }
      write({
        ...old,
        batch:
          ids && (images.size || Object.keys(kept).length)
            ? { ...old.batch, ids: kept, images: [...images] }
            : emptyBatch(),
      })
    },
    [write, photos],
  )
  const items = useMemo(() => {
    if (!batch.from || !seen) return []
    return board.tasks.filter(
      (t) =>
        t.news &&
        (photoTasks.has(t.id) ||
          (batch.ids[t.id] && seen[t.id] !== batch.ids[t.id] && seen[t.id] !== t.news.rev)),
    )
  }, [board.tasks, batch, seen, photoTasks])
  return { ...batch, items, photos, photoTasks, clear }
}
