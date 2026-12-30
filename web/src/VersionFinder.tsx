import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, GalleryVerticalEnd, Search, SearchX, X } from 'lucide-react'
import { CommandContext } from './CommandLinks'
import { useFeed } from './feed'
import { date, fullDate, when, type ArchiveItem, type Task } from './model'
import { Close, Empty, Modal } from './ui'
import './VersionFinder.css'

type Records = Map<string, Task>
type Selection = { proof: string; query: string }
export type VersionGroup = {
  key: string
  versions: ArchiveItem[]
  matches: ArchiveItem[]
  current?: ArchiveItem
}
type Select = (image: ArchiveItem) => void

function unique<T extends { id: string }>(items: T[]) {
  const found = new Map<string, T>()
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) found.delete(item.id)
    else if (item.id) {
      seen.add(item.id)
      found.set(item.id, item)
    }
  }
  return found
}

// A digest identifies content, not the originating series or turn.
const seriesKey = (p: ArchiveItem) =>
  JSON.stringify([p.project, p.snapshot.series || null, p.snapshot.series ? null : p.id])
function stamp(p: ArchiveItem, t: Task) {
  const s = p.snapshot
  return JSON.stringify([
    p.project,
    p.id,
    p.task,
    t.thread,
    t.started,
    t.number,
    p.role,
    p.name,
    p.time,
    s.series,
    s.version,
    s.captured,
    s.digest,
    s.origin,
    s.width,
    s.height,
  ])
}

function matcher(query: string, records: Records) {
  const words = query
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/第\s*(\d+)\s*轮/g, '第$1轮')
    .split(/\s+/u)
    .filter(Boolean)
  return (p: ArchiveItem) => {
    if (!words.length) return true
    const task = records.get(p.task)!
    const text = [p.name, task.title, task.summary, task.brief?.focus, task.step]
      .join(' ')
      .normalize('NFKC')
      .toLowerCase()
    return words.every((word) => {
      const version = /^v(\d+)$/.exec(word)
      const turn = /^第?(\d+)轮$/.exec(word)
      return version
        ? Number(version[1]) === p.snapshot.version
        : turn
          ? Number(turn[1]) === task.number
          : text.includes(word)
    })
  }
}

export function useVersions(tasks: Task[], images: ArchiveItem[]) {
  const board = useContext(CommandContext)?.board
  const [query, search] = useState('')
  const [picks, remember] = useState(new Map<string, Selection>())
  const [limit, more] = useState(12)
  const term = query.trim()
  const library = useMemo(() => {
    const records = unique(tasks)
    const grouped = new Map<string, ArchiveItem[]>()
    const known = new Map<string, ArchiveItem>()
    const proof = new Map<ArchiveItem, string>()
    if (!board?.warning) {
      const visible = unique(board?.archive?.items ?? images)
      const allowed = board ? unique(board.tasks) : records
      const projects = board && unique(board.projects)
      for (const p of images) {
        const task = records.get(p.task)
        if (
          !task ||
          task.project !== p.project ||
          task.archived ||
          allowed.get(p.task) !== task ||
          (projects && !projects.has(p.project)) ||
          visible.get(p.id) !== p ||
          !p.snapshot
        )
          continue
        const key = seriesKey(p)
        if (!grouped.has(key)) grouped.set(key, [])
        grouped.get(key)!.push(p)
        const signature = stamp(p, task)
        proof.set(p, signature)
        known.set(signature, p)
      }
    }
    for (const versions of grouped.values()) versions.sort((a, b) => b.snapshot.version - a.snapshot.version)
    return { grouped, known, records, proof }
  }, [board, images, tasks])

  const groups = useMemo(() => {
    const found: VersionGroup[] = []
    const test = matcher(term, library.records)
    for (const [key, versions] of library.grouped) {
      const matches = term ? versions.filter(test) : versions
      if (!matches.length) continue
      const prior = picks.get(key)
      const selected = prior && library.known.get(prior.proof)
      const lost = prior && (!selected || (term === prior.query && !matches.includes(selected)))
      const current = lost ? undefined : selected && matches.includes(selected) ? selected : matches[0]
      found.push({ key, versions, matches, current })
    }
    return found
  }, [library, picks, term])

  function select(p: ArchiveItem) {
    const proof = library.proof.get(p)
    if (proof) remember((old) => new Map(old).set(seriesKey(p), { proof, query: term }))
  }
  function change(value: string) {
    search(value)
    more(12)
  }
  return { board, ...library, groups, limit, more, query, change, select, term }
}

