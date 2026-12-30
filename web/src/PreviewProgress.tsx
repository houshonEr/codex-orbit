import { projectTitle } from './ProjectTitle'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Circle,
  CircleDot,
  CirclePause,
  FileDiff,
  ListChecks,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { useFeed } from './feed'
import { HttpError, when, type Detail, type Change, type Task } from './model'
import type { Row } from './ControlHub'
import { ProjectMark, Spinner } from './ui'
import './PreviewProgress.css'

const labels = { add: '新增', update: '修改', delete: '删除', move: '移动' }
const size = 20
type Records = Pick<Detail, 'plan' | 'changes'>
type Result = { stamp: string; records?: Records }

// Only the plan and the existing patch summary can enter component state.
// A task detail is not a request to open its files, attachments or conversation.
function recordsFor(task: Task, d: Detail): Records | undefined {
  // Plain turn details can omit rev even though the board has one.
  if (
    (d.rev !== undefined && d.rev !== task.rev) ||
    d.updated !== task.updated ||
    d.title !== task.title ||
    d.files !== task.files ||
    d.added !== task.added ||
    d.removed !== task.removed ||
    !Array.isArray(d.changes) ||
    d.changes.length !== d.files ||
    !Array.isArray(d.plan)
  )
    return
  const plan = d.plan.map(({ text, status }) => ({ text, status }))
  const changes = d.changes.map(({ name, kind, edits, add, del, time }) => {
    const path = name.replaceAll('\\', '/')
    const clean =
      path.startsWith('/') || path.includes(':/') || path.split('/').includes('..')
        ? path.split('/').at(-1)!
        : path
    return { name: clean, kind, edits, add, del, time }
  })
  if (
    plan.some((p) => typeof p.text !== 'string' || typeof p.status !== 'string') ||
    (task.brief &&
      (task.brief.total !== plan.length ||
        task.brief.completed !== plan.filter((p) => p.status === 'completed').length)) ||
    changes.reduce((n, c) => n + c.add, 0) !== task.added ||
    changes.reduce((n, c) => n + c.del, 0) !== task.removed ||
    changes.some(
      (c) =>
        !c.name ||
        !Object.hasOwn(labels, c.kind) ||
        ![c.edits, c.add, c.del, c.time].every((n) => Number.isSafeInteger(n) && n >= 0),
    )
  )
    return
  return { plan, changes }
}

function useProgress({ row: { task }, current, unavailable }: Props) {
  const { api } = useFeed()
  const [attempt, retry] = useState(0)
  const [response, receive] = useState<Result>()
  const stamp = JSON.stringify([
    task.id,
    task.rev,
    task.updated,
    task.title,
    task.files,
    task.added,
    task.removed,
    attempt,
  ])
  // A fresh hub poll may renew the current() closure without changing
  // the task. Read again only on a board revision or a requested retry.
  const live = useRef({ task, allowed: current, unavailable, stamp })
  useLayoutEffect(() => {
    live.current = { task, allowed: current, unavailable, stamp }
  })
  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let closed = false
    const timer = window.setTimeout(() => controller.abort(), 12000)
    const expected = live.current.task
    async function load() {
      try {
        if (!live.current.allowed()) return live.current.unavailable()
        const d = await api<Detail>('task/' + encodeURIComponent(expected.id), undefined, signal)
        if (closed || live.current.stamp !== stamp) return
        if (
          !live.current.allowed() ||
          d.id !== expected.id ||
          d.thread !== expected.thread ||
          d.project !== expected.project ||
          d.number !== expected.number ||
          d.started !== expected.started ||
          d.state !== expected.state ||
          d.archived
        )
          return live.current.unavailable()
        receive({ stamp, records: recordsFor(expected, d) })
      } catch (error) {
        if (closed || live.current.stamp !== stamp) return
        if (error instanceof HttpError && [401, 403, 404, 409].includes(error.status))
          live.current.unavailable()
        else receive({ stamp })
      } finally {
        clearTimeout(timer)
      }
    }
    void load()
    return () => {
      closed = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, stamp])
  return { response: response?.stamp === stamp ? response : undefined, refresh: () => retry((n) => n + 1) }
}

