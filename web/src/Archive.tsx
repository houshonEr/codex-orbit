import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  Download,
  Folder,
  ImageOff,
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
import {
  fullDate,
  pad,
  projectFor,
  roles,
  when,
  type ArchiveItem,
  type Board,
  type Task,
  type TaskActions,
} from './model'
import { Close, Empty, Modal, ProjectLabel, SaveButton } from './ui'
import './archive.css'

interface Props {
  board: Board
  actions: TaskActions
  now: number
  local: boolean
  settings: () => void
  initial?: string
  initialProject?: string
}

type Group = { key: string; versions: ArchiveItem[]; cover: ArchiveItem }
type Preview = { ids: string[]; start: number; peer?: number }
const origin = { auto: '自动归档', manual: '手动归档', baseline: '初始快照', watch: '目录监控' }
const periods = { all: '全部时间', today: '今天', week: '近 7 天', month: '近 30 天', custom: '自选日期' }
const defaults = { keyword: '', project: '', role: '', period: 'all', from: '', to: '', saved: false }
const mobileQuery = matchMedia('(max-width: 940px)')
const version = (p: ArchiveItem) => 'V' + pad(p.snapshot.version)
const series = (p: ArchiveItem) => p.project + '/' + (p.snapshot.series || p.id)
const day = (stamp: number) => {
  const d = new Date(stamp)
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
}
const shortDate = (stamp: number) => day(stamp).slice(5).replace('-', '/')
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

function Picture({ photo, small = false }: { photo: ArchiveItem; small?: boolean }) {
  const { imageUrl } = useFeed()
  const [failed, fail] = useState('')
  return failed === photo.id ? (
    <span className="archive-unavailable">
      <ImageOff size={17} />
      {!small && '暂时无法读取'}
    </span>
  ) : (
    <img
      key={photo.id}
      src={imageUrl(photo.id, small ? 'tile' : 'cover')}
      alt={photo.name}
      loading="lazy"
      decoding="async"
      onError={() => fail(photo.id)}
    />
  )
}

