import { projectTitle } from './ProjectTitle'
import { useLayoutEffect, useState } from 'react'
import { Bell, BellRing, Check, ChevronRight, X } from 'lucide-react'
import { exactTurn } from './CommandLinks'
import type { HubGate, Row } from './ControlHub'
import type { Board } from './model'
import './SwitchWatch.css'

const temporaryBlocks = new Set([
  '此项目仍有控制任务或队列。',
  '电脑指定的对话不能由手机替换。',
  '正在核对上一次操作。',
  '另一设备正在使用手机控制。',
])
export const selectable = ({ turn, member }: Row) => turn.selectable && !!member.ticket

// A watch owns no ticket or row. Match the exact original turn and grant
// against the latest authorized candidates, independently of search filters.
// The source desktop may legitimately change while a PC binding is released.
function identity({ epoch, task, member, project }: Row) {
  return JSON.stringify([
    epoch,
    project.id,
    project.name,
    task.id,
    task.thread,
    task.number,
    task.started,
    task.title,
    task.state,
    member.mode,
    member.until,
    member.rights,
    member.trustedUntil,
    member.trustedRights,
  ])
}

export function useSwitchWatch(board: Board, gate: HubGate, candidates: Row[]) {
  const [key, track] = useState('')
  const available = (row: Row) =>
    !!gate.data?.serverTime &&
    gate.fresh &&
    !gate.busy &&
    row.epoch === gate.epoch &&
    row.member.rights?.includes('execute') &&
    (selectable(row) || temporaryBlocks.has(row.member.reason)) &&
    !!exactTurn(board, row.task)
  const found = key ? candidates.find((row) => identity(row) === key) : undefined
  const target = found && available(found) && gate.current() ? found : undefined
  // Invalidation is final. A later poll must not revive a hidden target.
  useLayoutEffect(() => {
    if (key && !target) track('')
  }, [key, target])
  const clear = () => track('')
  function button(row: Row) {
    if (!available(row) || selectable(row)) return null
    const held = target === row
    const text = held ? '已关注' : target ? '改为提醒此轮' : '可用时提醒我'
    return (
      <button
        type="button"
        className="sw-watch"
        aria-pressed={held}
        title={held ? '取消提醒' : '仅在本面板提醒，关闭或切到后台即停止'}
        aria-label={
          (held ? '取消此轮提醒' : text) +
          ' · ' +
          projectTitle(row.project) +
          ' · 第 ' +
          row.task.number +
          ' 轮 · ' +
          row.task.title
        }
        onClick={() => {
          if (!gate.current()) return
          track(held ? '' : identity(row))
        }}
      >
        {held ? <Check size={14} /> : <Bell size={14} />}
        {text}
      </button>
    )
  }
  return { target, button, clear }
}

export function WatchBar({
  row,
  visible,
  cancel,
  reveal,
  review,
}: {
  row: Row
  visible: boolean
  cancel: () => void
  reveal: () => void
  review: (row: Row) => void
}) {
  const ready = selectable(row)
  const Icon = ready ? BellRing : Bell
  return (
    <div className="sw-bar" data-state={ready ? 'ready' : 'waiting'} data-filtered={!visible}>
      <div role="status" aria-atomic="true">
        <strong>
          <Icon size={15} aria-hidden />
          {ready ? '已可选择' : '正在关注'}
          <span>{!visible ? '在筛选外' : ready ? '仍需手动确认' : '仅本面板前台提醒'}</span>
        </strong>
        {visible && (
          <p>
            {projectTitle(row.project)} · 第 {row.task.number} 轮 · {row.task.title}
          </p>
        )}
      </div>
      {!visible ? (
        <button className="sw-reveal" onClick={reveal}>
          查看目标
        </button>
      ) : (
        ready && (
          <button className="sw-review" onClick={() => review(row)}>
            核对任务
            <ChevronRight size={14} />
          </button>
        )
      )}
      <button className="sw-cancel" onClick={cancel} aria-label="取消提醒" title="取消提醒">
        <X size={16} />
      </button>
    </div>
  )
}
