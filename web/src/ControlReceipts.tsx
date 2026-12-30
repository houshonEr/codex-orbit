import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleX,
  Clock3,
  HelpCircle,
  Inbox,
  LocateFixed,
  ReceiptText,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { type Project, type Board, type Task } from './model'
import {
  type Receipt,
  receiptActions,
  receiptLabels as labels,
  validReceipt,
  type useControl,
} from './controlState'
import { ProjectMark, Spinner } from './ui'
import { OrbitPlate } from './ControlParts'
import { projectTitle } from './ProjectTitle'
import './ControlReceipts.css'

type Control = ReturnType<typeof useControl>
const symbols = {
  received: Inbox,
  pending: Clock3,
  confirmed: CheckCircle2,
  uncertain: HelpCircle,
  failed: CircleX,
}
const filters = ['all', 'confirmed', 'pending', 'received', 'uncertain', 'failed'] as const
const number = (id: string) => id.slice(-8).toUpperCase()
const stamp = (value: number) =>
  new Date(value).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
function explanation(r: Receipt) {
  if (r.state === 'failed') return '本次操作明确未送达。请检查电脑状态。'
  if (r.state === 'uncertain') return '未能确认执行结果。请在原任务中核对，勿重复提交。'
  if (r.state === 'pending') return '电脑正在核对本次操作。请等待更新，勿重复提交。'
  if (r.state === 'received') return '电脑上的星轨已收到请求。排队和提交不代表执行完成。'
  switch (r.op) {
    case 'respond':
    case 'desktop/decide':
      return '已观察到提交或原请求消失。后续执行结果请在原任务核对。'
    case 'desktop/suspend':
    case 'interrupt':
    case 'suspend':
      return '本轮已中断。已产生的更改仍然保留。'
    case 'desktop/steer':
    case 'steer':
      return '已核实追加指令送达。请在任务中查看后续进度。'
    case 'desktop/locate':
    case 'desktop/reveal':
    case 'desktop/restore':
      return '已观察到桌面窗口变化。请核对当前对话。'
    case 'attach':
    case 'desktop/join':
      return '已核实本轮接入。审批或答复仍需单独处理。'
    default:
      return '已核实本轮启动。任务是否完成请以实际进度为准。'
  }
}
export function ReceiptEntry({ gate }: { gate: Control }) {
  if (!gate.receipts && !gate.delivery) return null
  return (
    <button
      className="secondary rc-open"
      aria-label="操作回执"
      disabled={gate.busy}
      onClick={() => gate.receiptsPage(true)}
    >
      <ReceiptText size={16} />
      操作回执
    </button>
  )
}

export function Recheck({
  gate,
  project,
  locate,
  collision,
}: {
  gate: Control
  project: Project
  locate?: () => void
  collision?: boolean
}) {
  const data = gate.delivery
  if (!data) return null
  const { state, receipt, id, op } = data
  const Icon = state === 'offline' || state === 'unknown' ? CircleAlert : symbols[state]
  const title =
    state === 'offline'
      ? '连接中断，正在重连'
      : state === 'unknown'
        ? '未核实 · 未查到匹配回执'
        : labels[state]
  return (
    <div className="ct-panel rc-recheck" role="status" data-state={state}>
      <div className="ct-between">
        <h2>
          <Icon size={18} />
          {title}
        </h2>
        <button className="icon-btn" aria-label="收起核对提示" onClick={gate.dismissDelivery}>
          <X size={15} />
        </button>
      </div>
      <div className="rc-subject">
        <ProjectMark project={project} />
        <strong>
          {projectTitle(project)} · {receiptActions[op]}
        </strong>
        <code>#{number(id)}</code>
      </div>
      {receipt ? (
        <p className="ct-receipt">
          {op === 'send' && ['confirmed', 'received'].includes(state) && '已核实电脑收到了任务。'}
          {explanation(receipt)}
        </p>
      ) : (
        <p>未收到回执，无法确认操作是否送达。请勿重发，先核对原任务。</p>
      )}
      {collision && (
        <span className="rc-collision">
          {locate
            ? '多条回执尾号相同，已按完整编号和操作匹配。'
            : '有其他回执与本次尾号相同，不能据此确认送达。'}
        </span>
      )}
      <div className="ct-between">
        <span className="ct-note">
          {state !== 'offline' && gate.checkedAt
            ? '查询于 ' + stamp(gate.checkedAt) + ' · '
            : '只查询原编号 · '}
          不会重发
        </span>
        {gate.ledger === undefined && (
          <button
            className="secondary"
            aria-busy={gate.checking}
            disabled={gate.busy || gate.checking}
            onClick={gate.recheck}
          >
            <RotateCw size={15} />
            重新核对
          </button>
        )}
        {locate && (
          <button type="button" className="secondary rc-locate" onClick={locate}>
            <LocateFixed size={16} />
            定位本次操作
          </button>
        )}
      </div>
    </div>
  )
}