function SearchField({
  value,
  change,
  label,
}: {
  value: string
  change: (s: string) => void
  label: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const clear = () => {
    change('')
    input.current?.focus()
  }
  return (
    <div className="vf-search">
      <Search size={16} aria-hidden="true" />
      <input
        type="search"
        ref={input}
        value={value}
        maxLength={160}
        autoComplete="off"
        placeholder="文件名、任务、V3 或第 2 轮"
        aria-label={label}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            e.stopPropagation()
            clear()
          }
          if (['ArrowDown', 'Enter'].includes(e.key)) {
            const scope = e.currentTarget.closest('.vf-dialog,.desk-gallery')
            const first = scope?.querySelector<HTMLButtonElement>('.vf-row,.desk-picture,.vf-recover button')
            if (first) {
              e.preventDefault()
              first.focus()
            }
          }
        }}
      />
      {value && (
        <button type="button" aria-label={'清空' + label} onClick={clear}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}

export function VersionBar({ finder }: { finder: ReturnType<typeof useVersions> }) {
  const { groups, known, query, change, term } = finder
  const count = groups.reduce((n, g) => n + g.matches.length, 0)
  if (known.size < 2 && !query) return null
  return (
    <div className="vf-bar">
      <SearchField label="查找项目版本" value={query} change={change} />
      <span role="status">
        {term ? '匹配 ' : ''}
        {groups.length} 组 · {count} 个版本
      </span>
    </div>
  )
}

export function VersionEmpty({ reset }: { reset: () => void }) {
  return (
    <Empty
      icon={SearchX}
      title="没有匹配的版本"
      text="试试文件名、任务标题、V3 或第 2 轮。空格分开的条件需要在同一版中匹配。"
    >
      <button type="button" className="secondary" onClick={reset}>
        显示全部版本
      </button>
    </Empty>
  )
}

type ChoiceProps = { group: VersionGroup; records: Records; select: Select; filtered: boolean }

export function VersionPicker({ group, records, select, filtered }: ChoiceProps) {
  const { imageUrl } = useFeed()
  const { matches, current, versions } = group
  const position = current ? matches.indexOf(current) : -1
  const [showing, show] = useState(false)
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = rail.current
    const button = list?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
    if (!list || !button) return
    const bounds = list.getBoundingClientRect()
    const rect = button.getBoundingClientRect()
    if (rect.left < bounds.left + 2 || rect.right > bounds.right - 2)
      list.scrollLeft += rect.left - bounds.left - (bounds.width - rect.width) / 2
  }, [current?.id, position, matches.length])
  if (!current) return null
  const picker = matches.length > 3
  return (
    <>
      {(filtered || picker) && (
        <div className="vf-summary">
          <span>
            {filtered
              ? '命中 V' + current.snapshot.version + ' · ' + matches.length + '/' + versions.length + ' 版'
              : '共 ' + versions.length + ' 版'}
          </span>
          {picker && (
            <button type="button" className="vf-open" aria-haspopup="dialog" onClick={() => show(true)}>
              <GalleryVerticalEnd size={15} />
              选择版本
              <ChevronDown size={13} />
            </button>
          )}
        </div>
      )}
      {matches.length > 1 && (
        <div ref={rail} className="desk-versions" role="group" aria-label="版本演进">
          {matches.map((p, i) => (
            <button
              key={p.id}
              type="button"
              tabIndex={p === current ? 0 : -1}
              aria-pressed={p === current}
              title={fullDate(p.snapshot.captured)}
              onClick={() => select(p)}
              onKeyDown={(e) => {
                const next =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? matches.length - 1
                      : e.key === 'ArrowLeft'
                        ? i - 1
                        : e.key === 'ArrowRight'
                          ? i + 1
                          : -1
                if (!matches[next]) return
                e.preventDefault()
                rail.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
                select(matches[next])
              }}
            >
              <img alt="" src={imageUrl(p.id, 'tile')} loading="lazy" decoding="async" />V{p.snapshot.version}
            </button>
          ))}
        </div>
      )}
      {showing && picker && (
        <VersionList
          group={group}
          records={records}
          filtered={filtered}
          select={(p) => {
            select(p)
            show(false)
          }}
          close={() => show(false)}
        />
      )}
    </>
  )
}

function VersionList({ group, records, select, filtered, close }: ChoiceProps & { close: () => void }) {
  const { imageUrl } = useFeed()
  const [query, search] = useState('')
  const [limit, more] = useState(24)
  const [oldest, reverse] = useState(false)
  const matches = useMemo(() => {
    const list = group.matches.filter(matcher(query, records))
    return oldest ? list.reverse() : list
  }, [query, group.matches, records, oldest])
  const change = (q: string) => {
    search(q)
    more(24)
  }
  return (
    <Modal label="选择版本" close={close} className="popup vf-dialog">
      <div className="popup-inside">
        <header>
          <h2>
            <GalleryVerticalEnd size={19} />
            选择版本
          </h2>
          <Close action={close} />
        </header>
        <div className="vf-tools">
          <SearchField value={query} change={change} label="查找本组版本" />
          <div>
            <span role="status">
              {filtered ? '当前筛选内' : '本组'} · {matches.length} 版
            </span>
            <button
              onClick={() => {
                reverse(!oldest)
                more(24)
              }}
              aria-pressed={oldest}
            >
              最早优先
            </button>
          </div>
        </div>
        <div key={query + ':' + oldest} className="vf-list">
          {matches.slice(0, limit).map((p) => {
            const task = records.get(p.task)!
            const s = p.snapshot
            return (
              <button
                className="vf-row"
                key={p.id}
                type="button"
                aria-pressed={p === group.current}
                onClick={() => select(p)}
                onKeyDown={(e) => {
                  if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
                  e.preventDefault()
                  const row = e.currentTarget
                  const next =
                    e.key === 'ArrowDown'
                      ? row.nextElementSibling
                      : row.previousElementSibling || row.closest('.vf-dialog')?.querySelector('input')
                  if (next instanceof HTMLElement) next.focus()
                }}
              >
                <img loading="lazy" src={imageUrl(p.id, 'tile')} alt="" />
                <span>
                  <span className="vf-meta">
                    <strong>V{s.version}</strong>
                    <time title={fullDate(s.captured)}>
                      {date(s.captured)} {when(s.captured)}
                    </time>
                    {p === group.current && <Check size={16} />}
                  </span>
                  <b title={p.name}>{p.name}</b>
                  <small title={task.title}>
                    {s.origin === 'watch' ? '关联 · ' : ''}第 {task.number} 轮 · {task.title}
                  </small>
                </span>
              </button>
            )
          })}
          {matches.length > limit && (
            <button className="load-more" onClick={() => more(limit + 24)}>
              更多版本 · {limit}/{matches.length}
            </button>
          )}
          {!matches.length && <VersionEmpty reset={() => change('')} />}
        </div>
      </div>
    </Modal>
  )
}
