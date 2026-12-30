import { projectTitle } from './ProjectTitle'
import { useEffect, useLayoutEffect, useState } from 'react'
import { CircleCheck, CircleHelp, Monitor, ScanLine, WifiOff } from 'lucide-react'
import type { Hub, HubGate, Row } from './ControlHub'
import { fullDate, type Task } from './model'
import './SwitchReceipt.css'

// Only the offer captured before submission can identify this selection.
// Polling may already have issued a new ticket and ref for the same task.
function inspect(gate: HubGate, row: Row, hub: Hub, latest?: Task) {
  if (gate.phase === 'expired') return { state: 'unverified' } as const
  if (!gate.fresh || !gate.current()) return { state: gate.offline ? 'offline' : 'reading' } as const
  const { task, project, turn, member: original } = row
  const member = hub.projects.find((m) => m.project === project.id)
  if (
    hub.local ||
    !member ||
    !member.rights.includes('execute') ||
    gate.visibleProject(project.id)?.name !== project.name ||
    projectTitle(gate.visibleProject(project.id)) !== projectTitle(project) ||
    !latest ||
    latest.archived ||
    latest.id !== task.id ||
    latest.id !== turn.task ||
    latest.project !== project.id ||
    latest.thread !== task.thread ||
    latest.number !== task.number ||
    latest.title !== task.title ||
    latest.started !== task.started ||
    latest.state !== turn.state
  )
    return { state: 'scope' } as const
  if (!original.switchRef) return { state: 'legacy' } as const
  const receipt = hub.lastSwitch
  const now = hub.serverTime
  if (
    !now ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(member.until) ||
    !receipt ||
    !/^[\da-f]{24}$/.test(original.switchRef) ||
    receipt.ref !== original.switchRef ||
    !Number.isSafeInteger(receipt.received) ||
    receipt.received <= 0 ||
    receipt.received > now ||
    receipt.project !== project.id ||
    receipt.task !== task.id ||
    hub.activeProject !== project.id ||
    hub.activeTask !== task.id ||
    !['active', 'temporary'].includes(member.mode) ||
    !member.tasks.some((t) => t.task === task.id && t.current && t.state === turn.state)
  )
    return { state: 'unverified' } as const
  // Count from the start of the read, not the local phone's wall clock.
  const deadline = gate.sampled + (Math.min(member.until, receipt.received + 30 * 60 * 1000) - now)
  if (performance.now() >= deadline) return { state: 'unverified' } as const
  return { state: 'received', deadline, received: receipt.received } as const
}

function windowInfo(hub: Hub, row: Row) {
  const report = hub.readiness
  const desktop = report?.desktop
  if (report?.installed && report.listener && desktop?.mobile) {
    if (desktop.state === 'checking' || desktop.state === 'sending')
      return ['checking', '正在核对桌面窗口', '请等待电脑核对原对话。暂时不用再选任务。']
    const locked = desktop.condition === 'locked'
    const ready = locked ? report.lockAccess && desktop.lockReady : ['', 'ok'].includes(desktop.condition)
    if (
      ready &&
      desktop.state === 'paused' &&
      row.turn.state === 'interrupted' &&
      desktop.capabilities.includes('recover')
    )
      return ['paused', '原对话已定位，本轮已中断', '如需继续，请在控制页另行确认恢复，在原对话开启下一轮。']
    if (
      ready &&
      desktop.state === 'ready' &&
      row.turn.state === 'running' &&
      desktop.capabilities.some((c) => ['steer', 'suspend', 'approve'].includes(c))
    )
      return [
        'ready',
        '桌面窗口已就绪',
        locked ? '电脑仍锁定。可在控制页逐项核对并确认操作。' : '请在控制页核对当前轮次并确认所需操作。',
      ]
    if (desktop.condition === 'draft')
      return ['manual', '桌面窗口需检查', '原窗口有草稿或附件，请在电脑上先保存并处理。']
  }
  return ['manual', '桌面窗口需检查', '尚未核实窗口是否就绪。请查看控制页提示，必要时在电脑上核对原对话。']
}

const hints = {
  reading: ['正在查询电脑记录', '正在核对当前授权和轮次。请稍候。'],
  offline: ['暂时无法连接电脑', '请保留此页，恢复连接后会再查一次电脑记录。请勿重复提交。'],
  legacy: ['当前版本无法核对', '电脑没有提供这次选择的核对信息。请返回任务台检查当前接管。'],
  scope: ['项目或轮次已变化', '请返回任务台核对当前授权和最新轮次。原选择不会再次提交。'],
  unverified: [
    '尚未核实本次选择',
    '其他页面可能已切换任务，或记录已过期。无法核实不代表未送达，请先检查电脑当前任务。',
  ],
}

export function useSwitchReceipt(gate: HubGate, row: Row, hub: Hub, latest?: Task) {
  const [checking, recheck] = useState(false)
  const [, refresh] = useState(0)
  const result = gate.missing === row ? inspect(gate, row, hub, latest) : undefined
  // A disconnected phone may still verify the same receipt later. Once a
  // conflicting record or changed scope is observed, never resurrect history.
  const status = result?.state
  const forget = gate.forgetDeparture
  useLayoutEffect(() => {
    if (status === 'unverified' || status === 'scope' || status === 'legacy') forget()
  }, [status, forget])
  const deadline = result?.deadline
  useEffect(() => {
    if (!deadline) return
    const timer = window.setTimeout(
      () => refresh((n) => n + 1),
      Math.max(1, Math.ceil(deadline - performance.now())),
    )
    return () => clearTimeout(timer)
  }, [deadline])
  if (!result) return null
  const state = result.state
  const accepted = state === 'received'
  const Icon = accepted
    ? CircleCheck
    : state === 'offline'
      ? WifiOff
      : state === 'reading'
        ? ScanLine
        : CircleHelp
  const [kind, title, hint] = windowInfo(hub, row)
  const read = async () => {
    recheck(true)
    try {
      await gate.read()
    } finally {
      recheck(false)
    }
  }
  return {
    body: (
      <section className="sr-check" data-state={state} aria-label="切换核对">
        <p>提交时未收到回执。这里只查记录，不会重发。</p>
        <div className="sr-state" role="status">
          <Icon aria-hidden="true" size={20} />
          <div>
            <strong>{accepted ? '电脑已收到本次选择' : hints[state][0]}</strong>
            {accepted ? <p>{fullDate(result.received)} · 电脑接收</p> : <p>{hints[state][1]}</p>}
          </div>
        </div>
        {accepted && (
          <>
            <div className="sr-turn">
              <span>
                {projectTitle(gate.visibleProject(row.project.id))} · 第 {row.task.number} 轮
              </span>
              <strong>{row.task.title}</strong>
            </div>
            <div className="sr-window" data-window={kind} role="status">
              <Monitor aria-hidden="true" size={18} />
              <div>
                <strong>{title}</strong>
                <p>{hint}</p>
              </div>
            </div>
          </>
        )}
      </section>
    ),
    actions: (
      <>
        <button
          type="button"
          className="secondary sr-read"
          disabled={gate.busy || checking}
          onClick={() => void read()}
        >
          {checking ? '核对中…' : '重新核对'}
        </button>
        {accepted && (
          <button
            type="button"
            className="primary sr-view"
            disabled={checking}
            onClick={() => {
              if (inspect(gate, row, hub, latest).state === 'received') gate.viewOnly(row)
              else refresh((n) => n + 1)
            }}
          >
            查看控制
          </button>
        )}
      </>
    ),
  }
}
