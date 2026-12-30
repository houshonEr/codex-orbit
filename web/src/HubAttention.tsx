import { useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ListChecks, SlidersHorizontal, X } from 'lucide-react'
import type { HubFilter, Row } from './ControlHub'
import type { Task } from './model'
import './HubAttention.css'

export function stepPlan(task: Task) {
  const plan = task.brief
  return plan &&
    Number.isSafeInteger(plan.total) &&
    plan.total > 0 &&
    Number.isSafeInteger(plan.completed) &&
    plan.completed >= 0 &&
    plan.completed <= plan.total
    ? plan
    : undefined
}

// Use the computer's last sample throughout the list. A phone may have a
// different clock. A newer board can also arrive before the next hub reply.
function validTime(ms: number | undefined): ms is number {
  return ms !== undefined && Number.isSafeInteger(ms) && ms > 0 && ms <= 8.64e15
}
export function age(task: Task, now?: number) {
  return validTime(now) && validTime(task.updated) && task.updated <= now && !(task.started > task.updated)
    ? now - task.updated
    : undefined
}

export function lastUpdate(ms?: number) {
  if (ms === undefined) return '待同步'
  const minutes = Math.floor(ms / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  return Math.floor(minutes / 1440) + ' 天前'
}

// These conditions belong to this visit only. No rows, titles or timestamps
// survive a scope change. The status tabs keep their unfiltered counts.
export function useAttention() {
  const [open, expand] = useState(false)
  const [steps, setSteps] = useState(false)
  const [minutes, setMinutes] = useState(0)
  function clear() {
    setSteps(false)
    setMinutes(0)
  }
  return {
    open,
    expand,
    steps,
    setSteps,
    minutes,
    setMinutes,
    clear,
    active: steps || !!minutes,
    selectState: (state: HubFilter['state']) => {
      if (state === 'approval') {
        clear()
        expand(false)
      } else if (state === 'interrupted') setMinutes(0)
    },
    matches: ({ task, turn }: Row, now?: number) => {
      if (!steps && !minutes) return true
      if (task.state !== turn.state || (steps && !stepPlan(task))) return false
      if (!minutes) return true
      return turn.state === 'running' && !turn.approval && (age(task, now) ?? -1) >= minutes * 60000
    },
  }
}

export function Attention({
  focus,
  state,
  now,
  count,
  total,
  children,
}: {
  focus: ReturnType<typeof useAttention>
  state: HubFilter['state']
  now?: number
  count: number
  total: number
  children: ReactNode
}) {
  const { open, expand, steps, setSteps, minutes, setMinutes, active, clear } = focus
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const running = state === 'all' || state === 'running'
  const summary = [steps && '有步骤', minutes && '未更新 ≥ ' + minutes + ' 分钟'].filter(Boolean).join(' · ')
  return (
    <div
      className="ha-tools"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          expand(false)
          trigger.current?.focus()
        }
      }}
    >
      <div className="ha-line">
        {children}
        <button
          ref={trigger}
          className="ha-toggle"
          type="button"
          title={state === 'approval' ? '待审批任务不按进度筛选' : '专注筛选'}
          disabled={state === 'approval'}
          aria-label="专注筛选"
          aria-expanded={open}
          aria-controls={id}
          data-active={active}
          onClick={() => expand(!open)}
        >
          <SlidersHorizontal size={16} aria-hidden />
          <span>专注筛选</span>
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      <div className="ha-panel" id={id} hidden={!open && !active} data-open={open}>
        {open && (
          <>
            <button className="ha-steps" type="button" aria-pressed={steps} onClick={() => setSteps(!steps)}>
              <ListChecks size={16} aria-hidden />
              有步骤
            </button>
            {running && (
              <div role="group" className="ha-times" aria-label="未更新时长">
                <span>未更新</span>
                {[10, 30, 60].map((n) => (
                  <button
                    type="button"
                    key={n}
                    aria-label={'未更新至少 ' + n + ' 分钟'}
                    aria-pressed={minutes === n}
                    disabled={!validTime(now) && minutes !== n}
                    onClick={() => setMinutes(minutes === n ? 0 : n)}
                  >
                    ≥ {n} 分钟
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <div className="ha-summary">
          <span role="status">
            <b>
              {count} / {total} 项
            </b>
            {!open && summary}
          </span>
          {active && (
            <button
              type="button"
              aria-label="清除专注筛选"
              onClick={() => {
                clear()
                trigger.current?.focus()
              }}
            >
              <X size={14} aria-hidden />
              清除
            </button>
          )}
        </div>
        {open && (
          <p>
            {!running
              ? '可筛选有明确计划步骤的中断任务。'
              : !validTime(now)
                ? '等待电脑同步时间，暂无法按时长筛选。'
                : '时长按电脑时间计算，跳过已中断和待审批的任务。'}
          </p>
        )}
      </div>
    </div>
  )
}
