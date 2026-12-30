import { useFeed } from './feed'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileSearch,
  GalleryHorizontalEnd,
  History,
  ImageOff,
  Images,
  Layers2,
  Blend,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  SplitSquareHorizontal,
} from 'lucide-react'
import { type Board, type Photo, fullDate, pad, roles, when } from './model'
import { CompareOrigin, OriginUnavailable, useOrigins, type Origin } from './CompareOrigin'
import { Close, Modal } from './ui'
import './gallery.css'

type Mode = 'split' | 'panes' | 'diff' | 'blend'
const modes = [
  ['split', '滑动对照', SplitSquareHorizontal],
  ['panes', '左右并排', Columns2],
  ['diff', '差异高亮', Layers2],
  ['blend', '透明叠加', Blend],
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
  context,
  letter,
  selected,
  choose,
}: {
  photo: Photo
  context?: string
  letter: string
  selected: boolean
  choose: () => void
}) {
  const snap = photo.snapshot
  const t = snap && new Date(snap.captured)
  return (
    <button
      aria-pressed={selected}
      onClick={choose}
      title={context ? context + ' · ' + caption(photo) : caption(photo)}
    >
      <strong>{letter}</strong>
      <span>
        <b>
          {snap && 'V' + snap.version + ' · '}
          {photo.name}
        </b>
        <small>
          {context ||
            (snap && t ? (
              <>
                {snap.origin === 'baseline' ? '现存版' : snap.origin === 'watch' ? '目录监控' : '已归档'} ·{' '}
                {pad(t.getMonth() + 1)}/{pad(t.getDate())} {when(snap.captured)}
                <i>:{pad(t.getSeconds())}</i>
              </>
            ) : (
              '现存文件 · 未归档'
            ))}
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
function Difference({ left, right, transform }: { left: Photo; right: Photo; transform: string }) {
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
      <div className="diff-field">
        <div ref={host} style={{ transform }} />
      </div>
      <span className="diff-status" role="status">
        {status}
      </span>
    </div>
  )
}
function Frame({
  photo,
  transform,
  measured,
}: {
  photo: Photo
  transform: string
  measured: (id: string, el: HTMLImageElement) => void
}) {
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
      style={{ transform }}
      onLoad={(e) => {
        if (!photo.snapshot) measured(photo.id, e.currentTarget)
      }}
      src={imageUrl(photo.id, 'large')}
      alt={photo.name}
      onError={() => fail(photo.id)}
    />
  )
}

type GalleryProps = {
  board?: Board
  images: Photo[]
  start: number
  paired: boolean
  close: () => void
  historyMode?: boolean
  run?: boolean
  sources?: string[]
  peer?: number
}

export default function Gallery(props: GalleryProps) {
  const origins = useOrigins(props.board, props.images)
  if (origins === null) return <OriginUnavailable close={props.close} />
  return <Viewer {...props} origins={origins} />
}

