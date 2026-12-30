import { projectTitle } from './ProjectTitle'
import { Eye } from 'lucide-react'
import { useCommands } from './CommandLinks'
import type { Hub, Row } from './ControlHub'
import { pad, states, when, type Task } from './model'
import './SwitchIdentity.css'

function similar(a: Task, b: Task) {
  const clean = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}\p{Cf}]/gu, '')
  const left = clean(a.title),
    right = clean(b.title)
  return (
    left === right || (a.number === b.number && left.length >= 10 && left.slice(0, 10) === right.slice(0, 10))
  )
}

function time(ms: number, precise: boolean) {
  if (!Number.isSafeInteger(ms) || ms <= 0 || !Number.isFinite(new Date(ms).getTime())) return '未知'
  const d = new Date(ms)
  return (
    d.getFullYear() +
    '/' +
    pad(d.getMonth() + 1) +
    '/' +
    pad(d.getDate()) +
    ' ' +
    when(ms, true) +
    (precise ? '.' + String(d.getMilliseconds()).padStart(3, '0') : '')
  )
}
function progress(t: Task) {
  const counts = [t.messages, t.commands, t.files, t.imageCount]
  return counts.every((n) => Number.isSafeInteger(n) && n >= 0)
    ? t.messages + ' 条进展 · ' + t.commands + ' 条命令 · ' + t.files + ' 个文件 · ' + t.imageCount + ' 张图'
    : ''
}

// Identification is presentation only. Use the live, visible source and the
// validated destination. Never send a new request or choose a substitute.
export function useSwitchIdentity(
  row: Row,
  hub: Hub,
  previous: Row | undefined,
  target: Task | undefined,
  sampled: number,
) {
  const { board } = useCommands()
  if (!target || target.id !== row.task.id) return {}
  const now = hub.serverTime ? hub.serverTime + Math.max(0, performance.now() - sampled) : 0
  const active =
    previous &&
    previous.turn.current &&
    previous.task.id === hub.activeTask &&
    previous.project.id === hub.activeProject &&
    previous.task.project === previous.project.id &&
    previous.task.state === previous.turn.state &&
    !previous.task.archived &&
    previous.member.until > now &&
    previous.task.id !== target.id
      ? previous
      : undefined
  const source = active?.task
  const direct = !!source && similar(source, target)
  // Even without a current task, a second selectable conversation in this
  // project can have the same title. Never surface the alternative's details.
  const member = hub.projects.find((m) => m.project === row.project.id)
  const visible = new Map(
    member?.tasks
      .filter(
        (t) =>
          t.selectable &&
          !t.current &&
          t.task !== target.id &&
          (t.state === 'running' || t.state === 'interrupted'),
      )
      .map((t) => [t.task, t.state]),
  )
  const peer =
    !direct &&
    visible.size > 0 &&
    board?.tasks.some(
      (t) =>
        t.project === target.project &&
        !t.archived &&
        visible.has(t.id) &&
        visible.get(t.id) === t.state &&
        similar(t, target),
    )
  if (!direct && !peer) return { active }

  const exact = (key: 'started' | 'updated') =>
    !!source &&
    source[key] !== target[key] &&
    Math.floor(source[key] / 1000) === Math.floor(target[key] / 1000)
  const extra = !!peer || !source?.started || !target.started || source.started === target.started
  const uncertain =
    direct &&
    source.number === target.number &&
    source.state === target.state &&
    time(source.started, true) === time(target.started, true) &&
    time(source.updated, true) === time(target.updated, true) &&
    progress(source) === progress(target)
  const reserved = [active, row].flatMap((r) =>
    r ? [r.project.id, r.task.id, r.task.thread, r.member.ticket, r.member.switchRef] : [],
  )
  const safe = (text: string, fallback: string) =>
    !text ||
    /[\\/]|[0-9a-f]{24}/i.test(text) ||
    reserved.some((id) => id && id.length >= 6 && text.includes(id))
      ? fallback
      : text
  function line(t: Task, name: string, next: boolean) {
    const label = next ? '本次目标' : '当前接管'
    return (
      <div className="si-row" role="group" aria-label={label} data-target={next}>
        <div>
          <b>{label}</b>
          <span>
            {safe(name, '项目')} · 第 {t.number} 轮
          </span>
          <em>{states[t.state]}</em>
        </div>
        <strong>{safe(t.title, '标题已省略')}</strong>
        <span>
          开始 <time>{time(t.started, exact('started'))}</time>
        </span>
        {extra && (
          <>
            <span>
              更新 <time>{time(t.updated, exact('updated'))}</time>
            </span>
            {progress(t) && <span>{progress(t)}</span>}
          </>
        )}
      </div>
    )
  }
  const identity = (
    <section className="si-check" aria-label="接管对象核对">
      {active && line(active.task, safe(active.project.name, '') && projectTitle(active.project), false)}
      {line(target, safe(row.project.name, '') && projectTitle(row.project), true)}
      <p>
        <Eye size={15} aria-hidden />
        {uncertain
          ? '两轮的时间和进度也相同。请返回速览核对，无法区分时请勿确认。'
          : '有同名或相似任务。请返回速览核对，确认所选轮次。'}
      </p>
    </section>
  )
  return { active, identity }
}
