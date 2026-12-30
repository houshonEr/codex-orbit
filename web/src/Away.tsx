import { ArrowUpRight, CircleCheck, TriangleAlert } from 'lucide-react'
import type { Board, Photo, Project, Task } from './model'
import { useFeed } from './feed'
import { useState } from 'react'
import { ProjectMark } from './ui'
import { projectTitle } from './ProjectTitle'
import type { Hub } from './ControlHub'
import type { TurnKey } from './recentTurns'
import './Away.css'

function results(board: Board, task: Task) {
  if (!board.archive || board.archive.warning) return
  return board.archive.items.filter(
    (p) => p.project === task.project && p.task === task.id && p.role === 'result',
  )
}
export function baseline(task: Task, board: Board) {
  return {
    messages: task.messages,
    commands: task.commands,
    files: task.files,
    plan: task.brief?.completed,
    steps: task.brief?.total,
    versions: results(board, task)?.length,
  }
}
type ChangeProps = { prior: TurnKey; task: Task; board: Board }
export function Changes({ prior, task, board }: ChangeProps) {
  const latest = baseline(task, board)
  const saved = prior.counts
  const items: string[] = []
  function growth(label: string, before: number | undefined, after: number | undefined, unit = '') {
    if (
      before !== undefined &&
      after !== undefined &&
      Number.isSafeInteger(after) &&
      Number.isSafeInteger(before) &&
      before >= 0 &&
      after > before
    )
      items.push(label + ' +' + (after - before) + unit)
  }
  growth('成果快照', saved.versions, latest.versions)
  if (
    latest.steps &&
    latest.steps === saved.steps &&
    latest.plan !== undefined &&
    latest.plan <= latest.steps
  )
    growth('计划', saved.plan, latest.plan, ' 步')
  growth('文件', saved.files, latest.files)
  growth('消息', saved.messages, latest.messages)
  growth('命令', saved.commands, latest.commands)
  if (!items.length) return null
  return (
    <span className="qs-delta" aria-label={'离开后 · ' + items.join('，')}>
      {items.map((label) => (
        <span key={label}>{label}</span>
      ))}
    </span>
  )
}

export function finishedTurn(
  key: TurnKey,
  data: Hub,
  project: Project | undefined,
  task: Task | undefined,
  now: number,
) {
  if (
    !project ||
    !task ||
    data.local ||
    task.id !== key.task ||
    task.project !== project.id ||
    key.project !== project.id ||
    task.number !== key.number ||
    task.started !== key.started ||
    task.thread !== key.thread ||
    task.archived ||
    data.activeTask === key.task ||
    !['done', 'failed'].includes(task.state)
  )
    return
  const m = data.projects.find((m) => m.project === project.id)
  if (
    !m ||
    !['active', 'temporary', 'trusted'].includes(m.mode) ||
    !now ||
    !(m.until > now) ||
    m.tasks.some((t) => t.task === task.id)
  )
    return
  return { project, task, prior: key }
}
export function FinishedCard({
  prior,
  project,
  task,
  board,
  show,
}: ChangeProps & { project: Project; show: () => void }) {
  const { imageUrl } = useFeed()
  const [failed, fail] = useState('')
  const success = task.state === 'done'
  const label = success ? '查看结果' : '查看记录'
  const Icon = success ? CircleCheck : TriangleAlert
  const description = (task.hasResult && task.summary) || task.step || task.brief?.focus || ''
  const latest = results(board, task)?.reduce<Photo | undefined>(
    (best, p) => (!best?.snapshot || p.snapshot.captured > best.snapshot.captured ? p : best),
    undefined,
  )
  const photo = latest ?? (task.cover?.role === 'result' ? task.cover : undefined)
  return (
    <article className="qa-finished" data-success={success}>
      <span className="qs-identity">
        <ProjectMark project={project} />
        <strong>{projectTitle(project)}</strong>
        <span>第 {task.number} 轮</span>
      </span>
      <b>{task.title}</b>
      {photo && photo.id !== failed && (
        <div className="qa-photo">
          <img
            alt={'成果 · ' + photo.name}
            key={photo.id}
            src={imageUrl(photo.id, 'tile')}
            onError={() => fail(photo.id)}
            loading="lazy"
          />
        </div>
      )}
      {description && description !== task.title && <p>{description}</p>}
      <Changes board={board} task={task} prior={prior} />
      <div>
        <span>
          <Icon size={15} />
          {success ? '已完成' : '未成功'}
        </span>
        <button
          className="secondary"
          onClick={show}
          aria-label={[label, projectTitle(project), '第 ' + task.number + ' 轮', task.title].join(' · ')}
        >
          {label}
          <ArrowUpRight size={14} />
        </button>
      </div>
    </article>
  )
}