type Props = { row: Row; current: () => boolean; unavailable: () => void }
export function PreviewProgress(props: Props) {
  const { task, project } = props.row
  const { response, refresh } = useProgress(props)
  const root = useRef<HTMLElement>(null)
  const [query, search] = useState('')
  const [kind, filter] = useState('')
  const [limit, more] = useState(size)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const body = root.current?.closest('.popup-body')
    if (body) body.scrollTop = 0
    root.current?.focus({ preventScroll: true })
  }, [])
  const records = response?.records
  const steps = records?.plan ?? []
  const complete = steps.filter((p) => p.status === 'completed').length
  const files = records?.changes ?? []
  const word = query.trim().normalize('NFKC').toLowerCase()
  const matches = files.filter(
    (c) => (!kind || c.kind === kind) && c.name.normalize('NFKC').toLowerCase().includes(word),
  )
  const reset = () => {
    filter('')
    search('')
    more(size)
    input.current?.focus()
  }
  return (
    <article ref={root} className="pv-progress" tabIndex={-1} aria-label="本轮计划与改动">
      <div className="pv-line">
        <div className="pv-name">
          <ProjectMark project={project} />
          {projectTitle(project)}
        </div>
        <span>
          第 {task.number} 轮 · {task.state === 'running' ? '进行中' : '已中断'}
        </span>
      </div>
      <h3>{task.title}</h3>
      {!response ? (
        <Spinner label="正在核对本轮记录" />
      ) : !records ? (
        <div className="pv-retry">
          <p role="alert">暂时无法核实最新记录，请稍后重新核对。</p>
          <button className="secondary" onClick={refresh}>
            <RotateCw size={15} />
            重新核对
          </button>
        </div>
      ) : (
        <div className="pv-records">
          <section className="pv-steps" aria-label="计划进度">
            <h4>
              <ListChecks size={17} />
              计划进度
              {!!steps.length && (
                <span>
                  {complete} / {steps.length}
                </span>
              )}
            </h4>
            {!steps.length ? (
              <p>本轮暂未记录任务计划。</p>
            ) : (
              <ol>
                {steps.map(({ text, status }, i) => {
                  const done = status === 'completed'
                  const active = status === 'in_progress' || status === 'inProgress'
                  const paused = active && task.state === 'interrupted'
                  const Icon = done ? Check : paused ? CirclePause : active ? CircleDot : Circle
                  const hint = done
                    ? '已完成'
                    : paused
                      ? '中断时进行到此'
                      : active
                        ? '进行中'
                        : status === 'pending'
                          ? '待处理'
                          : '未标记完成'
                  return (
                    <li key={i} data-status={done ? 'done' : active ? 'active' : 'pending'}>
                      <Icon size={16} role="img" aria-label={hint} />
                      <span>
                        {text}
                        {active && <b>{hint}</b>}
                      </span>
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
          <section className="pv-changes" aria-label="文件改动清单">
            <h4>
              <FileDiff size={16} />
              改动文件 · {files.length}
              {!!files.length && (
                <span className="diff">
                  <b>+{task.added}</b>
                  <em>−{task.removed}</em>
                </span>
              )}
            </h4>
            <p>
              {!files.length && '本轮暂无补丁记录。'}
              按补丁累计增删行，重复修改会重复计数。终端或外部工具的改动可能未记录。
            </p>
            {!!files.length && (
              <>
                <div className="pv-tools">
                  <label>
                    <Search size={15} />
                    <input
                      ref={input}
                      aria-label="查找本轮文件"
                      placeholder="文件名或目录"
                      value={query}
                      onChange={(e) => {
                        search(e.target.value)
                        more(size)
                      }}
                    />
                    {query && (
                      <button
                        aria-label="清空文件搜索"
                        onClick={() => {
                          search('')
                          more(size)
                          input.current?.focus()
                        }}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </label>
                  <div className="pv-kind">
                    <select
                      aria-label="筛选改动类型"
                      value={kind}
                      onChange={(e) => {
                        filter(e.target.value)
                        more(size)
                      }}
                    >
                      <option value="">全部改动</option>
                      {Object.entries(labels).map(([value, text]) => (
                        <option key={value} value={value}>
                          {text}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} />
                  </div>
                </div>
                {(kind || query) && (
                  <div className="pv-match">
                    <span role="status">
                      {matches.length ? '匹配 ' + matches.length + ' 个文件' : '没有匹配的文件'}
                    </span>
                    <button className="text-link" onClick={reset}>
                      重置筛选
                    </button>
                  </div>
                )}
                <ul>
                  {matches.slice(0, limit).map((file, i) => (
                    <FileRow file={file} key={i} />
                  ))}
                </ul>
                {matches.length > limit && (
                  <button className="secondary pv-more" onClick={() => more((n) => n + size)}>
                    再看 {Math.min(size, matches.length - limit)} 个文件
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </article>
  )
}
function FileRow({ file }: { file: Change }) {
  return (
    <li>
      <div>
        <strong>{file.name}</strong>
        <small>
          {labels[file.kind]} · {file.edits} 次记录 · {when(file.time)}
        </small>
      </div>
      <span className="diff">
        <b>+{file.add}</b>
        <em>−{file.del}</em>
      </span>
    </li>
  )
}
