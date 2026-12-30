import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  Archive,
  ArrowUpDown,
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  FileChartColumn,
  FileDiff,
  Flag,
  Folder,
  Images,
  ListChecks,
  MessagesSquare,
  Pin,
  Radio,
  Search,
  SearchX,
  SlidersHorizontal,
  Sparkles,
  UsersRound,
  Waypoints,
} from 'lucide-react'
import { useFeed } from './feed'
import { projectTitle } from './ProjectTitle'
import { MilestoneDialog, Milestones, ProjectControls } from './ProjectProfile'
import { ProjectFiles, ProjectGallery } from './ProjectPanels'
import { Collaboration } from './Collab'
import { DeskContext, type TurnSelection } from './turnContext'
import { Artwork, Empty, ProjectMark, Spinner, StateBadge } from './ui'
import {
  fullDate,
  relative,
  type ArchiveItem,
  type Board,
  type Filter,
  type Project,
  type Task,
  type TaskActions,
  type View,
} from './model'
import './projects.css'

const ProjectAssistant = lazy(() =>
  import('./Assistant').catch(() => ({
    default: () => <Empty title="暂时无法加载助理" text="请检查连接并刷新页面。" />,
  })),
)
const Relay = lazy(() =>
  import('./Relay').catch(() => ({
    default: () => <Empty title="暂时无法加载对话" text="请检查连接并刷新页面。" />,
  })),
)

interface Common {
  board: Board
  actions: TaskActions
  now: number
  navigate: (view: View, project?: string) => void
}

function indexByProject<T extends { project: string }>(items: T[]) {
  const index = new Map<string, T[]>()
  for (const item of items) {
    if (!index.has(item.project)) index.set(item.project, [])
    index.get(item.project)!.push(item)
  }
  return index
}

// A single task's plan can describe its progress. Do not estimate completion of an entire project.
function summarize(tasks: Task[], unread: Set<string>) {
  const live = tasks.filter((t) => t.state === 'running')
  const focus = live.find((t) => t.news.kind === 'question') || live[0] || tasks[0]
  return {
    tasks,
    focus,
    recent: tasks.find((t) => t.state === 'done'),
    running: live.length,
    unread: tasks.filter((t) => unread.has(t.id)).length,
    done: tasks.filter((t) => t.state === 'done').length,
    added: tasks.reduce((n, t) => n + t.added, 0),
    removed: tasks.reduce((n, t) => n + t.removed, 0),
    last: tasks[0]?.updated || 0,
  }
}
type Stats = ReturnType<typeof summarize>
const colors = ['#287866', '#9c5e41', '#4e7990', '#796694', '#827440']
function accent(p: Project) {
  const color = p.profile?.color || colors[p.id.charCodeAt(0) % colors.length]
  return { '--project-color': color } as CSSProperties
}

function useGroupCount(images: ArchiveItem[]) {
  return useMemo(() => new Set(images.map((p) => p.snapshot.series)).size, [images])
}

function ProjectArt({
  project,
  stats,
  images,
  children,
}: {
  project: Project
  stats: Stats
  images: ArchiveItem[]
  children?: ReactNode
}) {
  const { imageUrl } = useFeed()
  const [failed, fail] = useState('')
  const source =
    images.find((im) => im.id === project.profile?.cover) ||
    images.find((im) => im.role === 'result') ||
    stats.tasks.find((t) => t.cover?.role === 'result')?.cover ||
    images.find((im) => im.role !== 'input') ||
    stats.tasks.find((t) => t.cover?.role === 'review')?.cover
  return (
    <span className="project-art">
      {source && failed !== source.id ? (
        <img
          key={source.id}
          src={imageUrl(source.id, 'cover')}
          alt={source.name}
          onError={() => fail(source.id)}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <>
          <Artwork kind={stats.focus?.category || 'terminal'} compact={false} />
          <small>示意图</small>
        </>
      )}
      {children}
    </span>
  )
}

function Changes({ stats }: { stats: Stats }) {
  return (
    <span className="diff" title="成功补丁累计增删行">
      <b>+{stats.added}</b>
      <em>−{stats.removed}</em>
    </span>
  )
}

