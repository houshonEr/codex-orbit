import { useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  FileDiff,
  Flag,
  ImageOff,
  SplitSquareHorizontal,
} from 'lucide-react'
import { useFeed } from './feed'
import Gallery from './Gallery'
import {
  date,
  fullDate,
  pad,
  roles,
  when,
  type Detail,
  type Photo,
  type Task,
  type TaskActions,
} from './model'
import { Close, Cover, Modal, SaveButton, StateBadge } from './ui'
import './evolution.css'

interface Props {
  items: Task[]
  all: Task[]
  actions: TaskActions
  now: number
  onMark: (task: string) => void
}
type Pair = [string, string]

function dayLabel(stamp: number, now: number) {
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const key = date(stamp, true)
  const prefix =
    key === date(now, true) ? '今天 · ' : key === date(yesterday.getTime(), true) ? '昨天 · ' : ''
  return prefix + date(stamp, new Date(stamp).getFullYear() !== today.getFullYear())
}

function summary(task: Task) {
  return task.brief?.focus || task.step || task.summary || '暂时没有公开回复'
}

function sameImage(a?: Photo | null, b?: Photo | null) {
  if (!a || !b) return false
  if (a.snapshot && b.snapshot) return a.snapshot.digest === b.snapshot.digest
  return a.id === b.id || a.source === b.id || b.source === a.id
}

function pictureLabel(photo: Photo) {
  const s = photo.snapshot
  if (!s) return roles[photo.role] + ' · ' + photo.name
  return (s.origin === 'baseline' ? '现存版' : '已归档') + ' V' + s.version + ' · ' + photo.name
}

// Use the overview only. A comparison never needs to fetch a project's whole history.
function recommend(tasks: Task[], anchor?: Task): Pair {
  const visual = tasks.filter((t) => t.cover && t.cover.role !== 'input')
  const results = visual.filter((t) => t.state === 'done' && t.cover?.role === 'result')
  const subject = anchor ?? results[0] ?? visual[0] ?? tasks[0]
  const others = tasks.filter((t) => t.id !== subject.id)
  const distinct = (t: Task) => t.id !== subject.id && !sameImage(t.cover, subject.cover)
  const candidates = [results.filter(distinct), visual.filter(distinct), others].find((list) => list.length)!
  const other =
    candidates.find((t) => t.updated < subject.updated && t.thread === subject.thread) ??
    candidates.find((t) => t.updated < subject.updated) ??
    candidates.at(-1)!
  return other.updated <= subject.updated ? [other.id, subject.id] : [subject.id, other.id]
}

function Plan({ task, actions }: { task: Task; actions: TaskActions }) {
  const brief = task.brief
  if (!brief?.total) return null
  return (
    <button
      className="evo-plan"
      title={brief.stage || '查看执行计划'}
      onClick={() => actions.open(task, 'progress')}
    >
      <span>
        计划 {brief.completed}/{brief.total}
      </span>
      <i>
        <b style={{ width: Math.min(100, (brief.completed / brief.total) * 100) + '%' }} />
      </i>
      {brief.stage && brief.stage !== summary(task) && <span className="evo-stage">{brief.stage}</span>}
    </button>
  )
}

