import { projectTitle } from './ProjectTitle'
import { inboxTurn, turnStamp } from './InboxTurn'
import { useEffect, useId, useState } from 'react'
import { ArrowRight, CircleAlert, MessageCircleQuestion, ShieldCheck } from 'lucide-react'
import { inboxRows, inboxSources, type InboxFilter } from './ControlInbox'
import { useHub, type Hub } from './ControlHub'
import { Deadline, useDialogue, type DialogueItem } from './DialogueDeadline'
import { useRecent } from './recentTurns'
import { ProjectMark } from './ui'
import type { Board } from './model'
import './InboxNext.css'

type Props = {
  filter: InboxFilter
  local: boolean
  board: Board
  change: (filter: InboxFilter) => void
}
const ignore = () => {}
type Candidate = ReturnType<typeof inboxRows>['rows'][number]

// Never use the summary count or any action token to choose a request.
// The text-only channel has its own deadline and no project-control lease.
function expiry(data: Hub, row: Candidate, sampled: number) {
  const { item, task } = row
  if (!item.id || item.action === 'join' || (item.action === 'answer') !== (item.kind === 'input')) return 0
  if (item.task && (!task || task.archived)) return 0
  if (item.source === 'dialogue') return sampled + (item.until - item.serverTime)
  if (task && task.state !== 'running') return 0
  const member = data.projects.find((m) => m.project === item.project)
  if (!member) return 0
  if (data.local) return Infinity
  if (
    !data.serverTime ||
    (item.source === 'desktop' && (item.project !== data.activeProject || item.task !== data.activeTask)) ||
    (item.source !== 'desktop' &&
      data.temporaryProject !== undefined &&
      data.temporaryProject !== item.project) ||
    (member.mode !== 'temporary' && !(member.mode === 'active' && item.source === 'desktop')) ||
    !member.rights.includes(item.action === 'approve' ? 'approve' : 'execute')
  )
    return 0
  return sampled + (member.until - data.serverTime)
}

function available(
  data: Hub,
  filter: InboxFilter,
  board: Board,
  dialogue: DialogueItem | undefined,
  sampled: number,
) {
  const items = data.inbox ?? []
  const { rows } = inboxRows(board, filter, dialogue ? [dialogue, ...items] : items)
  const now = performance.now()
  return rows
    .filter((row) => row.item.id !== filter.item?.id && !filter.reviewed?.includes(row.item.id))
    .map((row) => ({ ...row, expires: expiry(data, row, sampled) }))
    .filter((row) => row.expires > now)
}

function identity({ item, task, project, title }: Candidate) {
  return JSON.stringify([
    item.id,
    item.project,
    item.task,
    item.source,
    item.kind,
    item.action,
    item.created,
    item.source === 'dialogue' && item.until,
    project.name,
    projectTitle(project),
    task && turnStamp(task),
    title,
  ])
}

export function InboxNext({ filter, local, board, change }: Props) {
  // Mount only after a direct, acknowledged response. Observe a fresh hub,
  // without touching the user's task-switch history or entering control.
  const recent = useRecent()
  const gate = useHub({ local, board, open: ignore, onChange: ignore, recent })
  const { data, fresh, offline, sampled } = gate
  const dialogue = useDialogue(data?.dialogue)
  const summary = useId()
  const [target, freeze] = useState('')
  const [changed, retire] = useState(false)
  const [, tick] = useState(0)
  const live = !!data && fresh && !offline && gate.current()
  const rows = live ? available(data, filter, board, dialogue, sampled) : []
  const head = rows[0]
  const key = head && inboxTurn(board, head.item) === head.task ? identity(head) : ''
  const earliest = rows.reduce((min, r) => Math.min(min, r.expires), Infinity)
  useEffect(() => {
    if (!Number.isFinite(earliest)) return
    const timer = window.setTimeout(
      () => tick((n) => n + 1),
      Math.min(2147483647, Math.max(1, Math.ceil(earliest - performance.now()))),
    )
    return () => clearTimeout(timer)
  }, [earliest])
  useEffect(() => {
    if (!live) return
    if (!target && key) freeze(key)
    else if (target && key !== target) retire(true)
  }, [target, key, live])
  if (!live || !target || !filter.item) return null
  if (changed || key !== target || !head)
    return (
      <div className="ct-alert in-expired" role="status">
        <CircleAlert size={17} />
        下一项已变化，请返回待办重新核对。
      </div>
    )
  const { project, item, task, title, expires } = head
  const answer = item.action === 'answer'
  const Icon = answer ? MessageCircleQuestion : ShieldCheck
  function open() {
    if (
      !gate.current() ||
      !filter.item ||
      !data ||
      document.hidden ||
      performance.now() >= expires ||
      (item.source === 'dialogue' && item.deadline <= Date.now())
    ) {
      retire(true)
      return
    }
    // The detail is keyed by the newly selected id. Its own status read must
    // verify the request again before any controls or text boxes can appear.
    change({ ...filter, item, reviewed: [...(filter.reviewed ?? []), filter.item.id] })
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('.ib-detail h1')?.focus({ preventScroll: true }),
    )
  }
  return (
    <section className="ct-panel in-next" aria-label="下一项待办" data-action={item.action}>
      <div className="ct-between in-meta">
        <span role="status">当前筛选 · 另有 {rows.length} 项可核对</span>
        {item.source === 'dialogue' ? (
          <Deadline deadline={item.deadline} />
        ) : (
          <span className="ib-tag">
            <Icon size={14} aria-hidden="true" />
            {answer ? '待答复' : '待审批'}
          </span>
        )}
      </div>
      <div className="in-body">
        <div className="in-summary" id={summary}>
          <span className="in-project">
            <ProjectMark project={project} />
            <strong>{projectTitle(project)}</strong>
          </span>
          <h2>{title}</h2>
          <span className="ct-note">
            {inboxSources[item.source]}
            {task && ' · 第 ' + task.number + ' 轮'}
            {item.source === 'dialogue' && ' · 待答复'}
          </span>
        </div>
        <button className="primary" type="button" aria-describedby={summary} onClick={open}>
          核对下一项
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
      <p className="ct-note">打开后重新核对原请求。每项都需单独确认。</p>
    </section>
  )
}
