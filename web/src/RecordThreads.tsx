import { projectTitle } from './ProjectTitle'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Images, LayoutGrid, List, MessagesSquare } from 'lucide-react'
import { fullDate, projectFor, relative, type Layout, type Task, type TaskActions } from './model'
import { Cover, ProjectLabel, SaveButton, StateBadge } from './ui'
import './RecordThreads.css'

export function RecordLayout({
  layout,
  grouped,
  group,
  change,
}: {
  layout: Layout
  grouped: boolean
  group: (enabled: boolean) => void
  change: (layout: Layout) => void
}) {
  function choose(mode: Layout) {
    group(false)
    if (mode !== layout) change(mode)
  }
  return (
    <div className="toggle rt-view" role="group" aria-label="显示方式">
      <button
        aria-label="卡片视图"
        title="卡片视图"
        aria-pressed={!grouped && layout === 'grid'}
        onClick={() => choose('grid')}
      >
        <LayoutGrid size={16} />
      </button>
      <button
        aria-label="列表视图"
        title="列表视图"
        aria-pressed={!grouped && layout === 'list'}
        onClick={() => choose('list')}
      >
        <List size={18} />
      </button>
      <button className="rt-choice" aria-pressed={grouped} onClick={() => group(!grouped)}>
        <MessagesSquare size={16} aria-hidden /> 按对话
      </button>
    </div>
  )
}

// Preserve both the order of the first matching rounds and the order within
// each conversation. Missing identifiers are never evidence of a shared thread.
function conversations(items: Task[]) {
  const groups = new Map<string, Task[]>()
  for (const item of items) {
    const key = JSON.stringify(
      item.project?.trim() && item.thread?.trim() ? [item.project, item.thread] : [item.id],
    )
    const found = groups.get(key)
    if (found) found.push(item)
    else groups.set(key, [item])
  }
  return Array.from(groups)
}

function useBatch(size: number) {
  const [limit, setLimit] = useState(size)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (limit > size)
      list.current?.children[limit - size]?.querySelector<HTMLButtonElement>('.rt-open')?.focus()
  }, [limit, size])
  return { list, limit, more: () => setLimit(limit + size) }
}

type Props = { actions: TaskActions; now: number }
function Round({ task, actions, now, lead = false }: Props & { task: Task; lead?: boolean }) {
  const summary = task.brief?.focus || task.step || task.summary
  return (
    <div className="rt-turn" data-lead={lead}>
      <button className="rt-open" onClick={() => actions.open(task)} title={task.title}>
        <Cover task={task} compact />
        <span className="rt-copy">
          <span className="rt-facts">
            <b>第 {task.number} 轮</b>
            <StateBadge state={task.state} mini />
            <time title={fullDate(task.updated)}>{relative(task.updated, now)}</time>
          </span>
          <strong>
            {actions.unread.has(task.id) && <i className="unread-mark" aria-label="有未读更新" />}
            {task.title}
          </strong>
          {lead && summary && <span className="rt-summary">{summary}</span>}
        </span>
        {task.imageCount > 0 && (
          <span className="rt-images">
            <Images size={14} />
            {task.imageCount} 张图
          </span>
        )}
      </button>
      <SaveButton actions={actions} task={task} />
    </div>
  )
}

function OtherRounds({ items, actions, now, collapse }: Props & { items: Task[]; collapse: () => void }) {
  const { list, limit, more } = useBatch(6)
  const count = items.length - 1
  return (
    <>
      <div ref={list} className="rt-rounds">
        {items.slice(1, limit + 1).map((t) => (
          <Round key={t.id} task={t} actions={actions} now={now} />
        ))}
      </div>
      {count > 3 && (
        <footer>
          {count > limit && (
            <button onClick={more}>
              加载更多轮次{' '}
              <span>
                {limit + 1} / {items.length}
              </span>
              <ChevronDown size={14} />
            </button>
          )}
          <button onClick={collapse}>
            收起对话 <ChevronUp size={14} />
          </button>
        </footer>
      )}
    </>
  )
}

function Conversation({ items, actions, now }: Props & { items: Task[] }) {
  const [open, show] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const head = items[0]
  const project = projectFor(actions.projects, head.project)
  const Icon = open ? ChevronUp : ChevronDown
  const multiple = items.length > 1
  return (
    <article
      className="rt-card"
      data-open={multiple && open}
      aria-label={projectTitle(project) + ' · ' + head.title}
    >
      <header>
        <ProjectLabel project={project} />
        {multiple ? (
          <button ref={button} aria-expanded={open} aria-controls={id} onClick={() => show(!open)}>
            <MessagesSquare size={14} aria-hidden />
            匹配 {items.length} 轮
            <span>
              {open ? '收起' : '展开'}
              <Icon size={15} aria-hidden />
            </span>
          </button>
        ) : (
          <span>匹配 1 轮</span>
        )}
      </header>
      <Round key={head.id} task={head} actions={actions} now={now} lead />
      <div id={id} hidden={!open || !multiple}>
        {multiple && open && (
          <OtherRounds
            items={items}
            actions={actions}
            now={now}
            collapse={() => {
              show(false)
              button.current?.focus()
            }}
          />
        )}
      </div>
    </article>
  )
}

export function RecordThreads({
  items,
  actions,
  now,
  desc,
  page,
}: Props & { items: Task[]; desc: boolean; page: number }) {
  const groups = useMemo(() => conversations(items), [items])
  const { list, limit, more } = useBatch(page)
  return (
    <section className="rt-panel" aria-label="按对话查看任务记录">
      <header>
        <span>
          <MessagesSquare size={16} aria-hidden />
          {groups.length} 个对话 · {items.length} 轮
        </span>
        <span>组内{desc ? '最近' : '最早'}更新在前</span>
      </header>
      <div ref={list} className="rt-groups">
        {groups.slice(0, limit).map(([key, turns]) => (
          <Conversation key={key} items={turns} actions={actions} now={now} />
        ))}
      </div>
      {groups.length > limit ? (
        <button className="load-more" onClick={more}>
          加载更多对话{' '}
          <span>
            {limit} / {groups.length}
          </span>
          <ChevronDown size={16} />
        </button>
      ) : (
        <div className="list-end">已显示全部 {groups.length} 个对话</div>
      )}
    </section>
  )
}
