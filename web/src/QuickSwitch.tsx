import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Eye,
  History,
  ListFilter,
  Radio,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { hubRows, Switch, useHub, type Row } from './ControlHub'
import { Preview, usePreview } from './HubPreview'
import { switchReason } from './Readiness'
import { temporaryMember } from './TemporaryControl'
import type { Board, Task } from './model'
import { Changes, FinishedCard, finishedTurn } from './Away'
import type { Status } from './controlState'
import { Sheet } from './ControlParts'
import { ProjectMark, Spinner } from './ui'
import { recentIndex, type Recent } from './recentTurns'
import './QuickSwitch.css'

type Props = {
  board: Board
  recent: Recent
  showResult: (task: Task) => void
  onChange: () => void
  open: (project: string, result?: Status, viewOnly?: boolean) => void
  close: () => void
}
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const caption = ({ project, task }: Row) => project.name + ' · 第 ' + task.number + ' 轮 · ' + task.title
const filters = { all: '全部', running: '进行中', interrupted: '已中断' }
const limit = 16

// Only the same turn under the same grants may stay open. Progress and
// pictures remain live; neither short-lived switch tickets nor content are saved.
const previewKey = ({ project, task, member, turn, source }: Row) =>
  JSON.stringify([
    project.id,
    task.id,
    task.thread,
    task.number,
    turn.state,
    member.mode,
    member.until,
    member.rights,
    member.trustedUntil,
    member.trustedRights,
    source,
  ])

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
  const preview = usePreview(previewKey)
  const list = useRef<HTMLDivElement>(null)
  const scroll = useRef<number>(undefined)
  useLayoutEffect(() => {
    if (preview.deck || scroll.current === undefined) return
    const body = list.current?.closest('.popup-body')
    if (body) body.scrollTop = scroll.current
    list.current
      ?.querySelector<HTMLButtonElement>('.qs-peek[data-return="true"]')
      ?.focus({ preventScroll: true })
    scroll.current = undefined
  }, [preview.deck])
  // Bound the last few seconds between hub reads by the computer's clock.
  const [cutoff, expire] = useState(0)
  const now = Math.max(cutoff, data?.serverTime ?? 0)
  useEffect(() => {
    if (!fresh || !data?.serverTime) return
    const next = Math.min(...data.projects.map((m) => m.until).filter((t) => t > now))
    if (next - now > 30000) return
    const timer = window.setTimeout(() => expire(next), next - now)
    return () => window.clearTimeout(timer)
  }, [data, fresh, now])
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const tasks = new Map(board.tasks.map((t) => [t.id, t]))
  const all = data
    ? hubRows(data, projects, tasks, gate.epoch).filter((r) => !now || r.member.until > now)
    : []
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
  const completed =
    fresh && data && state === 'all'
      ? recent.keys.flatMap((key) => {
          const row = finishedTurn(key, data, projects.get(key.project), tasks.get(key.task), now)
          return row &&
            norm(row.project.name + ' · 第 ' + row.task.number + ' 轮 · ' + row.task.title).includes(words)
            ? [row]
            : []
        })
      : []
  const visible = [...latest, ...rest.slice(0, size)]
  if (preview.deck)
    return (
      <Preview
        preview={preview}
        archive={board.archive}
        local={false}
        rows={visible}
        epoch={gate.epoch}
        valid={
          fresh &&
          !busy &&
          (!data?.activeProject ||
            data.projects.some((m) => m.project === data.activeProject && (!now || m.until > now)))
        }
      />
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
    const prior = recent.keys[recentIndex(recent.keys, row)]
    return (
      <div key={task.id} className="qs-card" data-paused={paused}>
        <span className="qs-identity">
          <ProjectMark project={project} />
          <strong>{project.name}</strong>
          <span>第 {task.number} 轮</span>
        </span>
        <b>{task.title}</b>
        {prior && <Changes task={task} board={board} prior={prior} />}
        <div className="qs-meta">
          <span>{paused ? '已中断' : '进行中'}</span>
          <button
            className="qs-peek"
            aria-label={'任务速览 · ' + caption(row)}
            data-return={task.id === last}
            onClick={(e) => {
              if (!gate.current() || row.epoch !== gate.epoch) return
              scroll.current = e.currentTarget.closest('.popup-body')?.scrollTop ?? 0
              remember(task.id)
              ask(undefined)
              preview.show(visible, row)
            }}
          >
            <Eye size={15} />
            速览
          </button>
          <button
            className="qs-row"
            aria-label={'选择任务 · ' + caption(row)}
            title={caption(row)}
            data-return={task.id === last}
            onClick={() => {
              if (!gate.current() || row.epoch !== gate.epoch) return
              remember(task.id)
              ask(undefined)
              gate.clear()
              select(row)
            }}
          >
            {paused ? '定位原对话' : '接管任务'}
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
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
      <div className="qs-switch" ref={list}>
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
            <p className="ct-note">速览只看进展。选择任务并确认后才会切换。</p>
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
            {(latest.length > 0 || completed.length > 0) && (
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
                {latest.length > 0 && <div className="qs-cards">{latest.map(item)}</div>}
                {completed.length > 0 && (
                  <>
                    <h3>离开后已结束 · {completed.length}</h3>
                    <div className="qs-cards">
                      {completed.map((row) => (
                        <FinishedCard
                          key={row.task.id}
                          {...row}
                          board={board}
                          show={() => {
                            if (gate.current()) props.showResult(row.task)
                          }}
                        />
                      ))}
                    </div>
                  </>
                )}
                <small>
                  {clearing === recent.keys
                    ? '清空全部最近记录，不影响任务或授权。'
                    : '保留最近四个轮次。增量从离开时算起，刷新后清空。'}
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
            {!matches.length && !completed.length && (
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
