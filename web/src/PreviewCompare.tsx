import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Columns2, GripVertical, MoveHorizontal } from 'lucide-react'
import { fullDate, type ArchiveItem, type Board, type Photo, type Task } from './model'
import { useFeed } from './feed'
import './PreviewCompare.css'

type Version = { item: ArchiveItem; task: Task }
type Pair = { key: string; before: Version; after: Version; previous: boolean; same: string }

function identity({ item, task }: Version) {
  const { series, version, captured, digest } = item.snapshot
  return [
    task.project,
    task.thread,
    task.id,
    task.number,
    task.started,
    task.state,
    item.id,
    item.name,
    series,
    version,
    captured,
    digest,
  ]
}

// A cover may still refer to a live file. Compare only entries from this
// authorized archive. Series, not filenames or the order of rows, identify an output.
export function comparisonPairs(board: Board, task: Task, photo?: Photo): Pair[] {
  const archive = board.archive
  const shot = photo?.snapshot
  if (
    !archive ||
    board.warning ||
    task.archived ||
    archive.warning ||
    !shot?.series ||
    !shot.digest ||
    photo?.role !== 'result' ||
    !Number.isSafeInteger(shot.version) ||
    shot.version < 2
  )
    return []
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
  if (!current || current.name !== photo.name || current.snapshot.captured !== shot.captured) return []
  // Reject ambiguous references rather than picking a row by array position.
  const ids = new Set<string>()
  const repeated = new Set<string>()
  for (const item of archive.items) {
    if (ids.has(item.id)) repeated.add(item.id)
    ids.add(item.id)
  }
  const versions = new Map<number, number>()
  for (const { snapshot } of entries)
    versions.set(snapshot.version, (versions.get(snapshot.version) ?? 0) + 1)
  const tasks = new Map<string, Task | null>()
  for (const t of board.tasks) tasks.set(t.id, tasks.has(t.id) ? null : t)
  function resolve(item: ArchiveItem) {
    const t = tasks.get(item.task)
    const { version, captured, digest } = item.snapshot
    if (
      !item.id ||
      repeated.has(item.id) ||
      versions.get(version) !== 1 ||
      !digest ||
      !Number.isSafeInteger(captured) ||
      captured <= 0 ||
      !Number.isFinite(new Date(captured).getTime()) ||
      !t?.thread ||
      !t.number ||
      !t.started ||
      t.project !== task.project ||
      t.archived
    )
      return
    return { item, task: t }
  }
  if (!resolve(current)) return []
  const after = { item: current, task }
  const earlier = entries
    .filter((p) => p.snapshot.version < shot.version)
    .sort((a, b) => b.snapshot.version - a.snapshot.version)
  const pairs: Pair[] = []
  const copies = new Map([[shot.digest, '当前版']])
  for (const prior of earlier) {
    const before = resolve(prior)
    if (!before) continue
    const { version, digest } = prior.snapshot
    const same = copies.get(digest)
    if (!same) copies.set(digest, 'V' + version)
    pairs.push({
      before,
      after,
      previous: prior === earlier[0],
      same: same ? '与' + same + '相同' : '',
      key: JSON.stringify([identity(before), identity(after)]),
    })
  }
  return pairs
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

function Baselines({
  pairs,
  selected,
  pick,
}: {
  pairs: Pair[]
  selected: Pair
  pick: (key: string) => void
}) {
  const list = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const active = list.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    active?.focus({ preventScroll: true })
    active?.scrollIntoView({ block: 'nearest' })
  }, [])
  function move(e: KeyboardEvent<HTMLElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
    const i = buttons.indexOf(e.target as HTMLButtonElement)
    if (i < 0) return
    const next = (
      { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 } as Record<string, number>
    )[e.key]
    if (next === undefined) return
    e.preventDefault()
    buttons[next]?.focus()
  }
  return (
    <section className="pv-baselines" ref={list} aria-label="选择基准快照" onKeyDown={move}>
      <div className="pv-b-head">
        <b>基准快照 · {pairs.length}</b>
        <span>按版本倒序</span>
      </div>
      {pairs.map(({ before: { item, task }, key, same }) => (
        <button key={key} aria-pressed={selected.key === key} onClick={() => pick(key)}>
          <strong>V{item.snapshot.version}</strong>
          <span className="pv-b-meta">
            <b>
              第 {task.number} 轮 {same && <em>{same}</em>}
            </b>
            <small>
              {item.snapshot.width} × {item.snapshot.height}
            </small>
            <time dateTime={new Date(item.snapshot.captured).toISOString()}>
              归档于 {fullDate(item.snapshot.captured)}
            </time>
          </span>
          {selected.key === key && <Check size={17} aria-hidden="true" />}
        </button>
      ))}
    </section>
  )
}

export function PreviewCompare({
  pair,
  pairs,
  choose,
  unavailable,
}: {
  pair: Pair
  pairs: Pair[]
  choose: (key: string) => void
  unavailable: () => void
}) {
  const { imageUrl } = useFeed()
  const { before, after } = pair
  const [split, slide] = useState(50)
  const [loaded, mark] = useState(0)
  const [choosing, show] = useState(false)
  const selecting = choosing && pairs.length > 1
  const leftLabel = pair.previous ? '上一版' : '基准版'
  const slider = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (selecting) return
    const body = slider.current?.closest('.popup-body')
    if (body) body.scrollTop = 0
    slider.current?.focus({ preventScroll: true })
  }, [selecting])
  useLayoutEffect(() => {
    if (!selecting) show(false)
  }, [selecting])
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
    <button
      type="button"
      onClick={() => {
        show(false)
        slide(left ? 100 : 0)
      }}
      aria-pressed={split === (left ? 100 : 0)}
    >
      <b>
        {left ? leftLabel : '当前版'} · V{item.snapshot.version}
      </b>
      <span>第 {task.number} 轮</span>
    </button>
  )
  return (
    <section
      className="pv-compare"
      aria-label="成果图版本对照"
      onKeyDown={(e) => {
        if (selecting && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          show(false)
        }
      }}
    >
      <div className="pv-b-title">
        <strong>{after.item.name}</strong>
        {pairs.length > 1 && (
          <button aria-expanded={selecting} onClick={() => show(!selecting)}>
            {selecting ? '收起列表' : '更换基准'}
            <ChevronDown size={15} />
          </button>
        )}
      </div>
      <div className="pv-pair">
        {label(before, true)}
        <button
          className="pv-reset"
          aria-label="分界居中"
          onClick={() => {
            show(false)
            slide(50)
          }}
        >
          <MoveHorizontal size={15} />
          居中
        </button>
        {label(after, false)}
      </div>
      {selecting && (
        <Baselines
          pairs={pairs}
          selected={pair}
          pick={(key) => {
            if (key !== pair.key) choose(key)
            show(false)
          }}
        />
      )}
      <div hidden={selecting} className="pv-stage" aria-busy={loaded !== 3}>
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
          aria-valuetext={leftLabel + ' ' + split + '%，当前版 ' + (100 - split) + '%'}
          min="0"
          max="100"
          value={split}
          onChange={(e) => slide(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="pv-hint">
        {selecting
          ? '只列出同一成果图的更早快照'
          : before.item.snapshot.digest === after.item.snapshot.digest
            ? '两版图片内容相同'
            : '左右拖动分界，或点版本查看整张图'}
      </div>
    </section>
  )
}
