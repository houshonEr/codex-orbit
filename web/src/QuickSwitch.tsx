import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Eye,
  History,
  ListFilter,
  Pin,
  Radio,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { hubRows, Switch, useHub, type Row } from './ControlHub'
import { exactTurn } from './CommandLinks'
import { HubSync } from './HubSync'
import { homeProjectLabels, projectStamp } from './ProjectTitle'
import { SwitchScope } from './SwitchScope'
import { WatchBar, selectable as ready, useSwitchWatch } from './SwitchWatch'
import { useHeldProgress } from './HeldProgress'
import { PinButton, usePinned, type PinProps } from './HubPins'
import { Preview, previewKey, usePreview } from './HubPreview'
import { usePreviewLocate } from './PreviewLocate'
import { switchReason } from './Readiness'
import { temporaryMember } from './TemporaryControl'
import type { Board, Task } from './model'
import { Changes, FinishedCard, finishedTurn } from './Away'
import type { Status } from './controlState'
import { Choice, Sheet } from './ControlParts'
import { ProjectMark } from './ui'
import { recentIndex, type Recent } from './recentTurns'
import { turnHint, turnSearch } from './turnSearch'
import './QuickSwitch.css'

type Props = PinProps & {
  board: Board
  recent: Recent
  showResult: (task: Task) => void
  onChange: () => void
  open: (project: string, result?: Status, viewOnly?: boolean) => void
  close: () => void
}
const filters = { all: '全部', running: '进行中', interrupted: '已中断' }
const limit = 16
const turnKey = ({ task }: Row) =>
  JSON.stringify([task.project, task.id, task.thread, task.number, task.started])
const returnKey = (row: Row) => JSON.stringify([previewKey(row), projectStamp(row.project), row.task.title])

