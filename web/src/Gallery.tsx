import { useFeed } from './feed'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  GalleryHorizontalEnd,
  History,
  ImageOff,
  Images,
  Layers2,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  SplitSquareHorizontal,
} from 'lucide-react'
import { type Photo, fullDate, pad, roles, when } from './model'
import { Close, Modal } from './ui'
import './gallery.css'

type Mode = 'split' | 'panes' | 'diff'
const modes = [
  ['split', '滑动对照', SplitSquareHorizontal],
  ['panes', '左右并排', Columns2],
  ['diff', '差异高亮', Layers2],
] as const

function source(photo: Photo) {
  const snap = photo.snapshot
  if (!snap) return '现存文件 · 未归档'
  return (
    (snap.origin === 'baseline'
      ? '已归档 · 采集时的现存版本'
      : snap.origin === 'watch'
        ? '目录监控'
        : '已归档') +
    ' · V' +
    snap.version
  )
}

function caption(photo: Photo) {
  const snap = photo.snapshot
  if (!snap) return photo.name + ' · 现存文件，未归档'
  return [
    photo.name,
    source(photo),
    '采集于 ' + fullDate(snap.captured),
    snap.width + ' × ' + snap.height,
  ].join(' · ')
}

function Picker({
  photo,
  letter,
  selected,
  choose,
}: {
  photo: Photo
  letter: string
  selected: boolean
  choose: () => void
}) {
  const snap = photo.snapshot
  const t = snap && new Date(snap.captured)
  return (
    <button aria-pressed={selected} onClick={choose} title={caption(photo)}>
      <strong>{letter}</strong>
      <span>
        <b>
          {snap && 'V' + snap.version + ' · '}
          {photo.name}
        </b>
        <small>
          {snap && t ? (
            <>
              {snap.origin === 'baseline' ? '现存版' : snap.origin === 'watch' ? '目录监控' : '已归档'} ·{' '}
              {pad(t.getMonth() + 1)}/{pad(t.getDate())} {when(snap.captured)}
              <i>:{pad(t.getSeconds())}</i>
            </>
          ) : (
            '现存文件 · 未归档'
          )}
        </small>
      </span>
    </button>
  )
}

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
          <button
            key={img.id}
            onClick={() => open(i)}
            aria-label={'打开图片 ' + img.name}
            title={caption(img)}
          >
            <img
              src={imageUrl(img.id, images.length === 1 ? 'cover' : 'tile')}
              alt={img.name}
              loading="lazy"
              decoding="async"
            />
            <span>{img.snapshot ? source(img) : roles[img.role]}</span>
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

