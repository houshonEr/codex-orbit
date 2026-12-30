import { projectTitle, projectStamp, useProjectReview } from './ProjectTitle'
import { useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowRightLeft,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  Crosshair,
  LockKeyhole,
  MonitorSmartphone,
  Radio,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { picking, type Gate, type TaskPick } from './controlState'
import { when, fullDate, type Project, type Board, type Task } from './model'
import { Sheet } from './ControlParts'
import { LiveRoute } from './LiveTools'
import './DesktopPicker.css'

type Props = { globalSwitch?: boolean; gate: Gate; project: Project; board: Board }

const phases: Record<Exclude<TaskPick['phase'], ''>, [string, string, number]> = {
  checking: ['正在核对原轮次', '检查电脑上的原任务和 Codex 窗口。', 1],
  reveal: ['正在唤起窗口', 'Windows 保持锁定，正在展开最小化的 Codex 窗口。', 2],
  locate: ['正在定位原对话', 'Windows 保持锁定，正在核对所选对话和轮次。', 2],
  ready: ['接管就绪', '已核对原对话。指令和审批仍需你确认。', 3],
  manual: ['需要手动核对', '请检查桌面状态，再决定是否继续。', 1],
}
export function canPick(gate: Gate) {
  const { status } = gate
  const leavesTemporary =
    status.temporaryProject &&
    status.temporaryProject !== status.project &&
    status.pick?.fromProject === status.temporaryProject
  return (
    !status.parked && !leavesTemporary && !status.local && !!status.pick?.ticket && !!status.pick.tasks.length
  )
}
function activity(t: Task) {
  return t.step || t.brief?.focus || t.summary
}
function normalized(s: string) {
  return s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
}
function Details({ task }: { task: Task }) {
  const text = activity(task)
  const brief = task.brief
  return (
    <>
      {text && text !== task.title && <span className="pk-focus">{text}</span>}
      <span className="pk-meta">
        <span>第 {task.number} 轮</span>
        {brief && brief.total > 0 ? (
          <span>
            {brief.completed}/{brief.total} 步
          </span>
        ) : (
          !!task.files && <span>{task.files} 个文件</span>
        )}
        <time title={fullDate(task.updated)}>
          <Clock3 size={12} />
          {when(task.updated)} 更新
        </time>
      </span>
      {brief && brief.total > 0 && (
        <progress max={brief.total} value={brief.completed} aria-label="本轮进度" />
      )}
    </>
  )
}
function Progress({
  pick,
  target,
  verified,
  paused,
  approval,
  project,
}: {
  pick: TaskPick
  target?: Task
  verified: boolean
  paused: boolean
  approval: boolean
  project: Project
}) {
  if (!pick.phase) return null
  const [title, detail, step] = phases[pick.phase]
  if (pick.phase === 'ready')
    return (
      <div className="pk-progress fc-checked" role="status" data-phase={pick.phase}>
        {verified ? <CircleCheck size={16} /> : <Radio size={16} />}
        <span>
          {!verified
            ? '已选取轮次，请核对当前桌面状态'
            : paused
              ? '已定位原对话 · 本轮已暂停'
              : approval
                ? '已定位原对话 · 等待审批'
                : title}
        </span>
      </div>
    )
  const Icon = pick.phase === 'manual' ? CircleAlert : Radio
  return (
    <div className="pk-progress" role="status" data-phase={pick.phase}>
      <div className="ct-between">
        <h2>
          <Icon size={17} />
          {title}
        </h2>
        {target && (
          <span className="ct-muted">
            {projectTitle(project)} · 第 {target.number} 轮
          </span>
        )}
      </div>
      {picking(pick) && target && (
        <div className="pk-preview">
          <strong>{target.title}</strong>
          {activity(target) !== target.title && <span className="pk-focus">{activity(target)}</span>}
        </div>
      )}
      <div className="pk-steps">
        {['选定任务', '定位窗口', '核对原轮次'].map((label, i) => (
          <span key={label} data-done={i < step}>
            {i < step ? <Check size={13} /> : <i />}
            {label}
          </span>
        ))}
      </div>
      <p className="ct-note">{detail}</p>
    </div>
  )
}
export function DesktopPicker({ gate, project, board, globalSwitch }: Props) {
  const { status, busy, clear, act, desktop } = gate
  const pick = status.pick
  const [expanded, expand] = useState<boolean>()
  const [query, filter] = useState('')
  const [review, ask] = useState<{ pick: TaskPick; task: Task; selection: string }>()
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const fromProject = pick?.fromProject || (desktop ? project.id : '')
  const origin = board.projects.find((p) => p.id === fromProject)
  const sameProjects = useProjectReview(review?.selection, project, origin)
  if (!pick || (!canPick(gate) && !pick.phase && !review)) return null
  const active = picking(pick)
  const target = board.tasks.find((t) => t.project === project.id && t.id === pick.target)
  const allowed = new Set(pick.tasks)
  const choices = board.tasks
    .filter((t) => t.project === project.id && allowed.has(t.id) && t.state === 'running' && !t.archived)
    .sort((a, b) => b.updated - a.updated)
  const words = normalized(query)
  const matches = choices.filter((t) =>
    normalized([t.title, activity(t), '第' + t.number + '轮'].join(' ')).includes(words),
  )
  const fromTask = pick.fromTask || desktop?.task
  const current = board.tasks.find((t) => t.id === fromTask && t.project === fromProject)
  const across = !!fromProject && fromProject !== project.id
  const open =
    expanded ?? (!desktop || desktop.state === 'ended' || across || !!(fromTask && allowed.has(fromTask)))
  const valid =
    review &&
    sameProjects &&
    !active &&
    canPick(gate) &&
    review.pick.ticket === pick.ticket &&
    review.pick.fromProject === pick.fromProject &&
    review.pick.fromTask === pick.fromTask &&
    choices.some(
      (t) => t.id === review.task.id && t.number === review.task.number && t.title === review.task.title,
    )
  const close = () => {
    clear()
    ask(undefined)
  }
  async function send() {
    if (!review || !valid || busy) return
    if (await act('trust/pick', { task: review.task.id, ticket: review.pick.ticket, confirm: true }, '')) {
      ask(undefined)
      expand(undefined)
      filter('')
    }
  }
  function move(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || !list.current) return
    if (e.key === 'Escape') {
      if (query) {
        e.preventDefault()
        filter('')
        search.current?.focus()
      } else if (desktop) expand(false)
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    const items = Array.from(
      list.current.querySelectorAll<HTMLButtonElement>('button.pk-option:not(:disabled)'),
    )
    if (!items.length) return
    e.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowUp' && index === 0) search.current?.focus()
    else
      items[
        index === -1
          ? e.key === 'ArrowDown'
            ? 0
            : items.length - 1
          : Math.min(items.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1))
      ]?.focus()
  }
  return (
    <section
      className="ct-panel pk-switch"
      aria-label="选择并接管"
      data-phase={pick.phase}
      data-collapsed={!open}
    >
      <Progress
        pick={pick}
        target={target}
        project={project}
        paused={desktop?.state === 'paused'}
        approval={!!desktop?.approval}
        verified={
          !!(
            target &&
            gate.enabled &&
            desktop?.task === target.id &&
            (desktop.state === 'ready' || desktop.state === 'paused') &&
            (desktop.condition !== 'locked' || desktop.lockReady) &&
            desktop.condition !== 'minimized' &&
            desktop.receipt?.state !== 'pending'
          )
        }
      />
      {canPick(gate) && !active && (
        <>
          <div className="ct-between pk-head">
            {open ? (
              <h2>
                <Crosshair size={18} />
                选择并接管<span className="ct-state">{choices.length}</span>
              </h2>
            ) : (
              <span className="ct-note">
                <MonitorSmartphone size={15} />
                {choices.length} 项可选 · 无需先断开
              </span>
            )}
            {!desktop && (
              <button
                type="button"
                className="icon-btn"
                disabled={busy}
                aria-label="刷新可接管任务"
                onClick={gate.read}
              >
                <RotateCw size={16} />
              </button>
            )}
            {desktop && (
              <button
                className="secondary"
                aria-expanded={open}
                disabled={busy}
                onClick={() => expand(!open)}
              >
                <ArrowRightLeft size={15} />
                {open ? '收起列表' : globalSwitch ? '切换本项目任务' : '切换任务'}
              </button>
            )}
          </div>
          {open && (
            <>
              {(fromTask || across) && (
                <div className="pk-source">
                  <MonitorSmartphone size={16} />
                  <div>
                    <span>当前接管{origin ? ' · ' + projectTitle(origin) : ''}</span>
                    {current && <b>{current.title}</b>}
                  </div>
                </div>
              )}
              <div className="pk-list" ref={list} onKeyDown={move}>
                <div className="pk-search">
                  <Search size={16} />
                  <input
                    ref={search}
                    type="search"
                    aria-label="搜索可接管任务"
                    placeholder="搜索任务、轮次或当前步骤"
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                  {query && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="清空任务搜索"
                      onClick={() => {
                        filter('')
                        search.current?.focus()
                      }}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
                {!matches.length && (
                  <p role="status" className="ct-note">
                    {choices.length
                      ? '未找到匹配任务。请换个关键词。'
                      : '正在核对任务列表，请刷新查看最新进度。'}
                  </p>
                )}
                {matches.map((t) => (
                  <button
                    key={t.id}
                    className="pk-option"
                    disabled={busy}
                    aria-label={
                      (fromTask === t.id ? '重新定位' : '接管') +
                      ' · ' +
                      t.title +
                      ' · 第 ' +
                      t.number +
                      ' 轮'
                    }
                    onClick={() => {
                      clear()
                      ask({ pick, task: t, selection: projectStamp(project, origin) })
                    }}
                  >
                    <span className="pk-preview">
                      <strong>
                        {fromTask === t.id && <em>重新定位</em>}
                        {t.title}
                      </strong>
                      <Details task={t} />
                    </span>
                    <ChevronRight size={17} />
                  </button>
                ))}
              </div>
              <p className="ct-note">
                <LockKeyhole size={14} />
                仅在电脑锁屏时自动展开并切换原窗口。不会暂停之前的任务。
              </p>
            </>
          )}
        </>
      )}
      {review && (
        <Sheet
          title="确认接管任务"
          icon={Crosshair}
          close={close}
          busy={busy}
          error={gate.error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {valid && (
                <button className="primary" disabled={busy} onClick={send}>
                  确认接管
                </button>
              )}
            </>
          }
        >
          {!valid ? (
            <p role="alert">任务、来源或授权已变化，请返回重新选择。</p>
          ) : (
            <>
              <LiveRoute project={project} />
              <div className="pk-preview pk-selected">
                <strong>{review.task.title}</strong>
                <Details task={review.task} />
              </div>
              {fromTask === review.task.id ? (
                <p>重新定位当前对话并核对原轮次。</p>
              ) : fromTask || across ? (
                <p>
                  将
                  {across
                    ? '从「' +
                      (projectTitle(origin) || '原项目') +
                      '」切换到「' +
                      projectTitle(project) +
                      '」并'
                    : ''}
                  接管所选任务。
                  {current ? '「' + current.title + '」' : '原任务'}不会被暂停。
                  {across && '原项目的本次手机控制将结束。'}
                </p>
              ) : (
                <p>仅接管这个正在运行的轮次，操作沿用电脑上的 Codex 权限。</p>
              )}
              <div className="dt-lock">
                <LockKeyhole size={17} />
                <div>
                  <b>仅锁屏时自动定位</b>
                  <p>按需展开窗口并切换到所选对话，不会解锁 Windows。解锁后，窗口内容可能直接可见。</p>
                </div>
              </div>
              <p className="ct-note">
                不会自动发送指令、恢复执行或处理审批。{status.auto?.enabled && '自动接管会记住所选轮次。'}
              </p>
            </>
          )}
        </Sheet>
      )}
    </section>
  )
}
