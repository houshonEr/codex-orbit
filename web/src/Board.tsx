import { useFeed } from './feed'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MiniActivity } from './Trace'
import { ProjectEvolution } from './Evolution'
import { ActivityPanel, ProjectPulse, PlanProgress } from './Mission'
import {
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  CircleCheckBig,
  CircleHelp,
  Clock3,
  FileDiff,
  Folders,
  History,
  Images,
  ListFilter,
  MessageSquareText,
  Radio,
  SearchX,
  Timer,
  X,
} from 'lucide-react'
import {
  type Board,
  type Filter,
  type Layout,
  type Project,
  type Task,
  type TaskActions,
  type View,
  elapsed,
  fullDate,
  pad,
  projectFor,
  relative,
  states,
} from './model'
import { Cover, Empty, LayoutButtons, ProjectLabel, ProjectMark, SaveButton, Spinner, StateBadge } from './ui'

interface Common {
  board: Board
  actions: TaskActions
  now: number
  layout: Layout
  setLayout: (l: Layout) => void
  navigate: (view: View, project?: string, state?: Filter) => void
}

function SectionHead({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="section-head">
      <h2>{children}</h2>
      {right}
    </div>
  )
}

function TaskCard({
  task,
  actions,
  now,
  row = false,
}: {
  task: Task
  actions: TaskActions
  now: number
  row?: boolean
}) {
  const project = projectFor(actions.projects, task.project)
  const live = task.state === 'running'
  const question = live && task.news.kind === 'question'
  const highlight = task.brief?.focus || task.step || task.summary
  const stamp = live ? '已运行 ' + elapsed(now - task.started) : relative(task.updated, now)
  return (
    <article className={'task ' + (row ? 'row' : 'tile') + (live ? ' active-task' : '')} data-id={task.id}>
      <Cover task={task} compact={row} onImage={() => actions.open(task, 'result', true)} />
      <div className="card-core">
        <div className="card-kicker">
          <ProjectLabel project={project} />
          {question ? (
            <span className="status mini interrupted">
              <CircleHelp size={13} />
              等你回复
            </span>
          ) : (
            <StateBadge state={task.state} mini />
          )}
        </div>
        <h3>
          <button className="stretch" onClick={() => actions.open(task)} title={task.title}>
            {actions.unread.has(task.id) && <i className="unread-mark" aria-label="有未读更新" />}
            {task.title}
          </button>
        </h3>
        <p className="excerpt">{highlight || '暂时没有公开回复'}</p>
        {live && (
          <PlanProgress task={task} highlight={highlight} open={() => actions.open(task, 'progress')} />
        )}
      </div>
      <div className="card-tail">
        <div className="card-data">
          <span className="time-stamp" title={fullDate(task.updated)}>
            {live ? <Timer size={14} /> : <Clock3 size={14} />}
            {stamp}
          </span>
          <span className="metric" title={task.files ? '本轮有文件改动记录' : '本轮进度消息'}>
            {task.files ? (
              <>
                <FileDiff size={14} />
                {task.files} 个文件
              </>
            ) : (
              <>
                <MessageSquareText size={14} />
                {task.messages} 条进展
              </>
            )}
          </span>
        </div>
        {!row && (live || !task.cover) && (
          <MiniActivity task={task} action={() => actions.open(task, 'progress')} />
        )}
        <SaveButton task={task} actions={actions} />
        {row && <ChevronRight size={17} className="go" />}
      </div>
    </article>
  )
}
function Tasks({
  items,
  actions,
  now,
  layout,
  feature = false,
}: {
  items: Task[]
  actions: TaskActions
  now: number
  layout: Layout
  feature?: boolean
}) {
  return (
    <div className={`tasks ${layout} ${feature ? 'featured' : ''} n${Math.min(3, items.length)}`}>
      {items.map((task) => (
        <TaskCard key={task.id} actions={actions} task={task} now={now} row={layout === 'list'} />
      ))}
    </div>
  )
}

