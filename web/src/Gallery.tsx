import { useFeed } from './feed'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  GalleryHorizontalEnd,
  ImageOff,
  Images,
  Maximize2,
  Minus,
  Plus,
  SplitSquareHorizontal,
} from 'lucide-react'
import { type Photo, fullDate, roles } from './model'
import { Close, Modal } from './ui'

export function ImageStrip({
  images,
  open,
}: {
  images: Photo[]
  open: (index: number, compare?: boolean) => void
}) {
  const { imageUrl } = useFeed()
  if (!images.length) return null
  return (
    <section className="image-strip">
      <div className="detail-heading">
        <h3>
          <Images size={16} />
          任务图片 <span>{images.length}</span>
        </h3>
        {images.length > 1 && (
          <button className="text-link" onClick={() => open(0, true)}>
            <SplitSquareHorizontal size={15} />
            双图对照
          </button>
        )}
      </div>
      <div className={'image-tiles' + (images.length === 1 ? ' single' : '')}>
        {images.slice(0, 4).map((img, i) => (
          <button key={img.id} onClick={() => open(i)} aria-label={'打开图片 ' + img.name} title={img.name}>
            <img src={imageUrl(img.id, 'tile')} alt={img.name} loading="lazy" decoding="async" />
            <span>{roles[img.role]}</span>
            {i === 3 && images.length > 4 && <i>+{images.length - 4}</i>}
          </button>
        ))}
      </div>
      {images.length > 4 && (
        <button className="text-link all-images" onClick={() => open(0)}>
          <GalleryHorizontalEnd size={14} />
          查看全部 {images.length} 张
        </button>
      )}
    </section>
  )
}
function Frame({ photo }: { photo: Photo }) {
  const { imageUrl } = useFeed()
  const [bad, fail] = useState('')
  if (bad === photo.id)
    return (
      <div className="image-missing">
        <ImageOff />
        图片已移动或不可读取
      </div>
    )
  return (
    <img
      key={photo.id}
      draggable={false}
      src={imageUrl(photo.id, 'large')}
      alt={photo.name}
      onError={() => fail(photo.id)}
    />
  )
}