function ProjectCard({
  project,
  stats,
  images,
  actions,
  now,
  navigate,
}: Omit<Common, 'board'> & { project: Project; stats: Stats; images: ArchiveItem[] }) {
  const task = stats.focus
  const plan = task?.state === 'running' && task.brief?.total ? task.brief : null
  const pinned = project.profile?.pinned
  const groups = useGroupCount(images)
  const recent = stats.recent
  const result =
    recent?.brief?.focus ||
    (recent?.hasResult && recent.summary) ||
    (recent?.files ? '本轮补丁涉及 ' + recent.files + ' 个文件' : '')
  const intro = project.profile?.description || (task !== recent ? task?.brief?.focus || task?.summary : '')
  const highlights = !intro && task === recent ? stats.tasks.slice(0, 3) : [task]
  return (
    <article className="project-card project-plate" style={accent(project)}>
      <ProjectArt project={project} stats={stats} images={images}>
        {!!groups && (
          <span className="project-count">
            <Images size={14} />
            {groups} 组图片 · {images.length} 个版本
          </span>
        )}
      </ProjectArt>
      <ProjectControls project={project} images={images} actions={actions} />
      <div className="project-caption">
        <div className="project-title">
          <ProjectMark project={project} size={19} />
          <h2>
            <button
              className="stretch"
              title={projectTitle(project)}
              onClick={() => navigate('project', project.id)}
            >
              {projectTitle(project)}
            </button>
          </h2>
          {pinned && !actions.manage && <Pin size={14} />}
          {stats.unread > 0 && <span className="project-unread">{stats.unread} 未读</span>}
        </div>
        {task ? (
          <>
            {intro && <p>{intro}</p>}
            {highlights.map((item) => (
              <button
                key={item.id}
                className="project-latest"
                title={item.title}
                onClick={() => actions.open(item)}
              >
                {item.news.kind === 'question' ? (
                  <span className="status interrupted mini">等你回复</span>
                ) : (
                  <StateBadge state={item.state} mini />
                )}
                <span>{item.title}</span>
                <ChevronRight size={15} />
              </button>
            ))}
            {plan && (
              <button
                className="project-plan"
                title={plan.stage}
                onClick={() => actions.open(task, 'progress')}
              >
                <ListChecks size={15} />
                <span>{plan.stage || '计划进度'}</span>
                <i>
                  <b style={{ width: (100 * plan.completed) / plan.total + '%' }} />
                </i>
                {plan.completed}/{plan.total}
              </button>
            )}
          </>
        ) : (
          <p>还没有任务</p>
        )}
      </div>
      {recent && result && result !== intro && (
        <button
          className="project-result"
          title={recent.title}
          onClick={() => actions.open(recent, 'result')}
        >
          <span>
            <CheckCheck size={15} />
            最近完成
            <time title={fullDate(recent.end || recent.updated)}>
              {relative(recent.end || recent.updated, now)}
            </time>
            <ChevronRight size={14} />
          </span>
          <span>{result}</span>
        </button>
      )}
      <div className="project-foot">
        <span>{stats.tasks.length} 轮</span>
        {!!stats.running && (
          <span>
            <Radio size={13} />
            {stats.running} 进行中
          </span>
        )}
        <Changes stats={stats} />
        {!!stats.last && <time title={fullDate(stats.last)}>{relative(stats.last, now)}</time>}
      </div>
    </article>
  )
}

