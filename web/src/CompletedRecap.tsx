import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, ChevronDown, FileDiff, Layers, ListOrdered } from 'lucide-react'
import { type Project, type Task, type TaskActions, fullDate, relative } from './model'
import { Cover, ProjectMark } from './ui'
import { projectTitle } from './ProjectTitle'
import './CompletedRecap.css'

type Group = { project: Project; tasks: Task[]; total: number }
const dateOf = (t: Task) => t.end || t.updated
const batch = 6

function groupRows(done: Task[], projects: Project[]) {
  const names = new Map(projects.map((p) => [p.id, p]))
  const groups = new Map<string, Group>()
  // Keep at most three turns per project even for a long local history.
  for (const task of done) {
    const project = names.get(task.project) ?? { id: task.project, name: '未归类' }
    let group = groups.get(project.id)
    if (!group) {
      group = { project, tasks: [], total: 0 }
      groups.set(project.id, group)
    }
    group.total++
    const rows = group.tasks
    if (rows.length === 3 && dateOf(rows[2]) >= dateOf(task)) continue
    const i = rows.findIndex((t) => dateOf(t) < dateOf(task))
    rows.splice(i === -1 ? rows.length : i, 0, task)
    if (rows.length > 3) rows.pop()
  }
  return Array.from(groups.values()).sort((a, b) => dateOf(b.tasks[0]) - dateOf(a.tasks[0]))
}

function ResultRow({
  task,
  now,
  actions,
  latest,
}: {
  task: Task
  now: number
  actions: TaskActions
  latest?: string
}) {
  const date = dateOf(task)
  const unread = actions.unread.has(task.id)
  return (
    <div className="cr-result">
      <div className="cr-line">
        <span>
          {latest && task.thread && (
            <span className="cr-relation">{latest === task.thread ? '同一对话' : '另一对话'} · </span>
          )}
          第 {task.number} 轮
        </span>
        {unread && <span className="cr-new">未读</span>}
        <time title={fullDate(date)}>{relative(date, now)}</time>
      </div>
      <div className="cr-copy">
        {task.cover && <Cover key={task.cover.id} task={task} compact />}
        <div>
          <h4>{task.title}</h4>
          <p>{task.summary || (task.hasResult ? '打开本轮查看完整回复' : '本轮没有公开回复')}</p>
        </div>
      </div>
      <div className="cr-actions">
        {task.files > 0 && (
          <button onClick={() => actions.open(task, 'changes')} title="查看本轮改动">
            <FileDiff size={14} aria-hidden />
            {task.files} 个文件
            <span className="cr-add">+{task.added}</span>
            <span className="cr-del">−{task.removed}</span>
          </button>
        )}
        <button onClick={() => actions.open(task, 'result')} className="cr-open">
          {task.hasResult ? '查看回复' : '查看本轮'}
          <ArrowUpRight size={15} aria-hidden />
        </button>
      </div>
    </div>
  )
}
function RecapCard({ group, now, actions }: { group: Group; now: number; actions: TaskActions }) {
  const [expanded, expand] = useState(false)
  const { project, tasks, total } = group
  return (
    <article className="cr-card">
      <header>
        <ProjectMark project={project} />
        <h3>{projectTitle(project)}</h3>
        <small>完成 {total} 轮</small>
      </header>
      <ResultRow task={tasks[0]} now={now} actions={actions} />
      {tasks.length > 1 && (
        <>
          <button className="cr-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? '收起前面的轮次' : '展开前 ' + (tasks.length - 1) + ' 轮'}
            <ChevronDown size={15} aria-hidden />
          </button>
          {expanded &&
            tasks
              .slice(1)
              .map((t) => (
                <ResultRow key={t.id} task={t} latest={tasks[0].thread} now={now} actions={actions} />
              ))}
        </>
      )}
    </article>
  )
}
export function CompletedRecap({
  done,
  actions,
  now,
  children,
}: {
  done: Task[]
  actions: TaskActions
  now: number
  children: ReactNode
}) {
  const [grouped, group] = useState(false)
  const [limit, more] = useState(batch)
  const list = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<number | null>(null)
  useLayoutEffect(() => {
    const first = nextFocus.current
    if (first === null) return
    nextFocus.current = null
    list.current?.children[first]?.querySelector<HTMLButtonElement>('.cr-actions button')?.focus()
  }, [limit])
  const groups = useMemo(() => groupRows(done, actions.projects), [done, actions.projects])
  if (groups.length < 2) return children
  return (
    <div className="cr-wrap">
      <div className="cr-switch" role="group" aria-label="最近完成的显示方式">
        <button
          aria-pressed={!grouped}
          onClick={() => {
            group(false)
            more(batch)
          }}
        >
          <ListOrdered size={16} aria-hidden />
          按时间
        </button>
        <button aria-pressed={grouped} onClick={() => group(true)}>
          <Layers size={16} aria-hidden />
          按项目 <b>{groups.length}</b>
        </button>
        {grouped && (
          <small>
            <Check size={13} aria-hidden />
            每个项目最新一轮
          </small>
        )}
      </div>
      {!grouped ? (
        children
      ) : (
        <>
          <div className="cr-groups" ref={list}>
            {groups.slice(0, limit).map((g) => (
              <RecapCard key={g.project.id} group={g} now={now} actions={actions} />
            ))}
          </div>
          {groups.length > limit && (
            <button
              className="secondary cr-next"
              onClick={(event) => {
                if (event.detail === 0) nextFocus.current = limit
                more(limit + batch)
              }}
            >
              更多项目 · 还有 {groups.length - limit} 个<ChevronDown size={15} aria-hidden />
            </button>
          )}
        </>
      )}
    </div>
  )
}
