import { projectTitle } from './ProjectTitle'
import { useFeed } from './feed'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  Aperture,
  Atom,
  Bookmark,
  Check,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  Clapperboard,
  CodeXml,
  FileChartColumn,
  FileText,
  Folder,
  FolderClosed,
  Globe2,
  Images,
  Layers,
  LayoutGrid,
  List,
  ListTree,
  Microscope,
  Orbit,
  PenTool,
  Radar,
  RotateCw,
  Shapes,
  Telescope,
  TriangleAlert,
  Unplug,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  type State,
  type Task,
  type Project,
  type Layout,
  type TaskActions,
  type Kind,
  states,
  kinds,
  roles,
} from './model'

export function Modal({
  backOnEscape,
  className = '',
  close,
  label,
  children,
}: {
  backOnEscape?: boolean
  className?: string
  close: () => void
  label: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const pointer = useRef(false)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={className}
      onMouseDown={(e) => {
        pointer.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pointer.current && e.currentTarget === e.target) close()
      }}
      onKeyDown={
        backOnEscape
          ? (e) => {
              // Repeated Escape can trigger a non-cancelable native close.
              // Let inner pickers, input methods and native option lists go first.
              if (
                e.key !== 'Escape' ||
                e.defaultPrevented ||
                e.nativeEvent.isComposing ||
                e.target instanceof HTMLSelectElement
              )
                return
              e.preventDefault()
              e.stopPropagation()
              if (!e.repeat) close()
            }
          : undefined
      }
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      {children}
    </dialog>
  )
}

export function Spinner({ label = '正在读取本机任务' }: { label?: string }) {
  return (
    <div className="spinner" role="status">
      <RotateCw size={17} className="spin" />
      {label}
    </div>
  )
}
export function Empty({
  title,
  text,
  children,
  icon: Icon = Telescope,
}: {
  title: string
  text?: string
  children?: ReactNode
  icon?: LucideIcon
}) {
  return (
    <div className="empty">
      <div className="empty-symbol">
        <Icon size={31} strokeWidth={1.4} />
      </div>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  )
}
export function Close({ action, label = '关闭' }: { action: () => void; label?: string }) {
  return (
    <button type="button" className="icon-btn close" onClick={action} aria-label={label} title={label}>
      <X size={19} />
    </button>
  )
}
export function Brand() {
  return (
    <span className="brand">
      <img src="/star.svg" width="40" height="40" alt="" />
      <span>
        星轨<small>CODEX ORBIT</small>
      </span>
    </span>
  )
}
export function SaveButton({ task, actions }: { task: Task; actions: TaskActions }) {
  const saved = actions.saved.has(task.id)
  return (
    <button
      type="button"
      onClick={() => actions.save(task.id)}
      className={'icon-btn save' + (saved ? ' marked' : '')}
      aria-label={saved ? '取消收藏' : '收藏任务'}
      aria-pressed={saved}
      title={saved ? '取消收藏' : '收藏任务'}
    >
      <Bookmark size={17} strokeWidth={1.7} fill={saved ? 'currentColor' : 'none'} />
    </button>
  )
}

const fallbacks = [FolderClosed, Layers, Aperture, Shapes, CodeXml, FileText, Folder]
const projectIcons: [RegExp, LucideIcon, string][] = [
  [/codex|任务管理|开发|代码/i, CodeXml, '#297467'],
  [/绘图|设计|画图|制图|排版/i, PenTool, '#b46540'],
  [/显微|采集|实验|生物/i, Microscope, '#4e7990'],
  [/网页|网站|web|站点/i, Globe2, '#84639b'],
  [/video|视频|剪辑/i, Clapperboard, '#a27432'],
  [/attraction|轨迹|运动/i, Orbit, '#517679'],
  [/模型|球棍|物理|分子/i, Atom, '#8b6047'],
  [/binary|二进制/i, Layers, '#5c7499'],
  [/图表|报表|数据/i, FileChartColumn, '#4d7568'],
]
export function ProjectMark({ project, size = 17 }: { project: Project; size?: number }) {
  const entry = projectIcons.find((e) => e[0].test(project.name))
  const fallback = project.id.charCodeAt(0) % fallbacks.length
  const Icon = project.id === 'unassigned' ? Folder : (entry?.[1] ?? fallbacks[fallback])
  return (
    <Icon
      size={size}
      strokeWidth={1.8}
      color={project.profile?.color || entry?.[2] || '#7c7969'}
      aria-hidden
    />
  )
}
export function ProjectLabel({ project }: { project: Project }) {
  return (
    <span className="project-label">
      <ProjectMark size={15} project={project} />
      <span>{projectTitle(project)}</span>
    </span>
  )
}