export default function Gallery({
  images,
  start,
  paired,
  close,
}: {
  images: Photo[]
  start: number
  paired: boolean
  close: () => void
}) {
  const { imageUrl } = useFeed()
  const [index, go] = useState(start)
  const [other, setOther] = useState((start + 1) % images.length)
  const [second, editSecond] = useState(true)
  const [compare, setCompare] = useState(paired)
  const [split, changeSplit] = useState(50)
  const [zoom, magnify] = useState(1)
  const [pan, move] = useState({ x: 0, y: 0 })
  const strip = useRef<HTMLDivElement>(null)
  const pointer = useRef<{
    x: number
    y: number
    baseX: number
    baseY: number
    pinch?: number
    zoom: number
  } | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const active = compare && second ? other : index
  const photo = images[active]
  const reset = () => {
    magnify(1)
    move({ x: 0, y: 0 })
  }
  const scale = (n: number) => {
    magnify(Math.max(1, Math.min(5, n)))
    if (n <= 1) move({ x: 0, y: 0 })
  }
  const choose = (n: number) => {
    const next = (n + images.length) % images.length
    if (compare) {
      if (next === index || next === other) {
        editSecond(next === other)
        return
      }
      if (second) setOther(next)
      else go(next)
    } else go(next)
    reset()
  }
  const step = (d: number) => {
    let next = (active + d + images.length) % images.length
    if (compare && (next === index || next === other)) next = (next + d + images.length) % images.length
    choose(next)
  }
  useLayoutEffect(() => {
    const cb = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.preventDefault()
      if (e.key === 'ArrowRight') step(1)
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === '+' && !compare) scale(zoom + 0.5)
      if (e.key === '-' && !compare) scale(zoom - 0.5)
    }
    window.addEventListener('keydown', cb)
    return () => window.removeEventListener('keydown', cb)
  })
  useEffect(() => {
    const el = strip.current?.children[active] as HTMLElement
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [active])
  function distance() {
    const [a, b] = [...pointers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pointer.current = { x: e.clientX, y: e.clientY, baseX: pan.x, baseY: pan.y, pinch: distance(), zoom }
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = pointer.current
    if (!p) return
    if (p.pinch) scale((p.zoom * distance()) / p.pinch)
    else if (zoom > 1) {
      const xMax = (e.currentTarget.clientWidth * (zoom - 1)) / 2
      const yMax = (e.currentTarget.clientHeight * (zoom - 1)) / 2
      move({
        x: Math.max(-xMax, Math.min(xMax, p.baseX + e.clientX - p.x)),
        y: Math.max(-yMax, Math.min(yMax, p.baseY + e.clientY - p.y)),
      })
    }
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const p = pointer.current
    pointers.current.delete(e.pointerId)
    if (p && !p.pinch && zoom === 1 && Math.abs(e.clientX - p.x) > 55 && Math.abs(e.clientY - p.y) < 70)
      step(e.clientX < p.x ? 1 : -1)
    pointer.current = null
  }
  const toggle = () => {
    reset()
    if (!compare && other === index) setOther((index + 1) % images.length)
    setCompare(!compare)
  }
  return (
    <Modal className="gallery" label="查看任务图片" close={close}>
      <div className="gallery-inside">
        <header>
          <span className="gallery-title">
            <b>{compare ? '双图对照' : roles[photo.role]}</b>
            {!compare && (
              <span>
                {index + 1} / {images.length}
              </span>
            )}
          </span>
          {images.length > 1 && (
            <button className="compare-btn" aria-pressed={compare} onClick={toggle}>
              <SplitSquareHorizontal size={16} />
              {compare ? '退出对照' : '双图对照'}
            </button>
          )}
          <Close action={close} label="关闭图片" />
        </header>
        {compare ? (
          <div className="compare-pickers">
            <button aria-pressed={!second} onClick={() => editSecond(false)}>
              <strong>A</strong>
              <span>{images[index].name}</span>
            </button>
            <button
              onClick={() => {
                setOther(index)
                go(other)
              }}
              aria-label="交换左右图片"
            >
              <ArrowLeftRight size={16} />
            </button>
            <button aria-pressed={second} onClick={() => editSecond(true)}>
              <strong>B</strong>
              <span>{images[other].name}</span>
            </button>
          </div>
        ) : (
          <div className="image-meta">
            <strong>{photo.name}</strong>
            <time>{fullDate(photo.time)}</time>
          </div>
        )}
        <div className="image-stage">
          {compare ? (
            <div className="split">
              <div className="layer">
                <Frame photo={images[other]} />
              </div>
              <div className="layer" style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}>
                <Frame photo={images[index]} />
              </div>
              <div className="split-handle" style={{ left: split + '%' }}>
                <ArrowLeftRight size={22} />
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={split}
                onChange={(e) => changeSplit(+e.target.value)}
                aria-label="调节图片分隔位置"
              />
            </div>
          ) : (
            <>
              <div
                className="pan-space"
                onPointerDown={down}
                onPointerMove={drag}
                onPointerUp={up}
                onPointerCancel={(e) => {
                  pointers.current.delete(e.pointerId)
                  pointer.current = null
                }}
                style={{ cursor: zoom > 1 ? 'grab' : 'zoom-in' }}
                onDoubleClick={() => (zoom === 1 ? scale(2) : reset())}
                onWheel={(e) => scale(zoom + (e.deltaY < 0 ? 0.25 : -0.25))}
              >
                <div style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})` }}>
                  <Frame photo={photo} />
                </div>
              </div>
              {images.length > 1 && (
                <>
                  <button className="prev" aria-label="上一张" onClick={() => step(-1)}>
                    <ChevronLeft />
                  </button>
                  <button className="next" aria-label="下一张" onClick={() => step(1)}>
                    <ChevronRight />
                  </button>
                </>
              )}
            </>
          )}
        </div>
        <div className="gallery-settings">
          {compare ? (
            <span>选择上方 A 或 B，再点下方缩略图换图</span>
          ) : (
            <>
              <button
                className="icon-btn"
                aria-label="缩小"
                disabled={zoom === 1}
                onClick={() => scale(zoom - 0.5)}
              >
                <Minus size={16} />
              </button>
              <button className="zoom-label" onClick={reset}>
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="icon-btn"
                aria-label="放大"
                disabled={zoom >= 5}
                onClick={() => scale(zoom + 0.5)}
              >
                <Plus size={16} />
              </button>
              <button className="icon-btn" aria-label="适应窗口" onClick={reset}>
                <Maximize2 size={16} />
              </button>
            </>
          )}
        </div>
        {images.length > 1 && (
          <div className="filmstrip" ref={strip}>
            {images.map((img, i) => (
              <button key={img.id} onClick={() => choose(i)} title={img.name} aria-pressed={active === i}>
                <img src={imageUrl(img.id, 'tile')} alt={img.name} loading="lazy" decoding="async" />
                {compare && (i === index || i === other) && <b>{i === index ? 'A' : 'B'}</b>}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
