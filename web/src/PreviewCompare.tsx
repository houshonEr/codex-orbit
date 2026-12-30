import { useLayoutEffect, useRef, useState } from 'react'
import { Columns2, GripVertical, MoveHorizontal } from 'lucide-react'
import type { ArchiveItem, Board, Photo, Task } from './model'
import { useFeed } from './feed'
import './PreviewCompare.css'

type Version = { item: ArchiveItem; task: Task }
type Pair = { key: string; before: Version; after: Version }

// A cover may still refer to a live file. Compare only entries from this
// authorized archive. Series, not filenames or the order of rows, identify an output.
export function previousVersion(board: Board, task: Task, photo?: Photo): Pair | undefined {
  const archive = board.archive
  const shot = photo?.snapshot
  if (
    !archive ||
    archive.warning ||
    !shot?.series ||
    !shot.digest ||
    photo?.role !== 'result' ||
    !Number.isSafeInteger(shot.version) ||
    shot.version < 2
  )
    return
  const entries = archive.items.filter(
    (p) =>
      p.project === task.project &&
      p.snapshot.series === shot.series &&
      p.role === 'result' &&
      Number.isSafeInteger(p.snapshot.version) &&
      p.snapshot.version > 0,
  )
  const current = entries.find(
    (p) =>
      p.id === photo.id &&
      p.task === task.id &&
      p.snapshot.version === shot.version &&
      p.snapshot.digest === shot.digest,
  )
  if (!current || current.name !== photo.name) return
  let prior: ArchiveItem | undefined
  for (const item of entries)
    if (item.snapshot.version < shot.version && (!prior || item.snapshot.version > prior.snapshot.version))
      prior = item
  if (
    !prior ||
    prior.id === current.id ||
    !prior.snapshot.digest ||
    entries.some(
      (p) =>
        (p !== prior && p.snapshot.version === prior.snapshot.version) ||
        (p !== current && p.snapshot.version === current.snapshot.version),
    )
  )
    return
  const old = board.tasks.find((t) => t.id === prior.task && t.project === task.project && !t.archived)
  if (!old) return
  const before = { item: prior, task: old }
  const after = { item: current, task }
  // Refresh metadata in place only while the two exact snapshots and turns
  // remain visible. Never replace a missing selection with a different pair.
  const key = JSON.stringify(
    [before, after].map(({ item, task }) => [
      task.project,
      task.thread,
      task.id,
      task.number,
      task.started,
      task.state,
      item.id,
      item.snapshot.series,
      item.snapshot.version,
      item.snapshot.digest,
    ]),
  )
  return { before, after, key }
}

export function CompareLink({ pair, open }: { pair: Pair; open: () => void }) {
  return (
    <button className="pv-compare-link" onClick={open}>
      <Columns2 size={15} />
      对照上一版
      <span>
        V{pair.before.item.snapshot.version} → V{pair.after.item.snapshot.version}
      </span>
    </button>
  )
}

export function PreviewCompare({ pair, unavailable }: { pair: Pair; unavailable: () => void }) {
  const { imageUrl } = useFeed()
  const { before, after } = pair
  const [split, slide] = useState(50)
  const [loaded, mark] = useState(0)
  const slider = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const body = slider.current?.closest('.popup-body')
    if (body) body.scrollTop = 0
    slider.current?.focus({ preventScroll: true })
  }, [])
  const image = ({ item, task }: Version, bit: number) => (
    <img
      src={imageUrl(item.id, 'large')}
      draggable={false}
      alt={item.name + ' · V' + item.snapshot.version + ' · 第 ' + task.number + ' 轮'}
      onLoad={() => mark((mask) => mask | bit)}
      onError={unavailable}
    />
  )
  const label = ({ item, task }: Version, left: boolean) => (
    <button type="button" onClick={() => slide(left ? 100 : 0)} aria-pressed={split === (left ? 100 : 0)}>
      <b>
        {left ? '上一版' : '当前版'} · V{item.snapshot.version}
      </b>
      <span>第 {task.number} 轮</span>
    </button>
  )
  return (
    <section className="pv-compare" aria-label="成果图版本对照">
      <strong>{after.item.name}</strong>
      <div className="pv-pair">
        {label(before, true)}
        <button className="pv-reset" aria-label="分界居中" onClick={() => slide(50)}>
          <MoveHorizontal size={15} />
          居中
        </button>
        {label(after, false)}
      </div>
      <div className="pv-stage" aria-busy={loaded !== 3}>
        {image(after, 1)}
        <div className="pv-before" style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}>
          {image(before, 2)}
        </div>
        {loaded !== 3 && <span role="status">正在读取两版快照…</span>}
        <div className="pv-divider" style={{ left: split + '%' }} aria-hidden="true">
          <GripVertical size={18} />
        </div>
        <input
          ref={slider}
          type="range"
          aria-label="拖动分界"
          aria-valuetext={'上一版 ' + split + '%，当前版 ' + (100 - split) + '%'}
          min="0"
          max="100"
          value={split}
          onChange={(e) => slide(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="pv-hint">左右拖动分界，或点版本查看整张图</div>
    </section>
  )
}
