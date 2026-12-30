import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  Check,
  CircleAlert,
  FileSearch,
  Files,
  Image as Picture,
  Layers,
  Clock3,
} from 'lucide-react'
import { useFeed } from './feed'
import { fullDate, roles, type ArchiveItem, type Board, type Photo, type Project, type Task } from './model'
import { projectTitle } from './ProjectTitle'
import { Modal, ProjectMark, StateBadge } from './ui'
import './CompareOrigin.css'

export type Origin = { photo: ArchiveItem; project: Project; task: Task }

// Archive owns the set of visible images. Bind the viewer to *those* records,
// not to a filename or a digest which can be shared by several projects.
function resolve(board: Board, images: Photo[]) {
  if (!board.archive || board.warning) return null
  const unique = <T extends { id: string }>(values: T[]) => {
    const map = new Map<string, T | undefined>()
    for (const value of values) map.set(value.id, map.has(value.id) ? undefined : value)
    return map
  }
  const tasks = unique(board.tasks)
  const projects = unique(board.projects)
  const photos = unique(board.archive.items)
  const found: Origin[] = []
  for (const image of images) {
    const photo = photos.get(image.id)
    if (!photo || photo !== image || !photo.snapshot) return null
    const task = tasks.get(photo.task)
    const project = projects.get(photo.project)
    if (!task || !project || task.project !== project.id || task.archived) return null
    found.push({ photo, project, task })
  }
  return found
}

function identity({ photo, project, task }: Origin) {
  const s = photo.snapshot
  return [
    project.id,
    task.id,
    task.thread,
    task.number,
    task.started,
    photo.id,
    photo.name,
    photo.role,
    s.series,
    s.captured,
    s.version,
    s.digest,
    s.origin,
    s.width,
    s.height,
  ]
}
// Keep the original identity only while this viewer is mounted. Re-resolve
// status, summaries and counts from the current board on every refresh.
export function useOrigins(board: Board | undefined, images: Photo[]) {
  const { view, computer } = useFeed()
  const rows = useMemo(
    () => (board && images.length > 1 ? resolve(board, images) : undefined),
    [board, images],
  )
  const key = useMemo(
    () => rows && JSON.stringify([view, computer, board?.view, rows.map(identity)]),
    [rows, board?.view, view, computer],
  )
  const [initial] = useState(key)
  const [expired, expire] = useState(false)
  const stale = key === null || key !== initial
  useEffect(() => {
    if (stale) expire(true)
  }, [stale])
  return stale || expired ? null : rows
}

export function OriginUnavailable({ close }: { close: () => void }) {
  return (
    <Modal label="来源已变化" className="go-stale" close={close}>
      <div role="alert">
        <CircleAlert size={22} />
        <strong>图片或关联任务已变化</strong>
        <p>请返回画廊重新选择要查看的版本。</p>
      </div>
      <button className="primary" onClick={close}>
        关闭图片
      </button>
    </Modal>
  )
}

// Paint the already loaded filmstrip tile. Do not issue another image request,
// even if the browser has evicted the preview or the network is unavailable.
function Tile({ image }: { image?: HTMLImageElement | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!image || !canvas) return
    const draw = () => {
      if (!image.naturalWidth || !image.naturalHeight) return
      const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight)
      const w = image.naturalWidth * scale,
        h = image.naturalHeight * scale
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
      canvas.hidden = false
    }
    if (image.complete) draw()
    else image.addEventListener('load', draw)
    return () => image.removeEventListener('load', draw)
  }, [image])
  return (
    <span aria-hidden="true" className="go-tile">
      <Picture size={20} />
      <canvas width={240} height={132} ref={ref} hidden />
    </span>
  )
}

