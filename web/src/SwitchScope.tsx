import { useId, useRef } from 'react'
import { ChevronDown, CircleCheck, Layers3, LayoutGrid, Radio, X } from 'lucide-react'
import type { Row } from './ControlHub'
import { selectable } from './SwitchWatch'
import { ProjectMark } from './ui'
import type { Project } from './model'
import './SwitchScope.css'

const names = new Intl.Collator('zh-CN', { numeric: true })

type Props = {
  projects: Project[]
  label: (id: string, name: string) => string
  rows: Row[]
  filtered: boolean
  current?: string
  temporary?: string
  retained: boolean
  scope: string
  select: (id: string) => void
  open: boolean
  toggle: () => void
}

export function SwitchScope({
  projects,
  label,
  rows,
  filtered,
  current,
  temporary,
  retained,
  scope,
  select,
  open,
  toggle,
}: Props) {
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const selected = projects.find((p) => p.id === scope)
  const title = selected ? label(selected.id, selected.name) : '项目已失效'
  const counts = new Map<string, { ready: number; held: number }>()
  let total = 0
  for (const row of rows) {
    const key = row.project.id
    const count = counts.get(key) ?? { ready: 0, held: 0 }
    if (selectable(row)) {
      count.ready++
      total++
    } else count.held++
    counts.set(key, count)
  }

  // Avoid moving controls under a finger as the number of available turns
  // changes. Put the selected scope and both grants above the other names.
  const rank = (p: Project) => (p.id === scope ? 0 : p.id === current ? 1 : p.id === temporary ? 2 : 3)
  const ordered = open
    ? [...projects].sort(
        (a, b) => rank(a) - rank(b) || names.compare(a.name, b.name) || a.id.localeCompare(b.id),
      )
    : []
  function apply(key: string) {
    trigger.current?.focus()
    select(scope === key ? '' : key)
  }

  return (
    <div className="qs-scope">
      <div className="qs-scope-head">
        <button ref={trigger} type="button" aria-expanded={open} aria-controls={id} onClick={toggle}>
          <LayoutGrid size={15} aria-hidden />
          <strong>项目概览 · {projects.length}</strong>
          {scope ? (
            <span className="qs-scope-selection" title={title}>
              {title}
            </span>
          ) : (
            <span className="qs-scope-count">
              可切换 {total} · 暂不可接管 {rows.length - total}
            </span>
          )}
          <ChevronDown size={15} aria-hidden />
        </button>
        {scope && (
          <button type="button" aria-label="清除项目筛选" title="清除项目筛选" onClick={() => apply('')}>
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      <div id={id} hidden={!open}>
        {open && (
          <>
            <small>
              点选项目不会切换任务。{filtered ? '按当前条件统计，' : ''}不含当前任务与已结束轮次。
            </small>
            <div className="qs-scope-list" role="group" aria-label="按授权项目查看任务">
              {ordered.map((p) => {
                const count = counts.get(p.id)
                const picked = p.id === scope
                const active = p.id === current
                const kept = p.id === temporary
                return (
                  <button type="button" key={p.id} aria-pressed={picked} onClick={() => apply(p.id)}>
                    <span className="qs-scope-name">
                      <ProjectMark project={p} size={15} />
                      <strong>{label(p.id, p.name)}</strong>
                      {picked && <CircleCheck size={16} aria-hidden />}
                    </span>
                    <span className="qs-scope-state">
                      {active ? (
                        <b>
                          <Radio size={13} aria-hidden />
                          {kept ? '临时接管中' : '当前接管'}
                        </b>
                      ) : kept ? (
                        <b>
                          <Layers3 size={13} aria-hidden />
                          {retained ? '临时控制已保留' : '临时控制'}
                        </b>
                      ) : null}
                      {count ? (
                        <>
                          <span>可切换 {count.ready}</span>
                          {count.held > 0 && <span className="qs-scope-wait">暂不可接管 {count.held}</span>}
                        </>
                      ) : (
                        <span>{filtered ? '没有匹配任务' : active ? '暂无其他任务' : '暂无候选任务'}</span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