const stateIcon = {
  running: Activity,
  done: CircleCheck,
  interrupted: CirclePause,
  failed: TriangleAlert,
  unknown: CircleHelp,
}
export function StateBadge({ state, mini = false }: { state: State; mini?: boolean }) {
  const Icon = stateIcon[state]
  return (
    <span className={`status ${state} ${mini ? 'mini' : ''}`}>
      {state === 'running' ? <i className="live-dot" /> : <Icon size={mini ? 13 : 15} />}
      {states[state]}
    </span>
  )
}

export function LayoutButtons({
  layout,
  change,
  timeline,
}: {
  layout: Layout
  change: (m: Layout) => void
  timeline?: { active: boolean; show: () => void }
}) {
  return (
    <div className="toggle" role="group" aria-label="显示方式">
      {timeline && (
        <button className="timeline-choice" aria-pressed={timeline.active} onClick={timeline.show}>
          <ListTree size={16} /> 时间轴
        </button>
      )}
      <button
        aria-label="卡片视图"
        title="卡片视图"
        aria-pressed={!timeline?.active && layout === 'grid'}
        onClick={() => change('grid')}
      >
        <LayoutGrid size={16} />
      </button>
      <button
        aria-label="列表视图"
        title="列表视图"
        aria-pressed={!timeline?.active && layout === 'list'}
        onClick={() => change('list')}
      >
        <List size={18} />
      </button>
    </div>
  )
}

export function Artwork({ kind, compact }: { kind: Kind; compact: boolean }) {
  return (
    <img
      className="artwork"
      loading="lazy"
      decoding="async"
      fetchPriority={compact ? 'low' : 'auto'}
      src={'/' + kind + '.webp' + (compact ? '?tile=1' : '?compact=1')}
      alt={kinds[kind] + '类任务示意图'}
    />
  )
}
export function Cover({
  task,
  compact = false,
  onImage,
}: {
  task: Task
  compact?: boolean
  onImage?: () => void
}) {
  const { imageUrl } = useFeed()
  const [failed, setFailed] = useState('')
  const photo = task.cover?.id === failed ? null : task.cover
  return (
    <div className={`cover ${photo ? 'photo' : task.category} ${compact ? 'compact' : ''}`}>
      {photo ? (
        <img
          loading="lazy"
          className="photo-img"
          decoding="async"
          fetchPriority={compact ? 'low' : 'auto'}
          src={imageUrl(photo.id, compact ? 'tile' : 'cover')}
          alt={roles[photo.role] + ' · ' + photo.name}
          onError={() => setFailed(photo.id)}
        />
      ) : (
        <Artwork kind={task.category} compact={compact} />
      )}
      {photo && !compact && onImage && (
        <button
          className="media-tag"
          onClick={onImage}
          aria-label={`查看 ${task.imageCount} 张图片`}
          title={roles[photo.role] + ' · ' + photo.name}
        >
          <Images size={13} />
          {photo.snapshot
            ? (photo.snapshot.origin === 'baseline' ? '初始快照' : '已归档') + ' · V' + photo.snapshot.version
            : roles[photo.role] + ' · ' + task.imageCount}
        </button>
      )}
      {!photo && !compact && <span className="art-caption">示意图</span>}
    </div>
  )
}

export function StateGlyph({ state }: { state: State }) {
  const Icon =
    state === 'running'
      ? Radar
      : state === 'done'
        ? Check
        : state === 'unknown'
          ? Unplug
          : (stateIcon[state] ?? CircleDashed)
  return <Icon size={15} strokeWidth={2} />
}