export function QuickSwitch(props: Props) {
  const { recent, board, close } = props
  const gate = useHub({ ...props, local: false })
  const saved = usePinned({ ...props, local: false }, gate)
  const { data, fresh, busy, read, error } = gate
  const [review, select] = useState<Row>()
  const [query, search] = useState('')
  const [state, filter] = useState<keyof typeof filters>('all')
  const [scope, choose] = useState('')
  const [overview, disclose] = useState(false)
  const [only, narrow] = useState(false)
  const [focusPin, focus] = useState('')
  const [size, more] = useState(limit)
  const [clearing, ask] = useState<Recent['keys']>()
  useEffect(() => {
    if (!fresh) ask(undefined)
  }, [fresh])
  const [cleared, notify] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [last, remember] = useState('')
  const [expanded, toggle] = useState(false)
  const [blockedLimit, expand] = useState(limit)
  const preview = usePreview()
  const location = usePreviewLocate(preview, gate)
  const list = useRef<HTMLDivElement>(null)
  const scroll = useRef<number>(undefined)
  // The confirmation replaces the whole list. Restore only the reviewed
  // turn, never the item that happens to occupy its previous position.
  const reviewScroll = useRef<number>(undefined)
  const [returned, mark] = useState<{ key: string; epoch: number }>()
  const target = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!returned) return
    const button = target.current
    const body = list.current?.closest<HTMLElement>('.popup-body')
    const top = reviewScroll.current
    reviewScroll.current = undefined
    if (!body || !button?.isConnected || !gate.current() || returned.epoch !== gate.epoch) {
      mark(undefined)
      return
    }
    if (top === undefined) return
    body.scrollTop = top
    button.focus({ preventScroll: true })
    const bounds = body.getBoundingClientRect()
    const card = button.closest('.qs-card') ?? button
    const rect = card.getBoundingClientRect()
    if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)
      (rect.height > bounds.height ? button : card).scrollIntoView({ block: 'center', inline: 'nearest' })
  })
  useEffect(() => {
    if (!returned) return
    const timer = window.setTimeout(() => mark(undefined), 2400)
    return () => window.clearTimeout(timer)
  }, [returned])
  // A keyboard pin can move a card to another section. Keep focus on that
  // exact turn, or return to the filters if it left this view.
  useLayoutEffect(() => {
    if (!focusPin) return
    const target =
      list.current?.querySelector<HTMLButtonElement>('[data-pin-return="true"] .hp-pin:enabled') ??
      input.current
    target?.focus()
    focus('')
  }, [focusPin])
  useLayoutEffect(() => {
    if (preview.deck || scroll.current === undefined) return
    const body = list.current?.closest('.popup-body')
    if (body) body.scrollTop = scroll.current
    list.current
      ?.querySelector<HTMLButtonElement>('.qs-peek[data-return="true"]')
      ?.focus({ preventScroll: true })
    scroll.current = undefined
  }, [preview.deck])
  const now = data?.serverTime ?? 0
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const tasks = new Map(board.tasks.map((t) => [t.id, t]))
  const choices =
    fresh && data
      ? data.projects.flatMap((member) => {
          const p = projects.get(member.project)
          return p && p.id !== 'unassigned' && (!now || member.until > now) ? [p] : []
        })
      : []
  const unavailable = !!scope && !choices.some((p) => p.id === scope)
  const all = data
    ? hubRows(data, projects, tasks, gate.epoch).filter((r) => !now || r.member.until > now)
    : []
  const current = all.find(
    (r) => r.turn.current && r.task.id === data?.activeTask && r.project.id === data?.activeProject,
  )
  const temp = data && temporaryMember(data)
  const candidates = fresh
    ? all.filter(
        ({ turn, member, task }) =>
          !turn.current &&
          task.id !== data?.activeTask &&
          ['trusted', 'active', 'temporary'].includes(member.mode) &&
          turn.state === task.state,
      )
    : []
  const watch = useSwitchWatch(board, gate, candidates)
  const heldProgress = useHeldProgress(board, gate, candidates, turnKey)
  if (review && data)
    return (
      <Switch
        gate={gate}
        row={review}
        data={data}
        close={(returnToRow) => {
          if (returnToRow) mark({ key: returnKey(review), epoch: review.epoch })
          else reviewScroll.current = undefined
          gate.clear()
          select(undefined)
        }}
        active={current}
        temporaryProject={temp && projects.get(temp.project)}
        sourceProject={projects.get(data.activeProject)}
        latestTask={exactTurn(board, review.task)}
      />
    )
  const match = turnSearch(query, 'switch')
  const label = homeProjectLabels(board)
  const caption = ({ project, task }: Row) =>
    label(project.id, project.name) + ' · 第 ' + task.number + ' 轮 · ' + task.title
  const inScope = (id: string) => !scope || (!unavailable && scope === id)
  // The overview uses the same turn filters across *all* authorized projects,
  // before the project selection, pins, history and pagination split the list.
  const filtered = candidates.filter(
    (r) => (!only || saved.has(r)) && (state === 'all' || state === r.turn.state) && match(r),
  )
  const matches = filtered.filter((r) => inScope(r.project.id))
  // Pinned turns keep their manual order and their previous-turn delta. A
  // blocked pin must never inherit the actions of its former, ready row.
  const pinned = saved.rows(matches)
  const pinCount = saved.rows(all).length
  const pinnedReady = pinned.filter(ready)
  const unpinned = matches.filter((r) => !saved.has(r))
  const found = unpinned.filter(ready)
  const blocked = unpinned.filter((r) => !ready(r))
  const showBlocked = (!found.length && !pinnedReady.length) || expanded
  const latest = recent.keys.flatMap((_, i) => found.filter((r) => recentIndex(recent.keys, r) === i))
  const rest = found
    .filter((r) => recentIndex(recent.keys, r) < 0)
    .sort(
      (a, b) =>
        Number(b.turn.state === 'running') - Number(a.turn.state === 'running') ||
        b.task.updated - a.task.updated,
    )
  const completed =
    fresh && data && state === 'all' && !only
      ? recent.keys.flatMap((key) => {
          if (!inScope(key.project)) return []
          const row = finishedTurn(key, data, projects.get(key.project), tasks.get(key.task), now)
          return row && match(row) ? [row] : []
        })
      : []
  const visible = [...pinnedReady, ...latest, ...rest.slice(0, size)]
  if (preview.deck)
    return (
      <Preview
        preview={preview}
        board={board}
        local={false}
        quick
        list
        locate={(row) => {
          if (location.locate(row)) scroll.current = undefined
        }}
        rows={visible}
        gate={gate}
        valid={
          fresh &&
          !busy &&
          (!data?.activeProject ||
            data.projects.some((m) => m.project === data.activeProject && (!now || m.until > now)))
        }
      />
    )
  function reset() {
    mark(undefined)
    more(limit)
    expand(limit)
    toggle(false)
    ask(undefined)
    notify(false)
  }
  function chooseProject(id: string) {
    if (!gate.current() || (id && !choices.some((p) => p.id === id))) return
    choose(id)
    disclose(false)
    reset()
  }
  function reviewTarget(row: Row) {
    if (!gate.current() || row.epoch !== gate.epoch || !ready(row)) return
    reviewScroll.current = list.current?.closest('.popup-body')?.scrollTop ?? 0
    mark(undefined)
    watch.clear()
    remember(turnKey(row))
    ask(undefined)
    gate.clear()
    select(row)
  }
  const pin = (row: Row) => (
    <span className="qs-pin" data-pin-return={turnKey(row) === focusPin}>
      <PinButton
        row={row}
        saved={saved}
        changed={(keyboard) => {
          ask(undefined)
          notify(false)
          if (keyboard) focus(turnKey(row))
        }}
      />
    </span>
  )
  const held = (row: Row) => (
    <div key={row.task.id} className="qs-held" data-pinned={saved.has(row)}>
      <div className="qs-identity">
        <strong>{label(row.project.id, row.project.name)}</strong>
        <span>第 {row.task.number} 轮</span>
        {saved.has(row) && <span className="qs-badge">暂不可接管</span>}
        {pin(row)}
      </div>
      <b>{row.task.title}</b>
      {heldProgress(row)}
      <p>{switchReason(row.member.reason)}</p>
      {watch.button(row)}
    </div>
  )
  const item = (row: Row) => {
    if (!ready(row)) return held(row)
    const { task, turn, project } = row
    const paused = turn.state === 'interrupted'
    const located = !!returned && returned.epoch === row.epoch && returned.key === returnKey(row)
    const prior = recent.keys[recentIndex(recent.keys, row)]
    return (
      <div key={task.id} className="qs-card" data-paused={paused} data-pinned={saved.has(row)}>
        <span className="qs-identity">
          <ProjectMark project={project} />
          <strong>{label(project.id, project.name)}</strong>
          <span>第 {task.number} 轮</span>
          {prior && saved.has(row) && <span className="qs-badge">最近接管</span>}
          {pin(row)}
        </span>
        <b>{task.title}</b>
        {prior && <Changes task={task} board={board} prior={prior} />}
        <div className="qs-meta">
          <span>{paused ? '已中断' : '进行中'}</span>
          <button
            className="qs-peek"
            {...location.trigger(row)}
            aria-label={'任务速览 · ' + caption(row)}
            data-return={turnKey(row) === last}
            onClick={(e) => {
              if (!gate.current() || row.epoch !== gate.epoch) return
              scroll.current = e.currentTarget.closest('.popup-body')?.scrollTop ?? 0
              watch.clear()
              remember(turnKey(row))
              ask(undefined)
              preview.show(visible, row)
            }}
          >
            <Eye size={15} />
            速览
          </button>
          <button
            className="qs-row"
            ref={located ? target : undefined}
            aria-label={'选择任务 · ' + caption(row)}
            title={caption(row)}
            data-located={located || undefined}
            onClick={() => reviewTarget(row)}
          >
            {paused ? '定位原对话' : '接管任务'}
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    )
  }
  const history = latest.length > 0 || completed.length > 0
  const pinnedHistory = pinnedReady.some((row) => recentIndex(recent.keys, row) >= 0)
  const controls =
    clearing === recent.keys ? (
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
    )
  return (
    <Sheet
      title="跨项目切换"
      icon={ArrowRightLeft}
      close={close}
      busy={busy}
      error={gate.offline ? undefined : error}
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
                当前接管 · {label(current.project.id, current.project.name)} · 第 {current.task.number} 轮
              </span>
              <b>{current.task.title}</b>
            </div>
            {current.turn.state === current.task.state && pin(current)}
          </div>
        )}
        <HubSync phase={gate.phase} fresh={fresh}>
          {pinCount
            ? '速览只看进展。选择任务并确认后才会切换。'
            : '点图钉可固定 4 项。选择任务并确认后才会切换。'}
        </HubSync>
        {!fresh ? (
          gate.offline ? (
            <p role="status" className="ct-note">
              重新连线后才能选择其他任务。
            </p>
          ) : null
        ) : (
          <>
            <div className="qs-tools">
              <label className="qs-search">
                <Search size={16} />
                <input
                  ref={input}
                  type="text"
                  inputMode="search"
                  aria-label="搜索可接管任务"
                  aria-description={turnHint}
                  title={turnHint}
                  autoComplete="off"
                  placeholder="多词用空格分隔"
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
              <Choice title="筛选切换项目" selected={unavailable ? 'removed' : scope} select={chooseProject}>
                <option value="">全部项目</option>
                {unavailable && (
                  <option value="removed" disabled>
                    项目已失效
                  </option>
                )}
                {choices.map((p) => (
                  <option value={p.id} key={p.id}>
                    {label(p.id, p.name)}
                  </option>
                ))}
              </Choice>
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
              <button
                type="button"
                className="qs-only"
                aria-pressed={only}
                disabled={!only && !pinCount}
                onClick={() => {
                  narrow(!only)
                  reset()
                }}
              >
                <Pin size={14} aria-hidden="true" />
                仅看固定
              </button>
            </div>
            {(choices.length > 1 || scope) && (
              <SwitchScope
                projects={choices}
                label={label}
                rows={filtered}
                filtered={!!query.trim() || state !== 'all' || only}
                current={current?.project.id}
                temporary={temp?.project}
                retained={!!temp && temp.project !== data?.activeProject}
                scope={scope}
                select={chooseProject}
                open={overview}
                toggle={() => disclose(!overview)}
              />
            )}
            {watch.target && (
              <WatchBar
                row={watch.target}
                visible={matches.includes(watch.target)}
                cancel={watch.clear}
                reveal={() => {
                  if (!gate.current() || !watch.target) return
                  search('')
                  filter('all')
                  choose(watch.target.project.id)
                  narrow(false)
                  reset()
                }}
                review={reviewTarget}
              />
            )}
            {cleared && (
              <p className="ct-note" role="status">
                最近记录已清空。原任务、固定列表和授权保持不变。
              </p>
            )}
            {!!pinned.length && (
              <section aria-label="已固定">
                <div className="qs-head">
                  <h3>
                    <Pin size={15} />
                    已固定 · {pinned.length}
                  </h3>
                  {pinnedHistory && !history ? (
                    controls
                  ) : (
                    <small>
                      {current && saved.has(current) ? '含当前任务' : '与任务台共享'} · 共 {pinCount}/
                      {saved.limit}
                    </small>
                  )}
                </div>
                <div className="qs-cards">{pinned.map(item)}</div>
                <small role="status">
                  {pinnedHistory && !history && clearing === recent.keys
                    ? '清空全部最近记录，固定任务和授权不变。'
                    : saved.full
                      ? '已固定 4 项，先取消一项再添加。刷新后清空。'
                      : pinnedHistory
                        ? '最近接管的固定任务只显示在这里，刷新后清空。'
                        : '固定只在本次控制页保留，刷新后清空。'}
                </small>
              </section>
            )}
            {history && (
              <section aria-label="最近接管">
                <div className="qs-head">
                  <h3>
                    <History size={15} />
                    最近接管
                  </h3>
                  {controls}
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
                          project={{ ...row.project, name: label(row.project.id, row.project.name) }}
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
                {found.length + pinnedReady.length > 0 ? (
                  <button className="secondary" aria-expanded={showBlocked} onClick={() => toggle(!expanded)}>
                    {showBlocked ? '收起' : '查看'}暂不可接管的任务 · {blocked.length}
                  </button>
                ) : (
                  <h3>暂不可接管 · {blocked.length}</h3>
                )}
                {showBlocked && (
                  <>
                    {blocked.slice(0, blockedLimit).map(held)}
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
                <strong>
                  {unavailable
                    ? '该项目已不在当前授权范围'
                    : only
                      ? '没有符合筛选条件的其他固定任务'
                      : candidates.length
                        ? '没有符合筛选条件的任务'
                        : '暂无其他可切换任务'}
                </strong>
                {candidates.length || scope || only || query || state !== 'all' ? (
                  <button
                    className="secondary"
                    onClick={() => {
                      search('')
                      choose('')
                      narrow(false)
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