export function Home({
  board,
  actions,
  now,
  layout,
  setLayout,
  navigate,
  pickArchive,
}: Common & { pickArchive: (photo: string) => void }) {
  const { imageUrl } = useFeed()
  const recent = board.archive?.items.slice(0, 3) ?? []
  const running = board.tasks
    .filter((t) => t.state === 'running')
    .sort(
      (a, b) =>
        Number(b.news.kind === 'question') - Number(a.news.kind === 'question') || b.updated - a.updated,
    )
  const completed = board.tasks.filter((t) => t.state === 'done')
  const projects = board.projects.filter((p) => p.id !== 'unassigned').length
  const recentlyStopped = board.tasks.filter((t) => t.state !== 'done' && t.state !== 'running').slice(0, 3)
  return (
    <>
      <section className="hero">
        <div className="hero-illustration" />
        <div className="hero-body">
          <div className="eyebrow">
            <i className="strokes" />
            MISSION OVERVIEW
          </div>
          <h1>任务总览</h1>
          <div className="counters">
            <button onClick={() => navigate('history', '', 'running')}>
              <b>{pad(running.length)}</b>
              <span>
                <Radio />
                进行中
              </span>
            </button>
            <button onClick={() => navigate('history', '', 'done')}>
              <b>{pad(completed.length)}</b>
              <span>
                <CircleCheckBig />
                已完成
              </span>
            </button>
            <button onClick={() => navigate('projects')}>
              <b>{pad(projects)}</b>
              <span>
                <Folders />
                项目
              </span>
            </button>
          </div>
        </div>
      </section>
      <div className="content home-content">
        <div className="mission-feed">
          {running.length > 0 && (
            <section className="live-section">
              <SectionHead right={<LayoutButtons layout={layout} change={setLayout} />}>
                <Radio className="section-icon" size={22} />
                进行中 <span className="count">{running.length}</span>
              </SectionHead>
              <Tasks items={running} actions={actions} now={now} layout={layout} feature />
            </section>
          )}
          <section className="recent-finish">
            <SectionHead
              right={
                <div className="head-controls">
                  <button className="text-link" onClick={() => navigate('history', '', 'done')}>
                    查看全部
                    <ArrowRight size={15} />
                  </button>
                  {!running.length && <LayoutButtons layout={layout} change={setLayout} />}
                </div>
              }
            >
              <CircleCheckBig className="section-icon" size={20} />
              最近完成
            </SectionHead>
            {completed.length ? (
              <Tasks
                items={completed.slice(0, 6)}
                actions={actions}
                now={now}
                layout={running.length ? 'list' : layout}
              />
            ) : (
              <div className="quiet">完成的任务会保留在这里。</div>
            )}
          </section>
          {recentlyStopped.length > 0 && (
            <section className="recent-stop">
              <SectionHead
                right={
                  <button className="text-link" onClick={() => navigate('history')}>
                    全部记录
                    <ArrowRight size={15} />
                  </button>
                }
              >
                <History className="section-icon" size={21} />
                未完成记录
              </SectionHead>
              <Tasks items={recentlyStopped} actions={actions} now={now} layout="list" />
            </section>
          )}
        </div>
        <aside className="mission-rail" aria-label="活动与项目">
          <ActivityPanel actions={actions} tasks={board.tasks} now={now} />
          {!!recent.length && (
            <section className="recent-art">
              <SectionHead
                right={
                  <button className="text-link" onClick={() => navigate('archive')}>
                    进入画廊
                    <ArrowRight size={15} />
                  </button>
                }
              >
                <Images className="section-icon" size={19} />
                最新快照
              </SectionHead>
              <div>
                {recent.map((im) => (
                  <button
                    key={im.id}
                    onClick={() => pickArchive(im.id)}
                    title={im.name + ' · ' + fullDate(im.snapshot.captured)}
                  >
                    <img loading="lazy" src={imageUrl(im.id, 'tile')} alt={im.name} />
                    <span>V{im.snapshot.version}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <ProjectPulse board={board} now={now} navigate={navigate} />
        </aside>
      </div>
    </>
  )
}

export function Projects({ board, actions, now, navigate }: Common) {
  return (
    <div className="content subpage">
      <header className="subheading">
        <div className="eyebrow">
          <i className="strokes" />
          PROJECTS
        </div>
        <h1>项目一览</h1>
      </header>
      <div className="projects-grid">
        {board.projects.map((p) => {
          const entries = board.tasks.filter((t) => t.project === p.id)
          const running = entries.filter((t) => t.state === 'running')
          const latest = running[0] ?? entries[0]
          const done = entries.filter((t) => t.state === 'done')
          return (
            <article className="project-card" key={p.id}>
              <header>
                <ProjectMark project={p} size={20} />
                <h2>
                  <button className="stretch" onClick={() => navigate('project', p.id)}>
                    {p.name}
                  </button>
                </h2>
                <ArrowUpRight size={17} />
              </header>
              {latest ? (
                <>
                  <Cover task={latest} onImage={() => actions.open(latest, 'result', true)} />
                  <div className="project-summary">
                    <div>
                      <StateBadge state={latest.state} mini />
                      <time>{relative(latest.updated, now)}</time>
                    </div>
                    <h3>{latest.title}</h3>
                    <p className="excerpt">{latest.brief?.focus || latest.summary}</p>
                  </div>
                </>
              ) : (
                <Empty title="还没有任务" />
              )}
              <footer>
                <span>{running.length} 进行中</span>
                <span>{done.length} 已完成</span>
                {latest && (
                  <button onClick={() => actions.open(latest)} className="text-link">
                    最新任务
                    <ChevronRight size={14} />
                  </button>
                )}
              </footer>
            </article>
          )
        })}
      </div>
    </div>
  )
}

const periodNames = ['全部时间', '今天', '近 7 天', '近 30 天']
const statuses: Filter[] = ['all', 'running', 'done', 'interrupted', 'failed', 'unknown']
const PAGE = 18

interface RecordsProps extends Common {
  view: View
  project?: Project
  query: string
  clearQuery: () => void
  filter: Filter
  setFilter: (f: Filter) => void
}

export function Records({
  view,
  board,
  actions,
  now,
  layout,
  setLayout,
  project,
  query,
  clearQuery,
  filter,
  setFilter,
  navigate,
}: RecordsProps) {
  const { api, imageUrl: apiImage } = useFeed()
  const [more, setMore] = useState(PAGE)
  const [timeline, setTimeline] = useState(true)
  const projectTasks = useMemo(
    () => (project ? board.tasks.filter((t) => t.project === project.id) : []),
    [board.tasks, project],
  )
  const [period, changePeriod] = useState(0)
  const [photos, setPhotos] = useState(false)
  const [desc, setDesc] = useState(true)
  const [projectId, setProjectId] = useState('')
  const [hits, setHits] = useState<Set<string> | null>(null)
  const [searchError, setSearchError] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const isQuery = Boolean(query)
  const saved = !isQuery && view === 'saved'
  useEffect(() => {
    if (!query) {
      setHits(null)
      setWaiting(false)
      return
    }
    const controller = new AbortController()
    setSearchError(false)
    setWaiting(true)
    const timer = setTimeout(async () => {
      try {
        const ids = await api<string[]>('search', { q: query }, controller.signal)
        if (!controller.signal.aborted) setHits(new Set(ids))
      } catch {
        if (!controller.signal.aborted) setSearchError(true)
      } finally {
        if (!controller.signal.aborted) setWaiting(false)
      }
    }, 160)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, board, api])
  useEffect(() => {
    setMore(PAGE)
  }, [period, photos, desc, projectId, query, filter])
  const candidates = useMemo(() => {
    const threshold = period
      ? [0, new Date(now).setHours(0, 0, 0, 0), now - 7 * 86400000, now - 30 * 86400000][period]
      : 0
    return board.tasks.filter(
      (t) =>
        (!saved || actions.saved.has(t.id)) &&
        (!project || t.project === project.id) &&
        (!projectId || t.project === projectId) &&
        (!photos || t.imageCount > 0) &&
        (!isQuery || hits?.has(t.id)) &&
        t.updated >= threshold,
    )
  }, [board.tasks, now, period, project, projectId, photos, isQuery, hits, saved, actions.saved])
  const filtered = filter === 'all' ? candidates : candidates.filter((t) => t.state === filter)
  const items = desc ? filtered : [...filtered].reverse()
  const reset = () => {
    setPhotos(false)
    setFilter('all')
    setProjectId('')
    changePeriod(0)
    setDesc(true)
  }
  const refined = !!(photos || period || projectId || filter !== 'all')
  const title = isQuery ? '搜索结果' : project ? project.name : saved ? '我的收藏' : '任务记录'
  const subtitle = isQuery ? 'SEARCH' : project ? 'PROJECT' : saved ? 'BOOKMARKS' : 'TASK HISTORY'
  const archiveItems = project ? board.archive?.items.filter((p) => p.project === project.id) : undefined
  const loading = isQuery && (!hits || (waiting && !candidates.length))
  return (
    <div className="content subpage records">
      <header className="subheading">
        {project ? (
          <button className="back-projects" onClick={() => navigate('projects')}>
            项目一览
            <ChevronRight size={13} />
          </button>
        ) : (
          <div className="eyebrow">
            <i className="strokes" />
            {subtitle}
          </div>
        )}
        <h1>
          {project && <ProjectMark project={project} size={30} />}
          {title}
          <span className="count">{items.length}</span>
        </h1>
        {isQuery && (
          <button className="query-chip" onClick={clearQuery}>
            <span>{query}</span>
            <X size={14} />
          </button>
        )}
      </header>
      {archiveItems && archiveItems.length > 0 && project && (
        <button className="project-files" onClick={() => navigate('archive', project.id)}>
          <span className="project-roll">
            {archiveItems.slice(0, 3).map((im) => (
              <img key={im.id} src={apiImage(im.id, 'tile')} alt="" />
            ))}
          </span>
          <span>
            <strong>项目成果</strong>
            <small>
              {new Set(archiveItems.map((im) => im.snapshot.series)).size} 组图片 · {archiveItems.length}{' '}
              个版本
            </small>
          </span>
          <span>
            查看画廊 <ChevronRight size={14} />
          </span>
        </button>
      )}
      <div className="tabs filters" role="group" aria-label="任务状态">
        {statuses.map((f) => {
          const count = f === 'all' ? candidates.length : candidates.filter((t) => t.state === f).length
          if (!count && filter !== f && f !== 'all') return null
          return (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'all' ? '全部' : states[f]}
              <span>{count}</span>
            </button>
          )
        })}
      </div>
      <div className="tools">
        {!project && (
          <label className="select-input">
            <ListFilter size={15} />
            <span>{projectId ? projectFor(board.projects, projectId).name : '全部项目'}</span>
            <ChevronDown size={13} />
            <select aria-label="按项目筛选" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">全部项目</option>
              {board.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="select-input">
          <Clock3 size={14} />
          <span>{periodNames[period]}</span>
          <ChevronDown size={13} />
          <select
            aria-label="按更新时间筛选"
            value={period}
            onChange={(e) => changePeriod(Number(e.target.value))}
          >
            {periodNames.map((p, i) => (
              <option key={p} value={i}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <button className="tool-btn" onClick={() => setPhotos(!photos)} aria-pressed={photos}>
          <Images size={15} />
          有图片
        </button>
        {refined && (
          <button className="text-link reset-btn" onClick={reset}>
            重置
          </button>
        )}
        <div className="tool-right">
          <button className="sort-btn" title="切换时间顺序" onClick={() => setDesc(!desc)}>
            <ArrowUpDown size={14} />
            {desc ? '最近更新' : '最早更新'}
          </button>
          <LayoutButtons
            layout={layout}
            change={(m) => {
              setTimeline(false)
              setLayout(m)
            }}
            timeline={project ? { active: timeline, show: () => setTimeline(true) } : undefined}
          />
        </div>
      </div>
      {searchError && isQuery ? (
        <Empty icon={CircleHelp} title="搜索暂时不可用" text="检查本地服务是否仍在运行。" />
      ) : loading ? (
        <Spinner label="正在搜索请求、进展和结果" />
      ) : items.length ? (
        <>
          {project && timeline ? (
            <ProjectEvolution items={items.slice(0, more)} all={projectTasks} actions={actions} now={now} />
          ) : (
            <Tasks actions={actions} items={items.slice(0, more)} layout={layout} now={now} />
          )}
          {more < items.length ? (
            <button className="load-more" onClick={() => setMore(more + PAGE)}>
              加载更多{' '}
              <span>
                {more} / {items.length}
              </span>
              <ChevronDown size={16} />
            </button>
          ) : (
            <div className="list-end">共 {items.length} 条任务</div>
          )}
        </>
      ) : saved && !refined ? (
        <Empty
          title="还没有收藏"
          text="点击任务卡上的书签即可在此浏览。收藏保存在当前浏览器。"
          icon={Bookmark}
        >
          <button className="primary" onClick={() => navigate('history')}>
            浏览任务记录
          </button>
        </Empty>
      ) : (
        <Empty
          title="没有匹配的任务"
          icon={SearchX}
          text={isQuery ? '试试任务标题、文件名或回复中的关键词。' : '当前条件下没有记录。'}
        >
          {refined ? (
            <button className="secondary" onClick={reset}>
              清除筛选
            </button>
          ) : isQuery ? (
            <button className="secondary" onClick={clearQuery}>
              退出搜索
            </button>
          ) : null}
        </Empty>
      )}
    </div>
  )
}
