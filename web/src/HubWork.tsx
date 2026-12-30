import { projectTitle } from './ProjectTitle'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  CirclePause,
  Clock3,
  Inbox,
  ListOrdered,
  Monitor,
  RotateCw,
  Smartphone,
} from 'lucide-react'
import type { Hub, HubGate } from './ControlHub'
import { inboxSources, type InboxFilter } from './ControlInbox'
import { modes, states } from './controlState'
import { OrbitPlate, Choice } from './ControlParts'
import { ProjectMark } from './ui'
import { date, fullDate, when, type Project, type Task } from './model'
import { temporaryMember } from './TemporaryControl'
import './HubWork.css'

type Queued = { mode: keyof typeof modes | 'attach'; mobile: boolean; created: number }
type Active = Queued & {
  state: 'starting' | 'running' | 'waiting' | 'stopping'
  origin: 'control' | 'terminal' | 'background'
  task: string
  updated: number
}
export type Work = { project: string; paused: boolean; active: Active | null; queue: Queued[] }
type Group = { work: Work; project: Project }
const labels = { ...modes, attach: '接入原对话' }
function stamp(ms: number, now: number) {
  if (ms <= 0 || !Number.isFinite(new Date(ms).getTime())) return '时间未知'
  const today = date(ms, true) === date(now, true)
  return (
    <time dateTime={new Date(ms).toISOString()} title={fullDate(ms)}>
      {!today && date(ms) + ' '}
      {when(ms)}
    </time>
  )
}
// A trust rule alone never grants access to the project's ordinary jobs.
// Rebuild each group from this response only. No cached job IDs or controls.
export function workGroups(hub: Hub | undefined, projects: Map<string, Project>): Group[] {
  if (!hub?.work?.length) return []
  const permitted = new Set(hub.local ? hub.projects.map((m) => m.project) : [temporaryMember(hub)?.project])
  const score = (w: Work) => (w.active?.state === 'waiting' ? 0 : w.active ? 1 : w.queue.length ? 2 : 3)
  return hub.work
    .flatMap((work) => {
      const project = projects.get(work.project)
      return project && permitted.has(work.project) && (work.active || work.paused || work.queue.length)
        ? [{ project, work }]
        : []
    })
    .sort((a, b) => score(a.work) - score(b.work) || a.project.name.localeCompare(b.project.name, 'zh'))
}

export function WorkSummary({ work, show, busy }: { work: Work; show: () => void; busy: boolean }) {
  const status = [
    work.active && states[work.active.state],
    work.queue.length > 0 && '排队 ' + work.queue.length,
    work.paused && '队列已暂停',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <button
      className="wq-summary"
      data-waiting={work.active?.state === 'waiting'}
      disabled={busy}
      onClick={show}
      aria-label={'查看临时项目执行与队列，' + status}
    >
      <ListOrdered size={15} />
      {status}
      <ArrowRight size={14} />
    </button>
  )
}