export function ProjectEvolution({ items, all, actions, now, onMark }: Props) {
  const [pair, select] = useState<Pair>()
  // The board supplies all tasks in this project in newest-first order, independently of timeline filters.
  const tasks = all
  const project = actions.projects.find((p) => p.id === tasks[0]?.project)
  const marks = new Map(project?.profile?.milestones.map((m) => [m.task, m]))
  const milestones = new Map<string, string>()
  const results = tasks.filter((t) => t.state === 'done' && t.hasResult)
  if (results.length > 1) milestones.set(results.at(-1)!.id, '首份结果')
  if (results.length) milestones.set(results[0].id, '最新结果')
  const days = new Map<string, Task[]>()
  for (const t of items) {
    const day = dayLabel(t.updated, now)
    if (!days.has(day)) days.set(day, [])
    days.get(day)!.push(t)
  }
  const canCompare = tasks.length > 1 && tasks[0].project !== 'unassigned'
  const a = pair && tasks.find((t) => t.id === pair[0])
  const b = pair && tasks.find((t) => t.id === pair[1])
  return (
    <section className="evolution" aria-label="项目时间线">
      {[...days].map(([day, records], index) => (
        <section key={day}>
          <div className="evo-date">
            <h2>{day}</h2>
            <span>{records.length} 轮</span>
            {index === 0 && canCompare && (
              <button
                className="secondary"
                onClick={() => select(recommend(tasks))}
                title="在当前项目中选择两轮任务"
              >
                <Columns2 size={15} />
                跨轮对比
              </button>
            )}
          </div>
          {records.map((task) => {
            const mark = marks.get(task.id)
            const flag = mark ? '里程碑' : milestones.get(task.id)
            const running = task.state === 'running'
            return (
              <div key={task.id} className={'evo-point ' + (running ? 'live' : flag ? 'flagged' : '')}>
                <time title={fullDate(task.updated)}>{when(task.updated)}</time>
                <article className="task evo-entry" data-id={task.id}>
                  <Cover task={task} onImage={() => actions.open(task, 'result', true)} />
                  <div className="evo-copy">
                    <div className="evo-labels">
                      <StateBadge state={task.state} mini />
                      <time>{when(task.updated)}</time>
                      <span>第 {task.number} 轮</span>
                      {flag && (
                        <b>
                          <Flag size={12} />
                          {flag}
                        </b>
                      )}
                    </div>
                    <h3>
                      <button className="stretch" onClick={() => actions.open(task)} title={task.title}>
                        {actions.unread.has(task.id) && <i className="unread-mark" aria-label="有未读更新" />}
                        {task.title}
                      </button>
                    </h3>
                    <p>{summary(task)}</p>
                    {mark?.note && (
                      <p className="evo-mark-note" title={mark.note}>
                        {mark.note}
                      </p>
                    )}
                  </div>
                  {actions.manage && project && project.id !== 'unassigned' && (
                    <button
                      className="icon-btn evo-milestone"
                      title={mark ? '编辑里程碑' : '标记里程碑'}
                      aria-label={(mark ? '编辑里程碑 · ' : '标记里程碑 · ') + task.title}
                      aria-pressed={!!mark}
                      onClick={() => onMark(task.id)}
                    >
                      <Flag size={16} fill={mark ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  <SaveButton task={task} actions={actions} />
                  <div className="evo-facts">
                    {task.files ? (
                      <button onClick={() => actions.open(task, 'changes')}>
                        <FileDiff size={14} />
                        {task.files} 个文件
                      </button>
                    ) : (
                      <button onClick={() => actions.open(task, 'progress')}>{task.messages} 条进展</button>
                    )}
                    <Plan task={task} actions={actions} />
                    {canCompare && (
                      <button
                        className="evo-compare"
                        onClick={() => select(recommend(tasks, task))}
                        aria-label={'对比此轮 · ' + task.title}
                      >
                        <Columns2 size={14} />
                        对比
                      </button>
                    )}
                  </div>
                </article>
              </div>
            )
          })}
        </section>
      ))}
      {canCompare && a && b && <Comparison tasks={tasks} a={a} b={b} select={select} open={actions.open} />}
    </section>
  )
}

function useTurn(task: Task) {
  const { api } = useFeed()
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{ id: string; detail?: Detail }>()
  useEffect(() => {
    const controller = new AbortController()
    api<Detail>('task/' + task.id, undefined, controller.signal)
      .then((detail) => {
        if (detail.id !== task.id || detail.project !== task.project) throw new Error('任务已变更')
        if (!controller.signal.aborted) setResult({ id: task.id, detail })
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
    pending: !active,
    retry: () => {
      setResult(undefined)
      retry((n) => n + 1)
    },
  }
}

function stamp(t: Task) {
  const d = new Date(t.updated)
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${when(t.updated)} · 第 ${t.number} 轮`
}

function choosePictures(left: Photo[], right: Photo[], chosen: Pair) {
  const a = left.find((img) => img.id === chosen[0])
  const b = right.find((img) => img.id === chosen[1])
  const pick = (images: Photo[], except?: Photo) =>
    images.find((img) => img.role === 'result' && !sameImage(img, except)) ??
    images.find((img) => img.role === 'review' && !sameImage(img, except)) ??
    images.find((img) => img.role !== 'input')
  const first = a ?? pick(left, b)
  const second = b ?? pick(right, first)
  return [a ?? pick(left, second), second]
}

function Comparison({
  a,
  b,
  tasks,
  select,
  open,
}: {
  a: Task
  b: Task
  tasks: Task[]
  select: (pair?: Pair) => void
  open: (task: Task) => void
}) {
  const { imageUrl } = useFeed()
  const left = useTurn(a)
  const right = useTurn(b)
  const [chosen, choose] = useState<Pair>(['', ''])
  const [failed, fail] = useState<string[]>([])
  const [gallery, show] = useState<Photo[]>()
  const [first, second] = choosePictures(left.detail?.images ?? [], right.detail?.images ?? [], chosen)
  const missing = first && second && (failed.includes(first.id) || failed.includes(second.id))
  const same = sameImage(first, second)
  const archived = first?.snapshot && second?.snapshot
  const baseline = first?.snapshot?.origin === 'baseline' || second?.snapshot?.origin === 'baseline'
  const ready = first && second && !same && !missing
  const shared = new Set(left.detail?.changes.map((c) => c.name))
  const common = new Set(right.detail?.changes.filter((c) => shared.has(c.name)).map((c) => c.name))
  // Keep the back gesture local to each layer. No task, project or image identifiers in history.
  useEffect(() => {
    if (!history.state?.orbitCompare) history.pushState({ orbitCompare: true }, '')
    const back = (event: PopStateEvent) => {
      if (event.state?.orbit) return
      if (!event.state?.orbitGallery) show(undefined)
      if (!event.state?.orbitCompare) select()
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [select])
  const close = () => (history.state?.orbitCompare ? history.back() : select())
  const preview = (images: Photo[]) => {
    history.pushState({ orbitCompare: true, orbitGallery: true }, '')
    show(images)
  }

  return (
    <>
      <Modal className="evo-dialog" label="跨轮对比" close={close}>
        <div className="evo-sheet">
          <header>
            <h2>
              <Columns2 size={18} />
              跨轮对比
            </h2>
            <Close action={close} label="关闭跨轮对比" />
          </header>
          <div className="evo-columns">
            {[left, right].map(({ task, detail, pending, retry }, i) => {
              const side = i ? 'B' : 'A'
              const photo = i ? second : first
              const other = i ? a : b
              return (
                <section key={side} aria-label={'任务 ' + side}>
                  <label className="select-input">
                    <b>{side}</b>
                    <span>{stamp(task)}</span>
                    <ChevronDown size={14} />
                    <select
                      aria-label={'选择任务 ' + side}
                      value={task.id}
                      onChange={(e) => {
                        const id = e.target.value
                        select(i ? [a.id, id] : [id, b.id])
                        choose(i ? [chosen[0], ''] : ['', chosen[1]])
                      }}
                    >
                      {tasks.map((t) => (
                        <option key={t.id} disabled={other.id === t.id} value={t.id}>
                          {stamp(t)} · {t.title}
                          {t.imageCount ? ' · 有图' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <h3>
                    <button onClick={() => open(task)} title={task.title}>
                      <span>{task.title}</span>
                      <ChevronRight size={14} />
                    </button>
                  </h3>
                  <StateBadge state={task.state} mini />
                  <p>{summary(task)}</p>
                  {pending ? (
                    <p role="status">正在读取…</p>
                  ) : !detail ? (
                    <button className="text-link" onClick={retry}>
                      读取失败，重试
                    </button>
                  ) : (
                    <>
                      <div className="evo-preview">
                        {photo && !failed.includes(photo.id) ? (
                          <button onClick={() => preview([photo])} aria-label={'放大图片 ' + side}>
                            <img
                              src={imageUrl(photo.id, 'cover')}
                              alt={photo.name}
                              onError={() => fail((ids) => [...ids, photo.id])}
                            />
                          </button>
                        ) : (
                          <>
                            <ImageOff size={18} />
                            {photo ? '图片不可读取' : detail.images.length ? '仅有输入图' : '未记录图片'}
                          </>
                        )}
                      </div>
                      {!!detail.images.length && (
                        <label className="select-input">
                          <span>{photo ? pictureLabel(photo) : '选择输入图'}</span>
                          <ChevronDown size={14} />
                          <select
                            aria-label={'选择图片 ' + side}
                            value={photo?.id || ''}
                            onChange={(e) => {
                              const id = e.target.value
                              choose(i ? [chosen[0], id] : [id, chosen[1]])
                            }}
                          >
                            {!photo && (
                              <option value="" disabled>
                                选择输入图
                              </option>
                            )}
                            {detail.images.map((img) => (
                              <option key={img.id} value={img.id}>
                                {pictureLabel(img)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                </section>
              )
            })}
          </div>
          <div className="evo-note">
            {ready && (
              <button className="primary" onClick={() => preview([first, second])}>
                <SplitSquareHorizontal size={16} />
                滑动对照
              </button>
            )}
            <span>
              {same && (archived ? '两份归档的图片内容相同，请换图。' : '两轮引用同一文件，请换图。')}
              {baseline
                ? '现存版仅记录开始归档时的文件，无法还原覆盖前的内容。'
                : archived
                  ? ready
                    ? '两图均已归档，打开对照可查看采集时间。'
                    : '两图均已归档。'
                  : first || second
                    ? '未归档图片取自当前文件，覆盖后的旧图无法还原。'
                    : '可选择同项目的其他轮次查看记录。'}
            </span>
          </div>
          <div className="evo-files">
            <h3>
              <FileDiff size={16} />
              文件改动{common.size > 0 && <span>两轮均改动 {common.size} 个文件</span>}
            </h3>
            <div className="evo-columns">
              {[left, right].map(({ task, detail, pending }, i) => (
                <section key={task.id}>
                  <strong>
                    {i ? 'B' : 'A'} · {task.files} 个文件
                  </strong>
                  {task.files > 0 && (
                    <div className="evo-count">
                      +{task.added} <span>−{task.removed}</span>
                    </div>
                  )}
                  {detail?.changes.map((file) => (
                    <div key={file.name} className={common.has(file.name) ? 'both' : ''}>
                      <code>{file.name}</code>
                      {common.has(file.name) && <small>共同改动</small>}
                    </div>
                  ))}
                  {!!task.files && !detail && !pending && <p>文件列表暂不可用</p>}
                </section>
              ))}
            </div>
          </div>
        </div>
      </Modal>
      {gallery && <Gallery images={gallery} start={0} paired={gallery.length === 2} close={close} />}
    </>
  )
}
