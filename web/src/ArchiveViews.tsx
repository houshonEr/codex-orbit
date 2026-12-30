import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  BadgeCheck,
  Columns3,
  ChevronLeft,
  ChevronRight,
  GalleryHorizontalEnd,
  Heart,
  ImageOff,
  Layers,
  LayoutGrid,
  ListTree,
  Play,
  Plus,
  SplitSquareHorizontal,
  X,
} from 'lucide-react'
import { useFeed } from './feed'
import { useReviews } from './Collab'
import {
  fullDate,
  getPref,
  pad,
  projectFor,
  when,
  type ArchiveItem,
  type Task,
  type TaskActions,
} from './model'
import { projectTitle } from './ProjectTitle'
import { ProjectLabel, SaveButton } from './ui'

const layouts = [
  ['grid', '网格', LayoutGrid],
  ['masonry', '瀑布流', Columns3],
  ['turn', '按轮次', ListTree],
  ['story', '版本演进', GalleryHorizontalEnd],
] as const
export type ArchiveLayout = (typeof layouts)[number][0]
export type Group = { key: string; versions: ArchiveItem[]; matches: ArchiveItem[]; cover: ArchiveItem }
export const archiveLayout = () => {
  const choice = getPref<ArchiveLayout>('archiveLayout', 'grid')
  return layouts.find(([name]) => name === choice)?.[0] ?? 'grid'
}
export const version = (p: ArchiveItem) => 'V' + pad(p.snapshot.version)
export const day = (stamp: number) => {
  const d = new Date(stamp)
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
}
export const shortDate = (stamp: number) => day(stamp).slice(5).replace('-', '/')

