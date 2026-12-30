import { projectTitle } from './ProjectTitle'
import { useState, type KeyboardEvent } from 'react'
import { ArrowDownWideNarrow, Eye, LayoutGrid, List, Radio } from 'lucide-react'
import { Choice } from './ControlParts'
import { fullDate, getPref, pref, when, type Task } from './model'
import { ProjectMark } from './ui'
import type { Row } from './ControlHub'
import { age, stepPlan } from './HubAttention'
import './HubList.css'

const orders = { priority: '优先待办', latest: '最近更新', oldest: '最久未更新', project: '项目名称' }
type Order = keyof typeof orders
function validOrder(value: unknown): value is Order {
  return typeof value === 'string' && Object.hasOwn(orders, value)
}
const collator = new Intl.Collator('zh-CN', { numeric: true })

// Only presentation preferences persist. Every task, permission and action still
// comes from the current hub. The exact same order feeds keyboard and preview.
export function useHubList() {
  const [list, display] = useState(() => getPref<unknown>('hubView', null) === 'list')
  const [order, sort] = useState<Order>(() => {
    const value = getPref<unknown>('hubOrder', null)
    return validOrder(value) ? value : 'priority'
  })
  return {
    list,
    order,
    mode: (next: boolean) => {
      display(next)
      pref('hubView', next ? 'list' : 'cards')
    },
    reorder: (value: string) => {
      if (!validOrder(value)) return
      sort(value)
      pref('hubOrder', value)
    },
    arrange: (rows: Row[], now?: number) => {
      if (!list || order === 'priority') return rows
      if (order === 'oldest') return rows.sort((a, b) => (age(b.task, now) ?? -1) - (age(a.task, now) ?? -1))
      return rows.sort((a, b) =>
        order === 'latest'
          ? b.task.updated - a.task.updated
          : collator.compare(a.project.name, b.project.name) || a.project.id.localeCompare(b.project.id),
      )
    },
  }
}

export function ListTools({ layout }: { layout: ReturnType<typeof useHubList> }) {
  const { list, order, mode, reorder } = layout
  return (
    <>
      <div className="hl-display" role="group" aria-label="任务视图">
        <button
          type="button"
          aria-label="卡片视图"
          title="卡片视图"
          aria-pressed={!list}
          onClick={() => mode(false)}
        >
          <LayoutGrid size={16} aria-hidden="true" />
          <span>卡片</span>
        </button>
        <button
          type="button"
          aria-label="列表视图"
          title="列表视图"
          aria-pressed={list}
          onClick={() => mode(true)}
        >
          <List size={17} aria-hidden="true" />
          <span>列表</span>
        </button>
      </div>
      {list && (
        <div className="hl-order">
          <Choice
            title="列表排序"
            before={<ArrowDownWideNarrow size={16} />}
            selected={order}
            select={reorder}
          >
            {(Object.keys(orders) as Order[]).map((key) => (
              <option value={key} key={key}>
                {orders[key]}
              </option>
            ))}
          </Choice>
        </div>
      )}
    </>
  )
}

export function ListInfo({ row, now }: { row: Row; now?: number }) {
  const { project, task, turn } = row
  const brief = stepPlan(task)
  const steps = brief ? brief.completed + '/' + brief.total : ''
  const compact = steps.length > 5
  const dated = age(task, now) !== undefined
  return (
    <>
      <div className="hl-project" title={projectTitle(project)}>
        <ProjectMark project={project} size={15} />
        <b>{projectTitle(project)}</b>
      </div>
      <div className="hl-time" title={dated ? fullDate(task.updated) : undefined}>
        <span>第 {task.number} 轮</span>
        {dated && <time>{when(task.updated)}</time>}
      </div>
      <span className="hl-state">
        {turn.current && <Radio size={13} aria-label="当前接管" role="img" />}
        {turn.approval ? '待审批' : turn.state === 'interrupted' ? '已中断' : '进行中'}
      </span>
      <div className="hl-progress" title={steps || '未提供步骤进度'}>
        {brief ? (
          <>
            <progress
              max={brief.total}
              value={brief.completed}
              aria-label="本轮进度"
              aria-valuetext={steps}
            />
            <span>{compact ? Math.floor((100 * brief.completed) / brief.total) + '%' : steps}</span>
          </>
        ) : (
          <span aria-label="未提供步骤进度">—</span>
        )}
      </div>
    </>
  )
}

export function ListTitle({ task, since }: { task: Task; since?: string }) {
  const lead = task.step || task.brief?.focus || task.summary || '查看任务速览'
  return (
    <>
      <strong title={task.title}>{task.title}</strong>
      <small>
        <Eye size={14} aria-hidden="true" />
        <span title={lead}>
          {since && <b className="ha-since">{since} · </b>}
          {lead}
        </span>
      </small>
    </>
  )
}

// Keep the focused action when moving between rows. From search, the original
// ArrowDown shortcut continues to put focus on the first enabled task action.
export function moveWithinList(e: KeyboardEvent, grid: HTMLElement | null, search: HTMLInputElement | null) {
  if (!grid || !(e.target instanceof Element) || !grid.contains(e.target)) return false
  const selector = ['.pv-trigger', '.hp-pin', '.hb-entry'].find((s) => (e.target as Element).closest(s))
  if (!selector || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return false
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return true
  const buttons = Array.from(grid.querySelectorAll<HTMLButtonElement>(selector + ':not(:disabled)'))
  const i = buttons.findIndex((b) => b === document.activeElement)
  if (i < 0) return true
  e.preventDefault()
  const next =
    e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : i + (e.key === 'ArrowUp' ? -1 : 1)
  if (next < 0) search?.focus()
  else buttons[next]?.focus()
  return true
}