type Desk = { gate: Control; project: Project; board: Board }

// The controller already refreshes on return. Wait for that read before
// restoring any rows, without issuing another request from this screen.
function useSuspended(checkedAt: number) {
  const [away, setAway] = useState<boolean | number>(() => document.hidden || !navigator.onLine)
  useEffect(() => {
    const hide = () => setAway(true)
    const revisit = () =>
      document.hidden || !navigator.onLine ? hide() : setAway((old) => (old === true ? checkedAt : old))
    window.addEventListener('offline', hide)
    window.addEventListener('online', revisit)
    document.addEventListener('visibilitychange', revisit)
    return () => {
      window.removeEventListener('offline', hide)
      window.removeEventListener('online', revisit)
      document.removeEventListener('visibilitychange', revisit)
    }
  }, [checkedAt])
  return away === true || away === checkedAt
}

export function ReceiptDesk({ gate, project, board }: Desk) {
  const suspended = useSuspended(gate.checkedAt)
  const stale =
    !!gate.status &&
    (gate.status.project !== project.id || gate.status.channel !== gate.ledger || !gate.receipts)
  return (
    <div className="rc-page hb-page">
      <header className="ct-hero rc-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" /> DELIVERY LOG
          </span>
          <h1>操作回执</h1>
          <span className="ct-line ct-note">
            <ProjectMark project={project} />
            {projectTitle(project)}
          </span>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          <button className="secondary" onClick={() => gate.receiptsPage(false)}>
            <ArrowLeft size={15} />
            返回
          </button>
          <button
            className="primary"
            aria-busy={gate.checking}
            disabled={gate.busy || gate.checking}
            onClick={gate.recheck}
          >
            <RotateCw size={15} />
            重新核对
          </button>
        </div>
      </header>
      {stale ? (
        <p className="ct-alert" role="alert">
          原授权已结束或发生变化。请返回项目控制重新核对。
        </p>
      ) : suspended ? (
        <p className="ct-alert" role="status">
          等待重新连接并核对本次授权。未核实前请勿重复提交。
        </p>
      ) : !gate.status ? (
        gate.offline ? (
          gate.delivery ? (
            <Recheck gate={gate} project={project} />
          ) : (
            <div className="ct-alert" role="alert">
              <CircleAlert size={17} />
              暂时离线。正在重新连接电脑，不会重发任何操作。
            </div>
          )
        ) : (
          <Spinner label="正在核对回执" />
        )
      ) : (
        <ReceiptList gate={gate} project={project} board={board} records={gate.receipts!} />
      )}
    </div>
  )
}

const identity = (r: Receipt) => [r.id, r.op, r.created].join(':')
const normalize = (s: string) => s.normalize('NFKC').toUpperCase()
function matches(r: Receipt, task: Task | undefined, words: string[]) {
  const code = number(r.id)
  const text = normalize(receiptActions[r.op] + ' ' + (task?.title || '项目操作'))
  return words.every((word) => {
    const turn = word.match(/^第?(\d+)轮$/)
    if (turn) return task?.number === Number(turn[1])
    if (word.startsWith('#')) return word.length > 1 && code.endsWith(word.slice(1))
    return text.includes(word) || code.includes(word)
  })
}

