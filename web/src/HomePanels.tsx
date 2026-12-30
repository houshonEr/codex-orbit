import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Clock3,
  Columns2,
  Images,
  Inbox,
  PanelTop,
  SlidersHorizontal,
  Timer,
} from 'lucide-react'
import { useFeed } from './feed'
import { projectTitle } from './ProjectTitle'
import {
  getPref,
  pref,
  pad,
  projectFor,
  relative,
  type ArchiveItem,
  type Board,
  type Task,
  type TaskActions,
} from './model'
import { Close, Modal } from './ui'
import { useCollaboration, ReviewButton } from './Collab'
import Gallery from './Gallery'
import { stalled } from './Signals'

const modules = {
  live: '进行中',
  art: '最新成果',
  activity: '任务活动',
  finished: '最近完成',
  pulse: '项目动态',
  stopped: '未完成记录',
}
type Module = keyof typeof modules
const initial = Object.keys(modules) as Module[]
const secondary = new Set<Module>(['art', 'activity', 'pulse'])
type Options = { order: Module[]; hidden: Module[]; rail: Module[] }
const defaults: Options = { order: initial, hidden: [], rail: [...secondary] }
function readOptions(key: string) {
  const data = getPref<Options>(key, defaults)
  if (
    !data ||
    !Array.isArray(data.order) ||
    !Array.isArray(data.hidden) ||
    !Array.isArray(data.rail) ||
    data.order.length !== initial.length ||
    !initial.every((k) => data.order.includes(k)) ||
    initial.every((k) => data.hidden.includes(k))
  )
    return defaults
  return data
}
export function useHomeLayout() {
  const key = 'dashboard.' + (useFeed().view || 'computer')
  const [options, save] = useState(() => readOptions(key))
  const [edit, open] = useState(false)
  const update = (patch: Partial<Options>) => {
    const result = { ...options, ...patch }
    save(result)
    pref(key, result)
  }
  function swap(pos: number, direction: number) {
    const order = [...options.order]
    const id = order[pos]
    order[pos] = order[pos + direction]
    order[pos + direction] = id
    update({ order })
  }
  const settings = (
    <>
      <button className="home-setting" aria-label="自定义主页" onClick={() => open(true)}>
        <SlidersHorizontal size={16} />
        <span>布局</span>
      </button>
      {edit && (
        <Modal label="自定义主页" className="popup dash-options" close={() => open(false)}>
          <div className="popup-inside">
            <header>
              <h2>
                <PanelTop size={19} />
                自定义主页
              </h2>
              <Close action={() => open(false)} />
            </header>
            <div className="popup-body">
              <p>按顺序显示有内容的模块。宽屏可切换主栏或侧栏，手机按下方顺序排列。</p>
              {options.order.map((k, i) => {
                const hidden = options.hidden.includes(k)
                const rail = options.rail.includes(k)
                return (
                  <div key={k} className="dash-option">
                    <label>
                      <input
                        type="checkbox"
                        checked={!hidden}
                        disabled={!hidden && options.hidden.length >= initial.length - 1}
                        onChange={() =>
                          update({
                            hidden: hidden ? options.hidden.filter((v) => v !== k) : [...options.hidden, k],
                          })
                        }
                      />
                      {modules[k]}
                    </label>
                    <button
                      aria-label={modules[k] + '切换分栏'}
                      onClick={() =>
                        update({ rail: rail ? options.rail.filter((v) => v !== k) : [...options.rail, k] })
                      }
                    >
                      <Columns2 size={14} />
                      {rail ? '侧栏' : '主栏'}
                    </button>
                    <button aria-label={modules[k] + '上移'} disabled={i === 0} onClick={() => swap(i, -1)}>
                      <ArrowUp size={16} />
                    </button>
                    <button
                      aria-label={modules[k] + '下移'}
                      disabled={i === initial.length - 1}
                      onClick={() => swap(i, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                  </div>
                )
              })}
              <div className="dash-foot">
                <button className="text-link" onClick={() => update(defaults)}>
                  恢复默认
                </button>
                <button className="primary" onClick={() => open(false)}>
                  <Check size={16} />
                  完成
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
  function columns(blocks: Record<Module, ReactNode>) {
    const group = (rail: boolean) =>
      options.order.flatMap((key, order) =>
        options.rail.includes(key) === rail && blocks[key] && !options.hidden.includes(key)
          ? [
              <div className="dash-block" key={key} data-section={key} style={{ order }}>
                {blocks[key]}
              </div>,
            ]
          : [],
      )
    const main = group(false),
      side = group(true)
    return (
      <div
        className={'content home-content orbit-columns' + (main.length && side.length ? '' : ' single-col')}
      >
        {!!main.length && <div className="mission-feed">{main}</div>}
        {!!side.length && (
          <aside className="mission-rail" aria-label="活动与项目">
            {side}
          </aside>
        )}
        {!main.length && !side.length && (
          <button className="secondary" onClick={() => open(true)}>
            当前模块暂无内容 · 调整布局
          </button>
        )}
      </div>
    )
  }
  return { settings, columns }
}

export function Attention({ actions, board, now }: { actions: TaskActions; board: Board; now: number }) {
  const { projects, local } = useCollaboration()
  const [expanded, show] = useState(false)
  const pending = useMemo(() => {
    const rows = new Map<
      string,
      { label: string; title: string; action: string; go: () => void; rank: number }
    >()
    const add = (id: string, rank: number, label: string, title: string, action: string, go: () => void) => {
      if ((rows.get(id)?.rank ?? 9) > rank) rows.set(id, { rank, label, title, action, go })
    }
    const task = (t: Task, rank: number, label: string, action: string) =>
      add(t.project, rank, label, t.title, action, () =>
        actions.open(t, t.state === 'running' ? 'progress' : 'result'),
      )
    for (const t of board.tasks) {
      if (t.state === 'running' && t.news.kind === 'question') task(t, 0, '等你回复', '查看问题')
      else if (t.state === 'failed' && (actions.unread.has(t.id) || now - t.updated < 86400000))
        task(t, 2, '任务失败', '查看原因')
      else if (stalled(t, now)) task(t, 3, '进度未更新', '查看进度')
      else if (t.state === 'done' && actions.unread.has(t.id)) task(t, 4, '有新成果', '查看结果')
    }
    for (const p of projects) {
      if (!actions.collaborate || p.project === 'unassigned') continue
      if (local && p.open)
        add(p.project, 1, '协作待办', p.open + ' 条需求待处理', '处理待办', () =>
          actions.collaborate?.(p.project),
        )
    }
    return [...rows].sort((a, b) => a[1].rank - b[1].rank)
  }, [board, actions, now, projects, local])
  const current = !local && actions.collaborate && projects.find((p) => p.enabled && p.until > now)
  if (!pending.length && !current) return null
  return (
    <section className="attention" aria-label="待处理">
      {current && (
        <button className="attention-row priority-1" onClick={() => actions.collaborate?.(current.project)}>
          <span className="attention-icon">
            <Inbox size={21} />
          </span>
          <span className="attention-label">
            <small>
              <strong>手机协作</strong>
              {projectTitle(projectFor(board.projects, current.project))}
            </small>
            <b>
              {current.open ? current.open + ' 条待办 · ' : ''}剩余 {current.remaining} 次 ·{' '}
              {Math.ceil((current.until - now) / 60000)} 分钟
            </b>
          </span>
          <span className="attention-action">
            进入协作
            <ChevronRight size={15} />
          </span>
        </button>
      )}
      {pending.slice(0, expanded ? pending.length : 1).map(([id, row]) => {
        const Icon = [CircleHelp, Inbox, CircleAlert, Timer, BellRing][row.rank]
        return (
          <button className={'attention-row priority-' + row.rank} key={id} onClick={row.go}>
            <span className="attention-icon">
              <Icon size={21} />
            </span>
            <span className="attention-label">
              <small>
                <strong>{row.label}</strong>
                {projectTitle(projectFor(board.projects, id))}
              </small>
              <b>{row.title}</b>
            </span>
            <span className="attention-action">
              {row.action}
              <ChevronRight size={15} />
            </span>
          </button>
        )
      })}
      {pending.length > 1 && (
        <button className="attention-more" onClick={() => show(!expanded)} aria-expanded={expanded}>
          {expanded ? '收起' : '另有 ' + (pending.length - 1) + ' 个项目需要关注'}
          <ChevronDown size={14} />
        </button>
      )}
    </section>
  )
}
export function LatestArt({
  images,
  actions,
  board,
  now,
  open,
  gallery,
}: {
  images: ArchiveItem[]
  actions: TaskActions
  board: Board
  now: number
  open: (id: string) => void
  gallery: () => void
}) {
  const { imageUrl } = useFeed()
  const [id, pick] = useState('')
  const [pair, compare] = useState<string[]>([])
  const options = useMemo(() => {
    const groups = new Set<string>()
    const results = images.filter((item) => item.role === 'result')
    return (results.length ? results : images).filter((im) => {
      const k = im.snapshot.series
      if (groups.has(k) || groups.size >= 4) return false
      groups.add(k)
      return true
    })
  }, [images])
  const current = options.find((i) => i.id === id) || options[0]
  if (!current) return null
  const task = board.tasks.find((t) => t.id === current.task)
  const previous = images.find(
    (i) =>
      i.snapshot.series === current.snapshot.series &&
      i.snapshot.version < current.snapshot.version &&
      i.snapshot.digest !== current.snapshot.digest,
  )
  const pairImages = pair.map((v) => images.find((i) => i.id === v)).filter((im): im is ArchiveItem => !!im)
  return (
    <section className="latest-art">
      <div className="section-head">
        <h2>
          <Images size={19} className="section-icon" />
          最新成果
        </h2>
        <button className="text-link" onClick={gallery}>
          全部画廊
          <ArrowUpRight size={15} />
        </button>
      </div>
      <div className="art-stage">
        <button className="art-lead" onClick={() => open(current.id)}>
          <img src={imageUrl(current.id)} alt={current.name} />
          <span>V{pad(current.snapshot.version)}</span>
        </button>
        <div className="art-caption">
          <small>
            <span>
              {projectTitle(projectFor(board.projects, current.project))}
              {task && ' · 第 ' + task.number + ' 轮'}
            </span>
            <Clock3 size={12} />
            {relative(current.snapshot.captured, now)}
          </small>
          <button className="art-title" onClick={() => (task ? actions.open(task) : open(current.id))}>
            {task?.title || current.name}
          </button>
          {task?.summary && <p>{task.summary}</p>}
          <div className="art-shortcuts">
            {previous && (
              <button className="text-link" onClick={() => compare([previous.id, current.id])}>
                <Columns2 size={15} />
                对比上版
              </button>
            )}
            <ReviewButton image={current} />
          </div>
          {options.length > 1 && (
            <div className="art-peers">
              {options.map((im) => (
                <button
                  key={im.id}
                  aria-pressed={im === current}
                  aria-label={'预览 ' + im.name}
                  onClick={() => pick(im.id)}
                >
                  <img src={imageUrl(im.id, 'tile')} loading="lazy" alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {pairImages.length === 2 && (
        <Gallery historyMode images={pairImages} start={1} paired peer={0} close={() => compare([])} />
      )}
    </section>
  )
}
