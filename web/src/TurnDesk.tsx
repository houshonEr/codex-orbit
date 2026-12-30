import { ContinueTask } from './CommandLinks'
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  ClipboardList,
  Columns2,
  FileDiff,
  Flag,
  ImageOff,
  Images,
  ListChecks,
  Maximize2,
  MessageSquareText,
  MessagesSquare,
  Radio,
  UsersRound,
  Waypoints,
} from 'lucide-react'
import { ReviewButton } from './Collab'
import { Rich } from './Detail'
import { ReplyReader } from './ReplyReader'
import { useFeed } from './feed'
import Gallery from './Gallery'
import type { Issue } from './Issues'
import {
  fullDate,
  relative,
  roles,
  when,
  type Detail,
  type Photo,
  type Project,
  type Task,
  type TaskActions,
} from './model'
import { SaveButton, Spinner, StateBadge } from './ui'
import { DeskContext } from './turnContext'
import './turn-desk.css'

interface Props {
  items: Task[]
  tasks: Task[]
  actions: TaskActions
  now: number
  mark: (id: string) => void
  compare?: (anchor?: Task) => void
}

export function useTurn(task: Task) {
  const { api } = useFeed()
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ id: string; detail?: Detail; revision?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    api<Detail>('task/' + task.id, undefined, controller.signal)
      .then((detail) => {
        if (detail.id !== task.id || detail.project !== task.project) throw new Error('任务已变更')
        if (!controller.signal.aborted) setResult({ id: task.id, detail, revision: task.rev })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ id: task.id })
      })
    return () => controller.abort()
  }, [api, task.id, task.project, task.rev, attempt])
  const active = result?.id === task.id ? result : undefined
  return {
    task,
    detail: active?.detail,
    detailRevision: active?.revision,
    pending: !active,
    retry: () => {
      setResult(undefined)
      retry((n) => n + 1)
    },
  }
}

function useIssues(project: Project, revision: string) {
  const { api } = useFeed()
  const [result, receive] = useState<Issue[] | null>()
  useEffect(() => {
    const controller = new AbortController()
    api<{ issues: Issue[] }>('project/' + project.id + '/assistant?range=1', undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) receive(data.issues.filter((i) => !i.resolved))
      })
      .catch(() => {
        if (!controller.signal.aborted) receive(null)
      })
    return () => controller.abort()
  }, [api, project.id, project.issueRev, revision])
  return result
}

