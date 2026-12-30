import { lazy, Suspense, useLayoutEffect, useCallback, useMemo, useEffect, useRef, useState } from 'react'
import {
  Bell,
  Bookmark,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  FolderKanban,
  HardDrive,
  Images,
  LayoutDashboard,
  Menu,
  MessagesSquare,
  PanelLeft,
  PanelLeftClose,
  Radio,
  PanelsTopLeft,
  RefreshCw,
  Search,
  Settings2,
  Smartphone,
  UserRoundCheck,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  date,
  empty,
  getPref,
  HttpError,
  pref,
  projectFor,
  when,
  type Board,
  type Filter,
  type Info,
  type Layout,
  type Tab,
  type Task,
  type TaskActions,
  type View,
} from './model'
import { Home, Projects, Records } from './Board'
import { Archive } from './Archive'
import { StorageDialog } from './Storage'
import { Phone, Preferences } from './Device'
import { SessionNotice } from './MobileConnection'
import { AccountDialog } from './Account'
import { useFeed } from './feed'
import { readBoard, type BoardVersion } from './boardSync'
import { RecapBanner, Updates, useUpdates } from './Updates'
import { ThemeButton } from './Theme'
import { Brand, Close, Empty, Modal, ProjectMark, Spinner } from './ui'
import { Signals, backgroundAlerts } from './Signals'
import { CollaborationProvider } from './Collab'
import { CommandContext, useCommandSummary } from './CommandLinks'
import { projectTitle, withProjectTitles } from './ProjectTitle'
import { Deadline } from './DialogueDeadline'
import { TaskRecovery } from './TaskRecovery'
import { useVersionNotice } from './VersionNotice'
import type { ControlSeed } from './Control'
const Control = lazy(() =>
  import('./Control').catch(() => ({
    default: () => <Empty title="暂时无法加载控制中心" text="请检查电脑连接并刷新页面。" />,
  })),
)

const DetailPanel = lazy(() =>
  import('./Detail').catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <Modal label="任务详情暂时不可用" className="popup" close={close}>
        <div className="popup-body">
          <p>请检查电脑连接，并刷新看板后重试。</p>
          <button className="secondary" onClick={close}>
            关闭
          </button>
        </div>
      </Modal>
    ),
  })),
)

const Maintenance = lazy(() =>
  import('./Maintenance').catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <Modal label="暂时无法打开维护中心" className="popup" close={close}>
        <div className="popup-body">
          <p>暂时无法加载维护工具。请检查连接并刷新页面。</p>
          <button className="secondary" onClick={close}>
            关闭
          </button>
        </div>
      </Modal>
    ),
  })),
)

const ReportDialog = lazy(() =>
  import('./Report').catch(() => ({
    default: ({ close }: { close: () => void }) => (
      <Modal label="暂时无法打开报告" className="popup" close={close}>
        <div className="popup-body">
          <p>暂时无法加载报告工具。请检查连接并刷新页面。</p>
          <button className="secondary" onClick={close}>
            关闭
          </button>
        </div>
      </Modal>
    ),
  })),
)

