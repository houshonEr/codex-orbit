import { projectTitle } from './ProjectTitle'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  CheckCheck,
  ChevronRight,
  ChevronDown,
  Radio,
  WifiOff,
  History,
  Files,
  Images,
} from 'lucide-react'
import {
  getPref,
  pad,
  pref,
  projectFor,
  relative,
  when,
  type Board,
  type Task,
  type TaskActions,
} from './model'
import { Close, Cover, Empty, Modal } from './ui'
import { SignalSettings } from './Signals'
import { useCollaboration } from './Collab'
import { useFeed } from './feed'
import { usable, useRecap } from './useRecap'

type Marks = Record<string, string>

const readMarks = (name: string) => {
  const value = getPref<Marks | null>(name, null)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

// Retain only opaque identifiers and the revision last displayed to this browser.
// Opening the dashboard for the first time never labels its entire history as new.
export function useUpdates(board: Board, last: number, offline: boolean, auto: boolean) {
  const { view } = useFeed()
  const storeKey = 'seen.' + (view || 'computer')
  const [seen, setSeen] = useState(() => readMarks(storeKey))
  const missed = useRecap('recap.' + (view || 'computer'), board, last, offline, auto, seen)
  const { clear, photoTasks } = missed
  const unread = useMemo(
    () =>
      new Set(
        seen
          ? board.tasks
              .filter((t) => t.news && (seen[t.id] !== t.news.rev || photoTasks.has(t.id)))
              .map((t) => t.id)
          : [],
      ),
    [seen, board.tasks, photoTasks],
  )
  const all = useCallback(() => {
    const marks: Marks = {}
    for (const t of board.tasks) if (t.news) marks[t.id] = t.news.rev
    pref(storeKey, marks)
    setSeen(marks)
    clear()
  }, [board.tasks, storeKey, clear])
  const acknowledge = () => {
    const marks = { ...seen, ...readMarks(storeKey) }
    // New activity *after* returning belongs to the regular unread list.
    for (const task of missed.items) {
      if (missed.ids[task.id] === task.news.rev) marks[task.id] = task.news.rev
    }
    pref(storeKey, marks)
    setSeen(marks)
    clear(missed.items.map((task) => task.id))
  }
  const read = useCallback(
    (task: Task) => {
      if (!task.news || !seen || (seen[task.id] === task.news.rev && !photoTasks.has(task.id))) return
      const merged = { ...seen, ...readMarks(storeKey), [task.id]: task.news.rev }
      pref(storeKey, merged)
      setSeen(merged)
      clear([task.id])
    },
    [seen, storeKey, clear, photoTasks],
  )
  useEffect(() => {
    if (!seen && usable(board) && !offline && last) all()
  }, [seen, board, all, offline, last])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'orbit.' + storeKey || event.key === null) setSeen(readMarks(storeKey))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storeKey])
  return { unread, read, all, recap: { ...missed, acknowledge } }
}

type Recap = ReturnType<typeof useUpdates>['recap']