function Rail({
  items,
  actions,
  now,
  compare,
  task,
  choose,
}: Pick<Props, 'items' | 'actions' | 'now' | 'compare'> & { task: Task; choose: (row: Task) => void }) {
  const { project } = useContext(DeskContext)!
  const marks = useMemo(() => new Set(project.profile?.milestones.map((m) => m.task)), [project.profile])
  const list = useRef<HTMLDivElement>(null)
  const total = items.length
  const activeIndex = items.indexOf(task)
  useLayoutEffect(() => {
    const track = list.current
    const selected = track?.querySelector<HTMLElement>('[data-current=true]')
    if (!track || !selected) return
    const reveal = () => {
      const box = track.getBoundingClientRect()
      const item = selected.getBoundingClientRect()
      // Stay within the local rail. scrollIntoView would also jump the document.
      if (item.left < box.left || item.right > box.right)
        track.scrollLeft += item.left - box.left - (box.width - item.width) / 2
      if (item.top < box.top || item.bottom > box.bottom)
        track.scrollTop += item.top - box.top - (box.height - item.height) / 2
    }
    reveal()
    const resize = new ResizeObserver(reveal)
    resize.observe(track)
    return () => resize.disconnect()
  }, [task.id, activeIndex, total])
  return (
    <div className="turn-rail">
      <header className="turn-heading">
        <h2>
          <Waypoints size={16} />
          轮次时间轴
        </h2>
        {compare && (
          <button className="text-link" onClick={() => compare()}>
            <Columns2 size={14} />
            跨轮对比
          </button>
        )}
      </header>
      <div ref={list} className="turn-list" aria-label="选择轮次" role="group">
        {items.map((row, index) => {
          const active = row.id === task.id
          const mark = marks.has(row.id)
          const plan = row.brief
          const stamp = new Date(row.updated)
          const same = stamp.toDateString() === new Date(now).toDateString()
          return (
            <article className="task evo-entry" key={row.id} data-id={row.id} data-current={active}>
              <button
                aria-pressed={active}
                className="turn-select"
                title={row.title}
                onClick={() => choose(row)}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                  const targets: Record<string, number> = {
                    ArrowUp: index - 1,
                    ArrowLeft: index - 1,
                    ArrowRight: index + 1,
                    ArrowDown: index + 1,
                    Home: 0,
                    End: total - 1,
                  }
                  const indexToFocus = targets[event.key]
                  if (indexToFocus === undefined) return
                  event.preventDefault()
                  if (!items[indexToFocus]) return
                  choose(items[indexToFocus])
                  list.current
                    ?.querySelectorAll<HTMLButtonElement>('.turn-select')
                    [indexToFocus]?.focus({ preventScroll: true })
                }}
              >
                <span className="turn-labels">
                  <time title={fullDate(row.updated)}>
                    {!same && stamp.getMonth() + 1 + '/' + stamp.getDate() + ' '}
                    {when(row.updated)}
                  </time>
                  <span title="当前会话中的轮次">第 {row.number} 轮</span>
                  {row.state === 'running' && <Radio size={13} aria-label="进行中" />}
                  {mark && <Flag size={12} fill="currentColor" aria-label="里程碑" />}
                </span>
                <strong>
                  {actions.unread.has(row.id) && <i className="unread-mark" aria-label="有未读更新" />}
                  {row.title}
                </strong>
                <span className="turn-hint">
                  {row.news.kind === 'question'
                    ? '等你回复'
                    : row.brief?.focus || row.step || row.summary || '等待结果'}
                </span>
                {!!plan?.total && (
                  <span className="evo-plan" title={plan.stage}>
                    <i>
                      <b style={{ width: Math.min(100, (100 * plan.completed) / plan.total) + '%' }} />
                    </i>
                    {plan.completed}/{plan.total}
                  </span>
                )}
              </button>
              {!!row.cover && (
                <button
                  className="media-tag"
                  aria-label={'查看 ' + row.imageCount + ' 张图片'}
                  onClick={() => actions.open(row, 'result', true)}
                >
                  <Images size={13} />
                  {row.imageCount}
                </button>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}

function TurnVisual({ detail, actions }: { detail: Detail; actions: TaskActions }) {
  const { images, selection, focus } = useContext(DeskContext)!
  const { imageUrl } = useFeed()
  const [failed, fail] = useState('')
  const [opened, open] = useState<{ images: Photo[]; start: number; paired: boolean }>()
  // The detail response can collapse earlier snapshots of the same file into one cover.
  const pictures = useMemo(() => {
    const ids = new Set(detail.images.map((p) => p.id))
    return detail.images.concat(images.filter((p) => p.task === detail.id && !ids.has(p.id)))
  }, [images, detail])
  const picture =
    pictures.find((p) => p.id === selection.photo) || pictures.find((p) => p.role === 'result') || pictures[0]
  const shot = picture?.snapshot
  const current = shot && images.find((p) => p.id === picture.id && p.task === detail.id)
  const previous =
    shot &&
    images.find(
      (p) =>
        p.snapshot.series === shot.series &&
        p.snapshot.version < shot.version &&
        p.snapshot.digest !== shot.digest,
    )
  const close = () => (history.state?.orbitTurnPicture ? history.back() : open(undefined))
  function show(both: boolean) {
    history.pushState({ orbitTurnPicture: true }, '')
    // Keep the selected indices stable even if the task produces a new image while zoomed.
    open(
      both && previous
        ? { images: [previous, picture], start: 1, paired: true }
        : { images: pictures, start: pictures.indexOf(picture), paired: false },
    )
  }
  useEffect(() => {
    if (!opened) return
    const back = () => open(undefined)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [opened])
  if (!picture) return null
  return (
    <div className="turn-visual">
      <button className="turn-frame" aria-label={'放大图片 · ' + picture.name} onClick={() => show(false)}>
        {failed === picture.id ? (
          <span>
            <ImageOff size={16} />
            图片暂不可用
          </span>
        ) : (
          <img
            key={picture.id}
            alt={picture.name}
            src={imageUrl(picture.id, 'cover')}
            decoding="async"
            onError={() => fail(picture.id)}
          />
        )}
        <b>
          {roles[picture.role]}
          {shot && ' · V' + shot.version}
        </b>
        <Maximize2 size={16} />
      </button>
      {pictures.length > 1 && (
        <div role="group" aria-label="本轮图片" className="turn-strip">
          {pictures.map((p) => (
            <button
              key={p.id}
              aria-label={p.name + (p.snapshot ? ' · V' + p.snapshot.version : '')}
              aria-pressed={p.id === picture.id}
              onClick={() => focus({ ...selection, id: detail.id, photo: p.id })}
            >
              <img src={imageUrl(p.id, 'tile')} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {shot && (
        <>
          <div className="turn-links">
            {current && <ReviewButton image={current} />}
            {previous && (
              <button className="text-link" onClick={() => show(true)}>
                <Columns2 size={14} />
                对比 V{previous.snapshot.version}
              </button>
            )}
            {current && actions.inspect && (
              <button className="text-link" onClick={() => actions.inspect?.(picture.id)}>
                版本详情
                <ArrowUpRight size={14} />
              </button>
            )}
          </div>
          {shot.origin === 'baseline' && <small>首次归档时的现存图片，可能与当时结果不同。</small>}
          {shot.origin === 'watch' && <small>按目录监控时的项目活动关联，请核对来源。</small>}
        </>
      )}
      {opened && (
        <Gallery {...opened} peer={opened.paired ? 0 : undefined} historyMode={opened.paired} close={close} />
      )}
    </div>
  )
}

function TurnContent({
  detail,
  actions,
  revision,
}: {
  detail: Detail
  actions: TaskActions
  revision?: string
}) {
  const latest = detail.notes.at(-1)
  const supplemental = detail.requests.at(-1)
  const waiting = detail.state === 'running' && latest && supplemental && latest.time < supplemental.time
  const reply = detail.result || (!waiting && latest?.text)
  const changes = detail.digest?.changes.length ? detail.digest.changes : detail.highlights
  const [expanded, expand] = useState(false)
  const long = reply && (reply.length > 1400 || reply.split('\n').length > 18)
  return (
    <>
      <TurnVisual detail={detail} actions={actions} />
      {!!changes.length && (
        <div className="turn-changes">
          <h3>
            <Check size={15} />
            核心改动
          </h3>
          <ul>
            {changes.slice(0, 3).map((change, i) => (
              <li key={i}>{change}</li>
            ))}
          </ul>
          {changes.length > 3 && (
            <button className="text-link" onClick={() => actions.open(detail, 'result')}>
              查看全部 {changes.length} 项<ChevronRight size={14} />
            </button>
          )}
        </div>
      )}
      <div className="turn-reply">
        <h3>
          <MessageSquareText size={16} />
          {detail.result ? '最终回复' : detail.news.kind === 'question' ? '等待回复' : '最新进展'}
          <time>{when(detail.end || latest?.time || detail.updated)}</time>
          {detail.result && long && (
            <ReplyReader detail={detail} revision={revision}>
              <Rich text={detail.result} />
            </ReplyReader>
          )}
        </h3>
        {reply ? (
          <>
            <div className={long && !expanded ? 'turn-excerpt' : ''}>
              <Rich text={reply} />
            </div>
            {long && (
              <button className="text-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                {expanded ? '收起' : '展开完整回复'}
                <ChevronDown size={14} />
              </button>
            )}
          </>
        ) : (
          <p>
            {waiting
              ? '已收到补充请求，正在等待更新。'
              : detail.state === 'running'
                ? '等待 Codex 返回进展。'
                : '这轮任务未记录最终回复。'}
          </p>
        )}
        {detail.news.kind === 'question' && <small>原任务提问请在电脑 Codex 中回复。</small>}
      </div>
    </>
  )
}

function TurnFacts({
  task,
  detail,
  pending,
  actions,
  mark,
  issues,
}: Pick<Props, 'actions' | 'mark'> & {
  task: Task
  detail?: Detail
  pending: boolean
  issues?: Issue[] | null
}) {
  const { project, select } = useContext(DeskContext)!
  const milestone = project.profile?.milestones.find((m) => m.task === task.id)
  const matches = issues?.filter((issue) => issue.task === task.id)
  const plan = detail?.plan || []
  const done = plan.filter((step) => step.status === 'completed').length
  const verification = detail?.digest?.verification || []
  return (
    <aside className="turn-facts" aria-label="本轮执行明细" data-id={task.id}>
      <section>
        <button className="turn-heading" onClick={() => actions.open(task, 'progress')}>
          <span>
            <ListChecks size={16} />
            执行计划
          </span>
          {!!plan.length && (
            <b>
              {done} / {plan.length}
            </b>
          )}
          <ChevronRight size={14} />
        </button>
        {plan.length ? (
          <ol className="turn-plan">
            {plan.map((step, i) => {
              const closed = step.status === 'completed'
              const active = task.state === 'running' && ['in_progress', 'inProgress'].includes(step.status)
              const Icon = closed ? CircleCheck : active ? CircleDot : Circle
              return (
                <li key={i} className={closed ? 'closed' : active ? 'active' : ''}>
                  <Icon size={14} aria-label={closed ? '已完成' : active ? '进行中' : '未完成'} />
                  {step.text}
                </li>
              )
            })}
          </ol>
        ) : (
          <p>
            {task.step || (pending ? '正在读取计划…' : detail ? '本轮未列出计划' : '计划暂不可用')} ·{' '}
            {task.messages} 条进展
          </p>
        )}
        {!!verification.length && (
          <div className="turn-verification">
            <Check size={14} />
            <span>{verification[0]}</span>
          </div>
        )}
      </section>
      <section>
        <button className="turn-heading" onClick={() => actions.open(task, 'changes')}>
          <span>
            <FileDiff size={16} />
            文件变化
          </span>
          <span className="diff">
            <b>+{task.added}</b>
            <em>−{task.removed}</em>
          </span>
          <ChevronRight size={14} />
        </button>
        {detail?.changes.length ? (
          <>
            {detail.changes.slice(0, 4).map((file, i) => (
              <code key={i} title={file.name}>
                {file.name}
              </code>
            ))}
            {detail.changes.length > 4 && (
              <button className="text-link" onClick={() => actions.open(task, 'changes')}>
                查看全部 {detail.changes.length} 个文件
              </button>
            )}
          </>
        ) : (
          <p>{task.files ? task.files + ' 个文件' : '未记录成功的补丁'}</p>
        )}
      </section>
      <section>
        <button className="turn-heading" onClick={() => select('issues')}>
          <span>
            <ClipboardList size={16} />
            待处理问题
          </span>
          {matches && <b>{matches.length}</b>}
          <ChevronRight size={14} />
        </button>
        {matches?.length ? (
          matches.slice(0, 2).map((item) => (
            <p key={item.id} className="turn-issue">
              {item.text}
            </p>
          ))
        ) : (
          <p>{matches ? '本轮暂无问题' : issues === null ? '暂时无法读取问题' : '正在核对问题…'}</p>
        )}
        {issues && issues.length > 0 && (
          <button className="text-link" onClick={() => select('issues')}>
            项目共 {issues.length} 项待处理 <ArrowUpRight size={13} />
          </button>
        )}
      </section>
      <section>
        <button className="turn-heading" onClick={() => select('milestones')}>
          <span>
            <Flag size={15} />
            里程碑
          </span>
          <ChevronRight size={14} />
        </button>
        {milestone && <p>{milestone.note || '已标记本轮'}</p>}
        {actions.manage && project.id !== 'unassigned' ? (
          <button className="text-link" onClick={() => mark(task.id)}>
            {milestone ? '编辑里程碑' : '将本轮标为里程碑'}
          </button>
        ) : (
          !milestone && <p>本轮未标记</p>
        )}
      </section>
    </aside>
  )
}

export function TurnDesk({ items, tasks, actions, now, mark, compare }: Props) {
  const { project, selection, focus, select } = useContext(DeskContext)!
  const timeline = useRef<HTMLElement>(null)
  const index = Math.max(
    0,
    items.findIndex((row) => row.id === selection.id),
  )
  const task = items[index]
  const { detail, detailRevision, pending, retry } = useTurn(task)
  const revision = useMemo(() => tasks.map((row) => row.rev).join(','), [tasks])
  const issues = useIssues(project, revision)
  const pane = selection.pane
  function choose(row: Task) {
    if (selection.id !== row.id) focus({ id: row.id, pane })
    const node = timeline.current
    const tabs = node?.closest('.project-desk')?.querySelector('.desk-tabs')
    if (!node || !tabs) return
    const shift = node.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom - 9
    if (shift < 0) window.scrollBy(0, shift)
  }
  return (
    <section className="evolution" aria-label="项目时间线" ref={timeline}>
      <div className="turn-layout" data-pane={pane}>
        <Rail task={task} items={items} actions={actions} now={now} compare={compare} choose={choose} />
        <div className="turn-mobile" role="group" aria-label="本轮视图">
          <button
            aria-pressed={pane === 'result'}
            onClick={() => focus({ ...selection, id: task.id, pane: 'result' })}
          >
            本轮成果
          </button>
          <button
            aria-pressed={pane === 'facts'}
            onClick={() => focus({ ...selection, id: task.id, pane: 'facts' })}
          >
            执行明细
          </button>
        </div>
        <article className="turn-content" data-id={task.id} aria-label="本轮内容">
          <header>
            <div className="turn-meta">
              <StateBadge state={task.state} mini />
              <span>会话第 {task.number} 轮</span>
              <time title={fullDate(task.updated)}>{relative(task.updated, now)}</time>
              <SaveButton task={task} actions={actions} />
            </div>
            <h2>
              <button onClick={() => actions.open(task)}>
                {task.title}
                <ArrowUpRight size={16} />
              </button>
            </h2>
            {detail?.requests.length ? (
              <details key={task.id}>
                <summary>
                  原始需求
                  <ChevronDown size={14} />
                </summary>
                {detail.requests.map((req, i) => (
                  <p key={i}>{req.text}</p>
                ))}
              </details>
            ) : null}
          </header>
          {detail ? (
            <TurnContent key={task.id} detail={detail} revision={detailRevision} actions={actions} />
          ) : pending ? (
            <Spinner label="正在读取本轮" />
          ) : (
            <div className="turn-retry" role="alert">
              暂时无法读取本轮内容{' '}
              <button className="text-link" onClick={retry}>
                重试
              </button>
            </div>
          )}
          <footer className="turn-links">
            {items.length > 1 && (
              <button className="text-link" disabled={!index} onClick={() => choose(items[index - 1])}>
                <ChevronLeft size={14} />
                上一条
              </button>
            )}
            <button className="text-link" onClick={() => actions.open(task)}>
              任务详情
              <ArrowUpRight size={14} />
            </button>
            {items.length > 1 && (
              <button
                className="text-link"
                disabled={index === items.length - 1}
                onClick={() => choose(items[index + 1])}
              >
                下一条
                <ChevronRight size={14} />
              </button>
            )}
          </footer>
        </article>
        <div className="turn-inspector">
          <TurnFacts
            task={task}
            detail={detail}
            pending={pending}
            actions={actions}
            issues={issues}
            mark={mark}
          />
          <nav className="turn-actions" aria-label="本轮快捷操作">
            <button className="secondary" onClick={() => actions.open(task, 'thread')}>
              <MessageSquareText size={14} />
              同一对话
            </button>
            {compare && (
              <button className="secondary" onClick={() => compare(task)}>
                <Columns2 size={14} />
                对比此轮
              </button>
            )}
            <ContinueTask task={task} />
            {actions.relay && project.id !== 'unassigned' && (
              <button className="secondary" onClick={() => actions.relay?.(task)}>
                <MessagesSquare size={14} />
                引用追问
              </button>
            )}
            {actions.relay && project.id !== 'unassigned' && (
              <button className="secondary" onClick={() => select('collab')}>
                <UsersRound size={14} />
                项目协作
              </button>
            )}
          </nav>
        </div>
      </div>
    </section>
  )
}