const origins = { auto: '自动归档', manual: '手动归档', watch: '目录监控', baseline: '初始快照' }
const stamp = (n: number) => (Number.isFinite(n) && n > 0 ? fullDate(n) : '暂无时间记录')
const count = (n: number) => Number.isSafeInteger(n) && n >= 0
function RecordView({ row }: { row: Origin }) {
  const { photo, task, project } = row
  const s = photo.snapshot
  const final = task.hasResult && task.summary?.trim()
  const text = final || task.step?.trim() || task.brief?.focus?.trim() || task.summary?.trim()
  const lines = count(task.added) && count(task.removed)
  return (
    <div className="go-scroll" tabIndex={0} aria-label="来源记录">
      <div className="go-project">
        <ProjectMark project={project} />
        <span>{projectTitle(project)}</span>
        <StateBadge state={task.state} mini />
      </div>
      <h3>
        <span>第 {task.number} 轮</span>
        {task.title}
      </h3>
      <p className="go-time">
        <Clock3 size={14} />
        任务更新于 {stamp(task.updated)}
      </p>
      <section className="go-version">
        <h4>
          <Layers size={16} />
          <span>{photo.name}</span>
        </h4>
        <p>
          <b>V{s.version}</b> · {roles[photo.role]} · {origins[s.origin]} · {s.width} × {s.height}
        </p>
        <p>采集于 {stamp(s.captured)}</p>
        {s.origin === 'baseline' && <small>首次采集时的现存版本，可能与任务结束时不同。</small>}
        {s.origin === 'watch' && <small>按采集时的项目活动关联，请结合原图核实来源。</small>}
      </section>
      <h4>{final ? '本轮摘要' : '最近进展'}</h4>
      <p className="go-summary">{text || '本轮暂无可显示的进展。'}</p>
      {(count(task.files) || lines) && (
        <div className="go-counts">
          <span>
            <Files size={15} />
            本轮改动
          </span>
          {count(task.files) && <b>{task.files} 个文件</b>}
          {lines && (
            <span className="go-lines">
              <span>新增 {task.added} 行</span>
              <span>删除 {task.removed} 行</span>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

type Props = {
  sides: [Origin, Origin]
  initial: number
  thumbs: (HTMLImageElement | null | undefined)[]
  close: () => void
}
export function CompareOrigin({ sides, initial, thumbs, close }: Props) {
  const [selected, choose] = useState(initial)
  const buttons = useRef<HTMLDivElement>(null)
  const [a, b] = sides
  const left = a.photo.snapshot
  const right = b.photo.snapshot
  const same =
    !!left.digest &&
    left.digest === right.digest &&
    left.width === right.width &&
    left.height === right.height
  const relation =
    a.project.id !== b.project.id
      ? '不同项目'
      : a.task.id === b.task.id
        ? '同一轮任务'
        : a.task.thread === b.task.thread
          ? '同一对话 · 不同轮次'
          : '同一项目 · 不同对话'
  const move = (event: KeyboardEvent) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.nativeEvent.isComposing ||
      !['ArrowLeft', 'ArrowRight'].includes(event.key)
    )
      return
    event.preventDefault()
    event.stopPropagation()
    const next = event.key === 'ArrowLeft' ? 0 : 1
    choose(next)
    buttons.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
  }
  return (
    <Modal className="go-panel" label="核对来源" close={close}>
      <div className="go-layout" onKeyDown={move}>
        <div className="go-top">
          <h2>
            <FileSearch size={19} />
            核对来源
          </h2>
          <button className="go-return" onClick={close}>
            <ArrowLeft size={16} />
            返回对照
          </button>
        </div>
        <div className="go-switch" role="group" aria-label="选择核对图片" ref={buttons}>
          {sides.map(({ photo, project }, i) => {
            const letter = i ? 'B' : 'A'
            const title = projectTitle(project)
            const description = title + ' · ' + photo.name
            return (
              <button
                key={letter}
                aria-label={'核对 ' + letter + ' 图来源'}
                aria-description={description}
                aria-pressed={selected === i}
                title={description}
                onClick={() => choose(i)}
              >
                <Tile image={thumbs[i]} />
                <span className="go-label">
                  <b>{letter}</b>V{photo.snapshot.version}
                  {selected === i && <Check size={15} />}
                </span>
                <span className={title === project.name ? 'go-name' : 'go-name go-namesake'}>{title}</span>
              </button>
            )
          })}
        </div>
        <div className="go-relation">
          <span>{relation}</span>
          {a.photo.name === b.photo.name && <span>文件同名</span>}
          {same && <b>内容相同</b>}
        </div>
        <RecordView key={selected} row={sides[selected]} />
      </div>
    </Modal>
  )
}
