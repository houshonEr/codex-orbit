import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bell, CheckCheck, ChevronRight, ChevronDown, Radio, WifiOff } from 'lucide-react'
import { getPref, pref, projectFor, relative, when, type Board, type Task, type TaskActions } from './model'
import { Close, Cover, Empty, Modal } from './ui'
import { useFeed } from './feed'

type Marks = Record<string, string>

const readMarks = (name: string) => {
  const value = getPref<Marks | null>(name, null)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

// Retain only opaque identifiers and the revision last displayed to this browser.
// Opening the dashboard for the first time never labels its entire history as new.
export function useUpdates(board: Board) {
  const { view } = useFeed()
  const storeKey = 'seen.' + (view || 'computer')
  const [seen, setSeen] = useState(() => readMarks(storeKey))
  const unread = useMemo(
    () =>
      new Set(seen ? board.tasks.filter((t) => t.news && seen[t.id] !== t.news.rev).map((t) => t.id) : []),
    [seen, board.tasks],
  )
  const all = useCallback(() => {
    const marks: Marks = {}
    for (const t of board.tasks) if (t.news) marks[t.id] = t.news.rev
    pref(storeKey, marks)
    setSeen(marks)
  }, [board.tasks, storeKey])
  const read = useCallback(
    (task: Task) => {
      if (!task.news || !seen || seen[task.id] === task.news.rev) return
      const merged = { ...seen, ...readMarks(storeKey), [task.id]: task.news.rev }
      pref(storeKey, merged)
      setSeen(merged)
    },
    [seen, storeKey],
  )
  useEffect(() => {
    if (!seen && board.mode !== 'loading' && board.mode !== 'missing' && !board.warning) all()
  }, [seen, board.mode, board.warning, all])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === 'orbit.' + storeKey || event.key === null) setSeen(readMarks(storeKey))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storeKey])
  return { unread, read, all }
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

export function Updates({
  board,
  actions,
  now,
  last,
  offline,
  auto,
  all,
  close,
}: {
  board: Board
  actions: TaskActions
  now: number
  last: number
  offline: boolean
  auto: boolean
  all: () => void
  close: () => void
}) {
  const [limit, setLimit] = useState(12)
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
          {items.length === 0 ? (
            <Empty title="还没有更新" text="新的任务进展和回复会出现在这里。" />
          ) : (
            items.slice(0, limit).map((t, i) => {
              const isNew = actions.unread.has(t.id)
              return (
                <div key={t.id}>
                  {count > 0 && i === count && <div className="news-earlier">之前的更新</div>}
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
                          {t.news.kind === 'done' && !t.hasResult ? '已结束' : labels[t.news.kind]}
                        </span>
                        <span>{projectFor(board.projects, t.project).name}</span>
                        <time>{relative(t.news.time, now)}</time>
                      </div>
                      <strong>{t.title}</strong>
                      <p>{t.summary || t.step || '等待进展说明'}</p>
                    </div>
                    <ChevronRight size={16} />
                  </button>
                </div>
              )
            })
          )}
          {items.length > limit && (
            <button className="text-link news-more" onClick={() => setLimit((v) => v + 16)}>
              查看更多 <ChevronDown size={15} />
            </button>
          )}
        </div>
        <div className="updates-note">每轮展示最近一次进展或结果。已读状态仅保存在这台设备的浏览器中。</div>
      </div>
    </Modal>
  )
}