export function Picture({ photo, small = false }: { photo: ArchiveItem; small?: boolean }) {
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

export function ReviewMark({ image }: { image: ArchiveItem }) {
  const mark = useReviews()[image.id]
  if (!mark?.adopted && !mark?.liked) return null
  return (
    <span className="archive-mark">
      {mark.adopted ? (
        <>
          <BadgeCheck size={14} />
          已选用
        </>
      ) : (
        <>
          <Heart size={13} fill="currentColor" />
          满意
        </>
      )}
    </span>
  )
}

export function ArchiveTools({
  layout,
  switchLayout,
  collecting,
  toggle,
}: {
  layout: ArchiveLayout
  switchLayout: (layout: ArchiveLayout) => void
  collecting: boolean
  toggle: () => void
}) {
  return (
    <div className="archive-tools">
      <div className="archive-layouts" role="group" aria-label="画廊布局">
        {layouts.map(([key, label, Icon]) => (
          <button key={key} aria-pressed={layout === key} onClick={() => switchLayout(key)}>
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
      <button className="archive-free" aria-pressed={collecting} onClick={toggle}>
        <SplitSquareHorizontal size={16} />
        自由对比
      </button>
    </div>
  )
}

export function ComparisonTray({
  pair,
  projects,
  remove,
  close,
  compare,
}: {
  pair: ArchiveItem[]
  projects: TaskActions['projects']
  remove: (id: string) => void
  close: () => void
  compare: () => void
}) {
  return (
    <div className="archive-tray" role="group" aria-label="自由对比选图">
      {['A', 'B'].map((letter, i) => {
        const shot = pair[i]
        if (!shot)
          return (
            <div key={letter} className="archive-slot vacant">
              <strong>{letter}</strong>
              <Plus size={16} />
              <span>选择图片</span>
            </div>
          )
        const project = projectFor(projects, shot.project)
        const title = projectTitle(project)
        const name = title === project.name ? shot.name : title + ' · ' + shot.name
        return (
          <button
            key={letter}
            className="archive-slot"
            aria-label={'移除对比图 ' + letter}
            aria-description={name + ' · ' + version(shot)}
            onClick={() => remove(shot.id)}
            title={name + ' · ' + version(shot)}
          >
            <strong>{letter}</strong>
            <Picture photo={shot} small />
            <span>{name}</span>
            <small>{version(shot)}</small>
            <X size={15} />
          </button>
        )
      })}
      <button className="primary" disabled={pair.length !== 2} onClick={compare}>
        开始对比
      </button>
      <button className="icon-btn" onClick={close} aria-label="退出自由对比">
        <X size={17} />
      </button>
    </div>
  )
}

function Film({ children, count }: { children: ReactNode; count: number }) {
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  useLayoutEffect(() => {
    const el = strip.current!
    const check = () => {
      const left = el.scrollLeft > 2
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
      setEdges((old) => (old.left === left && old.right === right ? old : { left, right }))
    }
    const observer = new ResizeObserver(check)
    observer.observe(el)
    el.addEventListener('scroll', check)
    check()
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', check)
    }
  }, [count])
  const step = (dir: number) => {
    const el = strip.current!
    const width = (el.children[0] as HTMLElement).offsetWidth + 12
    el.scrollBy({
      left: dir * Math.max(1, Math.floor(el.clientWidth / width)) * width,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }
  return (
    <div className="archive-film">
      <div className="archive-reel" ref={strip}>
        {children}
      </div>
      {edges.left && (
        <button className="arc-prev" aria-label="向前翻阅版本" onClick={() => step(-1)}>
          <ChevronLeft size={17} />
        </button>
      )}
      {edges.right && (
        <button className="arc-next" aria-label="向后翻阅版本" onClick={() => step(1)}>
          <ChevronRight size={17} />
        </button>
      )}
    </div>
  )
}

export function ArchiveViews({
  layout,
  groups,
  tasks,
  actions,
  current,
  focusCard,
  show,
  openSequence,
  pair,
  limit,
}: {
  layout: ArchiveLayout
  groups: Group[]
  tasks: Map<string, Task>
  actions: TaskActions
  current?: ArchiveItem
  focusCard: React.RefObject<HTMLButtonElement | null>
  show: (id: string) => void
  openSequence: (items: ArchiveItem[]) => void
  pair?: ArchiveItem[]
  limit: number
}) {
  const slot = (p: ArchiveItem) => {
    if (!pair) return null
    const i = pair.findIndex((item) => item.id === p.id)
    return (
      <span className={'archive-slot-tag' + (i === -1 ? '' : ' picked')}>
        {i === -1 ? <Plus size={16} /> : i ? 'B' : 'A'}
      </span>
    )
  }
  const pressed = (p: ArchiveItem, on: boolean) => (pair ? pair.some((item) => item.id === p.id) : on)
  const owner = (project: string) => <ProjectLabel project={projectFor(actions.projects, project)} />

  if (layout === 'turn') {
    const byTask = new Map<string, ArchiveItem[]>()
    for (const group of groups)
      for (const img of group.matches) {
        const list = byTask.get(img.task)
        if (list) list.push(img)
        else byTask.set(img.task, [img])
      }
    return (
      <div className="archive-turns">
        {[...byTask]
          .sort(([a], [b]) => tasks.get(b)!.started - tasks.get(a)!.started)
          .slice(0, limit)
          .map(([id, photos]) => {
            const task = tasks.get(id)!
            return (
              <article key={id} className="archive-turn">
                <div className="archive-turn-title">
                  <b>第 {task.number} 轮</b>
                  {owner(task.project)}
                  <time title={fullDate(task.started)}>
                    {shortDate(task.started)} {when(task.started)}
                  </time>
                </div>
                <div className={'archive-turn-body' + (photos.length === 1 ? ' single' : '')}>
                  <div className="archive-reel">
                    {photos.map((p) => (
                      <button
                        key={p.id}
                        className="archive-shot"
                        ref={p === current ? focusCard : undefined}
                        onClick={() => show(p.id)}
                        aria-pressed={pressed(p, current === p)}
                      >
                        <span className="archive-thumb">
                          <Picture photo={p} />
                          <span className="archive-count">{version(p)}</span>
                          <ReviewMark image={p} />
                          {slot(p)}
                        </span>
                        <span className="archive-shot-name">{p.name}</span>
                      </button>
                    ))}
                  </div>
                  <div className="archive-turn-text">
                    <button className="archive-turn-task" onClick={() => actions.open(task)}>
                      <span>{task.title}</span>
                      <ArrowUpRight size={15} />
                    </button>
                    {(task.brief?.focus || task.summary) && <p>{task.brief?.focus || task.summary}</p>}
                  </div>
                </div>
              </article>
            )
          })}
      </div>
    )
  }

  if (layout === 'story')
    return (
      <div className="archive-stories">
        {groups.map(({ key, matches, cover }) => {
          const shots = [...matches].sort((a, b) => a.snapshot.version - b.snapshot.version)
          return (
            <article key={key} className="archive-story">
              <header>
                <div>
                  <h2 title={cover.name}>{cover.name}</h2>
                  <div>
                    {owner(cover.project)}
                    <span>{shots.length} 版</span>
                  </div>
                </div>
                {shots.length > 1 && (
                  <button className="archive-start" onClick={() => openSequence(shots)}>
                    <Play size={14} fill="currentColor" />
                    播放演进
                  </button>
                )}
              </header>
              <Film count={shots.length}>
                {shots.map((p) => (
                  <button
                    key={p.id}
                    className="archive-shot"
                    ref={p === current ? focusCard : undefined}
                    onClick={() => show(p.id)}
                    aria-pressed={pressed(p, current === p)}
                  >
                    <span className="archive-thumb">
                      <Picture photo={p} small />
                      <ReviewMark image={p} />
                      {slot(p)}
                    </span>
                    <span className="archive-tick">
                      <b>{version(p)}</b>
                      <span>第 {tasks.get(p.task)!.number} 轮</span>
                    </span>
                    <time
                      title={
                        '任务图片 ' +
                        fullDate(p.time || p.snapshot.captured) +
                        ' · 归档于 ' +
                        fullDate(p.snapshot.captured)
                      }
                    >
                      {shortDate(p.time || p.snapshot.captured)} · {when(p.time || p.snapshot.captured)}
                    </time>
                  </button>
                ))}
              </Film>
            </article>
          )
        })}
      </div>
    )

  return (
    <div className={'archive-grid' + (layout === 'masonry' ? ' masonry' : '')}>
      {groups.map(({ key, versions, cover }) => {
        const selected = !!current && versions.includes(current)
        const ratio = cover.snapshot.width / cover.snapshot.height
        return (
          <article className="archive-card" key={key}>
            <button
              ref={selected ? focusCard : undefined}
              className="archive-select"
              aria-pressed={pressed(cover, selected)}
              title={cover.name}
              onClick={() => show(cover.id)}
            >
              <span
                className="archive-thumb"
                style={layout === 'masonry' ? { aspectRatio: Math.max(0.48, Math.min(3, ratio)) } : undefined}
              >
                <Picture photo={cover} />
                <span className="archive-count">
                  <Layers size={13} />
                  {versions.length} 版
                </span>
                <ReviewMark image={cover} />
                {slot(cover)}
              </span>
              <span className="archive-name">{cover.name}</span>
              <span className="archive-owner">
                {owner(cover.project)}
                <time title={'归档于 ' + fullDate(cover.snapshot.captured)}>
                  {shortDate(cover.snapshot.captured)}
                </time>
              </span>
            </button>
            <SaveButton actions={actions} task={tasks.get(cover.task)!} />
          </article>
        )
      })}
    </div>
  )
}
