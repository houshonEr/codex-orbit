import { useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleX,
  Clock3,
  HelpCircle,
  Inbox,
  ReceiptText,
  RotateCw,
  X,
} from 'lucide-react'
import { type Project, type Board } from './model'
import { type Receipt, receiptActions, type useControl } from './controlState'
import { ProjectMark, Spinner } from './ui'
import { OrbitPlate } from './ControlParts'
import './ControlReceipts.css'

type Control = ReturnType<typeof useControl>
const labels = {
  received: '已收到',
  pending: '核对中',
  confirmed: '已核实',
  uncertain: '未核实',
  failed: '未送达',
}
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

export function Recheck({ gate, project }: { gate: Control; project: Project }) {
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
          {project.name} · {receiptActions[op]}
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
      </div>
    </div>
  )
}

export function ReceiptDesk({ gate, project, board }: { gate: Control; project: Project; board: Board }) {
  const [selected, choose] = useState<(typeof filters)[number]>('all')
  const [focus, show] = useState<string>()
  const stale = !!gate.status && (gate.status.channel !== gate.ledger || !gate.receipts)
  const entries = stale
    ? []
    : (gate.receipts ?? []).filter(
        (r) => Object.hasOwn(receiptActions, r.op) && Object.hasOwn(labels, r.state),
      )
  const found = entries.filter((r) => selected === 'all' || r.state === selected)
  const tasks = new Map(board.tasks.filter((t) => t.project === project.id).map((t) => [t.id, t]))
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
            {project.name}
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
      <Recheck gate={gate} project={project} />
      {stale ? (
        <p className="ct-alert" role="alert">
          原授权已结束或发生变化。请返回项目控制重新核对。
        </p>
      ) : !gate.status ? (
        gate.offline ? (
          !gate.delivery && (
            <div className="ct-alert" role="alert">
              <CircleAlert size={17} />
              暂时离线。正在重新连接电脑，不会重发任何操作。
            </div>
          )
        ) : (
          <Spinner label="正在核对回执" />
        )
      ) : (
        <div className="rc-grid">
          <aside className="ct-panel rc-filters">
            <h2>
              <ReceiptText size={17} />
              回执状态
            </h2>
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
                    <b>{entries.filter((r) => key === 'all' || r.state === key).length}</b>
                  </button>
                )
              })}
            </div>
          </aside>
          <section className="rc-list">
            <div className="rc-guide">
              <div className="ct-between">
                <strong>{gate.status.local ? '本机提交' : '本手机提交'} · 当前项目和授权</strong>
                {gate.checkedAt > 0 && <small>{stamp(gate.checkedAt)} 同步</small>}
              </div>
              <p>近 30 分钟最多保留 24 条。点开回执查看说明，未核实时请勿重复提交。</p>
            </div>
            {!found.length && (
              <section className="ct-panel hb-empty">
                <Inbox size={24} />
                <h2>{entries.length ? '没有匹配的回执' : '暂无操作回执'}</h2>
                {entries.length ? (
                  <button className="secondary" onClick={() => choose('all')}>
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
              const expanded = focus === r.id
              return (
                <article className="ct-panel rc-row" key={r.id} data-state={r.state}>
                  <button
                    aria-expanded={expanded}
                    className="rc-view"
                    onClick={() => show(expanded ? undefined : r.id)}
                  >
                    <span className="rc-name">
                      <b>{receiptActions[r.op]}</b>
                      <code>#{number(r.id)}</code>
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
      )}
    </div>
  )
}