const orders = {
  recent: '最近更新',
  running: '进行中优先',
  unread: '未读优先',
  count: '任务数量',
  name: '项目名称',
}
export function Projects({ board, actions, now, navigate }: Common) {
  const [archived, toggle] = useState(false)
  const [keyword, search] = useState('')
  const [order, sort] = useState<keyof typeof orders>('recent')
  const rows = useMemo(() => {
    const tasks = indexByProject(board.tasks)
    const images = indexByProject(board.archive?.items || [])
    return board.projects.map((p) => ({
      project: p,
      stats: summarize(tasks.get(p.id) || [], actions.unread),
      images: images.get(p.id) || [],
    }))
  }, [board, actions.unread])
  const term = keyword.trim().toLowerCase()
  const visible = rows.filter(
    ({ project: p }) =>
      !!p.profile?.archived === archived &&
      [p.name, p.profile?.description].join(' ').toLowerCase().includes(term),
  )
  visible.sort((a, b) => {
    const priority = Number(!!b.project.profile?.pinned) - Number(!!a.project.profile?.pinned)
    if (priority) return priority
    if (order === 'name') return a.project.name.localeCompare(b.project.name, 'zh-CN', { numeric: true })
    if (order === 'count' && a.stats.tasks.length !== b.stats.tasks.length)
      return b.stats.tasks.length - a.stats.tasks.length
    if ((order === 'running' || order === 'unread') && a.stats[order] !== b.stats[order])
      return b.stats[order] - a.stats[order]
    return b.stats.last - a.stats.last
  })
  const count = rows.filter((row) => row.project.profile?.archived).length
  return (
    <div className="content subpage project-index">
      <header className="subheading">
        <div className="eyebrow">
          <i className="strokes" />
          PROJECT INDEX
        </div>
        <h1>
          项目一览 <span className="count">{visible.length}</span>
        </h1>
        <button
          className="tool-btn projects-archived"
          aria-pressed={archived}
          onClick={() => toggle(!archived)}
        >
          <Archive size={15} />
          {archived ? '返回项目' : '已归档'} {archived ? '' : count}
        </button>
      </header>
      <div className="project-filters">
        <label className="project-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="搜索项目"
            autoComplete="off"
            placeholder="搜索项目或介绍"
            value={keyword}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <label className="select-input">
          <ArrowUpDown size={15} />
          <span>{orders[order]}</span>
          <ChevronDown size={14} />
          <select
            aria-label="项目排序"
            value={order}
            onChange={(e) => sort(e.target.value as keyof typeof orders)}
          >
            {Object.entries(orders).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {archived && (
        <p className="project-index-note">
          已归档项目仍可查看任务和成果。{actions.manage && '在项目设置中关闭归档，即可恢复显示。'}
        </p>
      )}
      {visible.length ? (
        <div className="projects-grid">
          {visible.map((row) => (
            <ProjectCard key={row.project.id} {...row} actions={actions} navigate={navigate} now={now} />
          ))}
        </div>
      ) : (
        <Empty
          icon={SearchX}
          title={term ? '没有匹配的项目' : archived ? '还没有已归档的项目' : '当前没有活跃项目'}
        >
          {term ? (
            <button className="secondary" onClick={() => search('')}>
              清除搜索
            </button>
          ) : (
            <button className="secondary" onClick={() => toggle(!archived)}>
              {archived ? '返回项目' : '查看已归档'}
            </button>
          )}
        </Empty>
      )}
    </div>
  )
}

interface DeskProps extends Common {
  project: Project
  tasks: Task[]
  children: ReactNode
  milestone: string | null
  mark: (id: string | null) => void
  refine: (status: Filter | 'unread') => void
}

const tabs = [
  ['tasks', '任务', Waypoints],
  ['assistant', '助理', Sparkles],
  ['gallery', '成果', Images],
  ['files', '文件', FileDiff],
  ['milestones', '里程碑', Flag],
  ['relay', '对话', MessagesSquare],
  ['collab', '协作', UsersRound],
] as const
type DeskTab = (typeof tabs)[number][0]

// Keys are unique to one account feed and navigation. During a phone disconnect
// the app clears project data. Keep only the UI cursor so it can be rebuilt.
const positions = new WeakMap<
  object,
  {
    project: string
    tab: DeskTab
    selection: TurnSelection
    filters: boolean
    issues: boolean
    y: number
    taskY?: number
  }
>()

function Description({ text }: { text: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null)
  const [expanded, expand] = useState(false)
  const [clipped, clip] = useState(false)
  useEffect(() => {
    const node = paragraph.current
    if (!node || expanded) return
    const measure = () => clip(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, expanded])
  return (
    <>
      <p ref={paragraph} className={expanded ? 'expanded' : ''}>
        {text}
      </p>
      {(clipped || expanded) && (
        <button className="text-link desk-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? '收起' : '展开全文'}
          <ChevronDown size={13} />
        </button>
      )}
    </>
  )
}

export function ProjectDesk({
  project,
  tasks,
  actions,
  board,
  navigate,
  children,
  mark,
  milestone,
  refine,
  now,
}: DeskProps) {
  const allowRelay = !!actions.relay && project.id !== 'unassigned'
  const session = actions.deskSession
  const [position] = useState(() => {
    const last = session && positions.get(session)
    if (!last || last.project !== project.id) return
    if (!allowRelay && (last.tab === 'collab' || last.tab === 'relay')) return
    return last
  })
  const [tab, setTab] = useState<DeskTab>(
    position?.tab ??
      (allowRelay && actions.collabStart
        ? 'collab'
        : allowRelay && actions.relayStart !== undefined
          ? 'relay'
          : 'tasks'),
  )
  const [selection, focus] = useState<TurnSelection>(position?.selection ?? { id: '', pane: 'result' })
  const [filters, toggleFilters] = useState(position?.filters ?? false)
  const [issues, startIssues] = useState(position?.issues ?? false)
  const desk = useRef<HTMLDivElement>(null)
  const remembered = useRef(position?.taskY)
  const returning = useRef(position?.y)
  useLayoutEffect(() => {
    if (!session) return
    return () => {
      positions.set(session, {
        project: project.id,
        tab,
        selection,
        filters,
        issues,
        y: window.scrollY,
        taskY: remembered.current,
      })
    }
  }, [session, project.id, tab, selection, filters, issues])
  function select(target: DeskTab | 'issues', restore = true) {
    const next = target === 'issues' ? 'assistant' : target
    if (tab === next) return
    startIssues(target === 'issues')
    if (tab === 'tasks') remembered.current = window.scrollY
    returning.current = restore && next === 'tasks' ? remembered.current : undefined
    setTab(next)
  }
  useLayoutEffect(() => {
    if (!desk.current) return
    if (returning.current === undefined) {
      // Leaving a long reply for a short panel should open that panel at its top.
      const nav = desk.current.querySelector<HTMLElement>('.desk-tabs')
      const hero = desk.current.querySelector<HTMLElement>('.desk-hero')
      if (nav && hero) {
        const top = hero.getBoundingClientRect().bottom + parseFloat(getComputedStyle(nav).marginTop)
        const shift = top - nav.getBoundingClientRect().top
        if (shift < -1) window.scrollBy(0, shift)
      }
      return
    }
    const y = returning.current
    returning.current = undefined
    // The selected turn's pictures and rich reply arrive after the first paint.
    const resize = new ResizeObserver(restore)
    function cancel() {
      resize.disconnect()
      clearTimeout(timer)
      for (const event of ['touchstart', 'wheel', 'pointerdown', 'keydown'])
        window.removeEventListener(event, cancel)
    }
    function restore() {
      window.scrollTo(0, y)
      if (Math.abs(window.scrollY - y) < 2) cancel()
    }
    const timer = window.setTimeout(cancel, 1800)
    for (const event of ['touchstart', 'wheel', 'pointerdown', 'keydown'])
      window.addEventListener(event, cancel, { passive: true })
    resize.observe(desk.current)
    restore()
    return cancel
  }, [tab])
  const images = useMemo(
    () => board.archive?.items.filter((p) => p.project === project.id) || [],
    [board.archive?.items, project.id],
  )
  const stats = useMemo(() => summarize(tasks, actions.unread), [tasks, actions.unread])
  const groups = useGroupCount(images)
  const task = stats.focus
  const metrics = [
    ['all', '任务', tasks.length],
    ['running', '进行中', stats.running],
    ['done', '已完成', stats.done],
    ['unread', '未读', stats.unread],
  ] as const
  const toArchive = () => navigate('archive', project.id)
  return (
    <div ref={desk} className="project-desk" style={accent(project)}>
      <header className="desk-top">
        <button className="text-link" onClick={() => navigate('projects')}>
          项目一览
          <ChevronRight size={13} />
        </button>
        <label className="desk-switch select-input">
          <Folder size={14} />
          <span>切换项目</span>
          <ChevronDown size={13} />
          <select
            value={project.id}
            aria-label="切换项目"
            onChange={(e) => navigate('project', e.target.value)}
          >
            {board.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {projectTitle(p)}
                {p.profile?.archived ? ' · 已归档' : ''}
              </option>
            ))}
          </select>
        </label>
        {actions.report && (
          <button
            className="secondary project-report"
            aria-label="项目报告"
            onClick={() => actions.report?.(project.id)}
          >
            <FileChartColumn size={15} />
            <span>项目报告</span>
          </button>
        )}
        <ProjectControls project={project} actions={actions} images={images} />
      </header>
      <div className="desk-hero">
        <div className="desk-info">
          <div className="desk-title">
            <ProjectMark project={project} size={24} />
            <h1 title={projectTitle(project)}>{projectTitle(project)}</h1>
            {project.profile?.archived && <span>已归档</span>}
          </div>
          <Description
            text={project.profile?.description || task?.brief?.focus || task?.summary || '还没有任务'}
          />
          <div className="desk-metrics">
            {metrics.map(([key, label, n]) => (
              <button
                key={key}
                onClick={() => {
                  refine(key)
                  focus({ id: '', pane: 'result' })
                  select('tasks', false)
                }}
              >
                <b>{n}</b>
                <span>{label}</span>
              </button>
            ))}
            <button className="desk-lines" onClick={() => select('files')}>
              <Changes stats={stats} />
              <span>累计改动</span>
            </button>
          </div>
        </div>
        {images.length ? (
          <button
            className="project-files"
            aria-label={'查看画廊 · ' + groups + ' 组图片 · ' + images.length + ' 个版本'}
            onClick={toArchive}
          >
            <ProjectArt project={project} stats={stats} images={images} />
            <span>
              <span>查看画廊 · </span>
              {groups} 组 · {images.length} 版 <ArrowUpRight size={14} />
            </span>
          </button>
        ) : (
          <ProjectArt project={project} stats={stats} images={images} />
        )}
      </div>
      <nav aria-label="项目工作台" className={'desk-tabs' + (allowRelay ? ' has-relay' : '')}>
        {tabs
          .filter(([key]) => (key !== 'relay' && key !== 'collab') || allowRelay)
          .map(([key, label, Icon]) => (
            <button key={key} data-tab={key} aria-pressed={key === tab} onClick={() => select(key)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        {!!stats.last && <time title={fullDate(stats.last)}>{relative(stats.last, now)} 更新</time>}
      </nav>
      {tab === 'tasks' ? (
        <DeskContext.Provider value={{ project, images, selection, focus, select }}>
          <div className="desk-task-pane" data-filters={filters}>
            <button
              className="desk-filter-toggle tool-btn"
              aria-expanded={filters}
              onClick={() => toggleFilters((v) => !v)}
            >
              <SlidersHorizontal size={15} />
              筛选
            </button>
            {children}
          </div>
        </DeskContext.Provider>
      ) : tab === 'collab' && allowRelay ? (
        <Collaboration project={project} tasks={tasks} images={images} actions={actions} />
      ) : tab === 'relay' && allowRelay ? (
        <Suspense fallback={<Spinner label="正在打开对话" />}>
          <Relay
            key={project.id + ':' + (actions.relayStart || '')}
            initialTask={actions.relayStart}
            project={project}
            tasks={tasks}
            actions={actions}
          />
        </Suspense>
      ) : tab === 'assistant' ? (
        <Suspense fallback={<Spinner label="正在打开助理" />}>
          <ProjectAssistant
            key={project.id}
            startIssues={issues}
            project={project}
            tasks={tasks}
            actions={actions}
            images={images}
            now={now}
          />
        </Suspense>
      ) : tab === 'gallery' ? (
        <ProjectGallery tasks={tasks} actions={actions} images={images} openArchive={toArchive} />
      ) : tab === 'files' ? (
        <ProjectFiles project={project} tasks={tasks} actions={actions} />
      ) : (
        <Milestones project={project} tasks={tasks} actions={actions} mark={mark} />
      )}
      {milestone !== null && actions.manage && (
        <MilestoneDialog project={project} tasks={tasks} actions={actions} initial={milestone} mark={mark} />
      )}
    </div>
  )
}
