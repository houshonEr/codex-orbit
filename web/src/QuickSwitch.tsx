import { useRef, useState } from 'react'
import { ArrowRight, ArrowRightLeft, History, ListFilter, Radio, RotateCw, Search, X } from 'lucide-react'
import { hubRows, Switch, useHub, type Row } from './ControlHub'
import { switchReason } from './Readiness'
import { temporaryMember } from './TemporaryControl'
import type { Board } from './model'
import type { Status } from './controlState'
import { Sheet } from './ControlParts'
import { ProjectMark, Spinner } from './ui'
import { recentIndex, type Recent } from './recentTurns'
import './QuickSwitch.css'

type Props = {
  board: Board
  recent: Recent
  onChange: () => void
  open: (project: string, result?: Status) => void
  close: () => void
}
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const caption = ({ project, task }: Row) => project.name + ' · 第 ' + task.number + ' 轮 · ' + task.title
const filters = { all: '全部', running: '进行中', interrupted: '已中断' }
const limit = 16

export function QuickSwitch(props: Props) {
  const { recent, board, close } = props
  const gate = useHub({ ...props, local: false })
  const { data, fresh, busy, read, error } = gate
  const [review, select] = useState<Row>()
  const [query, search] = useState('')
  const [state, filter] = useState<keyof typeof filters>('all')
  const [size, more] = useState(limit)
  const [clearing, ask] = useState<Recent['keys']>()
  const [cleared, notify] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [last, remember] = useState('')
  const [expanded, toggle] = useState(false)
  const [blockedLimit, expand] = useState(limit)
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const tasks = new Map(board.tasks.map((t) => [t.id, t]))
  const all = data ? hubRows(data, projects, tasks, gate.epoch) : []
  const current = all.find(
    (r) => r.turn.current && r.task.id === data?.activeTask && r.project.id === data?.activeProject,
  )
  const temp = data && temporaryMember(data)
  if (review && data)
    return (
      <Switch
        gate={gate}
        row={review}
        data={data}
        close={() => {
          gate.clear()
          select(undefined)
          requestAnimationFrame(() =>
            document.querySelector<HTMLButtonElement>('dialog[open] .qs-row[data-return="true"]')?.focus(),
          )
        }}
        active={current}
        temporaryProject={temp && projects.get(temp.project)}
        sourceProject={projects.get(data.activeProject)}
        latestTask={tasks.get(review.task.id)}
      />
    )
  const candidates = fresh
    ? all.filter(
        ({ turn, member, task }) =>
          !turn.current &&
          task.id !== data?.activeTask &&
          ['trusted', 'active', 'temporary'].includes(member.mode) &&
          turn.state === task.state,
      )
    : []
  const words = norm(query)
  const matches = candidates.filter(
    (r) => (state === 'all' || state === r.turn.state) && norm(caption(r)).includes(words),
  )
  const ready = (r: Row) => r.turn.selectable && !!r.member.ticket
  const found = matches.filter(ready)
  const blocked = matches.filter((r) => !ready(r))
  const showBlocked = !found.length || expanded
  const latest = recent.keys.flatMap((_, i) => found.filter((r) => recentIndex(recent.keys, r) === i))
  const rest = found
    .filter((r) => recentIndex(recent.keys, r) < 0)
    .sort(
      (a, b) =>
        Number(b.turn.state === 'running') - Number(a.turn.state === 'running') ||
        b.task.updated - a.task.updated,
    )
  function reset() {
    more(limit)
    expand(limit)
    toggle(false)
    ask(undefined)
    notify(false)
  }
  const item = (row: Row) => {
    const { task, turn, project } = row
    const paused = turn.state === 'interrupted'
    return (
      <button
        key={task.id}
        className="qs-row"
        aria-label={'选择任务 · ' + caption(row)}
        title={caption(row)}
        data-return={task.id === last}
        data-paused={paused}
        onClick={() => {
          if (!gate.current() || row.epoch !== gate.epoch) return
          remember(task.id)
          ask(undefined)
          gate.clear()
          select(row)
        }}
      >
        <span className="qs-identity">
          <ProjectMark project={project} />
          <strong>{project.name}</strong>
          <span>第 {task.number} 轮</span>
        </span>
        <b>{task.title}</b>
        <span className="qs-meta">
          <span>{paused ? '已中断' : '进行中'}</span>
          <span>
            {paused ? '定位原对话' : '接管任务'}
            <ArrowRight size={14} />
          </span>
        </span>
      </button>
    )
  }
  return (
    <Sheet
      title="跨项目切换"
      icon={ArrowRightLeft}
      close={close}
      busy={busy}
      error={error}
      wide
      footer={
        <>
          <button className="secondary" onClick={() => void read()} disabled={busy}>
            <RotateCw size={15} />
            重新核对
          </button>
          <button className="secondary" onClick={close}>
            返回控制
          </button>
        </>
      }
    >
      <div className="qs-switch">
        {fresh && current && (
          <div className="qs-from">
            <Radio size={17} />
            <div>
              <span>
                当前接管 · {current.project.name} · 第 {current.task.number} 轮
              </span>
              <b>{current.task.title}</b>
            </div>
          </div>
        )}
        {!fresh ? (
          gate.offline ? (
            <p role="status" className="ct-note">
              重新连线后才能选择其他任务。
            </p>
          ) : (
            <Spinner label="正在核对可接管的任务" />
          )
        ) : (
          <>
            <p className="ct-note">选择其他轮次，核对后确认切换。</p>
            <div className="qs-tools">
              <label className="qs-search">
                <Search size={16} />
                <input
                  ref={input}
                  type="text"
                  inputMode="search"
                  aria-label="搜索可接管任务"
                  autoComplete="off"
                  placeholder="搜索项目、任务或轮次"
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    reset()
                  }}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清除搜索"
                    onClick={() => {
                      search('')
                      reset()
                      input.current?.focus()
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </label>
              <div role="group" className="qs-tabs" aria-label="按执行状态筛选">
                {(Object.keys(filters) as (keyof typeof filters)[]).map((s) => (
                  <button
                    key={s}
                    aria-pressed={s === state}
                    onClick={() => {
                      filter(s)
                      reset()
                    }}
                  >
                    {filters[s]}
                  </button>
                ))}
              </div>
            </div>
            {cleared && (
              <p className="ct-note" role="status">
                最近记录已清空。原任务、固定列表和授权保持不变。
              </p>
            )}
            {!!latest.length && (
              <section aria-label="最近接管">
                <div className="qs-head">
                  <h3>
                    <History size={15} />
                    最近接管
                  </h3>
                  {clearing === recent.keys ? (
                    <div>
                      <button onClick={() => ask(undefined)}>取消</button>
                      <button
                        onClick={() => {
                          recent.update([])
                          ask(undefined)
                          notify(true)
                        }}
                      >
                        确认清空
                      </button>
                    </div>
                  ) : (
                    <button onClick={() => ask(recent.keys)}>清空最近</button>
                  )}
                </div>
                <div className="qs-cards">{latest.map(item)}</div>
                <small>
                  {clearing === recent.keys
                    ? '清空全部最近记录，不影响任务或授权。'
                    : '仅在本次控制页保留，最多四个轮次。'}
                </small>
              </section>
            )}
            {!!rest.length && (
              <section aria-label="可切换任务">
                <div className="qs-head">
                  <h3>
                    <ListFilter size={15} />
                    可切换任务 · {rest.length}
                  </h3>
                </div>
                <div className="qs-cards">{rest.slice(0, size).map(item)}</div>
                {size < rest.length && (
                  <button className="secondary" onClick={() => more((n) => n + limit)}>
                    显示更多任务
                  </button>
                )}
              </section>
            )}
            {blocked.length > 0 && (
              <section className="qs-blocked" aria-label="暂不可接管">
                {found.length > 0 ? (
                  <button className="secondary" aria-expanded={showBlocked} onClick={() => toggle(!expanded)}>
                    {showBlocked ? '收起' : '查看'}暂不可接管的任务 · {blocked.length}
                  </button>
                ) : (
                  <h3>暂不可接管 · {blocked.length}</h3>
                )}
                {showBlocked && (
                  <>
                    {blocked.slice(0, blockedLimit).map((row) => (
                      <div key={row.task.id}>
                        <span>
                          {row.project.name} · 第 {row.task.number} 轮
                        </span>
                        <b>{row.task.title}</b>
                        <p>{switchReason(row.member.reason)}</p>
                      </div>
                    ))}
                    {blocked.length > blockedLimit && (
                      <button className="secondary" onClick={() => expand((n) => n + limit)}>
                        查看更多受限任务
                      </button>
                    )}
                  </>
                )}
              </section>
            )}
            {!matches.length && (
              <div className="qs-empty" role="status">
                <strong>{candidates.length ? '没有符合筛选条件的任务' : '暂无其他可切换任务'}</strong>
                {candidates.length ? (
                  <button
                    className="secondary"
                    onClick={() => {
                      search('')
                      filter('all')
                      reset()
                    }}
                  >
                    清除筛选
                  </button>
                ) : (
                  <p>请在全项目任务台查看接管条件与授权。当前任务保持不变。</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}