type Props = {
  gate: HubGate
  groups: Group[]
  scope: string
  homeNames?: (id: string, name: string) => string
  leaveHome?: () => void
  tasks: Map<string, Task>
  back: () => void
  control: (id: string) => void
  inbox: (filter: InboxFilter) => void
}
export function HubWork({ gate, groups, scope, tasks, back, control, inbox, homeNames, leaveHome }: Props) {
  const [selected, select] = useState(scope)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const { data, fresh, busy, offline, read } = gate
  const current = fresh && !!data
  const temporary = current && temporaryMember(data)
  const now = data?.serverTime ?? Date.now()
  const any = groups.length > 0
  const shown = selected ? groups.filter(({ project }) => project.id === selected) : groups
  const pending = shown.filter(({ work }) => work.active?.state === 'waiting').length
  const running = shown.filter(({ work }) => work.active && work.active.state !== 'waiting').length
  const paused = shown.filter(({ work }) => work.paused).length
  const queued = shown.reduce((acc, { work }) => acc + work.queue.length, 0)
  const scoped = selected && (homeNames || groups.length > 1 || !shown.length)
  const name = (p: Project) => projectTitle(p)
  const range = scoped ? (shown[0] ? name(shown[0].project) : '原项目已不可用') : '全部项目'
  return (
    <div className="content subpage ct-page hb-page wq-page" data-home-list={!!homeNames}>
      <header className="ct-hero hb-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" /> WORK QUEUE
          </span>
          <h1 tabIndex={-1} ref={heading}>
            执行与队列
          </h1>
          <span className="ct-note">只读 · 不切换桌面对话</span>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          <button className="secondary" onClick={back}>
            <ArrowLeft size={15} />
            返回任务台
          </button>
          <button
            className="icon-btn"
            aria-label="刷新执行与队列"
            disabled={busy}
            onClick={() => void read()}
          >
            <RotateCw size={17} />
          </button>
        </div>
      </header>
      {!current ? (
        <section className="ct-panel wq-empty" role={offline ? 'alert' : 'status'}>
          <CircleAlert size={25} />
          <h2>{offline ? '暂时无法同步执行与队列' : '正在核对项目授权'}</h2>
          <p className="ct-note">
            {offline
              ? '已隐藏上次的队列。连接恢复后将重新核对，不会自动提交操作。'
              : '正在读取电脑上的任务状态。'}
          </p>
        </section>
      ) : !any ? (
        <section className="ct-panel wq-empty" role="status">
          <CheckCircle2 size={26} />
          <h2>当前没有可见的执行与队列</h2>
          <p className="ct-note">
            {!data.local && !temporary
              ? '临时控制可能已结束。请在电脑核对授权与有效期。'
              : '任务已结束或授权范围已变化。可返回任务台查看桌面对话。'}
          </p>
        </section>
      ) : (
        <>
          <div className="wq-metrics" role="status" aria-label={range + ' · 执行与队列统计'}>
            <span>
              <Activity size={17} />
              执行中<b>{running}</b>
            </span>
            <span data-attention={pending > 0}>
              <Inbox size={17} />
              待确认<b>{pending}</b>
            </span>
            <span>
              <ListOrdered size={17} />
              排队中<b>{queued}</b>
            </span>
            <span>
              <CirclePause size={17} />
              队列暂停<b>{paused}</b>
            </span>
          </div>
          {(homeNames || groups.length > 1 || (selected && !shown.length)) && (
            <div className="wq-filter">
              <span className="ct-meta">
                {scoped ? '仅统计所选项目 · ' + range : '共 ' + groups.length + ' 个项目 · 按项目内顺序排队'}
              </span>
              <Choice
                title="筛选执行项目"
                selected={selected}
                select={(id) => {
                  leaveHome?.()
                  select(id)
                }}
              >
                <option value="">全部项目</option>
                {selected && !shown.length && (
                  <option value={selected} disabled>
                    原项目已不可用
                  </option>
                )}
                {groups.map(({ project }) => (
                  <option key={project.id} value={project.id}>
                    {name(project)}
                  </option>
                ))}
              </Choice>
            </div>
          )}
          {!shown.length && (
            <p role="status" className="ct-alert">
              所选项目已没有可见任务。请选择其他项目。
            </p>
          )}
          <div className="wq-list" data-single={shown.length === 1}>
            {shown.map(({ work, project }) => {
              const active = work.active
              const task = active?.task ? tasks.get(active.task) : null
              const turn = task && task.project === project.id && !task.archived ? task : null
              const kept = temporary && temporary.project === project.id ? temporary : null
              const hasTodo = data.inbox?.some(
                (row) => row.project === project.id && row.action !== 'join' && row.source !== 'desktop',
              )
              const state = active?.state ?? 'idle'
              return (
                <section
                  className="ct-panel wq-project"
                  data-state={state}
                  data-paused={work.paused}
                  key={project.id}
                >
                  <div className="wq-head">
                    <h2>
                      <ProjectMark project={project} />
                      {name(project)}
                    </h2>
                    {kept && (
                      <span className="wq-tag">
                        {data.activeProject === project.id ? '临时控制' : '临时控制已保留'}
                      </span>
                    )}
                  </div>
                  {active ? (
                    <div className="wq-active">
                      <div className="wq-between">
                        <b>
                          {state === 'waiting' ? <Inbox size={16} /> : <Activity size={16} />}
                          {states[active.state]}
                        </b>
                        <span className="ct-meta">更新于 {stamp(active.updated || active.created, now)}</span>
                      </div>
                      {turn && (
                        <strong>
                          第 {turn.number} 轮 · {turn.title}
                        </strong>
                      )}
                      <div className="wq-meta">
                        {inboxSources[active.origin]} · {labels[active.mode]} ·{' '}
                        {active.mobile ? '手机' : '电脑'}
                        {active.mode === 'attach' ? '接入' : '发起'}
                      </div>
                    </div>
                  ) : (
                    <p className="ct-note">暂无正在执行的控制任务。</p>
                  )}
                  <div className="wq-between wq-title">
                    <h3>
                      <ListOrdered size={16} />
                      执行队列 <small>{work.queue.length}</small>
                    </h3>
                    {work.paused && (
                      <span className="wq-status">
                        <CirclePause size={15} />
                        队列已暂停
                      </span>
                    )}
                  </div>
                  {work.queue.length > 0 ? (
                    <ol className="wq-queue">
                      {work.queue.map((item, index) => (
                        <li key={index} className="wq-row">
                          <small>{String(index + 1).padStart(2, '0')}</small>
                          <b>{labels[item.mode]}</b>
                          <span>
                            {item.mobile ? <Smartphone size={14} /> : <Monitor size={14} />}
                            {item.mobile ? '手机' : '电脑'}
                          </span>
                          <span>{stamp(item.created, now)}</span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="ct-note">暂无排队任务。</p>
                  )}
                  {work.paused && (
                    <p className="ct-note">后续任务暂不启动。队列暂停不会中断正在执行的任务。</p>
                  )}
                  {kept && (
                    <div className="wq-expiry">
                      <Clock3 size={14} />
                      临时授权至 {fullDate(kept.until)}
                    </div>
                  )}
                  <div className="wq-actions">
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => gate.current() && control(project.id)}
                    >
                      查看控制
                      <ArrowRight size={14} />
                    </button>
                    {hasTodo && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          gate.current() && inbox({ category: 'all', query: '', project: project.id })
                        }
                      >
                        查看待办
                        <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                </section>
              )
            })}
          </div>
          <footer className="wq-foot ct-note">
            <span>上次核对 · {when(now, true)}</span>
            <span>仅汇总星轨控制任务。操作前请到项目控制或待办页重新核对。</span>
          </footer>
        </>
      )}
    </div>
  )
}