// Compare original archived pixels when feasible. Bound both decoded image size and the
// readback buffers on mobile. Large images and unarchived files use the displayed previews.
function Difference({ left, right }: { left: Photo; right: Photo }) {
  const { url, imageUrl, lite } = useFeed()
  const host = useRef<HTMLDivElement>(null)
  const [status, update] = useState('正在本机计算差异…')
  const a = left.snapshot
  const b = right.snapshot
  const mismatch = a && b && (a.width !== b.width || a.height !== b.height)
  const exact = !lite && a && b && a.width * a.height <= 4_500_000 && Math.max(a.width, a.height) <= 4096
  const original = (id: string) => (exact ? url('archive/file/' + id) : imageUrl(id, 'large'))
  const before = original(left.id)
  const after = original(right.id)
  useEffect(() => {
    const box = host.current!
    if (mismatch) {
      update('两张图片尺寸不同，请使用左右并排')
      return
    }
    let disposed = false
    let frame = 0
    const first = new Image()
    const second = new Image()
    const output = document.createElement('canvas')
    const scratch = document.createElement('canvas')
    const unavailable = () => {
      if (!disposed) update('无法读取图片，请重新选择或使用左右并排')
    }
    first.src = before
    second.src = after
    Promise.all([first.decode(), second.decode()])
      .then(() => {
        if (disposed) return
        const width = first.naturalWidth
        const height = first.naturalHeight
        if (width !== second.naturalWidth || height !== second.naturalHeight) {
          update('两张图片尺寸不同，请使用左右并排')
          return
        }
        output.width = scratch.width = width
        output.height = height
        const rows = Math.max(1, Math.floor(180000 / width))
        scratch.height = Math.min(height, rows)
        const target = output.getContext('2d')
        const ctx = scratch.getContext('2d', { willReadFrequently: true })
        if (!target || !ctx) return unavailable()
        let changed = 0
        let y = 0
        const render = () => {
          if (disposed) return
          try {
            const h = Math.min(rows, height - y)
            const read = (img: HTMLImageElement) => {
              ctx.clearRect(0, 0, width, h)
              ctx.drawImage(img, 0, y, width, h, 0, 0, width, h)
              return ctx.getImageData(0, 0, width, h)
            }
            const prev = read(first).data
            const pixels = read(second)
            const data = pixels.data
            // Ignore small compression artifacts when working with JPEG previews.
            const threshold = exact ? 0 : 16
            for (let k = 0; k < data.length; k += 4) {
              const diff =
                Math.max(
                  Math.abs(prev[k] - data[k]),
                  Math.abs(prev[k + 1] - data[k + 1]),
                  Math.abs(prev[k + 2] - data[k + 2]),
                  Math.abs(prev[k + 3] - data[k + 3]),
                ) > threshold
              if (diff) changed++
              const value = (data[k] + data[k + 1] * 2 + data[k + 2]) / 8
              data[k] = diff ? 255 : value + 12
              data[k + 1] = diff ? 70 + value : value + 24
              data[k + 2] = diff ? 35 : value + 21
              data[k + 3] = 255
            }
            target.putImageData(pixels, 0, y)
            y += h
            if (y < height) {
              frame = requestAnimationFrame(render)
              return
            }
            const ratio = (changed * 100) / (width * height)
            const percent = ratio && ratio < 0.01 ? '< 0.01' : Number(ratio.toFixed(2))
            output.setAttribute('aria-label', '两图差异，橙色标出变化区域')
            box.appendChild(output)
            first.removeAttribute('src')
            second.removeAttribute('src')
            scratch.width = 0
            update(`${exact ? '原尺寸' : '预览估算'} · 橙色区域变化 ${percent}%`)
          } catch {
            unavailable()
          }
        }
        render()
      })
      .catch(unavailable)
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      first.removeAttribute('src')
      second.removeAttribute('src')
      output.remove()
      output.width = scratch.width = 0
    }
  }, [before, after, mismatch, exact])
  return (
    <div className="gallery-diff">
      <div ref={host} />
      <span className="diff-status" role="status">
        {status}
      </span>
    </div>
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
  historyMode = false,
  peer,
}: {
  images: Photo[]
  start: number
  paired: boolean
  close: () => void
  historyMode?: boolean
  peer?: number
}) {
  const { imageUrl, url } = useFeed()
  const total = images.length
  const initial = images[start] ? start : 0
  const partner =
    peer !== undefined && peer !== initial && images[peer]
      ? peer
      : historyMode && initial
        ? initial - 1
        : (initial + 1) % total
  const flip = historyMode && paired && partner < initial
  const [index, go] = useState(flip ? partner : initial)
  const [other, setOther] = useState(flip ? initial : partner)
  const [second, editSecond] = useState(true)
  const [compare, setCompare] = useState(paired && total > 1)
  const [mode, changeMode] = useState<Mode>('split')
  const [split, changeSplit] = useState(50)
  const [playing, play] = useState(false)
  const [zoom, magnify] = useState(1)
  const [pan, move] = useState({ x: 0, y: 0 })
  const strip = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const pointer = useRef<{
    x: number
    y: number
    baseX: number
    baseY: number
    pinch: number
    zoom: number
  } | null>(null)
  const lastTap = useRef({ x: 0, y: 0, time: -1000 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const active = compare && second ? other : index
  const photo = images[active]
  const snap = photo.snapshot
  const previous = historyMode && !compare && index > 0
  const reset = () => {
    play(false)
    magnify(1)
    move({ x: 0, y: 0 })
    pointers.current.clear()
    pointer.current = null
  }
  const clampPan = (n: number, x: number, y: number) => {
    const frame = stage.current
    const image = frame?.querySelector('img')
    if (!frame || !image?.naturalWidth) return { x: 0, y: 0 }
    const fit = Math.min(frame.clientWidth / image.naturalWidth, frame.clientHeight / image.naturalHeight)
    const maxX = Math.max(0, (image.naturalWidth * fit * n - frame.clientWidth) / 2)
    const maxY = Math.max(0, (image.naturalHeight * fit * n - frame.clientHeight) / 2)
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) }
  }
  const scale = (value: number, x?: number, y?: number) => {
    play(false)
    const n = Math.max(1, Math.min(5, value))
    const rect = stage.current?.getBoundingClientRect()
    const dx = x !== undefined && rect ? x - rect.left - rect.width / 2 : 0
    const dy = y !== undefined && rect ? y - rect.top - rect.height / 2 : 0
    move(clampPan(n, dx + ((pan.x - dx) * n) / zoom, dy + ((pan.y - dy) * n) / zoom))
    magnify(n)
  }
  const choose = (n: number) => {
    const next = (n + total) % total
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
    let next = (active + d + total) % total
    if (compare && (next === index || next === other)) next = (next + d + total) % total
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
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      if (!document.hidden) go((i) => (i + 1) % total)
    }, 2200)
    return () => window.clearInterval(timer)
  }, [playing, total])

  function distance() {
    const [a, b] = [...pointers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    play(false)
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pointer.current = { x: e.clientX, y: e.clientY, baseX: pan.x, baseY: pan.y, pinch: distance(), zoom }
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = pointer.current
    if (!p) return
    if (p.pinch) {
      const [a, b] = [...pointers.current.values()]
      if (b) scale((p.zoom * distance()) / p.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2)
    } else if (zoom > 1) {
      move(clampPan(zoom, p.baseX + e.clientX - p.x, p.baseY + e.clientY - p.y))
    }
  }
  function doubleTap(x: number, y: number) {
    if (zoom !== 1) return reset()
    scale(2, x, y)
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const p = pointer.current
    pointers.current.delete(e.pointerId)
    pointer.current = null
    if (!p || p.pinch) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (zoom === 1 && Math.abs(dx) > 55 && Math.abs(dy) < 70) step(dx < 0 ? 1 : -1)
    if (e.pointerType !== 'touch' || Math.hypot(dx, dy) > 12) return
    const tap = lastTap.current
    const now = performance.now()
    if (now - tap.time < 340 && Math.hypot(tap.x - p.x, tap.y - p.y) < 32) {
      doubleTap(e.clientX, e.clientY)
    }
    lastTap.current = { x: p.x, y: p.y, time: now }
  }
  const toggle = () => {
    reset()
    changeMode('split')
    changeSplit(50)
    if (compare) {
      if (historyMode) go(active)
    } else {
      if (previous) {
        go(index - 1)
        setOther(index)
      } else if (other === index) setOther((index + 1) % total)
      editSecond(true)
    }
    setCompare(!compare)
  }

  return (
    <Modal className="gallery" label={historyMode ? '查看历史版本' : '查看任务图片'} close={close}>
      <div className="gallery-inside" tabIndex={-1}>
        <header>
          <span className="gallery-title">
            <b>{compare ? '双图对照' : historyMode ? '版本回放' : roles[photo.role]}</b>
            {!compare && (
              <span>
                {index + 1} / {total}
              </span>
            )}
          </span>
          {snap && (
            <a
              className="icon-btn gallery-download"
              download
              href={url('archive/file/' + photo.id)}
              aria-label="下载原尺寸 PNG"
              title={'下载原尺寸 PNG · V' + snap.version + ' · ' + snap.width + ' × ' + snap.height}
            >
              <Download size={17} />
              <span>下载 PNG</span>
            </a>
          )}
          {total > 1 && (
            <button className="compare-btn" aria-pressed={compare} onClick={toggle}>
              {previous ? <History size={16} /> : <SplitSquareHorizontal size={16} />}
              {compare ? '退出对照' : previous ? '与上一版对比' : '双图对照'}
            </button>
          )}
          <Close action={close} label="关闭图片" />
        </header>
        {compare ? (
          <div className="compare-pickers">
            <Picker photo={images[index]} letter="A" selected={!second} choose={() => editSecond(false)} />
            <button
              onClick={() => {
                setOther(index)
                go(other)
              }}
              aria-label="交换左右图片"
            >
              <ArrowLeftRight size={16} />
            </button>
            <Picker photo={images[other]} letter="B" selected={second} choose={() => editSecond(true)} />
          </div>
        ) : (
          <div className="image-meta" title={caption(photo)}>
            <strong>{photo.name}</strong>
            <span className={'gallery-origin' + (snap ? ' archived' : '')}>{source(photo)}</span>
            {snap && (
              <time>
                采集于 {fullDate(snap.captured)} · {snap.width} × {snap.height}
              </time>
            )}
          </div>
        )}
        <div className="image-stage" ref={stage}>
          {compare ? (
            mode === 'panes' ? (
              <div className="gallery-panes">
                <div>
                  <Frame photo={images[index]} />
                  <b>A</b>
                </div>
                <div>
                  <Frame photo={images[other]} />
                  <b>B</b>
                </div>
              </div>
            ) : mode === 'diff' ? (
              <Difference
                key={images[index].id + ':' + images[other].id}
                left={images[index]}
                right={images[other]}
              />
            ) : (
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
            )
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
                onDoubleClick={(e) => {
                  if (performance.now() - lastTap.current.time > 400) doubleTap(e.clientX, e.clientY)
                }}
                onWheel={(e) => scale(zoom + (e.deltaY < 0 ? 0.25 : -0.25), e.clientX, e.clientY)}
              >
                <div style={{ transform: 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')' }}>
                  <Frame photo={photo} />
                </div>
              </div>
              {total > 1 && (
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
            <>
              <div className="gallery-modes" role="group" aria-label="对照方式">
                {modes.map(([value, label, Icon]) => (
                  <button key={value} aria-pressed={mode === value} onClick={() => changeMode(value)}>
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
              </div>
              {total > 2 && <span>点选 A 或 B，再点缩略图换图</span>}
            </>
          ) : (
            <>
              {total > 1 && (
                <button
                  className="gallery-play"
                  aria-pressed={playing}
                  onClick={() => {
                    reset()
                    play(!playing)
                  }}
                >
                  {playing ? <Pause size={15} /> : <Play size={15} />}
                  {playing ? '暂停播放' : '连续播放'}
                </button>
              )}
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
        {total > 1 && (
          <div className="filmstrip" ref={strip}>
            {images.map((img, i) => (
              <button key={img.id} onClick={() => choose(i)} title={caption(img)} aria-pressed={active === i}>
                <img src={imageUrl(img.id, 'tile')} alt={img.name} loading="lazy" decoding="async" />
                {img.snapshot && <small>V{img.snapshot.version}</small>}
                {compare && (i === index || i === other) && <b>{i === index ? 'A' : 'B'}</b>}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
