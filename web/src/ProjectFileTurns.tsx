import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, MessagesSquare } from 'lucide-react'
import { date, fullDate, when, type Task, type TaskActions, type Change } from './model'
import './ProjectFileTurns.css'

export type FileItem = {
  name: string
  folder: string
  add: number
  del: number
  edits: number
  latest: number
  history: { task: Task; change: Change }[]
}

function stamp(time: number) {
  return time ? date(time, true) + ' ' + when(time) : '时间未知'
}

export function FilePicker({
  turns,
  value,
  change,
}: {
  turns: { task: Task; latest: number }[]
  value: string
  change: (id: string) => void
}) {
  const labels = new Map<string, number>()
  const options = turns.map(({ task, latest }) => {
    const text = '第 ' + task.number + ' 轮 · ' + task.title + ' · ' + stamp(latest)
    const n = (labels.get(text) ?? 0) + 1
    labels.set(text, n)
    return { id: task.id, text: n > 1 ? text + ' · 记录 ' + n : text }
  })
  const label = options.find((o) => o.id === value)?.text
  return (
    <>
      <label className="select-input ft-choice">
        <MessagesSquare size={15} />
        <span>{label || '全部轮次'}</span>
        <ChevronDown size={14} />
        <select aria-label="选择任务轮次" value={value} onChange={(e) => change(e.target.value)}>
          <option value="">全部轮次</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.text}
            </option>
          ))}
        </select>
      </label>
      {label && <p className="ft-selected">{label}</p>}
    </>
  )
}

function Diff({ add, del }: { add: number; del: number }) {
  return (
    <span className="diff">
      <b>+{add}</b>
      <em>−{del}</em>
    </span>
  )
}

export function FileHistory({ row, actions }: { row: FileItem; actions: TaskActions }) {
  const [open, show] = useState(false)
  const [count, more] = useState(12)
  const next = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (count > 12) next.current?.focus()
  }, [count])
  const n = row.history.length
  const cut = row.name.lastIndexOf('/') + 1
  return (
    <details className="ft-entry" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={15} />
        <code>
          {row.name.slice(0, cut)}
          <strong>{row.name.slice(cut)}</strong>
        </code>
        <small data-many={n > 1}>
          <span>{n} 轮</span>
          <span>{row.edits} 次改动</span>
          <time title={row.latest ? fullDate(row.latest) : undefined}>
            {row.latest ? date(row.latest) : '时间未知'}
          </time>
        </small>
        <Diff add={row.add} del={row.del} />
      </summary>
      {open &&
        row.history.slice(0, count).map(({ task, change }, i) => (
          <button
            ref={i === count - 12 ? next : undefined}
            key={task.id}
            className="ft-link"
            onClick={() => actions.open(task, 'changes')}
          >
            <span className="ft-number">第 {task.number} 轮</span>
            <span className="ft-title">{task.title}</span>
            <time title={change.time ? fullDate(change.time) : undefined}>{stamp(change.time)}</time>
            <Diff add={change.add} del={change.del} />
            <ArrowUpRight size={15} aria-hidden />
          </button>
        ))}
      {open && count < n && (
        <button className="ft-next" onClick={() => more(count + 12)}>
          查看更多轮次{' '}
          <span>
            {count} / {n}
          </span>
          <ChevronDown size={14} />
        </button>
      )}
    </details>
  )
}