function ReceiptList({ gate, project, board, records }: Desk & { records: Receipt[] }) {
  const [selected, choose] = useState<(typeof filters)[number]>('all')
  const [query, search] = useState('')
  const [focus, show] = useState<string>()
  const [jump, move] = useState(0)
  const target = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const tasks = useMemo(() => {
    const index = new Map<string, Task | undefined>()
    for (const task of board.tasks) {
      if (task.id && task.project === project.id) index.set(task.id, index.has(task.id) ? undefined : task)
    }
    return index
  }, [board.tasks, project.id])

  // Only the original complete id is authoritative. Never resolve a
  // duplicate by order, by a title, or by narrowing the visible results.
  const entries = records.filter(
    (r) => validReceipt(r) && records.filter((other) => other?.id === r.id).length === 1,
  )
  const original = gate.delivery
  const exact =
    original?.receipt && original.channel === gate.ledger
      ? entries.find((r) => r.id === original.id && r.op === original.op)
      : undefined
  const shared = (id: string) => entries.some((r) => r.id !== id && number(r.id) === number(id))
  const words = normalize(query)
    .replace(/第\s*(\d+)\s*轮/g, '第$1轮')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const results = entries.filter((r) => matches(r, tasks.get(r.task), words))
  const found = results.filter((r) => selected === 'all' || r.state === selected)
  const reset = () => {
    choose('all')
    search('')
    show(undefined)
  }
  const clear = () => {
    reset()
    input.current?.focus({ preventScroll: true })
  }
  const locate =
    exact &&
    (() => {
      reset()
      show(identity(exact))
      move((n) => n + 1)
    })
  useLayoutEffect(() => {
    if (!jump || !target.current) return
    target.current.focus({ preventScroll: true })
    target.current.closest('article')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [jump])
  useEffect(() => {
    if (focus && !entries.some((r) => identity(r) === focus)) show(undefined)
  }, [focus, entries])

  return (
    <>
      <Recheck gate={gate} project={project} locate={locate} collision={original && shared(original.id)} />
      {entries.length !== records.length && (
        <div className="ct-alert" role="alert">
          已隐藏编号重复或信息不完整的回执。请重新核对，未核实前请勿重复提交。
        </div>
      )}
      <div className="rc-grid">
        <aside className="ct-panel rc-filters">
          <h2>
            <ReceiptText size={17} />
            回执状态
          </h2>
          <label className="rc-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              ref={input}
              value={query}
              placeholder="任务、轮次、操作或短编号"
              aria-label="搜索操作回执"
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                search(event.target.value)
                show(undefined)
              }}
            />
          </label>
          <div role="group" aria-label="筛选回执状态" className="rc-tabs">
            {filters.map((key) => {
              const label = key === 'all' ? '全部' : labels[key]
              const Icon = key === 'all' ? ReceiptText : symbols[key]
              return (
                <button
                  key={key}
                  aria-label={label}
                  data-state={key}
                  aria-pressed={selected === key}
                  onClick={() => {
                    choose(key)
                    show(undefined)
                  }}
                >
                  <Icon size={16} />
                  {label}
                  <b>{results.filter((r) => key === 'all' || r.state === key).length}</b>
                </button>
              )
            })}
          </div>
          {(query || selected !== 'all') && (
            <div className="ct-between rc-filtered">
              <span role="status">
                匹配 {found.length} / {entries.length} 条
              </span>
              <button type="button" onClick={clear}>
                清除筛选
              </button>
            </div>
          )}
        </aside>
        <section className="rc-list">
          <div className="rc-guide">
            <div className="ct-between">
              <strong>{gate.status?.local ? '本机提交' : '本手机提交'} · 当前项目和授权</strong>
              {gate.checkedAt > 0 && <small>{stamp(gate.checkedAt)} 同步</small>}
            </div>
            <p>近 30 分钟最多保留 24 条。点开回执查看说明，未核实时请勿重复提交。</p>
          </div>
          {!found.length && (
            <section className="ct-panel hb-empty">
              <Inbox size={24} />
              <h2>{entries.length ? '没有匹配的回执' : '暂无操作回执'}</h2>
              {entries.length ? (
                <button className="secondary" onClick={clear}>
                  显示全部
                </button>
              ) : (
                <p className="ct-note">新的任务、指令、审批或答复送到电脑后，会显示在这里。</p>
              )}
            </section>
          )}
          {found.map((r) => {
            const task = tasks.get(r.task)
            const Icon = symbols[r.state]
            const expanded = focus === identity(r)
            const current = r === exact
            return (
              <article
                className="ct-panel rc-row"
                key={identity(r)}
                data-state={r.state}
                data-original={current || undefined}
              >
                <button
                  ref={current ? target : undefined}
                  aria-expanded={expanded}
                  className="rc-view"
                  onClick={() => show(expanded ? undefined : identity(r))}
                >
                  <span className="rc-name">
                    {current && (
                      <span className="rc-badge">
                        <LocateFixed size={13} />
                        本次操作
                      </span>
                    )}
                    <b>{receiptActions[r.op]}</b>
                    <code>#{number(r.id)}</code>
                    {shared(r.id) && <small className="rc-collision">同尾号</small>}
                  </span>
                  <span className="rc-status">
                    <Icon size={15} />
                    {labels[r.state]}
                  </span>
                  <span className="rc-task">
                    {task ? '第 ' + task.number + ' 轮 · ' + task.title : '项目操作'}
                  </span>
                  <span className="rc-when">
                    <time>{stamp(r.created)}</time>
                    <ChevronDown size={14} />
                  </span>
                </button>
                {(expanded || ['uncertain', 'failed', 'pending'].includes(r.state)) && (
                  <p className="rc-caption">{explanation(r)}</p>
                )}
                {expanded && (
                  <div className="ct-between ct-note">
                    <span>提交 {stamp(r.created)}</span>
                    <span>更新 {stamp(r.updated)}</span>
                  </div>
                )}
              </article>
            )
          })}
        </section>
      </div>
    </>
  )
}