function distribution(recap: Recap, includeImages = false) {
  const items = recap.items.filter((t) => recap.ids[t.id])
  const finished = items.filter((t) => t.news.kind === 'done').length
  const questions = items.filter((t) => t.news.kind === 'question').length
  const active = items.filter((t) => ['started', 'progress'].includes(t.news.kind)).length
  const rest = items.length - finished - questions - active
  return [
    questions && questions + ' 项待答复',
    finished && finished + ' 项已完成',
    active && active + ' 项有进展',
    rest && rest + ' 项需关注',
    includeImages && recap.photos.length && '新增 ' + recap.photos.length + ' 个图片版本',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function RecapBanner({ recap, open }: { recap: Recap; open: () => void }) {
  if (!recap.items.length) return null
  return (
    <div className="recap-banner">
      <button type="button" onClick={open} aria-label="查看离开期间的更新">
        <span className="recap-icon">
          <History size={20} />
        </span>
        <span>
          <strong>离开期间有 {recap.items.length} 项任务更新</strong>
          <small>{distribution(recap, true)}</small>
        </span>
        <span className="recap-open">
          查看汇总 <ChevronRight size={16} />
        </span>
      </button>
    </div>
  )
}

const labels = {
  started: '开始任务',
  progress: '新进展',
  question: '有待答复的问题',
  done: '已返回结果',
  interrupted: '已中断',
  failed: '执行失败',
  unknown: '状态待确认',
}

function Entry({
  task: t,
  actions,
  now,
  close,
  newer,
  capture,
}: {
  task: Task
  actions: TaskActions
  now: number
  close: () => void
  newer?: boolean
  capture?: number
}) {
  const isNew = actions.unread.has(t.id)
  return (
    <button
      className={'update-item' + (isNew ? ' unread' : '')}
      onClick={() => {
        close()
        actions.open(t)
      }}
    >
      <Cover task={t} compact />
      <div>
        <div className="update-meta">
          <span className={'news-kind ' + t.news.kind}>
            {capture
              ? '新增图片版本'
              : t.news.kind === 'done' && !t.hasResult
                ? '已结束'
                : labels[t.news.kind]}
          </span>
          <span>{projectTitle(projectFor(actions.projects, t.project))}</span>
          <time>{relative(capture || t.news.time, now)}</time>
        </div>
        <strong>{t.title}</strong>
        <p>{t.brief?.focus || t.summary || t.step || '等待进展说明'}</p>
        {newer && <small className="recap-newer">返回后还有更新</small>}
      </div>
      <ChevronRight size={16} />
    </button>
  )
}

function recapDate(time: number) {
  const d = new Date(time)
  return d.getMonth() + 1 + '/' + d.getDate() + ' ' + when(time)
}

function RecapMedia({ recap, actions, close }: { recap: Recap; actions: TaskActions; close: () => void }) {
  const { imageUrl } = useFeed()
  const [limit, setLimit] = useState(3)
  const { photos } = recap
  if (!photos.length || !actions.inspect) return null
  const watched = photos.filter((p) => p.snapshot.origin === 'watch').length
  return (
    <section className="recap-media">
      <div>
        <Images size={16} />
        <strong>新增 {photos.length} 个图片版本</strong>
        <span>{watched > 0 ? '目录监控 ' + watched + ' 个' : '点击图片前往画廊'}</span>
      </div>
      <div className="recap-images">
        {photos.slice(0, limit).map((photo) => {
          const version = 'V' + pad(photo.snapshot.version)
          return (
            <button
              key={photo.id}
              title={photo.name + ' · ' + version}
              aria-label={'在画廊查看 ' + photo.name + ' ' + version}
              onClick={() => {
                close()
                actions.inspect?.(photo.id)
              }}
            >
              <img src={imageUrl(photo.id, 'tile')} alt="" loading="lazy" />
              <span>{version}</span>
            </button>
          )
        })}
      </div>
      {limit < photos.length && (
        <button className="text-link news-more" onClick={() => setLimit((n) => n + 12)}>
          更多图片版本
          <ChevronDown size={15} />
        </button>
      )}
    </section>
  )
}

function RecapList({
  recap,
  actions,
  now,
  close,
}: {
  recap: Recap
  actions: TaskActions
  now: number
  close: () => void
}) {
  const groups = new Map<string, Task[]>()
  for (const t of [...recap.items].sort(
    (a, b) =>
      Number(b.news.kind === 'question') - Number(a.news.kind === 'question') || b.news.time - a.news.time,
  )) {
    const group = groups.get(t.project) || []
    group.push(t)
    groups.set(t.project, group)
  }
  const from = recapDate(recap.from)
  const until = recapDate(recap.until)
  const files = recap.items.reduce((sum, t) => sum + t.files, 0)
  const added = recap.items.reduce((sum, t) => sum + t.added, 0)
  const removed = recap.items.reduce((sum, t) => sum + t.removed, 0)
  return (
    <>
      <section className="recap-heading">
        <small>
          <History size={15} /> {from === until ? from + ' 返回' : from + ' 至 ' + until}
        </small>
        <h3>{groups.size} 个项目有更新</h3>
        <p>{distribution(recap)}</p>
        {files > 0 && (
          <div className="recap-stats">
            <Files size={15} />
            <span>
              相关任务补丁累计涉及 <b>{files}</b> 个文件{recap.items.length > 1 && '（跨轮重复计数）'}
            </span>
            <span>
              <b>+{added}</b> <b>−{removed}</b> 行
            </span>
          </div>
        )}
        <button className="text-link" onClick={recap.acknowledge}>
          <CheckCheck size={15} />
          将这批标为已读
        </button>
      </section>
      <RecapMedia recap={recap} actions={actions} close={close} />
      {[...groups].map(([id, tasks], index) => (
        <RecapGroup
          key={id}
          expanded={index === 0}
          id={id}
          tasks={tasks}
          actions={actions}
          now={now}
          close={close}
          recap={recap}
        />
      ))}
    </>
  )
}

function RecapGroup({
  id,
  expanded,
  tasks,
  recap,
  actions,
  now,
  close,
}: {
  id: string
  expanded: boolean
  tasks: Task[]
  recap: Recap
  actions: TaskActions
  now: number
  close: () => void
}) {
  const [open, toggle] = useState(expanded)
  const [limit, setLimit] = useState(12)
  return (
    <section className="recap-group">
      <button className="recap-project" aria-expanded={open} onClick={() => toggle(!open)}>
        <ChevronRight size={16} />
        <strong>{projectTitle(projectFor(actions.projects, id))}</strong>
        <span className="count">{tasks.length}</span>
      </button>
      {open && (
        <>
          {tasks.slice(0, limit).map((t) => (
            <Entry
              key={t.id}
              task={t}
              actions={actions}
              now={now}
              close={close}
              newer={!!recap.ids[t.id] && recap.ids[t.id] !== t.news.rev}
              capture={
                recap.ids[t.id] ? undefined : recap.photos.find((p) => p.task === t.id)?.snapshot.captured
              }
            />
          ))}
          {limit < tasks.length && (
            <button className="text-link news-more" onClick={() => setLimit((n) => n + 16)}>
              更多进展
              <ChevronDown size={15} />
            </button>
          )}
        </>
      )}
    </section>
  )
}

export function Updates({
  board,
  actions,
  now,
  last,
  offline,
  auto,
  all,
  recap,
  close,
}: {
  board: Board
  actions: TaskActions
  now: number
  last: number
  offline: boolean
  auto: boolean
  all: () => void
  recap: Recap
  close: () => void
}) {
  const { projects: reviews } = useCollaboration()
  const [limit, setLimit] = useState(12)
  const [recent, showRecent] = useState(false)
  const missed = !!recap.items.length && !recent
  const count = actions.unread.size
  const items = board.tasks
    .filter((task) => task.news)
    .sort(
      (a, b) =>
        Number(actions.unread.has(b.id)) - Number(actions.unread.has(a.id)) || b.news.time - a.news.time,
    )
  return (
    <Modal className="popup updates-popup" label="最近更新" close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <Bell size={20} />
            最近更新{count > 0 && <span className="count">{count}</span>}
          </h2>
          <Close action={close} />
        </header>
        <div className="updates-summary">
          <span>
            {offline ? <WifiOff size={15} /> : <Radio size={15} />}
            {offline
              ? '暂时离线'
              : !auto
                ? '自动同步已暂停'
                : last
                  ? '同步于 ' + when(last, true)
                  : '正在同步'}
          </span>
          {count > 0 && (
            <button className="text-link" onClick={all}>
              <CheckCheck size={16} /> 全部标为已读
            </button>
          )}
        </div>
        <div className="updates-list">
          <SignalSettings projects={board.projects} />
          {actions.collaborate &&
            reviews
              .filter((p) => p.open > 0 && p.project !== 'unassigned')
              .map((p) => (
                <button
                  className="signal-note"
                  key={p.project}
                  onClick={() => {
                    close()
                    actions.collaborate?.(p.project)
                  }}
                >
                  <Bell size={15} />
                  {projectTitle(projectFor(board.projects, p.project))} · {p.open} 条协作待办
                  <ChevronRight size={14} />
                </button>
              ))}
          {!!recap.items.length && (
            <div className="recap-tabs" role="group" aria-label="更新范围">
              <button aria-pressed={missed} onClick={() => showRecent(false)}>
                离开期间 · {recap.items.length}
              </button>
              <button aria-pressed={!missed} onClick={() => showRecent(true)}>
                全部更新
              </button>
            </div>
          )}
          {missed ? (
            <RecapList recap={recap} actions={actions} now={now} close={close} />
          ) : items.length === 0 ? (
            <Empty title="还没有更新" text="新的任务进展和回复会出现在这里。" />
          ) : (
            items.slice(0, limit).map((t, i) => {
              return (
                <div key={t.id}>
                  {count > 0 && i === count && <div className="news-earlier">之前的更新</div>}
                  <Entry task={t} actions={actions} now={now} close={close} />
                </div>
              )
            })
          )}
          {!missed && items.length > limit && (
            <button className="text-link news-more" onClick={() => setLimit((v) => v + 16)}>
              查看更多 <ChevronDown size={15} />
            </button>
          )}
        </div>
        <div className="updates-note">
          {missed
            ? '按任务展示最新状态。标记这批已读不会清除返回后的新消息。'
            : '每轮展示最近一次进展或结果。已读状态仅保存在这台设备的浏览器中。'}
        </div>
      </div>
    </Modal>
  )
}
