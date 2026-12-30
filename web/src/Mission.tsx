import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, ChevronRight, GitBranch, ListChecks } from 'lucide-react'
import {
  date,
  fullDate,
  when,
  projectFor,
  relative,
  type Board,
  type Task,
  type TaskActions,
  type View,
} from './model'
import { Close, Modal, ProjectLabel, StateBadge } from './ui'
import { projectTitle } from './ProjectTitle'

export function PlanProgress({ task, highlight, open }: { task: Task; highlight: string; open: () => void }) {
  const plan = task.brief
  if (!plan?.total) return null
  const { completed, total, stage } = plan
  return (
    <button type="button" className="card-plan" onClick={open} title={stage || '查看执行计划'}>
      <span className="plan-title">
        <ListChecks size={15} />
        <span>{stage && stage !== highlight ? stage : '计划进度'}</span>
        <b>
          {completed} / {total}
        </b>
        <ChevronRight size={13} />
      </span>
      <span className="plan-track" aria-hidden>
        {total <= 16 ? (
          Array.from({ length: total }, (_, i) => <i key={i} className={i < completed ? 'filled' : ''} />)
        ) : (
          <i className="filled" style={{ maxWidth: (completed / total) * 100 + '%' }} />
        )}
      </span>
    </button>
  )
}

const shortDate = (t: number) => {
  const d = new Date(t)
  return d.getMonth() + 1 + '/' + d.getDate()
}

// Calendar boundaries in the viewer's timezone, including 23 and 25 hour days.
function buckets(tasks: Task[], today: number, days: number) {
  const width = days === 7 ? 1 : 5
  const offset = (days: number) => {
    const local = new Date(today)
    return local.setDate(local.getDate() + days)
  }
  const groups = Array.from({ length: days / width }, (_, i) => {
    const left = 1 - days + i * width
    const start = offset(left)
    const end = offset(left + width)
    return {
      start,
      end,
      label: width === 1 && start === today ? '今天' : shortDate(start),
      title: date(start) + (width === 1 ? '' : ' – ' + date(end - 1)),
      entries: [] as Task[],
      done: 0,
    }
  })
  for (const task of tasks) {
    const group = groups.find((g) => task.started >= g.start && task.started < g.end)
    if (group) {
      group.entries.push(task)
      if (task.state === 'done') group.done++
    }
  }
  return groups
}

export function ActivityPanel({ tasks, now, actions }: { tasks: Task[]; now: number; actions: TaskActions }) {
  const [days, setDays] = useState(7)
  const [chosen, choose] = useState<number>()
  const [limit, setLimit] = useState(20)
  const today = new Date(now).setHours(0, 0, 0, 0)
  const data = useMemo(() => buckets(tasks, today, days), [tasks, today, days])
  const peak = Math.max(1, ...data.map((b) => b.entries.length))
  const total = data.reduce((sum, b) => sum + b.entries.length, 0)
  const done = data.reduce((sum, b) => sum + b.done, 0)
  const selected = data.find((b) => b.start === chosen)
  useEffect(() => {
    if (!selected) return
    const back = () => choose(undefined)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [selected])
  const close = () => (history.state?.orbitActivity ? history.back() : choose(undefined))
  return (
    <section className="activity-panel">
      <div className="section-head">
        <h2>
          <ChartNoAxesColumn className="section-icon" size={21} />
          任务活动
        </h2>
        <div className="toggle" role="group" aria-label="统计天数">
          {[7, 30].map((d) => (
            <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} 天
            </button>
          ))}
        </div>
      </div>
      <div className="activity-paper">
        <div className="activity-totals">
          <div>
            <b>{total}</b> 项新任务
          </div>
          <div className="start-key">
            <span>
              <i />
              {done} 已完成
            </span>
            {total !== done && (
              <span>
                <i />
                {total - done} 未完成
              </span>
            )}
          </div>
        </div>
        <div className="start-chart" role="group" aria-label="按开始时间统计，点击柱形查看任务">
          {data.map((b) => {
            const count = b.entries.length
            const label = b.title + '，新建 ' + count + ' 项，已完成 ' + b.done + ' 项'
            return (
              <button
                type="button"
                className="start-bin"
                key={b.start}
                aria-label={label}
                title={label}
                disabled={!count}
                onClick={() => {
                  history.pushState({ orbitActivity: true }, '')
                  choose(b.start)
                  setLimit(20)
                }}
              >
                <span className="bar-well" aria-hidden>
                  <span
                    className="bar-column"
                    style={{ height: count ? 'max(4px, ' + (count / peak) * 100 + '%)' : '0px' }}
                  >
                    <b>{count || ''}</b>
                    {count > 0 && <i style={{ height: (b.done / count) * 100 + '%' }} />}
                  </span>
                </span>
                <span>{b.label}</span>
              </button>
            )
          })}
        </div>
        <p>
          {total === 0
            ? '这段时间没有新任务'
            : days === 7
              ? '按开始日期统计，点选查看任务'
              : '每 5 天一组，横轴为起始日期'}
        </p>
      </div>
      {selected && (
        <Modal className="popup bin-popup" close={close} label="活动记录">
          <div className="popup-inside">
            <header>
              <h2>{selected.title}</h2>
              <Close action={close} />
            </header>
            <div className="popup-body">
              <p>
                开始了 {selected.entries.length} 项任务，已有 {selected.done} 项完成
              </p>
              {selected.entries.slice(0, limit).map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    choose(undefined)
                    actions.open(t)
                  }}
                >
                  <strong>{t.title}</strong>
                  <StateBadge state={t.state} mini />
                  <ProjectLabel project={projectFor(actions.projects, t.project)} />
                  <time>
                    {shortDate(t.started)} {when(t.started)}
                  </time>
                </button>
              ))}
              {selected.entries.length > limit && (
                <button className="text-link" onClick={() => setLimit(limit + 20)}>
                  显示更多
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}

export function ProjectPulse({
  board,
  now,
  navigate,
}: {
  board: Board
  now: number
  navigate: (view: View, project?: string) => void
}) {
  const recent = useMemo(() => {
    const latest = new Map<string, Task>()
    for (const task of board.tasks) {
      if (!latest.has(task.project)) latest.set(task.project, task)
      if (latest.size >= 5) break
    }
    return [...latest.values()]
  }, [board.tasks])
  return (
    <section className="project-pulse">
      <div className="section-head">
        <h2>
          <GitBranch className="section-icon" size={19} />
          项目动态
        </h2>
        <button className="text-link" onClick={() => navigate('projects')}>
          全部项目 <ArrowUpRight size={15} />
        </button>
      </div>
      <div className="pulse-paper">
        {recent.map((t) => {
          const p = projectFor(board.projects, t.project)
          return (
            <button
              type="button"
              key={p.id}
              onClick={() => navigate('project', p.id)}
              title={projectTitle(p) + ' · 查看项目时间轴'}
            >
              <ProjectLabel project={p} />
              <time title={fullDate(t.updated)}>{relative(t.updated, now)}</time>
              <span className="pulse-title">{t.title}</span>
              <ChevronRight size={15} />
            </button>
          )
        })}
      </div>
    </section>
  )
}
