import { ImageCommand } from './CommandLinks'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  BookImage,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  Download,
  Folder,
  Images,
  Layers,
  Maximize2,
  Search,
  Settings2,
  SplitSquareHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useFeed } from './feed'
import Gallery from './Gallery'
import { SavedPairs, pairScope, stamp } from './SavedPairs'
import { ArrivalSwitch, newMatches, useArrivals } from './ArchiveArrivals'
import { ReviewButton, useReviews } from './Collab'
import {
  ArchiveTools,
  ArchiveViews,
  ComparisonTray,
  Picture,
  ReviewMark,
  archiveLayout,
  day,
  shortDate,
  version,
  type ArchiveLayout,
  type Group,
} from './ArchiveViews'
import {
  fullDate,
  pref,
  projectFor,
  roles,
  when,
  type ArchiveItem,
  type Board,
  type Info,
  type Task,
  type TaskActions,
} from './model'
import { projectTitle } from './ProjectTitle'
import { Close, Empty, Modal, ProjectLabel, SaveButton } from './ui'
import './archive.css'
import './AlbumExport.css'

function AlbumUnavailable({ pair }: { pair?: ArchiveItem[] }) {
  const [open, show] = useState(false)
  const name = pair ? '离线对比' : '图册'
  return (
    <>
      <button
        className={pair ? 'pe-open' : 'ae-open'}
        type="button"
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <CircleAlert size={16} />
        {name}未加载
      </button>
      {open && (
        <Modal className="popup" label={'暂时无法制作' + name} close={() => show(false)}>
          <div className="popup-body">
            <p>请检查网络连接，保存页面中的未提交内容后刷新网页。已有快照仍可在画廊中查看。</p>
            <button className="secondary" onClick={() => show(false)}>
              返回画廊
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

const AlbumExport = lazy(() => import('./AlbumExport').catch(() => ({ default: AlbumUnavailable })))

interface Props {
  board: Board
  access?: Info
  actions: TaskActions
  now: number
  local: boolean
  settings: () => void
  initial?: string
  initialProject?: string
}

type Preview = { ids: string[]; start: number; peer?: number; run?: boolean; manual?: string[] }
const origin = { auto: '自动归档', manual: '手动归档', baseline: '初始快照', watch: '目录监控' }
const periods = { all: '全部时间', today: '今天', week: '近 7 天', month: '近 30 天', custom: '自选日期' }
const defaults = { keyword: '', project: '', role: '', period: 'all', from: '', to: '', saved: false }
type Browsing = { filter: typeof defaults; picked: string; limit: number; base: string }
const mobileQuery = matchMedia('(max-width: 940px)')
const series = (p: ArchiveItem) => p.project + '/' + (p.snapshot.series || p.id)
const eventTime = (p: ArchiveItem) => p.time || p.snapshot.captured

function Choice({
  label,
  value,
  options,
  change,
  icon: Icon,
}: {
  label: string
  value: string
  options: [string, string][]
  change: (id: string) => void
  icon?: LucideIcon
}) {
  return (
    <label className="select-input">
      {Icon && <Icon size={15} />}
      <span>{options.find(([id]) => id === value)?.[1]}</span>
      <ChevronDown size={14} />
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {options.map(([id, text]) => (
          <option value={id} key={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

// Prefer a visibly different capture, but keep the whole version chain.
function suggestedPeer(versions: ArchiveItem[], current: ArchiveItem) {
  const different = (p: ArchiveItem) => p.snapshot.digest !== current.snapshot.digest
  return (
    versions.slice(versions.indexOf(current) + 1).find(different) ??
    versions.find(different) ??
    versions.find((p) => p.id !== current.id)
  )
}

function Inspector({
  versions,
  current,
  fresh,
  task,
  actions,
  choose,
  base,
  setBase,
  preview,
  inPair,
  togglePair,
  close,
}: {
  versions: ArchiveItem[]
  current: ArchiveItem
  fresh: Set<string>
  task: Task
  actions: TaskActions
  choose: (id: string) => void
  base: string
  setBase: (id: string) => void
  preview: (selection: Preview) => void
  inPair: boolean
  togglePair: () => void
  close?: () => void
}) {
  const { url } = useFeed()
  const strip = useRef<HTMLDivElement>(null)
  const index = versions.indexOf(current)
  const shot = current.snapshot
  const rest = versions.filter((p) => p.id !== current.id)
  const other = rest.find((p) => p.id === base) ?? suggestedPeer(versions, current)
  const same = other && other.snapshot.digest === shot.digest
  const open = (peer?: ArchiveItem) => {
    const ids = versions.map((p) => p.id).reverse()
    const a = ids.indexOf(current.id)
    const b = peer ? ids.indexOf(peer.id) : a
    preview({ ids, start: Math.max(a, b), peer: peer ? Math.min(a, b) : undefined })
  }
  useEffect(() => {
    const track = strip.current
    const el = track?.children[index] as HTMLElement
    if (track && el) track.scrollLeft = el.offsetLeft - (track.clientWidth - el.clientWidth) / 2
  }, [index, current.id])
  return (
    <aside className="archive-inspector" aria-label="版本详情">
      <header>
        <h2 title={current.name}>{current.name}</h2>
        <SaveButton task={task} actions={actions} />
        {close && <Close action={close} label="关闭版本详情" />}
      </header>
      <button className="archive-preview" onClick={() => open()} aria-label="放大归档图片">
        <Picture photo={current} />
        <b>
          {version(current)} · {roles[current.role]}
        </b>
        <ReviewMark image={current} />
        <span className="archive-expand">
          <Maximize2 size={16} />
        </span>
      </button>
      <div className="archive-meta">
        <span title={fullDate(shot.captured)}>
          {origin[shot.origin]} · {shortDate(shot.captured)} {when(shot.captured)}
        </span>
        <span>
          {shot.width} × {shot.height}
        </span>
      </div>
      <div className="archive-decisions">
        <ReviewButton image={current} />
        <button className="archive-add" aria-pressed={inPair} onClick={togglePair}>
          <SplitSquareHorizontal size={15} />
          {inPair ? '移出对比' : '加入对比'}
        </button>
      </div>
      <ImageCommand image={current} />
      <div className="archive-source">
        <div>
          <ProjectLabel project={projectFor(actions.projects, current.project)} />
          <time title={'任务时间 ' + fullDate(task.started)}>
            {day(task.started)} {when(task.started)}
          </time>
        </div>
        <button
          className="archive-task"
          onClick={() => actions.open(task)}
          title={'打开任务 · ' + task.title}
        >
          <span>
            第 {task.number} 轮 · {task.title}
          </span>
          <ArrowUpRight size={16} />
        </button>
      </div>
      <div className="archive-versions">
        <h3>
          <Layers size={16} />
          版本记录 <span>{versions.length}</span>
          <a href={url('archive/file/' + current.id)} download className="text-link archive-download">
            <Download size={15} />
            导出此版
          </a>
        </h3>
        <div ref={strip} className="archive-timeline" role="group" aria-label="选择查看版本">
          {versions.map((p, i) => (
            <button
              key={p.id}
              className="archive-version"
              aria-pressed={p.id === current.id}
              title={'任务图片 ' + fullDate(eventTime(p)) + ' · 归档于 ' + fullDate(p.snapshot.captured)}
              aria-label={
                version(p) + ' · ' + fullDate(eventTime(p)) + (fresh.has(p.id) ? ' · 本次新增' : '')
              }
              onClick={() => choose(p.id)}
            >
              <span>
                <Picture photo={p} small />
                <b>{version(p)}</b>
                {fresh.has(p.id) && <small className="aa-new">新增</small>}
                <ReviewMark image={p} />
              </span>
              <time>
                {shortDate(eventTime(p))}
                {i === 0 && ' · 最新'}
              </time>
            </button>
          ))}
        </div>
        {other ? (
          <>
            <div className="archive-pair">
              <Choice
                label="对比基准"
                value={other.id}
                change={setBase}
                options={rest.map((p) => [p.id, '对照 ' + version(p) + ' · ' + shortDate(eventTime(p))])}
              />
              <button className="primary archive-compare" disabled={same} onClick={() => open(other)}>
                <SplitSquareHorizontal size={15} />
                {same ? '内容相同' : versions[index + 1] === other ? '对比上一版' : '对比 ' + version(other)}
              </button>
            </div>
            {same && <p>这两次归档的图片内容相同。</p>}
          </>
        ) : (
          <p>这张图片再次归档后，可在这里对比版本。</p>
        )}
      </div>
      {shot.origin === 'baseline' && (
        <p className="archive-baseline">初始快照保存的是首次归档时的图片，可能与任务完成时不同。</p>
      )}
      {shot.origin === 'watch' && (
        <p className="archive-baseline">来自项目监控目录，按采集时的项目活动关联任务，实际来源请核对原图。</p>
      )}
    </aside>
  )
}

export function Archive({ board, access, actions, now, local, settings, initial, initialProject }: Props) {
  const archive = board.archive
  const feed = useFeed()
  const scope =
    !feed.computer && !board.warning && !archive?.warning && board.view === feed.view
      ? pairScope(feed.view, access)
      : ''
  const reviews = useReviews()
  const [layout, setLayout] = useState<ArchiveLayout>(() => (initial ? 'grid' : archiveLayout()))
  const [choices, setChoices] = useState<ArchiveItem[]>()
  const collecting = choices !== undefined
  const [normal, browse] = useState<Browsing>(() => ({
    filter: { ...defaults, project: initial ? '' : initialProject || '' },
    picked: initial || '',
    limit: 24,
    base: '',
  }))
  const [review, inspect] = useState<Browsing & { scope: string }>()
  const [sheet, setSheet] = useState(false)
  const [compact, setCompact] = useState(mobileQuery.matches)
  const [viewer, setViewer] = useState<Preview>()
  const requested = useRef('')
  const focusCard = useRef<HTMLButtonElement>(null)
  const tasks = useMemo(() => new Map(board.tasks.map((t) => [t.id, t])), [board.tasks])
  const projects = useMemo(() => new Map(board.projects.map((p) => [p.id, p.name])), [board.projects])
  const titles = useMemo(() => new Map(board.projects.map((p) => [p.id, projectTitle(p)])), [board.projects])
  const library = useMemo(() => {
    const photos = new Map<string, ArchiveItem>()
    const folders = new Set<string>()
    const groups = new Map<string, ArchiveItem[]>()
    for (const p of archive?.items || []) {
      // The currently visible board is also the authority when a live refresh removes a task.
      if (
        !p?.snapshot ||
        !projects.has(p.project) ||
        tasks.get(p.task)?.project !== p.project ||
        photos.has(p.id)
      )
        continue
      photos.set(p.id, p)
      folders.add(p.project)
      const key = series(p)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(p)
    }
    return { photos, folders, groups }
  }, [archive?.items, tasks, projects])
  // A paired LAN reader has no persistent pair storage but can count its own
  // live manifest just like a verified desktop or mobile session.
  const arrivalScope =
    scope ||
    (!feed.computer &&
    access?.role === 'mobile' &&
    access.transport === 'lan' &&
    access.view === feed.view &&
    board.view === feed.view &&
    /^[0-9a-f]{24}$/.test(feed.view)
      ? 'lan.' + feed.view
      : '')
  const arrivals = useArrivals(arrivalScope, board, library.photos)
  const active = arrivals.ready && library.photos.size && review?.scope === arrivalScope ? review : undefined
  // Never switch the photo underneath an open sheet if a warning ends this visit.
  const reading = active || (sheet && review)
  const { filter, picked, limit, base } = reading || normal
  const update = (patch: Partial<Browsing>) => {
    if (reading) inspect((view) => view && { ...view, ...patch })
    else browse((view) => ({ ...view, ...patch }))
  }
  // Hold the pair the reader saw when they chose a version. An untouched
  // inspector may still follow the newest cover as usual.
  const pick = (id: string) => {
    const photo = library.photos.get(id)
    const chain = photo && library.groups.get(series(photo))
    update({ picked: id, base: photo && chain ? suggestedPeer(chain, photo)?.id || '' : '' })
  }
  useLayoutEffect(() => {
    if (!review || active) return
    if (!sheet) inspect(undefined)
    else if (review.scope) inspect({ ...review, scope: '' })
  }, [review, active, sheet])
  const today = new Date(now).setHours(0, 0, 0, 0)
  const matching = useMemo(() => {
    const { period, project, saved, role, keyword } = filter
    const first = new Date(today)
    first.setDate(first.getDate() - (period === 'week' ? 6 : period === 'month' ? 29 : 0))
    const from = period === 'custom' ? filter.from : period === 'all' ? '' : day(first.getTime())
    const to = period === 'custom' ? filter.to : period === 'all' ? '' : day(today)
    const words = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const found: Group[] = []
    for (const [key, versions] of library.groups) {
      if (project && project !== versions[0].project) continue
      const matches = versions.filter((p) => {
        if (saved && !actions.saved.has(p.task)) return false
        if (role === 'adopted' || role === 'liked') {
          if (!reviews[p.id]?.[role]) return false
        } else if (role && p.role !== role && p.snapshot.origin !== role) return false
        const stamp = day(p.snapshot.captured)
        if ((from && stamp < from) || (to && stamp > to)) return false
        if (!words.length) return true
        const t = tasks.get(p.task)!
        const text = [p.name, projects.get(p.project), t.title, t.summary, t.brief?.focus]
          .join(' ')
          .toLowerCase()
        return words.every((word) => text.includes(word))
      })
      if (matches.length) found.push({ key, versions, matches, cover: matches[0] })
    }
    return found
  }, [filter, library, tasks, projects, today, actions.saved, reviews])
  const recent = useMemo(() => newMatches(matching, arrivals.fresh), [matching, arrivals.fresh])
  const source = active ? recent.items : matching
  const groups = useMemo(() => {
    return [...source].sort((a, b) => {
      if (layout === 'story' && a.matches.length > 1 !== b.matches.length > 1)
        return a.matches.length > 1 ? -1 : 1
      if (layout === 'turn') return tasks.get(b.cover.task)!.started - tasks.get(a.cover.task)!.started
      return b.cover.snapshot.captured - a.cover.snapshot.captured
    })
  }, [source, tasks, layout])
  const selected = library.photos.get(picked)
  const pickedGroup = selected && groups.find((g) => g.key === series(selected))
  const group = pickedGroup || groups[0]
  const current = selected && group?.versions.includes(selected) ? selected : group?.cover
  const rows = useMemo(
    () =>
      layout === 'turn' ? new Set(groups.flatMap((g) => g.matches.map((p) => p.task))).size : groups.length,
    [layout, groups],
  )
  const visible = layout === 'turn' ? groups : groups.slice(0, limit)
  const matched = choices?.flatMap((previous) => {
    const current = library.photos.get(previous.id)
    return current && stamp(current) === stamp(previous) ? [current] : []
  })
  const replaced = matched?.length !== choices?.length
  const pair = replaced ? [] : matched
  const togglePair = (id: string) => {
    const current = library.photos.get(id)
    if (!current) return
    const picks = pair ?? []
    setChoices(picks.includes(current) ? picks.filter((t) => t !== current) : [...picks.slice(0, 1), current])
  }
  if (group && !visible.includes(group)) visible.unshift(group)
  const images = viewer?.ids.map((id) => library.photos.get(id)).filter((p) => !!p)
  const missing =
    !!viewer &&
    (images?.length !== viewer.ids.length ||
      viewer.manual?.some((key, i) => !images?.[i] || stamp(images[i]) !== key))
  const change = (patch: Partial<typeof defaults>) => {
    update({ filter: { ...filter, ...patch }, limit: 24, picked: '', base: '' })
  }
  // Reload and Forward can land on a marker whose dialog no longer exists.
  // A new archive layer needs the actual visible parent below it. History
  // contains navigation flags only, never the pair or the selected image.
  const pushLayer = (viewer: boolean) => {
    const entry = viewer
      ? { orbitArchiveViewer: true, orbitArchiveSheet: sheet }
      : { orbitArchiveSheet: true }
    const state = history.state
    if (!sheet && (state?.orbitArchiveSheet || state?.orbitArchiveViewer)) {
      history.replaceState(null, '')
    } else if (sheet && state?.orbitArchiveViewer) {
      // Forward from the live details sheet. Reuse its empty viewer slot.
      history.replaceState(entry, '')
      return
    }
    history.pushState(entry, '')
  }
  const show = (id: string, reuse = false) => {
    pick(id)
    if (mobileQuery.matches) {
      if (!sheet && !(reuse && history.state?.orbitArchiveSheet)) pushLayer(false)
      setSheet(true)
    }
  }
  const preview = (selection: Preview) => {
    pushLayer(true)
    setViewer(selection)
  }
  const compare = (items: ArchiveItem[]) =>
    preview({ ids: items.map((p) => p.id), start: 0, peer: 1, manual: items.map(stamp) })
  const saved = (
    <SavedPairs
      key={scope}
      scope={scope}
      pair={library.photos.size ? pair : undefined}
      photos={library.photos}
      projects={titles}
      tasks={tasks}
      restore={(items) => {
        setChoices(items)
        compare(items)
      }}
    >
      {scope && pair?.length === 2 && pair.every((p) => p.role === 'result') && (
        <Suspense fallback={null}>
          <AlbumExport key={pair.map(stamp).join(':')} board={board} pair={pair} />
        </Suspense>
      )}
    </SavedPairs>
  )
  const closeSheet = () => {
    if (history.state?.orbitArchiveSheet) history.back()
    setSheet(false)
  }
  const closeViewer = () => (history.state?.orbitArchiveViewer ? history.back() : setViewer(undefined))
  useEffect(() => {
    if (!initial || requested.current === initial || !library.photos.has(initial)) return
    // The task dialog can still own the current history entry while its back gesture settles.
    const locate = () => {
      requested.current = initial
      inspect(undefined)
      browse({ filter: defaults, limit: 24, picked: initial, base: '' })
      setChoices(undefined)
      setLayout('grid')
      // The project comparison was unmounted by navigation. Reuse its entry on mobile.
      if (history.state?.orbitCompare)
        history.replaceState(mobileQuery.matches ? { orbitArchiveSheet: true } : null, '')
      focusCard.current?.scrollIntoView({ block: 'nearest' })
      show(initial, true)
    }
    if (!history.state?.orbit) return locate()
    let frame = 0
    const afterTask = () => {
      frame = requestAnimationFrame(locate)
    }
    window.addEventListener('popstate', afterTask, { once: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('popstate', afterTask)
    }
  }, [initial, library])
  useEffect(() => {
    const back = (e: PopStateEvent) => {
      if (e.state?.orbit) return
      if (!e.state?.orbitArchiveViewer) setViewer(undefined)
      if (!e.state?.orbitArchiveSheet) setSheet(false)
    }
    const resize = () => setCompact(mobileQuery.matches)
    window.addEventListener('popstate', back)
    mobileQuery.addEventListener('change', resize)
    return () => {
      window.removeEventListener('popstate', back)
      mobileQuery.removeEventListener('change', resize)
    }
  }, [])
  useEffect(() => {
    if (missing) closeViewer()
    else if (sheet && !pickedGroup) closeSheet()
  }, [missing, sheet, pickedGroup])
  const filtered = !!(
    filter.keyword.trim() ||
    filter.project ||
    filter.role ||
    filter.period !== 'all' ||
    filter.saved
  )
  const inspector = current && (!sheet || picked === current.id) && (
    <Inspector
      key={group.key}
      versions={group.versions}
      current={current}
      fresh={arrivals.fresh}
      task={tasks.get(current.task)!}
      actions={actions}
      choose={pick}
      base={base}
      setBase={(id) => update({ picked: current.id, base: id })}
      preview={preview}
      inPair={!!pair?.includes(current)}
      togglePair={() => {
        togglePair(current.id)
        if (sheet) closeSheet()
      }}
      close={sheet ? closeSheet : undefined}
    />
  )
  return (
    <div className="content subpage archive-page">
      <header className="subheading">
        <div className="eyebrow">
          <i className="strokes" />
          VISUAL ARCHIVE
        </div>
        <h1>成果画廊</h1>
        {!!library.photos.size && (
          <span className="archive-total">
            {library.groups.size} 组图片 · {library.photos.size} 个版本
          </span>
        )}
        {(!collecting || !library.photos.size) && saved}
        {scope && !collecting && !!library.photos.size && (
          <Suspense
            fallback={
              <span className="ae-open" aria-hidden="true" style={{ visibility: 'hidden' }}>
                <BookImage size={16} />
                制作图册
              </span>
            }
          >
            <AlbumExport key={scope} board={board} project={filter.project} />
          </Suspense>
        )}
        {local && (
          <button className="secondary archive-settings" onClick={settings}>
            <Settings2 size={15} />
            成果存储
          </button>
        )}
      </header>
      {archive?.warning && (
        <div className="archive-warning" role="status">
          <CircleAlert size={16} />
          {archive.warning}
        </div>
      )}
      {initial && picked === initial && !library.photos.has(initial) && (
        <p className="archive-warning">
          <CircleAlert size={16} />
          当前看板找不到所选版本。
        </p>
      )}
      {!library.photos.size ? (
        <Empty
          icon={Images}
          title={
            archive?.warning
              ? '暂时没有可显示的版本'
              : archive?.enabled
                ? '还没有归档图片'
                : '尚未开启成果归档'
          }
          text={
            archive?.warning
              ? '处理归档提示后，请重新同步。'
              : !archive?.enabled
                ? local
                  ? '在成果存储中开启自动归档，为后续的任务图片保留独立版本。'
                  : '请在电脑上打开成果存储并开启自动归档。'
                : '新的任务图片归档后会出现在这里。任务中未归档的图片仍可从任务详情查看。'
          }
        >
          {local && (
            <button className="primary" onClick={settings}>
              打开成果存储
            </button>
          )}
        </Empty>
      ) : (
        <>
          <ArchiveTools
            layout={layout}
            switchLayout={(next) => {
              setLayout(next)
              pref('archiveLayout', next)
              update({ limit: 24 })
            }}
            collecting={collecting}
            toggle={() => setChoices(collecting ? undefined : [])}
          />
          <div className="archive-filters" role="group" aria-label="筛选归档图片">
            <label className="archive-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="搜索归档图片"
                autoComplete="off"
                spellCheck={false}
                placeholder="搜索图片、任务或项目"
                value={filter.keyword}
                onChange={(e) => change({ keyword: e.target.value })}
              />
              {filter.keyword && (
                <button aria-label="清空画廊搜索" onClick={() => change({ keyword: '' })}>
                  <X size={15} />
                </button>
              )}
            </label>
            <Choice
              label="筛选项目"
              icon={Folder}
              value={filter.project}
              change={(project) => change({ project })}
              options={[
                ['', '全部项目'],
                ...[...titles].filter(
                  ([id]) => library.folders.has(id) || id === initialProject || id === filter.project,
                ),
                ...(filter.project && !projects.has(filter.project)
                  ? [[filter.project, '原项目不可用'] as [string, string]]
                  : []),
              ]}
            />
            <Choice
              label="归档日期"
              icon={CalendarDays}
              value={filter.period}
              change={(period) => change({ period })}
              options={Object.entries(periods)}
            />
            <Choice
              label="图片类型"
              icon={Images}
              value={filter.role}
              change={(role) => change({ role })}
              options={[
                ['', '全部类型'],
                ['adopted', '已选用'],
                ['liked', '满意'],
                ...Object.entries(roles),
                ...Object.entries(origin),
              ]}
            />
            <button
              className="tool-btn archive-saved"
              aria-pressed={filter.saved}
              aria-label="仅收藏"
              onClick={() => change({ saved: !filter.saved })}
            >
              <Bookmark size={15} fill={filter.saved ? 'currentColor' : 'none'} />
              <span>仅收藏</span>
            </button>
          </div>
          {filter.period === 'custom' && (
            <div className="archive-dates">
              <input
                type="date"
                aria-label="开始日期"
                value={filter.from}
                max={filter.to}
                onChange={(e) => change({ from: e.target.value })}
              />
              至
              <input
                type="date"
                aria-label="结束日期"
                value={filter.to}
                min={filter.from}
                onChange={(e) => change({ to: e.target.value })}
              />
            </div>
          )}
          <div className="archive-caption">
            {arrivals.ready && (
              <ArrivalSwitch
                active={!!active}
                count={recent.count}
                total={arrivals.fresh.size}
                enter={() => inspect({ scope: arrivalScope, filter, limit: 24, picked: '', base: '' })}
                leave={(mark) => {
                  if (mark) arrivals.mark(recent.items)
                  inspect(undefined)
                }}
              />
            )}
            <span aria-live="polite">
              {filtered || active
                ? '找到 ' + rows + (layout === 'turn' ? ' 轮任务' : ' 组图片')
                : archive?.enabled
                  ? '自动归档已开启'
                  : '自动归档已关闭'}
            </span>
            <span className={!pair && filtered ? 'aa-caption' : undefined}>
              {pair
                ? pair.length === 2
                  ? '再点一张可替换 B 图'
                  : '点选两张图片，可跨筛选条件选择'
                : layout === 'turn'
                  ? '按任务开始时间排列'
                  : layout === 'story'
                    ? '从初版到最新，优先显示多版本'
                    : filtered || active
                      ? '显示每组最新匹配项'
                      : '按归档时间排列'}
            </span>
            {filtered && (
              <button className="text-link" onClick={() => change(defaults)}>
                清除筛选
              </button>
            )}
          </div>
          {pair && (
            <div className="sp-dock">
              <ComparisonTray
                pair={pair}
                projects={board.projects}
                remove={togglePair}
                close={() => setChoices(undefined)}
                compare={() => compare(pair)}
              />
              {replaced ? (
                <span className="sp-disabled" role="status">
                  快照已变化，请重新选择两张图片。
                </span>
              ) : (
                saved
              )}
            </div>
          )}
          {group ? (
            <div className="archive-layout">
              <div>
                <ArchiveViews
                  layout={layout}
                  groups={visible}
                  tasks={tasks}
                  actions={actions}
                  current={compact && !pickedGroup ? undefined : current}
                  focusCard={focusCard}
                  limit={limit}
                  pair={pair}
                  show={
                    pair
                      ? (id) => {
                          pick(id)
                          togglePair(id)
                        }
                      : show
                  }
                  openSequence={(items) => preview({ ids: items.map((p) => p.id), start: 0, run: true })}
                />
                {rows > limit && (
                  <button className="secondary archive-more" onClick={() => update({ limit: limit + 24 })}>
                    加载更多图片
                  </button>
                )}
              </div>
              {sheet && inspector ? (
                <Modal className="archive-sheet" label="版本详情" close={closeSheet}>
                  {inspector}
                </Modal>
              ) : (
                !compact && inspector
              )}
            </div>
          ) : active ? (
            <Empty
              title="当前筛选暂无新增版本"
              text={
                arrivals.fresh.size
                  ? '试试清除筛选，或返回原筛选查看全部匹配图片。'
                  : '收到新快照后会显示在这里。'
              }
              icon={Images}
            />
          ) : (
            <Empty title="没有匹配的归档图片" text="试试其他日期、项目或关键词。" icon={Images} />
          )}
        </>
      )}
      {viewer && images && !missing && (
        <Gallery
          board={board}
          historyMode={!viewer.manual}
          sources={
            viewer.manual
              ? images.map((p) =>
                  [titles.get(p.project), '第 ' + tasks.get(p.task)!.number + ' 轮']
                    .filter(Boolean)
                    .join(' · '),
                )
              : undefined
          }
          run={viewer.run}
          images={images}
          start={viewer.start}
          peer={viewer.peer}
          paired={viewer.peer !== undefined}
          close={closeViewer}
        />
      )}
    </div>
  )
}
