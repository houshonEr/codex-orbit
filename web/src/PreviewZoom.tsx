import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { CheckCircle2, Minus, Plus, Scan } from 'lucide-react'
import { albumItems, albumStamp } from './albumBuild'
import { useFeed } from './feed'
import { fullDate, type Board, type Photo, type Task } from './model'
import { Spinner } from './ui'
import './PreviewZoom.css'

const origins = { auto: '自动归档', manual: '手动归档', baseline: '初始快照', watch: '目录监控' }

// A cover may be a live file or a different turn's output. A matching name,
// series or even digest alone is not sufficient to load a larger picture.
export function zoomTarget(board: Board, view: string, task?: Task, photo?: Photo) {
  if (!task || task.archived || !photo?.snapshot || photo.role !== 'result') return
  const item = albumItems(board, view).find(
    (p) => p.id === photo.id && p.task === task.id && p.project === task.project,
  )
  if (!item || item.name !== photo.name || !Number.isFinite(new Date(item.snapshot.captured).getTime()))
    return
  const stamp = albumStamp(item)
  if (stamp !== albumStamp({ ...photo, snapshot: photo.snapshot, task: task.id, project: task.project }))
    return
  return { item, key: JSON.stringify([view, task.thread, task.started, task.number, stamp, item.name]) }
}

type Props = {
  target: NonNullable<ReturnType<typeof zoomTarget>>
  project: string
  turn: number
  current: () => boolean
  unavailable: (expired: boolean) => void
}

// Request just the selected, scoped preview. In data saver mode imageUrl keeps
// the existing smaller resolution. No source path or original PNG is requested.
function usePicture({ target, current, unavailable }: Props) {
  const { imageUrl, view } = useFeed()
  const path = imageUrl(target.item.id, 'large')
  const [url, set] = useState('')
  const gate = useRef({ current, unavailable })
  useLayoutEffect(() => {
    gate.current = { current, unavailable }
  })
  useLayoutEffect(() => {
    if (!gate.current.current()) {
      gate.current.unavailable(true)
      return
    }
    const request = new AbortController()
    const reader = new FileReader()
    const timer = window.setTimeout(() => fail(true), 15000)
    function fail(expired = false) {
      if (request.signal.aborted) return
      request.abort()
      gate.current.unavailable(expired || !gate.current.current())
    }
    reader.onload = () => {
      if (request.signal.aborted) return
      if (!gate.current.current() || typeof reader.result !== 'string') return fail(true)
      set(reader.result)
    }
    reader.onerror = () => fail()
    reader.onloadend = () => clearTimeout(timer)
    void fetch(path, {
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'X-Orbit-View': view },
      signal: request.signal,
    })
      .then(async (response) => {
        if (request.signal.aborted) return
        if (response.status === 404) return fail()
        if (!response.ok) return fail(true)
        if (!/^image\/(jpeg|webp|png)\b/i.test(response.headers.get('content-type') || '')) return fail()
        const blob = await response.blob()
        if (!request.signal.aborted) reader.readAsDataURL(blob)
      })
      .catch(() => fail(true))
    return () => {
      clearTimeout(timer)
      request.abort()
      reader.abort()
    }
  }, [path, view])
  return url
}

const steps = [1, 1.5, 2, 3, 4]
type Drag = { id: number; x: number; y: number; left: number; top: number }
export function PreviewZoom(props: Props) {
  const {
    target: { item },
    project,
    turn,
    unavailable,
  } = props
  const shot = item.snapshot
  const { lite } = useFeed()
  const source = usePicture(props)
  const [ready, loaded] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [level, change] = useState(0)
  const [frame, measure] = useState({ width: 0, height: 0 })
  // Keep the four corners inside the curved frame, including when WebKit
  // clamps the preferred aspect ratio on a short or portrait viewport.
  const fit = Math.min((frame.width - 12) / shot.width, (frame.height - 12) / shot.height)
  const scale = steps[level]
  const width = Math.max(1, Math.floor(fit * scale * shot.width))
  const height = Math.max(1, Math.floor(fit * scale * shot.height))
  const center = useRef({ x: 0.5, y: 0.5 })
  function zoom(next: number) {
    if (!ready || next === level || next < 0 || next >= steps.length) return
    const el = stage.current!
    center.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    }
    change(next)
  }
  useLayoutEffect(() => {
    const el = stage.current!
    const body = el.closest('.popup-body')
    if (body) body.scrollTop = 0
    el.focus({ preventScroll: true })
    const update = () => measure({ width: el.clientWidth, height: el.clientHeight })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    update()
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = stage.current!
    el.scrollLeft = el.scrollWidth * center.current.x - el.clientWidth / 2
    el.scrollTop = el.scrollHeight * center.current.y - el.clientHeight / 2
  }, [level, frame])
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!level || !e.isPrimary || e.pointerType === 'touch' || e.button !== 0) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
  }
  return (
    <section className="pz-photo" aria-label="本轮归档成果">
      <div className="pz-title">
        <strong title={item.name}>{item.name}</strong>
        <span>
          <CheckCircle2 size={14} />
          已归档 · V{shot.version}
        </span>
      </div>
      <div
        className="pz-screen"
        ref={stage}
        role="region"
        aria-label="图片预览"
        aria-busy={!ready}
        data-pan={level > 0}
        tabIndex={0}
        style={{ aspectRatio: shot.width + ' / ' + shot.height }}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
          if (['+', '=', '-', '0'].includes(e.key)) {
            e.preventDefault()
            zoom(e.key === '0' ? 0 : e.key === '-' ? level - 1 : level + 1)
          }
        }}
        onDoubleClick={() => zoom(level ? 0 : 2)}
        onPointerDown={start}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerMove={(e) => {
          const prev = drag.current
          if (!prev || prev.id !== e.pointerId) return
          e.currentTarget.scrollLeft = prev.left + prev.x - e.clientX
          e.currentTarget.scrollTop = prev.top + prev.y - e.clientY
        }}
      >
        {!ready && <Spinner label="正在读取快照" />}
        {source && (
          <div
            style={{ width: Math.max(width, frame.width), height: Math.max(height, frame.height) }}
            className="pz-pan"
          >
            <img
              src={source}
              alt={item.name + ' · V' + shot.version + ' · 第 ' + turn + ' 轮'}
              draggable={false}
              style={{ width, height }}
              onLoad={() => loaded(true)}
              onError={() => unavailable(false)}
            />
          </div>
        )}
      </div>
      <div className="pz-tools" role="group" aria-label="缩放图片">
        <button disabled={!ready || !level} aria-label="缩小图片" onClick={() => zoom(level - 1)}>
          <Minus size={17} />
        </button>
        <output aria-label="相对整图的缩放比例">{scale * 100}%</output>
        <button
          disabled={!ready || level === steps.length - 1}
          aria-label="放大图片"
          onClick={() => zoom(level + 1)}
        >
          <Plus size={17} />
        </button>
        <button disabled={!level} onClick={() => zoom(0)}>
          <Scan size={16} />
          适应窗口
        </button>
      </div>
      <div className="pz-info">
        <p>
          <b title={project}>{project}</b>
          <span>
            第 {turn} 轮 · {origins[shot.origin]}
          </span>
        </p>
        <p>
          <span>
            {shot.width} × {shot.height}
          </span>
          <time>{fullDate(shot.captured)}</time>
        </p>
      </div>
      <small className="pz-hint">
        {lite ? '省流预览' : '只读预览'} · {level ? '拖动或滚动查看细节' : '放大后可拖动查看细节'}
      </small>
    </section>
  )
}
