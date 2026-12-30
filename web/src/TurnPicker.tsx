import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Images, MessagesSquare, Search, X } from 'lucide-react'
import { fullDate, pad, states, when, type Task } from './model'
import { Close, Modal } from './ui'
import './TurnPicker.css'

export type Side = 'A' | 'B'
export function stamp(t: Task) {
  const d = new Date(t.updated)
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${when(t.updated)} · 第 ${t.number} 轮`
}

const pageSize = 16
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

// No per-turn API calls or searches in private task bodies. The board's project
// overview already contains the title, public summary and visible progress.
function entries(tasks: Task[], other: Task) {
  const titles = new Map<string, number>()
  const order = new Map<string, number>()
  for (const task of tasks) {
    const name = normalize(task.title)
    titles.set(name, (titles.get(name) ?? 0) + 1)
  }
  return tasks.map((task) => {
    const name = normalize(task.title)
    const position = (order.get(name) ?? 0) + 1
    order.set(name, position)
    const total = titles.get(name)!
    const same = !!other.thread && task.thread === other.thread
    const snippets = [task.summary, task.brief?.focus, task.step, task.brief?.stage].filter(
      (s): s is string => !!s,
    )
    const date = stamp(task)
    const terms = [name, states[task.state], date, date.slice(0, 10).replaceAll('/', '-'), ...snippets].map(
      normalize,
    )
    return { task, same, snippets, date, terms, duplicate: total > 1 ? '同名 ' + position + '/' + total : '' }
  })
}

function context(text: string, q: string) {
  const start = text.toLowerCase().indexOf(q)
  return start > 24 ? '…' + text.slice(start - 12) : text
}

interface Props {
  tasks: Task[]
  side: Side
  current: Task
  other: Task
  close: () => void
  choose: (task: Task) => void
}
export function TurnPicker({ tasks, side, current, other, close, choose }: Props) {
  const [query, type] = useState('')
  const [same, limit] = useState(false)
  const [images, visual] = useState(false)
  const [size, more] = useState(pageSize)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const opposite = side === 'A' ? 'B' : 'A'
  const rows = useMemo(
    () =>
      entries(
        tasks.filter((t) => t.project === other.project),
        other,
      ),
    [tasks, other],
  )
  const q = normalize(query)
  const round = /^(?:第|#)?(\d+)轮?$/.exec(q)
  const matches = rows.filter(
    (r) =>
      (!same || r.same) &&
      (!images || r.task.imageCount > 0) &&
      (round ? r.task.number === Number(round[1]) : !q || r.terms.some((s) => s.includes(q))),
  )
  useEffect(() => {
    if (!matchMedia('(pointer: coarse)').matches) input.current?.focus({ preventScroll: true })
  }, [])
  function keyboard(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const field = e.target === input.current
    if (!field && !list.current?.contains(e.target as Node)) return
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && !(field && e.key === 'Enter')) return
    e.preventDefault()
    const buttons = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    )
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    const next = e.key === 'ArrowUp' ? at - 1 : Math.min(at + 1, buttons.length - 1)
    if (next < 0) input.current?.focus()
    else buttons[next].focus()
  }
  function edit(value: string) {
    type(value)
    more(pageSize)
  }
  return (
    <Modal className="tp-dialog" label={'查找轮次 ' + side} close={close}>
      <section className="tp-pane" data-side={side} onKeyDown={keyboard}>
        <header>
          <h2>
            查找 <b>{side}</b> 侧轮次
          </h2>
          <Close label="关闭轮次查找" action={close} />
        </header>
        <div className="tp-anchor">
          <span>
            <b>{opposite}</b> 保持不变 <time>{stamp(other)}</time>
          </span>
          <strong title={other.title}>{other.title}</strong>
        </div>
        <div className="tp-query">
          <Search size={17} />
          <input
            ref={input}
            type="text"
            role="searchbox"
            inputMode="search"
            autoComplete="off"
            placeholder="搜索标题、摘要、日期或轮次"
            aria-label="搜索项目轮次"
            value={query}
            onChange={(e) => edit(e.target.value)}
          />
          {query && (
            <button
              aria-label="清空轮次搜索"
              onClick={() => {
                edit('')
                input.current?.focus()
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="tp-filters">
          <button
            aria-pressed={same}
            disabled={!other.thread}
            onClick={() => {
              limit(!same)
              more(pageSize)
            }}
          >
            <MessagesSquare size={15} />与 {opposite} 同一对话
          </button>
          <button
            aria-pressed={images}
            onClick={() => {
              visual(!images)
              more(pageSize)
            }}
          >
            <Images size={15} />
            有图片
          </button>
          <span role="status">{matches.length} 条</span>
        </div>
        <div className="tp-list" ref={list} key={q + '/' + same + '/' + images}>
          {matches.slice(0, size).map(({ task, same, date, duplicate, snippets }) => {
            const selected = current.id === task.id
            const fixed = other.id === task.id
            const snippet = snippets.find((s) => q && normalize(s).includes(q)) || snippets[0]
            return (
              <button
                key={task.id}
                className="tp-row"
                disabled={selected || fixed}
                data-current={selected}
                data-fixed={fixed}
                onClick={() => choose(task)}
              >
                <span className="tp-label">
                  <strong title={task.title}>{context(task.title, q)}</strong>
                  {fixed || selected ? <em>{fixed ? opposite : side} 已选</em> : <ChevronRight size={16} />}
                </span>
                <span className="tp-facts">
                  <time title={fullDate(task.updated)}>{date}</time>
                  <span>{states[task.state]}</span>
                  {same && !fixed && <b>同一对话</b>}
                  {duplicate && <span>{duplicate}</span>}
                  {task.imageCount > 0 && (
                    <span>
                      <Images size={12} />
                      {task.imageCount} 张
                    </span>
                  )}
                </span>
                {snippet && (
                  <span className="tp-snippet" title={snippet}>
                    {context(snippet, q)}
                  </span>
                )}
              </button>
            )
          })}
          {matches.length > size && (
            <button className="tp-more" onClick={() => more(size + pageSize)}>
              显示更多 · 剩余 {matches.length - size} 条
            </button>
          )}
          {!matches.length && (
            <div className="tp-empty">
              <p>未找到符合条件的轮次</p>
              <button
                className="text-link"
                onClick={() => {
                  edit('')
                  visual(false)
                  limit(false)
                  input.current?.focus()
                }}
              >
                清除查找条件
              </button>
            </div>
          )}
        </div>
        <footer>仅查找当前项目。输入轮次数字可精确匹配。</footer>
      </section>
    </Modal>
  )
}