function Inspector({
  versions,
  current,
  task,
  actions,
  choose,
  preview,
  close,
}: {
  versions: ArchiveItem[]
  current: ArchiveItem
  task: Task
  actions: TaskActions
  choose: (id: string) => void
  preview: (selection: Preview) => void
  close?: () => void
}) {
  const { url } = useFeed()
  const [base, setBase] = useState('')
  const strip = useRef<HTMLDivElement>(null)
  const index = versions.indexOf(current)
  const shot = current.snapshot
  // Keep repeated captures visible for their task history. Prefer a visibly different comparison.
  const rest = versions.filter((p) => p.id !== current.id)
  const other =
    rest.find((p) => p.id === base) ??
    versions.slice(index + 1).find((p) => p.snapshot.digest !== shot.digest) ??
    rest.find((p) => p.snapshot.digest !== shot.digest) ??
    rest[0]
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
              aria-label={version(p) + ' · ' + fullDate(eventTime(p))}
              onClick={() => {
                setBase('')
                choose(p.id)
              }}
            >
              <span>
                <Picture photo={p} small />
                <b>{version(p)}</b>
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

export function Archive({ board, actions, now, local, settings, initial, initialProject }: Props) {
  const archive = board.archive
  const [filter, setFilter] = useState(() => ({ ...defaults, project: initial ? '' : initialProject || '' }))
  const [picked, pick] = useState(initial || '')
  const [limit, setLimit] = useState(24)
  const [sheet, setSheet] = useState(false)
  const [compact, setCompact] = useState(mobileQuery.matches)
  const [viewer, setViewer] = useState<Preview>()
  const requested = useRef('')
  const focusCard = useRef<HTMLButtonElement>(null)
  const tasks = useMemo(() => new Map(board.tasks.map((t) => [t.id, t])), [board.tasks])
  const projects = useMemo(() => new Map(board.projects.map((p) => [p.id, p.name])), [board.projects])
  const library = useMemo(() => {
    const photos = new Map<string, ArchiveItem>()
    const folders = new Set<string>()
    const groups = new Map<string, ArchiveItem[]>()
    for (const p of archive?.items || []) {
      // The currently visible board is also the authority when a live refresh removes a task.
      if (tasks.get(p.task)?.project !== p.project || photos.has(p.id)) continue
      photos.set(p.id, p)
      folders.add(p.project)
      const key = series(p)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(p)
    }
    return { photos, folders, groups }
  }, [archive?.items, tasks])
  const today = new Date(now).setHours(0, 0, 0, 0)
  const groups = useMemo(() => {
    const { period, project, saved, role, keyword } = filter
    const first = new Date(today)
    first.setDate(first.getDate() - (period === 'week' ? 6 : period === 'month' ? 29 : 0))
    const from = period === 'custom' ? filter.from : period === 'all' ? '' : day(first.getTime())
    const to = period === 'custom' ? filter.to : period === 'all' ? '' : day(today)
    const words = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const found: Group[] = []
    for (const [key, versions] of library.groups) {
      if (project && project !== versions[0].project) continue
      const cover = versions.find((p) => {
        if (saved && !actions.saved.has(p.task)) return false
        if (role && p.role !== role && p.snapshot.origin !== role) return false
        const stamp = day(p.snapshot.captured)
        if ((from && stamp < from) || (to && stamp > to)) return false
        if (!words.length) return true
        const t = tasks.get(p.task)!
        const text = [p.name, projects.get(p.project), t.title, t.summary, t.brief?.focus]
          .join(' ')
          .toLowerCase()
        return words.every((word) => text.includes(word))
      })
      if (cover) found.push({ key, versions, cover })
    }
    return found.sort((a, b) => b.cover.snapshot.captured - a.cover.snapshot.captured)
  }, [filter, library, tasks, projects, today, actions.saved])
  const selected = library.photos.get(picked)
  const pickedGroup = selected && groups.find((g) => g.key === series(selected))
  const group = pickedGroup || groups[0]
  const current = selected && group?.versions.includes(selected) ? selected : group?.cover
  const visible = groups.slice(0, limit)
  if (group && !visible.includes(group)) visible.unshift(group)
  const images = viewer?.ids.map((id) => library.photos.get(id)).filter((p) => !!p)
  const missing = !!viewer && images?.length !== viewer.ids.length
  const change = (patch: Partial<typeof defaults>) => {
    setFilter((f) => ({ ...f, ...patch }))
    setLimit(24)
    pick('')
  }
  const show = (id: string) => {
    pick(id)
    if (mobileQuery.matches) {
      if (!history.state?.orbitArchiveSheet) history.pushState({ orbitArchiveSheet: true }, '')
      setSheet(true)
    }
  }
  const preview = (selection: Preview) => {
    history.pushState({ orbitArchiveViewer: true, orbitArchiveSheet: sheet }, '')
    setViewer(selection)
  }
  const closeSheet = () => (history.state?.orbitArchiveSheet ? history.back() : setSheet(false))
  const closeViewer = () => (history.state?.orbitArchiveViewer ? history.back() : setViewer(undefined))
  useEffect(() => {
    if (!initial || requested.current === initial || !library.photos.has(initial)) return
    // The task dialog can still own the current history entry while its back gesture settles.
    const locate = () => {
      requested.current = initial
      setFilter(defaults)
      // The project comparison was unmounted by navigation. Reuse its entry on mobile.
      if (history.state?.orbitCompare)
        history.replaceState(mobileQuery.matches ? { orbitArchiveSheet: true } : null, '')
      focusCard.current?.scrollIntoView({ block: 'nearest' })
      show(initial)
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
  const inspector = current && (
    <Inspector
      key={group.key}
      versions={group.versions}
      current={current}
      task={tasks.get(current.task)!}
      actions={actions}
      choose={pick}
      preview={preview}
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
                ...[...projects].filter(([id]) => library.folders.has(id) || id === initialProject),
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
              options={[['', '全部类型'], ...Object.entries(roles), ...Object.entries(origin)]}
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
            <span aria-live="polite">
              {filtered
                ? '找到 ' + groups.length + ' 组图片'
                : archive?.enabled
                  ? '自动归档已开启'
                  : '自动归档已关闭'}
            </span>
            <span>{filtered ? '显示每组最新匹配项' : '按归档时间排列'}</span>
            {filtered && (
              <button className="text-link" onClick={() => change(defaults)}>
                清除筛选
              </button>
            )}
          </div>
          {group ? (
            <div className="archive-layout">
              <div>
                <div className="archive-grid">
                  {visible.map(({ key, versions, cover }) => (
                    <article className="archive-card" key={key}>
                      <button
                        ref={key === group.key ? focusCard : undefined}
                        className="archive-select"
                        aria-pressed={key === group.key && (!compact || !!pickedGroup)}
                        title={cover.name}
                        onClick={() => show(cover.id)}
                      >
                        <span className="archive-thumb">
                          <Picture photo={cover} />
                          <span className="archive-count">
                            <Layers size={13} />
                            {versions.length} 版
                          </span>
                        </span>
                        <span className="archive-name">{cover.name}</span>
                        <span className="archive-owner">
                          <ProjectLabel project={projectFor(actions.projects, cover.project)} />
                          <time title={'归档于 ' + fullDate(cover.snapshot.captured)}>
                            {shortDate(cover.snapshot.captured)}
                          </time>
                        </span>
                      </button>
                      <SaveButton actions={actions} task={tasks.get(cover.task)!} />
                    </article>
                  ))}
                </div>
                {groups.length > limit && (
                  <button className="secondary archive-more" onClick={() => setLimit(limit + 24)}>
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
          ) : (
            <Empty title="没有匹配的归档图片" text="试试其他日期、项目或关键词。" icon={Images} />
          )}
        </>
      )}
      {viewer && images && !missing && (
        <Gallery
          historyMode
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
