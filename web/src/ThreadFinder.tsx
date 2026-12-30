import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { Choice } from './ControlParts'
import { active, latestThreads, type Job, type TurnTarget } from './controlState'
import { date, fullDate, when, type Task } from './model'
import './ThreadFinder.css'

const labels = {
  running: '进行中',
  done: '已完成',
  interrupted: '已中断',
  failed: '执行失败',
  unknown: '状态未知',
}
const filters = { all: '全部', available: '可选', paused: '已中断', blocked: '不可选' }
type Filter = keyof typeof filters
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

// The server checks all turns of a thread for running work. Keep only the
// latest visible turn in the picker; never fall back to an older usable one.
export function threadList(tasks: Task[], project: string, jobs: Job[]) {
  const latest = latestThreads(tasks, project)
  const byId = new Map(tasks.filter((t) => t.project === project).map((t) => [t.id, t]))
  const running = new Set(
    Array.from(byId.values())
      .filter((t) => t.state === 'running')
      .map((t) => t.thread),
  )
  const occupied = new Set<string>(),
    queued = new Set<string>()
  for (const job of jobs) {
    const thread = job.thread || byId.get(job.task)?.thread
    if (!thread) continue
    if (active(job)) occupied.add(thread)
    if (job.state === 'queued') queued.add(thread)
  }
  const titles = new Map<string, number>()
  const order = new Map<string, number>()
  for (const t of latest) {
    const title = normalize(t.title)
    titles.set(title, (titles.get(title) ?? 0) + 1)
  }
  return latest.map((task) => {
    const key = normalize(task.title)
    const n = (order.get(key) ?? 0) + 1
    order.set(key, n)
    const total = titles.get(key)!
    const duplicate = total > 1 ? '同名 ' + n + '/' + total : ''
    const reason = task.archived
      ? '已归档'
      : occupied.has(task.thread)
        ? '控制任务占用'
        : running.has(task.thread)
          ? task.state === 'running'
            ? '进行中'
            : '另有轮次在执行'
          : ''
    const state = reason || labels[task.state]
    const summary = task.summary || task.brief?.focus || task.step || ''
    const terms = normalize(
      [task.title, '第' + task.number + '轮', summary, task.brief?.focus, task.step].join(' '),
    )
    return { task, reason, state, summary, terms, duplicate, queued: queued.has(task.thread) }
  })
}
type Entry = ReturnType<typeof threadList>[number]
function excerpt({ task, summary }: Entry, query: string) {
  if (!query) return summary
  const text =
    [summary, task.brief?.focus, task.step].find((s) => s && normalize(s).includes(query)) || summary
  const match = text.toLowerCase().indexOf(query)
  return match > 24 ? '…' + text.slice(match - 10) : text
}
export function sameTurn(t: Task, original: TurnTarget) {
  return (
    t.id === original.id &&
    t.thread === original.thread &&
    t.project === original.project &&
    t.number === original.number &&
    t.title === original.title &&
    t.started === original.started &&
    t.state === original.state
  )
}
function Facts({ entry }: { entry: Entry }) {
  const { task, duplicate, state, queued } = entry
  return (
    <span className="tf-facts">
      <strong>第 {task.number} 轮</strong>
      <span>{state}</span>
      {duplicate && <em>{duplicate}</em>}
      {queued && <span>已有排队任务</span>}
      <time title={fullDate(task.updated)}>
        {date(task.updated, new Date(task.updated).getFullYear() !== new Date().getFullYear())}{' '}
        {when(task.updated)}
      </time>
    </span>
  )
}
export function ThreadCheck({ entry }: { entry: Entry }) {
  return (
    <div className="tf-selected" aria-label="选中的原始对话">
      <span>
        <Check size={16} />
        {entry.task.title}
      </span>
      <Facts entry={entry} />
      {entry.summary && <p>{entry.summary}</p>}
    </div>
  )
}