function Viewer({
  images,
  start,
  paired,
  close,
  historyMode = false,
  run = false,
  sources,
  peer,
  origins,
}: GalleryProps & { origins?: Origin[] }) {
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
  const [opacity, fade] = useState(50)
  const [playing, play] = useState(run && total > 1 && !paired)
  const [zoom, magnify] = useState(1)
  const [pan, move] = useState({ x: 0, y: 0 })
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [natural, setNatural] = useState<Record<string, { width: number; height: number }>>({})
  const measured = (id: string, el: HTMLImageElement) => {
    const { naturalWidth: width, naturalHeight: height } = el
    if (natural[id]?.width !== width || natural[id]?.height !== height)
      setNatural((old) => ({ ...old, [id]: { width, height } }))
  }
  const strip = useRef<HTMLDivElement>(null)
  const originButton = useRef<HTMLButtonElement>(null)
  const [checking, check] = useState<(HTMLImageElement | null | undefined)[]>()
  const stage = useRef<HTMLDivElement>(null)
  const pointer = useRef<{
    x: number
    y: number
    baseX: number
    baseY: number
    divider: boolean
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
  useLayoutEffect(() => {
    const node = stage.current!
    const read = () => setSize({ w: node.clientWidth, h: node.clientHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  // Share a relative position in the scrollable part of each image. A landscape
  // photo and a portrait can both reach their edges without panning past them.
  const panes = compare && mode === 'panes'
  const width = panes ? size.w / 2 : size.w
  const height = compare && mode === 'diff' ? size.h - 43 : size.h
  const limits = (image: Photo, n: number) => {
    const dim = image.snapshot || natural[image.id] || { width, height }
    const fit = Math.min(width / dim.width, height / dim.height)
    return {
      x: Math.max(0, (dim.width * fit * n - width) / 2),
      y: Math.max(0, (dim.height * fit * n - height) / 2),
    }
  }
  const offset = (value: number, limit: number) =>
    limit > 0.001 ? Math.min(1, Math.max(-1, value / limit)) : 0
  const where = (image: Photo) => {
    if (zoom === 1) return 'none'
    const max = limits(image, zoom)
    return 'translate(' + pan.x * max.x + 'px,' + pan.y * max.y + 'px) scale(' + zoom + ')'
  }
  const frame = (image: Photo) => <Frame photo={image} transform={where(image)} measured={measured} />
  const reference = (x?: number) => {
    if (x === undefined) return photo
    const edge = stage.current!.getBoundingClientRect().left
    return panes
      ? images[x - edge > width ? other : index]
      : compare && mode === 'diff'
        ? images[index]
        : photo
  }
  const scale = (value: number, x?: number, y?: number) => {
    play(false)
    const n = Math.max(1, Math.min(5, value))
    const rect = stage.current!.getBoundingClientRect()
    const image = reference(x)
    const dx = x === undefined ? 0 : x - rect.left - width * (panes && image === images[other] ? 1.5 : 0.5)
    const dy = y === undefined ? 0 : y - rect.top - height / 2
    const before = limits(image, zoom)
    const after = limits(image, n)
    move({
      x: offset(dx + ((pan.x * before.x - dx) * n) / zoom, after.x),
      y: offset(dy + ((pan.y * before.y - dy) * n) / zoom, after.y),
    })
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
      if (checking) return
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') e.preventDefault()
      if (e.key === 'ArrowRight') step(1)
      if (e.key === 'ArrowLeft') step(-1)
      if (e.key === '+') scale(zoom + 0.5)
      if (e.key === '-') scale(zoom - 0.5)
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
  const dividerX = (x: number) => x - stage.current!.getBoundingClientRect().left
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || pointers.current.size >= 2) return
    play(false)
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const divider =
      compare &&
      mode === 'split' &&
      (zoom === 1 || Math.abs(dividerX(e.clientX) - (width * split) / 100) < 24)
    pointer.current = {
      x: e.clientX,
      y: e.clientY,
      baseX: pan.x,
      baseY: pan.y,
      divider,
      pinch: distance(),
      zoom,
    }
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = pointer.current
    if (!p) return
    if (p.pinch) {
      const [a, b] = [...pointers.current.values()]
      if (b) scale((p.zoom * distance()) / p.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2)
    } else if (p.divider) {
      changeSplit(Math.min(100, Math.max(0, Math.round((100 * dividerX(e.clientX)) / width))))
    } else if (zoom > 1) {
      const max = limits(reference(p.x), zoom)
      move({
        x: offset(p.baseX * max.x + e.clientX - p.x, max.x),
        y: offset(p.baseY * max.y + e.clientY - p.y, max.y),
      })
    }
  }
  function doubleTap(x: number, y: number) {
    if (zoom !== 1) return reset()
    scale(2, x, y)
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const p = pointer.current
    if (!pointers.current.delete(e.pointerId)) return
    pointer.current = null
    if (!p || p.pinch) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (p.divider && zoom === 1 && Math.hypot(dx, dy) < 6)
      changeSplit(Math.min(100, Math.max(0, Math.round((100 * dividerX(e.clientX)) / width))))
    if (!compare && zoom === 1 && Math.abs(dx) > 55 && Math.abs(dy) < 70) step(dx < 0 ? 1 : -1)
    if (e.pointerType !== 'touch' || Math.hypot(dx, dy) > 12) return
    const tap = lastTap.current
    const now = performance.now()
    if (now - tap.time < 340 && Math.hypot(tap.x - p.x, tap.y - p.y) < 32) {
      doubleTap(e.clientX, e.clientY)
    }
    lastTap.current = { x: p.x, y: p.y, time: now }
  }
  const gestures = {
    onPointerDown: down,
    onPointerMove: drag,
    onPointerUp: up,
    onPointerCancel: (e: PointerEvent<HTMLDivElement>) => {
      pointers.current.delete(e.pointerId)
      pointer.current = null
    },
    onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => {
      if (performance.now() - lastTap.current.time > 400) doubleTap(e.clientX, e.clientY)
    },
    onWheel: (e: React.WheelEvent<HTMLDivElement>) =>
      scale(zoom + (e.deltaY < 0 ? 0.25 : -0.25), e.clientX, e.clientY),
    style: { cursor: zoom > 1 ? 'grab' : compare && mode === 'split' ? 'ew-resize' : 'zoom-in' },
  }
  const toggle = () => {
    reset()
    changeMode('split')
    changeSplit(50)
    fade(50)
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

  const gallery = (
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
          {compare && origins && (
            <button
              type="button"
              ref={originButton}
              className="go-trigger"
              aria-haspopup="dialog"
              onClick={() =>
                check([index, other].map((i) => strip.current?.children[i]?.querySelector('img')))
              }
            >
              <FileSearch size={16} aria-hidden="true" />
              核对来源
            </button>
          )}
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
            <Picker
              context={sources?.[index]}
              photo={images[index]}
              letter="A"
              selected={!second}
              choose={() => editSecond(false)}
            />
            <button
              onClick={() => {
                setOther(index)
                go(other)
              }}
              aria-label="交换左右图片"
            >
              <ArrowLeftRight size={16} />
            </button>
            <Picker
              context={sources?.[other]}
              photo={images[other]}
              letter="B"
              selected={second}
              choose={() => editSecond(true)}
            />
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
        <div className="image-stage" ref={stage} {...(compare ? gestures : {})}>
          {compare ? (
            mode === 'panes' ? (
              <div className="gallery-panes">
                <div>
                  {frame(images[index])}
                  <b>A</b>
                </div>
                <div>
                  {frame(images[other])}
                  <b>B</b>
                </div>
              </div>
            ) : mode === 'diff' ? (
              <Difference
                key={images[index].id + ':' + images[other].id}
                left={images[index]}
                right={images[other]}
                transform={where(images[index])}
              />
            ) : mode === 'blend' ? (
              <div className="gallery-blend">
                <div>{frame(images[index])}</div>
                <div style={{ opacity: opacity / 100 }}>{frame(images[other])}</div>
              </div>
            ) : (
              <div className="split">
                <div className="layer">{frame(images[other])}</div>
                <div className="layer" style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}>
                  {frame(images[index])}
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
              <div className="pan-space" {...gestures}>
                {frame(photo)}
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
          {compare && (
            <div className="gallery-modes" role="group" aria-label="对照方式">
              {modes.map(([value, label, Icon]) => (
                <button key={value} aria-pressed={mode === value} onClick={() => changeMode(value)}>
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
          )}
          {compare && mode === 'blend' && (
            <label className="blend-slider">
              A
              <input
                type="range"
                aria-label="B 图不透明度"
                min="0"
                max="100"
                value={opacity}
                onChange={(e) => fade(+e.target.value)}
              />
              <span>B · {opacity}%</span>
            </label>
          )}
          <div className="gallery-zoom">
            {!compare && total > 1 && (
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
          </div>
          {compare && total > 2 && mode !== 'blend' && <span>点选 A 或 B，再点缩略图换图</span>}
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
  return (
    <>
      {gallery}
      {checking && compare && origins && (
        <CompareOrigin
          sides={[origins[index], origins[other]]}
          initial={second ? 1 : 0}
          thumbs={checking}
          close={() => {
            check(undefined)
            requestAnimationFrame(() => originButton.current?.focus({ preventScroll: true }))
          }}
        />
      )}
    </>
  )
}
