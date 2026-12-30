import { CompletedRecap } from './CompletedRecap'
import { projectTitle } from './ProjectTitle'
import { CommandStrip } from './CommandLinks'
import { FilterChips, MoreFilters, useRecordFilters } from './RecordFilters'
import { Attention, LatestArt, useHomeLayout } from './HomePanels'
import { useRunning } from './HomeRunning'
import { RecordMatch, SearchStatus, useRecordSearch } from './RecordSearch'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MiniActivity } from './Trace'
import { ProjectEvolution } from './Evolution'
import { RecordLayout, RecordThreads } from './RecordThreads'
import { ProjectDesk } from './Projects'
export { Projects } from './Projects'
import { ActivityPanel, ProjectPulse, PlanProgress } from './Mission'
import {
  ArrowRight,
  ArrowUpDown,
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
import { Cover, Empty, LayoutButtons, ProjectLabel, SaveButton, StateBadge } from './ui'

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
  query,
}: {
  task: Task
  actions: TaskActions
  now: number
  row?: boolean
  query?: string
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
        {query && (
          <RecordMatch
            key={JSON.stringify([
              query,
              project.name,
              task.rev,
              task.project,
              task.thread,
              task.number,
              task.started,
            ])}
            task={task}
            project={project}
            query={query}
            open={() => actions.open(task)}
          />
        )}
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
  query,
}: {
  items: Task[]
  actions: TaskActions
  now: number
  layout: Layout
  feature?: boolean
  query?: string
}) {
  return (
    <div className={`tasks ${layout} ${feature ? 'featured' : ''} n${Math.min(3, items.length)}`}>
      {items.map((task) => (
        <TaskCard
          key={task.id}
          actions={actions}
          task={task}
          now={now}
          row={layout === 'list'}
          query={query}
        />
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
  const panels = useHomeLayout()
  const images = board.archive?.items ?? []
  const running = useMemo(
    () =>
      board.tasks
        .filter((t) => t.state === 'running')
        .sort(
          (a, b) =>
            Number(b.news.kind === 'question') - Number(a.news.kind === 'question') || b.updated - a.updated,
        ),
    [board.tasks],
  )
  const live = useRunning(running, board.projects, actions.unread)
  const completed = useMemo(() => board.tasks.filter((t) => t.state === 'done'), [board.tasks])
  const projects = board.projects.filter((p) => p.id !== 'unassigned').length
  const recentlyStopped = board.tasks.filter((t) => t.state !== 'done' && t.state !== 'running').slice(0, 3)
  return (
    <>
      <section className="hero orbit-hero">
        <div className="hero-illustration" />
        <div className="hero-body">
          <div className="eyebrow">
            <i className="strokes" />
            MISSION OVERVIEW
          </div>
          <div className="orbit-heading">
            <h1>任务总览</h1>
            {panels.settings}
          </div>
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
      <CommandStrip />
      <Attention actions={actions} board={board} now={now} />
      {panels.columns({
        live: running.length > 0 && (
          <section className="live-section">
            <SectionHead right={<LayoutButtons layout={layout} change={setLayout} />}>
              <Radio className="section-icon" size={22} />
              进行中 <span className="count">{running.length}</span>
            </SectionHead>
            {live.tools}
            {live.items.length > 0 && (
              <Tasks items={live.items} actions={actions} now={now} layout={layout} feature />
            )}
            {live.more}
          </section>
        ),
        finished: (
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
              <CompletedRecap done={completed} actions={actions} now={now}>
                <Tasks
                  items={completed.slice(0, 6)}
                  actions={actions}
                  now={now}
                  layout={running.length ? 'list' : layout}
                />
              </CompletedRecap>
            ) : (
              <div className="quiet">完成的任务会保留在这里。</div>
            )}
          </section>
        ),
        stopped: recentlyStopped.length > 0 && (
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
        ),
        activity: <ActivityPanel actions={actions} tasks={board.tasks} now={now} />,
        art: images.length > 0 && (
          <LatestArt
            actions={actions}
            board={board}
            images={images}
            now={now}
            open={pickArchive}
            gallery={() => navigate('archive')}
          />
        ),
        pulse: <ProjectPulse board={board} now={now} navigate={navigate} />,
      })}
    </>
  )
}

const periodNames = ['全部时间', '今天', '近 7 天', '近 30 天']
const statuses: Filter[] = ['all', 'running', 'done', 'interrupted', 'failed', 'unknown']
const PAGE = 18

// Only for a reconnect during the current visit. No record or search text goes into storage.
const recordOptions = new WeakMap<
  object,
  {
    project: string
    more: number
    period: number
    photos: boolean
    desc: boolean
    timeline: boolean
    unreadOnly: boolean
  }
>()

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
  const search = useRecordSearch(query, board)
  const [milestone, mark] = useState<string | null>(null)
  const session = actions.deskSession
  const [resume] = useState(() => {
    const prev = project && session && recordOptions.get(session)
    return prev && prev.project === project?.id ? prev : undefined
  })
  const [unreadOnly, unread] = useState(resume?.unreadOnly ?? false)
  const [more, setMore] = useState(resume?.more ?? PAGE)
  const [timeline, setTimeline] = useState(resume?.timeline ?? true)
  const projectTasks = useMemo(
    () => (project ? board.tasks.filter((t) => t.project === project.id) : []),
    [board.tasks, project],
  )
  const [period, changePeriod] = useState(resume?.period ?? 0)
  const [photos, setPhotos] = useState(resume?.photos ?? false)
  const [desc, setDesc] = useState(resume?.desc ?? true)
  const [projectId, setProjectId] = useState('')
  const { hits, waiting } = search
  const isQuery = Boolean(query)
  const saved = !isQuery && view === 'saved'
  const details = useRecordFilters(project ? undefined : board, actions.unread, now, period, changePeriod)
  const scope = JSON.stringify([period, photos, desc, projectId, query, filter, unreadOnly, details.value])
  const previousScope = useRef(scope)
  useEffect(() => {
    if (previousScope.current !== scope) setMore(PAGE)
    previousScope.current = scope
  }, [scope])
  useEffect(() => {
    if (session && project)
      recordOptions.set(session, { project: project.id, more, period, photos, desc, timeline, unreadOnly })
  }, [session, project, more, period, photos, desc, timeline, unreadOnly])
  const base = useMemo(() => {
    return board.tasks.filter(
      (t) =>
        (!saved || actions.saved.has(t.id)) &&
        (!unreadOnly || actions.unread.has(t.id)) &&
        (!project || t.project === project.id) &&
        (!projectId || t.project === projectId) &&
        (!photos || t.imageCount > 0) &&
        (!isQuery || hits?.has(t.id)),
    )
  }, [
    board.tasks,
    project,
    projectId,
    photos,
    isQuery,
    hits,
    saved,
    actions.saved,
    unreadOnly,
    actions.unread,
  ])
  const candidates = details.evaluate(base)
  const filtered = filter === 'all' ? candidates : candidates.filter((t) => t.state === filter)
  const items = desc ? filtered : [...filtered].reverse()
  const reset = () => {
    setPhotos(false)
    unread(false)
    setFilter('all')
    setProjectId('')
    details.reset()
    setDesc(true)
  }
  const refined = !!(unreadOnly || photos || period || projectId || filter !== 'all' || details.active)
  const loading = isQuery && (!hits || (waiting && !items.length))
  const historyPage = view === 'history' && !project && !isQuery && !saved
  const [grouped, group] = useState(false)
  const list = (
    <>
      <div className="tabs filters" role="group" aria-label="任务状态">
        {statuses.map((f) => {
          const count = f === 'all' ? candidates.length : candidates.filter((t) => t.state === f).length
          if (!count && filter !== f && f !== 'all') return null
          return (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'all' ? '全部' : states[f]}
              <span>{loading ? '—' : count}</span>
            </button>
          )
        })}
      </div>
      <div className={project ? 'tools' : 'tools rf-tools'}>
        {!project && (
          <label className="select-input">
            <ListFilter size={15} />
            <span>{projectId ? projectTitle(projectFor(board.projects, projectId)) : '全部项目'}</span>
            <ChevronDown size={13} />
            <select aria-label="按项目筛选" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">全部项目</option>
              {board.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectTitle(p)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="select-input">
          <Clock3 size={14} />
          <span>{details.custom ? '自选日期' : periodNames[period]}</span>
          <ChevronDown size={13} />
          <select
            aria-label="按更新时间筛选"
            value={details.custom ? 'custom' : period}
            onChange={(e) => details.preset(Number(e.target.value))}
          >
            {details.custom && (
              <option value="custom" disabled>
                自选日期
              </option>
            )}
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
        {!project && (
          <MoreFilters
            details={details}
            base={base}
            state={filter}
            period={periodNames[period]}
            pending={isQuery && waiting}
            failed={search.failed}
          />
        )}
        {unreadOnly && (
          <button className="tool-btn" aria-pressed="true" onClick={() => unread(false)}>
            仅未读
            <X size={12} />
          </button>
        )}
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
          {historyPage ? (
            <RecordLayout layout={layout} grouped={grouped} group={group} change={setLayout} />
          ) : (
            <LayoutButtons
              layout={layout}
              change={(m) => {
                setTimeline(false)
                setLayout(m)
              }}
              timeline={project ? { active: timeline, show: () => setTimeline(true) } : undefined}
            />
          )}
        </div>
        {!project && details.active && <FilterChips details={details} />}
      </div>
      {isQuery && <SearchStatus search={search} total={items.length} />}
      {loading ? null : items.length && historyPage && grouped ? (
        <RecordThreads key={scope} items={items} actions={actions} now={now} desc={desc} page={PAGE} />
      ) : items.length ? (
        <>
          {project && timeline ? (
            <ProjectEvolution
              onMark={mark}
              items={items.slice(0, more)}
              all={projectTasks}
              actions={actions}
              now={now}
            />
          ) : (
            <Tasks actions={actions} items={items.slice(0, more)} layout={layout} now={now} query={query} />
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
          text={
            isQuery
              ? refined && hits?.size
                ? '当前筛选隐藏了匹配项。清除筛选可保留搜索词。'
                : '试试更短的词。空格分开的关键词需要同时出现。'
              : '当前条件下没有记录。'
          }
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
    </>
  )
  return (
    <div className="content subpage records">
      {project ? (
        <ProjectDesk
          project={project}
          tasks={projectTasks}
          board={board}
          actions={actions}
          now={now}
          navigate={navigate}
          mark={mark}
          milestone={milestone}
          refine={(state) => {
            reset()
            if (state === 'unread') unread(true)
            else setFilter(state)
          }}
        >
          {list}
        </ProjectDesk>
      ) : (
        <>
          <header className="subheading">
            <div className="eyebrow">
              <i className="strokes" />
              {isQuery ? 'SEARCH' : saved ? 'BOOKMARKS' : 'TASK HISTORY'}
            </div>
            <h1>
              {isQuery ? '搜索结果' : saved ? '我的收藏' : '任务记录'}
              <span className="count">{loading ? '—' : items.length}</span>
            </h1>
            {isQuery && (
              <button className="query-chip" onClick={clearQuery}>
                <span>{query}</span>
                <X size={14} />
              </button>
            )}
          </header>
          {list}
        </>
      )}
    </div>
  )
}