const limit = 12
export function ThreadFinder({
  entries,
  selected,
  pick,
}: {
  entries: Entry[]
  selected?: Entry
  pick: (task?: Task) => void
}) {
  const [open, show] = useState(false)
  const [query, search] = useState('')
  const [filter, select] = useState<Filter>('all')
  const [size, more] = useState(limit)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const normalized = normalize(query)
  const round = /^第?(\d+)轮?$/.exec(normalized)
  const found = open
    ? entries.filter(({ task, terms }) =>
        round ? task.number === Number(round[1]) : terms.includes(normalized),
      )
    : []
  const matches = (k: Filter) =>
    found.filter(
      ({ reason, task }) =>
        k === 'all' || (k === 'blocked' ? !!reason : k === 'paused' ? task.state === 'interrupted' : !reason),
    )
  const visible = matches(filter)
  function display(next: boolean) {
    show(next)
    requestAnimationFrame(() => {
      const target = next ? input.current : toggle.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
  }
  function type(s: string) {
    search(s)
    more(limit)
  }
  function choose(entry?: Entry) {
    if (entry?.reason) return
    pick(entry?.task)
    if (open) display(false)
  }
  function key(e: KeyboardEvent) {
    if (!open || e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (query) {
        type('')
        input.current?.focus()
      } else display(false)
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) && !(e.key === 'Enter' && e.target === input.current))
      return
    if (e.target !== input.current && !list.current?.contains(e.target as Node)) return
    e.preventDefault()
    const options = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    )
    const current = options.indexOf(e.target as HTMLButtonElement)
    const next = e.key === 'ArrowUp' ? current - 1 : Math.min(current + 1, options.length - 1)
    if (next < 0) input.current?.focus()
    else options[next]?.focus()
  }
  return (
    <div className="tf-picker" onKeyDown={key}>
      <div className="tf-header">
        <Choice
          title="原始对话"
          selected={selected?.task.thread ?? ''}
          select={(thread) => choose(entries.find((e) => e.task.thread === thread))}
        >
          <option value="">选择原始对话</option>
          {entries.map(({ task, state, reason, duplicate }) => (
            <option key={task.thread} value={task.thread} disabled={!!reason}>
              第 {task.number} 轮 · {task.title} · {state}
              {duplicate ? ' · ' + duplicate : ''}
            </option>
          ))}
        </Choice>
        <button
          className="secondary tf-toggle"
          ref={toggle}
          type="button"
          aria-controls={open ? id : undefined}
          aria-expanded={open}
          onClick={() => display(!open)}
        >
          {open ? <ChevronDown size={16} /> : <Search size={16} />}
          {open ? '收起查找' : '查找对话'}
        </button>
      </div>
      {open && (
        <section className="tf-panel" aria-label="查找原始对话" id={id}>
          <label className="tf-search">
            <Search size={16} />
            <input
              ref={input}
              type="text"
              inputMode="search"
              autoComplete="off"
              aria-label="搜索原始对话"
              placeholder="搜索标题、轮次或摘要"
              value={query}
              onChange={(e) => type(e.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="清空对话搜索"
                onClick={() => {
                  type('')
                  input.current?.focus()
                }}
              >
                <X size={16} />
              </button>
            )}
          </label>
          <div className="tf-filters" role="group" aria-label="筛选对话状态">
            {(Object.keys(filters) as Filter[]).map((k) => (
              <button
                key={k}
                aria-pressed={k === filter}
                type="button"
                onClick={() => {
                  select(k)
                  more(limit)
                }}
              >
                {filters[k]} <small>{matches(k).length}</small>
              </button>
            ))}
          </div>
          <div className="tf-list" ref={list} key={filter + normalized}>
            {visible.slice(0, size).map((entry) => {
              const { task, reason } = entry
              const summary = excerpt(entry, normalized)
              return (
                <button
                  className="tf-item"
                  type="button"
                  key={task.id}
                  aria-pressed={selected === entry}
                  disabled={!!reason}
                  onClick={() => choose(entry)}
                >
                  <span className="tf-title">
                    <b>{task.title}</b>
                    {!reason && (selected === entry ? <Check size={16} /> : <ChevronRight size={16} />)}
                  </span>
                  <Facts entry={entry} />
                  {summary && <span className="tf-brief">{summary}</span>}
                </button>
              )
            })}
            {!visible.length && (
              <p className="tf-empty" role="status">
                {entries.length ? '未找到符合条件的对话' : '本项目暂无可查找的对话'}
              </p>
            )}
            {visible.length > size && (
              <button type="button" className="tf-more" onClick={() => more(size + limit)}>
                显示更多 · 还剩 {visible.length - size} 条
              </button>
            )}
          </div>
          <p className="ct-note">每条对话仅显示最新一轮。点选后仍需预览和确认。</p>
        </section>
      )}
    </div>
  )
}