const navigation: [View, string, string, LucideIcon][] = [
  ['home', '任务总览', '总览', LayoutDashboard],
  ['projects', '项目一览', '项目', FolderKanban],
  ['history', '任务记录', '记录', Clock3],
  ['control', '远程控制', '控制', PanelsTopLeft],
  ['saved', '我的收藏', '收藏', Bookmark],
  ['archive', '成果画廊', '画廊', Images],
]
const invalidTask = Symbol('invalid task link')
function taskInHash(): string | typeof invalidTask {
  if (!location.hash.startsWith('#task=')) return ''
  return location.hash.match(/^#task=([0-9a-f]{24})$/)?.[1] ?? invalidTask
}
function clearTaskLink() {
  if (location.hash.startsWith('#task=')) history.replaceState(null, '', location.pathname + location.search)
}
const days = '日一二三四五六'

interface Props {
  info: Info
  openingVersion: string
  refreshInfo: () => Promise<void>
  choose: (all: boolean) => void
  changeAccount: () => void
  stop: () => void
  returnTo?: Exclude<View, 'home' | 'project'>
  noteSection: (view: View) => void
}
export default function App({
  info,
  openingVersion,
  refreshInfo,
  choose,
  changeAccount,
  stop,
  returnTo,
  noteSection,
}: Props) {
  const feed = useFeed()
  const savedKey = feed.view ? 'saved.' + feed.view : 'saved'
  const isMobile = info.role === 'mobile'
  const [offline, setOffline] = useState(false)
  const versionNotice = useVersionNotice(openingVersion, info, offline)
  const [source, setBoard] = useState<Board>(empty)
  const board = useMemo(() => withProjectTitles(source), [source])
  const previous = useRef<BoardVersion | null>(null)
  const working = useRef<AbortController | undefined>(undefined)
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      working.current?.abort()
      working.current = undefined
    }
  }, [])
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [auto, setAutoState] = useState(() => getPref('auto', true))
  const [layout, setLayoutState] = useState<Layout>(() => getPref('layout', 'grid'))
  const [saved, setSaved] = useState(() => new Set(getPref<string[]>(savedKey, [])))
  const [view, setView] = useState<View>(() =>
    location.hash === '#control' && feed.view && !feed.computer && info.transport !== 'lan'
      ? 'control'
      : (returnTo ?? 'home'),
  )
  useLayoutEffect(() => {
    if (isMobile) noteSection(view)
  }, [isMobile, noteSection, view])
  const [seed, seedControl] = useState<ControlSeed>(() => (returnTo === 'control' ? { hubOnly: true } : {}))
  const [project, setProject] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [collapsed, toggle] = useState(() => getPref('sidebar', false))
  const [folders, setFolders] = useState(true)
  const [drawer, showDrawer] = useState(false)
  const [search, showSearch] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [archiveFocus, focusImage] = useState('')
  const [archiveProject, focusProject] = useState('')
  const [relayStart, setRelayStart] = useState<string>()
  const relayReturn = useRef('')
  const [collabStart, setCollabStart] = useState(false)
  const [pulse, setPulse] = useState('')
  const [report, setReport] = useState<{ project: string; range?: string }>()
  const [modal, setModal] = useState<
    'settings' | 'phone' | 'account' | 'news' | 'storage' | 'maintenance' | ''
  >(() => {
    if (isMobile) return ''
    if (location.hash === '#maintenance' && feed.view && !feed.computer) return 'maintenance'
    return location.hash === '#phone' ? 'phone' : location.hash === '#settings' ? 'settings' : ''
  })
  const [selected, select] = useState(taskInHash)
  const current = useMemo(() => {
    if (!selected || selected === invalidTask) return
    const matches = board.tasks.filter((t) => t.id === selected)
    if (matches.length === 1) return matches[0]
  }, [selected, board.tasks])
  const unresolved = !!selected && !current
  const waiting = useRef(false)
  const [checking, setChecking] = useState(false)
  useLayoutEffect(() => {
    waiting.current = unresolved
    if (unresolved) setChecking(!!working.current)
  }, [unresolved])
  useLayoutEffect(() => {
    if (selected !== invalidTask) return
    // Never keep a malformed fragment in the address bar or the current
    // history entry. Back may now reach the same URL without a hashchange.
    clearTaskLink()
    const leave = () => select(taskInHash())
    window.addEventListener('popstate', leave)
    return () => window.removeEventListener('popstate', leave)
  }, [selected])
  const [tab, setTab] = useState<Tab>('result')
  const [showImage, setShowImage] = useState(false)
  const [toast, showToast] = useState('')
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [epoch, bump] = useState(0)
  const content = useRef<HTMLElement>(null)
  const notify = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    showToast(message)
    toastTimer.current = setTimeout(() => showToast(''), 2250)
  }
  const sync = useCallback(
    async (origin?: 'manual' | 'task') => {
      if (!mounted.current || working.current) return
      if (waiting.current) setChecking(true)
      if (origin) setBusy(true)
      const controller = new AbortController()
      working.current = controller
      const timeout = setTimeout(() => controller.abort(), 20000)
      try {
        const next = await readBoard(
          feed.url('board') + (origin ? '?refresh=1' : ''),
          feed.view,
          previous.current,
          controller.signal,
          (value) => {
            if (working.current === controller) setPulse(value)
          },
        )
        // A response can already have been decoded when the device disconnects.
        if (working.current !== controller) return
        if (next) {
          const { data } = next
          previous.current = next
          setBoard(data)
          if (origin === 'manual')
            notify(
              data.warning
                ? '暂时读取失败，正在重试'
                : data.mode === 'missing'
                  ? '未找到本地 Codex 数据'
                  : '已同步 ' + data.tasks.length + ' 轮任务',
            )
        } else if (origin === 'manual') notify('已是最新记录')
        setLast(Date.now())
        setOffline(false)
        setNow(Date.now())
      } catch (error) {
        if (working.current !== controller) return
        setPulse('')
        const unauthorized = error instanceof HttpError && [401, 403, 409].includes(error.status)
        if (isMobile || unauthorized) {
          setBoard(empty)
          seedControl((s) => (s.hubOnly ? { hubOnly: true } : {}))
          previous.current = null
          // A failed board read may retry an unresolved link. Never restore
          // a previously open phone detail or carry a link across accounts.
          if (unauthorized || !waiting.current) {
            clearTaskLink()
            select('')
          }
          setModal('')
          setReport(undefined)
        }
        if (unauthorized) {
          noteSection('home')
          window.dispatchEvent(new Event('orbit:relay-reset'))
          await refreshInfo()
          return
        }
        setOffline(true)
        if (origin === 'manual') notify('无法连接电脑上的星轨服务')
      } finally {
        clearTimeout(timeout)
        if (working.current === controller) {
          working.current = undefined
          if (waiting.current) setChecking(false)
          if (origin) setTimeout(() => setBusy(false), 380)
        }
      }
    },
    [refreshInfo, feed, isMobile, noteSection],
  )
  useEffect(() => {
    void sync()
    const poll = () => {
      if (!document.hidden && (auto || !previous.current?.tag)) void sync()
    }
    const timer = setInterval(poll, 4000)
    const background = window.setInterval(() => {
      if (document.hidden && auto && backgroundAlerts(feed.view)) void sync()
    }, 45000)
    const tick = setInterval(() => setNow(Date.now()), 10000)
    document.addEventListener('visibilitychange', poll)
    window.addEventListener('online', poll)
    return () => {
      clearInterval(timer)
      clearInterval(tick)
      clearInterval(background)
      document.removeEventListener('visibilitychange', poll)
      window.removeEventListener('online', poll)
    }
  }, [auto, sync, feed.view])
  useEffect(() => {
    if (!isMobile && ['#phone', '#settings', '#maintenance'].includes(location.hash))
      history.replaceState(null, '', location.pathname)
  }, [isMobile])
  useEffect(() => {
    const hashChange = (event: HashChangeEvent) => {
      // A newer pushState may have already opened a different task or tab.
      if (event.newURL !== location.href) return
      if (location.hash === '#maintenance' && !isMobile && feed.view && !feed.computer) {
        history.replaceState(null, '', location.pathname)
        if (!document.querySelector('dialog[open]')) setModal('maintenance')
        return
      }
      const next = taskInHash()
      if (next === invalidTask) clearTaskLink()
      select(next)
      setTab('result')
      setShowImage(false)
    }
    const hotkey = (e: KeyboardEvent) => {
      if (e.isComposing || (e.target instanceof Element && e.target.closest('textarea,[contenteditable]')))
        return
      if (document.querySelector('dialog[open]')) return
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') ||
        (e.key === '/' && document.activeElement?.tagName !== 'INPUT')
      ) {
        e.preventDefault()
        showSearch(true)
        const focus = () => {
          searchInput.current?.focus()
          searchInput.current?.select()
        }
        if (searchInput.current?.offsetWidth) focus()
        else requestAnimationFrame(focus)
      }
      if (e.key === 'Escape') {
        setQuery('')
        showSearch(false)
        searchInput.current?.blur()
      }
    }
    window.addEventListener('hashchange', hashChange)
    window.addEventListener('keydown', hotkey)
    return () => {
      window.removeEventListener('hashchange', hashChange)
      window.removeEventListener('keydown', hotkey)
    }
  }, [isMobile, feed.view, feed.computer])
  useEffect(() => {
    // Keep task and project names out of mobile browser history and tab previews.
    if (isMobile) {
      document.title = '星轨 · Codex 任务看板'
      return
    }
    document.title =
      (selected
        ? current?.title || '任务链接'
        : query
          ? '搜索结果'
          : project
            ? projectTitle(projectFor(board.projects, project))
            : navigation.find((it) => it[0] === view)?.[1]) + ' · 星轨 Codex'
  }, [selected, current, board, view, project, query, isMobile])
  const setLayout = (m: Layout) => {
    setLayoutState(m)
    pref('layout', m)
  }
  const setAuto = (m: boolean) => {
    setAutoState(m)
    pref('auto', m)
  }
  const navigate = (to: View, p = '', f: Filter = 'all') => {
    // On phones, the return path from the inbox may go via the project list
    // or the home reminder. Relay still verifies the original scope and grant.
    if (to === 'control' && view === 'project') relayReturn.current = project
    const returning = relayReturn.current && to === 'project' && p === relayReturn.current
    const transit = relayReturn.current && (to === 'control' || to === 'projects' || to === 'home')
    if (!transit) {
      relayReturn.current = ''
      if (!returning) window.dispatchEvent(new Event('orbit:relay-reset'))
    }
    setCollabStart(false)
    focusImage('')
    setRelayStart(undefined)
    seedControl(to === 'control' ? { project: commands.first?.project, suggested: true } : {})
    if (location.hash === '#control') history.replaceState(null, '', location.pathname)
    setView(to)
    setProject(to === 'archive' ? '' : p)
    focusProject(to === 'archive' ? p : '')
    setFilter(f)
    showDrawer(false)
    setQuery('')
    showSearch(false)
    bump((x) => x + 1)
    window.scrollTo(0, 0)
  }
  const open = (task: Task, initial: Tab = 'result', image = false) => {
    if (!selected && history.state?.orbitActivity)
      history.replaceState({ orbit: true }, '', '#task=' + task.id)
    else if (!selected) history.pushState({ orbit: true }, '', '#task=' + task.id)
    else history.replaceState(history.state, '', '#task=' + task.id)
    setTab(initial)
    select(task.id)
    setShowImage(image)
  }
  const closeDetail = () => {
    if (!current) clearTaskLink()
    else if (history.state?.orbit) history.back()
    else history.replaceState(null, '', location.pathname)
    select('')
    setShowImage(false)
    setTab('result')
  }
  const { unread, read, all, recap } = useUpdates(board, last, offline, auto)
  const editArchive = !isMobile && !!feed.view && !feed.computer
  const pickArchive = (photo: string) => {
    if (selected) closeDetail()
    navigate('archive')
    focusImage(photo)
  }
  const updateArchive = async () => {
    while (working.current) await new Promise((resolve) => setTimeout(resolve, 80))
    await sync()
  }
  const canRelay = !!feed.view && !feed.computer && info.transport !== 'lan' && !!board.archive
  const canControl = canRelay && !offline && !board.warning
  const commands = useCommandSummary(canControl, auto)
  const openControl = (s: ControlSeed = {}) => {
    if (selected) closeDetail()
    setModal('')
    navigate('control')
    seedControl(s)
  }
  const [pulseId, pulseMode] = commands.dialogue ? [commands.dialogue.project, 'waiting'] : pulse.split('-')
  const pulseProject = canRelay && board.projects.find((p) => p.id === pulseId)
  const openRelay = (id: string, task = '') => {
    if (selected) closeDetail()
    navigate('project', id)
    setRelayStart(task)
  }
  const deskSession = useMemo(() => ({}), [feed, epoch])
  useEffect(
    () => () => {
      window.dispatchEvent(new Event('orbit:relay-reset'))
    },
    [],
  )
  const actions: TaskActions = {
    deskSession,
    control: canControl ? openControl : undefined,
    relay: canRelay ? (task) => openRelay(task.project, task.id) : undefined,
    relayStart,
    collabStart,
    collaborate: canRelay
      ? (id) => {
          navigate('project', id)
          setCollabStart(true)
        }
      : undefined,
    inspect: board.archive ? pickArchive : undefined,
    report: (project, range) => setReport({ project, range }),
    manage:
      editArchive && !!board.archive && !board.warning && !board.profileWarning
        ? async (project, patch) => {
            await feed.api('project/edit', { project, patch })
            await updateArchive()
          }
        : undefined,
    unread,
    read,
    open,
    projects: board.projects,
    saved,
    save: (id) => {
      const copy = new Set(saved)
      if (copy.has(id)) {
        copy.delete(id)
        notify('已取消收藏')
      } else {
        copy.add(id)
        notify('已收藏到当前浏览器')
      }
      setSaved(copy)
      pref(savedKey, [...copy])
    },
  }
  const common = { board, layout, setLayout, actions, now, navigate }
  const sections = navigation.filter(([id]) =>
    id === 'control' ? canRelay : id !== 'archive' || !!board.archive,
  )
  const foldersShown = board.projects
    .filter((p) => !p.profile?.archived)
    .sort((a, b) => Number(!!b.profile?.pinned) - Number(!!a.profile?.pinned))
  const err = offline || board.warning || board.mode === 'missing'
  const connection =
    last &&
    !offline &&
    !board.warning &&
    !feed.computer &&
    board.view === feed.view &&
    info.view === feed.view
      ? info
      : { ...info, sessionMinutes: undefined }
  const keyword = query.trim()
  const retry = () => {
    void sync('manual')
  }
  const clearQuery = () => {
    setQuery('')
    showSearch(false)
    setFilter('all')
  }
  const sidebar = (small: boolean) => (
    <aside className={'sidebar' + (small ? ' small-side' : '')} aria-label="侧栏">
      <header className="side-head">
        <button onClick={() => navigate('home')} title="任务总览">
          <Brand />
        </button>
        {small ? (
          <Close action={() => showDrawer(false)} />
        ) : (
          <button
            className="icon-btn collapse-btn"
            aria-label="收起侧栏"
            title="收起侧栏"
            onClick={() => {
              toggle(true)
              pref('sidebar', true)
            }}
          >
            <PanelLeftClose size={17} />
          </button>
        )}
      </header>
      <nav className="main-nav" aria-label="主导航">
        {sections.map(([id, label, , Icon]) => (
          <button
            key={id}
            onClick={() => navigate(id)}
            aria-current={!keyword && view === id ? 'page' : undefined}
          >
            <Icon size={18} />
            <span>{label}</span>
            {id === 'control' && !!commands.waiting && (
              <small className="command-count">{commands.waiting}</small>
            )}
            {id === 'archive' && <small>{board.archive?.items.length}</small>}
            {id === 'saved' && !!saved.size && (
              <small>{board.tasks.filter((t) => saved.has(t.id)).length}</small>
            )}
          </button>
        ))}
      </nav>
      <div className="project-nav">
        <button className="side-title" aria-expanded={folders} onClick={() => setFolders((v) => !v)}>
          <span>我的项目</span>
          <small>{foldersShown.filter((p) => p.id !== 'unassigned').length}</small>
          {folders ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>
        {folders && (
          <nav className="folders" aria-label="我的项目">
            {foldersShown.map((p) => {
              const own = board.tasks.filter((t) => t.project === p.id)
              const live = own.some((t) => t.state === 'running')
              const name = projectTitle(p)
              return (
                <button
                  key={p.id}
                  onClick={() => navigate('project', p.id)}
                  title={name}
                  aria-current={!keyword && project === p.id ? 'page' : undefined}
                >
                  <ProjectMark project={p} />
                  <span>{name}</span>
                  {live && <i className="project-live" title="有进行中的任务" />}
                  <small>{own.length}</small>
                </button>
              )
            })}
          </nav>
        )}
      </div>
      <footer className="side-foot">
        <button
          className={'sync-state' + (err ? ' bad' : '') + (!auto ? ' paused' : '')}
          onClick={() => {
            showDrawer(false)
            setModal('settings')
          }}
          title="同步设置"
          aria-label={isMobile ? undefined : '同步设置'}
        >
          <span className="host-icon">
            {offline ? <WifiOff size={20} /> : isMobile ? <Radio size={19} /> : <HardDrive size={20} />}
            <i />
          </span>
          <span>
            <strong>
              {isMobile ? (info.transport === 'tailnet' ? '外出访问' : '已连接电脑') : '本机 Codex · 设置'}
            </strong>
            <small>
              {offline
                ? '连接中断'
                : board.mode === 'missing'
                  ? '等待数据'
                  : board.warning
                    ? '读取异常'
                    : !auto
                      ? '同步已暂停'
                      : last
                        ? '已同步 · ' + when(last, true)
                        : '正在连接'}
            </small>
          </span>
          <Settings2 size={17} />
        </button>
      </footer>
    </aside>
  )

  const dashboard = (
    <div className={'app' + (collapsed ? ' collapsed' : '')}>
      {!collapsed && sidebar(false)}
      {drawer && (
        <Modal className="drawer" label="导航" close={() => showDrawer(false)}>
          {sidebar(true)}
        </Modal>
      )}
      <div className="workspace">
        <header className={'topbar' + (search || keyword ? ' searching' : '')}>
          <button className="icon-btn mobile-menu" aria-label="打开侧栏" onClick={() => showDrawer(true)}>
            <Menu size={21} />
          </button>
          {collapsed && (
            <button
              className="icon-btn expand-btn"
              onClick={() => {
                toggle(false)
                pref('sidebar', false)
              }}
              aria-label="展开侧栏"
            >
              <PanelLeft size={18} />
            </button>
          )}
          <div className="mobile-brand">
            <Brand />
          </div>
          <div className="date">
            <CalendarDays size={16} />
            {date(now, true)}
            <span>星期{days[new Date(now).getDay()]}</span>
          </div>
          {versionNotice.badge}
          <div className="search-input">
            <Search size={16} />
            <input
              ref={searchInput}
              value={query}
              type="search"
              autoComplete="off"
              maxLength={240}
              onChange={(e) => {
                setQuery(e.target.value)
                setFilter('all')
                window.scrollTo(0, 0)
              }}
              aria-label="搜索任务"
              placeholder="搜索任务、文件或结果"
            />
            {query || search ? (
              <button aria-label="清空搜索" onClick={clearQuery}>
                <X size={16} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </div>
          <button
            className="icon-btn search-open"
            aria-label="打开搜索"
            onClick={() => {
              showSearch(true)
              requestAnimationFrame(() => searchInput.current?.focus())
            }}
          >
            <Search size={19} />
          </button>
          <button
            className="icon-btn refresh"
            title="立即同步"
            aria-label="立即同步"
            disabled={busy}
            onClick={retry}
          >
            <RefreshCw size={17} className={busy ? 'spin' : ''} />
          </button>
          <button
            className="icon-btn news-btn"
            aria-label="最近更新"
            onClick={() => setModal('news')}
            title={unread.size ? unread.size + ' 项任务有更新' : '最近更新'}
          >
            <Bell size={18} />
            {unread.size > 0 && <b aria-live="polite">{unread.size > 99 ? '99+' : unread.size}</b>}
          </button>
          <ThemeButton />
          <div className="top-rule" />
          {info.account && (
            <button
              className={'account-btn' + (feed.computer ? ' all' : '')}
              aria-label="账号与同步范围"
              title="账号与同步范围"
              onClick={() => setModal('account')}
            >
              {feed.computer ? <HardDrive size={17} /> : <UserRoundCheck size={17} />}
              <span>{feed.computer ? '本机全部' : '当前账号'}</span>
              <ChevronDown size={13} />
            </button>
          )}
          {isMobile ? (
            <button className="device-btn" aria-label="同步设置" onClick={() => setModal('settings')}>
              <Settings2 size={17} />
              同步设置
            </button>
          ) : (
            <button className="device-btn" onClick={() => setModal('phone')} aria-label="手机访问">
              <Smartphone size={16} />
              <span>手机访问</span>
              {(!!info.share?.ip || info.remoteEnabled) && (
                <i className="project-live" title="手机访问已开启" />
              )}
            </button>
          )}
        </header>
        <main ref={content}>
          {isMobile && <SessionNotice info={connection} />}
          {versionNotice.message}
          {(offline || board.warning || !auto) && (
            <div className="warn">
              <CircleAlert size={16} />
              <span>
                {offline
                  ? isMobile
                    ? '暂时读取失败，请检查电脑和网络，稍后会自动重连。'
                    : '无法连接本地服务，请检查星轨是否仍在运行。'
                  : board.warning
                    ? 'Codex 数据暂时不可读，正在重试。'
                    : '已暂停自动同步。'}
              </span>
              {!auto ? (
                <button onClick={() => setAuto(true)}>恢复同步</button>
              ) : (
                <button onClick={retry}>重试</button>
              )}
            </div>
          )}
          {board.profileWarning && (
            <div className="warn">
              <CircleAlert size={16} />
              项目设置暂时无法读取，请检查电脑上的存储空间与权限。
            </div>
          )}
          {!keyword && view === 'home' && <RecapBanner recap={recap} open={() => setModal('news')} />}
          {pulseProject &&
            view !== 'control' &&
            !keyword &&
            (view === 'home' || view === 'projects' || (project !== pulseId && pulseMode !== 'enabled')) && (
              <button className={'dialogue-pulse ' + pulseMode} onClick={() => openRelay(pulseId)}>
                <MessagesSquare size={18} />
                <span>{projectTitle(pulseProject)}</span>
                <strong>
                  {pulseMode === 'waiting'
                    ? '对话等你回复'
                    : pulseMode === 'active'
                      ? '对话进行中'
                      : '手机对话已开启'}
                </strong>
                {commands.dialogue && <Deadline deadline={commands.dialogue.deadline} />}
                <ChevronRight size={16} />
              </button>
            )}
          {board.mode === 'loading' ? (
            offline ? (
              <Empty title="服务连接中断" text="请检查电脑上星轨是否正在运行。" icon={WifiOff} />
            ) : (
              <Spinner />
            )
          ) : !keyword && view === 'control' && canControl ? (
            !commands.ready && !seed.project ? (
              <Spinner label="正在核对待确认任务" />
            ) : (
              <Suspense fallback={<Spinner label="正在连接电脑控制中心" />}>
                <Control
                  key={epoch}
                  board={board}
                  actions={actions}
                  consumeTarget={() =>
                    seedControl((s) =>
                      s.target === seed.target && s.list === seed.list ? { hubOnly: true } : s,
                    )
                  }
                  seed={
                    seed.project || seed.task || seed.image
                      ? seed
                      : { ...seed, project: commands.first?.project, suggested: true }
                  }
                  local={!isMobile}
                  refresh={updateArchive}
                  onChange={commands.refresh}
                />
              </Suspense>
            )
          ) : !keyword && view === 'control' ? (
            <Empty title="任务控制暂不可用" text="请检查连接和当前账号，再重新进入。" />
          ) : !keyword && view === 'archive' && board.archive ? (
            <Archive
              key={[epoch, info.verification].join(':')}
              access={offline ? undefined : info}
              board={board}
              actions={actions}
              now={now}
              local={editArchive}
              settings={() => setModal('storage')}
              initial={archiveFocus}
              initialProject={archiveProject}
            />
          ) : !board.tasks.length ? (
            <Empty
              icon={HardDrive}
              title={
                feed.view
                  ? '账号已关联，等待本机任务'
                  : board.mode === 'missing'
                    ? '没有找到本机 Codex 记录'
                    : '还没有可显示的任务'
              }
              text={
                feed.view
                  ? '在运行星轨的电脑上，用相同账号和工作区在 Codex 中发起一轮对话。仅保存在云端或其他电脑的记录不会自动下载。'
                  : '请在运行此服务的电脑上打开 Codex 并开始一项任务。使用自定义目录时，请检查 CODEX_HOME。'
              }
            >
              <button className="primary" onClick={retry}>
                <RefreshCw size={15} />
                重新同步
              </button>
              {feed.view && !isMobile && (
                <>
                  <button className="text-link" onClick={() => setModal('account')}>
                    查看账号与同步范围
                  </button>
                  <a
                    href="https://learn.chatgpt.com/docs/app/windows"
                    className="text-link"
                    rel="noreferrer noopener"
                    target="_blank"
                  >
                    安装 Windows 桌面应用
                  </a>
                </>
              )}
            </Empty>
          ) : !keyword && view === 'home' ? (
            <Home {...common} pickArchive={pickArchive} />
          ) : !keyword && view === 'projects' ? (
            <Projects {...common} />
          ) : (
            <Records
              key={String(epoch) + (keyword ? 'search' : 'records')}
              {...common}
              view={view}
              filter={filter}
              setFilter={setFilter}
              project={!keyword && project ? projectFor(board.projects, project) : undefined}
              query={keyword}
              clearQuery={clearQuery}
            />
          )}
        </main>
        <nav className="mobile-nav" aria-label="底部导航">
          {sections.map(([id, , label, Icon]) => (
            <button
              key={id}
              className={id === 'control' ? 'command-nav' : undefined}
              aria-current={
                !keyword && (id === view || (id === 'projects' && view === 'project')) ? 'page' : undefined
              }
              onClick={() => navigate(id)}
            >
              <Icon size={20} />
              {id === 'control' && !!commands.waiting && <b>{commands.waiting}</b>}
              {label}
            </button>
          ))}
        </nav>
      </div>
      {report && board.projects.some((p) => p.id === report.project) && (
        <Suspense fallback={<Spinner label="正在打开项目报告" />}>
          <ReportDialog
            board={board}
            project={projectFor(board.projects, report.project)}
            initialRange={report.range}
            local={!isMobile}
            close={() => setReport(undefined)}
          />
        </Suspense>
      )}
      {modal === 'news' && (
        <Updates
          recap={recap}
          board={board}
          actions={actions}
          now={now}
          last={last}
          auto={auto}
          offline={offline || !!board.warning}
          all={all}
          close={() => setModal('')}
        />
      )}
      {info.account && modal === 'account' && (
        <AccountDialog
          account={info.account}
          close={() => setModal('')}
          board={board}
          choose={choose}
          change={changeAccount}
          refresh={refreshInfo}
        />
      )}
      {modal === 'phone' && !isMobile && (
        <Phone
          initial={info}
          close={() => {
            setModal('')
            void refreshInfo()
          }}
          refresh={refreshInfo}
        />
      )}
      {modal === 'settings' && (
        <Preferences
          maintenance={editArchive && board.archive ? () => setModal('maintenance') : undefined}
          storage={editArchive && board.archive ? () => setModal('storage') : undefined}
          last={last}
          info={connection}
          board={board}
          auto={auto}
          setAuto={setAuto}
          close={() => setModal('')}
          refresh={retry}
          phone={() => setModal('phone')}
          stop={stop}
        />
      )}
      {modal === 'maintenance' && editArchive && board.archive && (
        <Suspense fallback={<Spinner label="正在打开维护中心" />}>
          <Maintenance
            version={info.version}
            unavailable={offline || !!board.warning}
            refresh={updateArchive}
            close={() => setModal('')}
          />
        </Suspense>
      )}
      {modal === 'storage' && editArchive && board.archive && (
        <StorageDialog board={board} refresh={updateArchive} close={() => setModal('')} />
      )}
      {current && (
        <Suspense fallback={<Spinner label="正在打开任务详情" />}>
          <DetailPanel
            archive={
              board.archive && {
                state: board.archive,
                jump: pickArchive,
                refresh: updateArchive,
                edit: editArchive,
              }
            }
            key={current.id}
            task={current}
            actions={actions}
            tasks={board.tasks}
            local={!isMobile}
            canLink={!!info.remoteEnabled && !!feed.view && !feed.computer && !isMobile}
            tab={tab}
            setTab={setTab}
            now={now}
            initialImage={showImage}
            close={closeDetail}
            toast={toast}
          />
        </Suspense>
      )}
      {unresolved && (selected === invalidTask || offline || last > 0) && (
        <TaskRecovery
          invalid={selected === invalidTask}
          offline={offline}
          warning={!!board.warning}
          missing={board.mode === 'missing'}
          auto={auto}
          last={last}
          checking={checking}
          busy={busy}
          retry={() => void sync('task')}
          close={closeDetail}
        />
      )}
      <Signals
        board={board}
        pulse={pulse}
        controls={commands.projects}
        now={now}
        ready={!!last && !offline && auto}
        open={(id) => (id && canControl ? openControl({ project: id }) : setModal('news'))}
      />
      {toast && !selected && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
  return (
    <CollaborationProvider
      available={canRelay && !offline && !board.warning}
      local={!isMobile}
      board={board}
      refresh={updateArchive}
      auto={auto}
    >
      <CommandContext.Provider
        value={{
          open: actions.control,
          projects: commands.projects,
          hub: commands.hub,
          inbox: commands.inbox,
          local: !isMobile,
          board,
        }}
      >
        {dashboard}
      </CommandContext.Provider>
    </CollaborationProvider>
  )
}
