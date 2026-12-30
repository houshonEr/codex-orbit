import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookImage,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  Folder,
  ImageOff,
  Maximize2,
  Search,
  ShieldAlert,
  SplitSquareHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import { albumItems, albumStamp, buildAlbum, isAlbumChanged } from './albumBuild'
import { AlbumPreview } from './AlbumPreview'
import { maxPages, maxPngBytes } from './albumPage'
import { useFeed } from './feed'
import { fullDate, pad, type ArchiveItem, type Board, type Project, type Task } from './model'
import { projectTitle } from './ProjectTitle'
import { Close, Modal } from './ui'

const size = 6
const maximum = maxPngBytes / 1024 / 1024
type Entry = { photo: ArchiveItem; task: Task; project: Project; key: string }
type Step = 'pick' | 'review' | 'build' | 'ready'
const titles = { pick: '挑选成果', review: '核对与排序', build: '正在生成', ready: '图册已就绪' }
const foreground = () =>
  !document.hidden && document.visibilityState === 'visible' && navigator.onLine !== false

// Archive supplies the verified account/device boundary as this component's key.
// Listing, review and generation share one eligibility check. No local cache.
type Options = { board: Board; project?: string; pair?: ArchiveItem[] }
export default function AlbumExport({ board, project = '', pair }: Options) {
  const { view } = useFeed()
  const [open, show] = useState(false)
  const [online, connected] = useState(foreground)
  const eligible = useMemo(() => (online ? albumItems(board, view) : []), [board, view, online])
  const photos = useMemo(() => {
    if (!pair) return eligible
    // Keep the exact tray order. Never substitute the latest version.
    return pair.length === 2 && pair[0].id !== pair[1].id && pair.every((p) => eligible.includes(p))
      ? pair
      : []
  }, [eligible, pair])
  const entries = useMemo(() => {
    if (!open || !photos.length) return []
    const tasks = new Map(board.tasks.map((t) => [t.id, t]))
    const projects = new Map(board.projects.map((p) => [p.id, p]))
    return photos.map((photo) => {
      const task = tasks.get(photo.task)!
      const project = projects.get(photo.project)!
      const key = JSON.stringify([
        albumStamp(photo),
        photo.name,
        photo.time,
        task.thread,
        task.started,
        task.number,
        task.title,
        project.name,
      ])
      return { photo, task, project, key }
    })
  }, [board, photos, open])
  const available = photos.length > 0
  useLayoutEffect(() => {
    function hide() {
      show(false)
      connected(false)
    }
    function update() {
      if (!foreground()) hide()
      else connected(true)
    }
    window.addEventListener('offline', hide)
    window.addEventListener('pagehide', hide)
    window.addEventListener('online', update)
    window.addEventListener('pageshow', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('offline', hide)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('online', update)
      window.removeEventListener('pageshow', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  useLayoutEffect(() => {
    if (!available) show(false)
  }, [available])
  if (!available) return null
  return (
    <>
      <button
        type="button"
        className={pair ? 'pe-open' : 'ae-open'}
        aria-haspopup="dialog"
        onClick={() => {
          if (foreground()) show(true)
        }}
      >
        {pair ? <Download size={15} /> : <BookImage size={16} />}
        {pair ? '离线对比' : '制作图册'}
      </button>
      {open && (
        <Editor entries={entries} board={board} pair={!!pair} initial={project} close={() => show(false)} />
      )}
    </>
  )
}
type EditorProps = { entries: Entry[]; board: Board; initial: string; pair: boolean; close: () => void }
type Operation = { controller: AbortController; href?: string }
type Filter = { query: string; project: string; page: number }
function Editor({ entries, board, initial, pair, close }: EditorProps) {
  const { view, url } = useFeed()
  const name = pair ? '离线对比' : '制作图册'
  const artifact = pair ? '离线对比' : '图册'
  const fileName = pair ? 'Orbit-compare.html' : 'Orbit-album.html'
  const Icon = pair ? SplitSquareHorizontal : BookImage
  const [route] = useState(() => location.hash)
  const departed = route !== location.hash
  const [step, go] = useState<Step>(pair ? 'review' : 'pick')
  const [order, choose] = useState<string[]>(() => (pair ? entries.map((e) => e.key) : []))
  const [labels, label] = useState(false)
  const [filter, change] = useState<Filter>(() => ({
    query: '',
    project: entries.some((e) => e.photo.project === initial) ? initial : '',
    page: 0,
  }))
  const [error, report] = useState('')
  const [unavailable, block] = useState<'changed' | 'denied'>()
  const [count, progress] = useState(0)
  const [download, setFile] = useState<{ href: string; bytes: number }>()
  const operation = useRef<Operation | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const known = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries])
  const rows = order.map((k) => known.get(k)).filter((e): e is Entry => !!e)
  const invalid = order.length !== rows.length

  function stop() {
    const active = operation.current
    operation.current = null
    active?.controller.abort()
    if (active?.href) URL.revokeObjectURL(active.href)
  }
  function exit() {
    stop()
    close()
  }
  function denied() {
    stop()
    choose([])
    label(false)
    setFile(undefined)
    change({ query: '', project: '', page: 0 })
    block(invalid ? 'changed' : 'denied')
  }
  useLayoutEffect(() => {
    // Abort before the page can enter the back/forward cache, even if rendering
    // is suspended. The parent drops the export dialog, not the gallery tray.
    const hidden = () => {
      if (document.hidden) stop()
    }
    window.addEventListener('pagehide', stop)
    window.addEventListener('offline', stop)
    // A same-document task route can leave the gallery mounted underneath.
    window.addEventListener('popstate', exit)
    window.addEventListener('hashchange', exit)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      stop()
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('offline', stop)
      window.removeEventListener('popstate', exit)
      window.removeEventListener('hashchange', exit)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
  useLayoutEffect(() => {
    // pushState / replaceState change the task route without either event.
    if (departed) exit()
  }, [departed])
  useLayoutEffect(() => {
    if (!invalid) return
    if (pair) return denied()
    stop()
    choose([])
    label(false)
    setFile(undefined)
    change({ query: '', project: '', page: 0 })
    report('所选快照或关联任务已变化，本次图册已清除。请重新选图。')
    go('pick')
  }, [invalid])
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [step, unavailable])
  function toggle(key: string) {
    if (!known.has(key) || !foreground()) return
    report('')
    choose((current) =>
      current.includes(key)
        ? current.filter((k) => k !== key)
        : current.length < maxPages
          ? [...current, key]
          : current,
    )
  }
  function edit() {
    stop()
    setFile(undefined)
    report('')
    go('review')
  }
  async function generate() {
    if (route !== location.hash) return exit()
    if (step !== 'review' || invalid || !rows.length || operation.current || !foreground()) return
    const controller = new AbortController()
    const op: Operation = { controller }
    operation.current = op
    progress(0)
    report('')
    go('build')
    try {
      const render = pair ? (await import('./pairPage')).pairFile : undefined
      if (operation.current !== op || !foreground()) return
      if (route !== location.hash) return exit()
      if (pair && !render) throw Error()
      const file = await buildAlbum(
        rows.map((r) => r.photo),
        board,
        view,
        url,
        labels,
        controller.signal,
        (done) => {
          if (operation.current === op && foreground()) progress(done)
        },
        render,
      )
      if (operation.current !== op || controller.signal.aborted || !foreground()) return
      if (route !== location.hash) return exit()
      op.href = URL.createObjectURL(file)
      setFile({ href: op.href, bytes: file.size })
      go('ready')
    } catch (e) {
      if (operation.current !== op) return
      if (isAlbumChanged(e)) return denied()
      stop()
      const message =
        e instanceof Error && /^[\u4e00-\u9fff]/u.test(e.message)
          ? e.message
          : '暂时无法生成，请核对图片和连接后再试。'
      report(pair && message.includes('24 MiB') ? '两张原图合计超过 24 MiB，请返回选图更换快照。' : message)
      go('review')
    }
  }
  if (invalid || departed) return null
  if (unavailable)
    return (
      <Modal label={name} className="ae-editor ae-denied" close={exit}>
        <section>
          <header>
            <i>
              <ShieldAlert size={20} />
            </i>
            <h2 tabIndex={-1} ref={heading}>
              {unavailable === 'changed' ? '请重新核对 A / B' : '请重新核对访问权限'}
            </h2>
            <Close label={'关闭' + artifact} action={exit} />
          </header>
          <p role="alert" className="ae-error">
            {unavailable === 'changed'
              ? '快照或关联任务已变化。已清除本次导出和下载链接，请返回画廊重新核对。'
              : '快照不可用或访问被拒绝。已清除本次' +
                (pair ? '导出' : '选择') +
                '和下载链接，请确认权限后重新选图。'}
          </p>
          <footer>
            <button className="secondary" onClick={exit}>
              返回画廊
            </button>
          </footer>
        </section>
      </Modal>
    )
  return (
    <Modal label={name} className={'ae-editor ae-' + step + (pair ? ' pe-editor' : '')} close={exit}>
      <section>
        <header>
          <i>
            <Icon size={21} />
          </i>
          <div>
            <small>{pair ? '离线对比' : '离线图册'} · HTML</small>
            <h2 ref={heading} tabIndex={-1}>
              {pair && step === 'review'
                ? '核对对比图 A / B'
                : pair && step === 'ready'
                  ? '对比页已就绪'
                  : titles[step]}
            </h2>
          </div>
          <Close action={exit} label={'关闭' + artifact} />
        </header>
        {error && (
          <p className="ae-error" role="alert">
            {error}
          </p>
        )}
        {step === 'pick' ? (
          <>
            <Picker entries={entries} order={order} toggle={toggle} filter={filter} change={change} />
            <footer>
              <div role="status">
                <b>
                  已选 {order.length} / {maxPages}
                </b>
                <small>
                  {order.length === maxPages ? '已选满，可点选取消' : 'PNG 合计 ≤ ' + maximum + ' MiB'}
                </small>
              </div>
              <button
                className="primary"
                disabled={!order.length}
                onClick={() => {
                  report('')
                  go('review')
                }}
              >
                核对与排序 <ArrowRight size={16} />
              </button>
            </footer>
          </>
        ) : step === 'review' ? (
          <>
            {pair ? (
              <PairReview rows={rows} denied={denied} labels={labels} label={label} />
            ) : (
              <Review
                denied={denied}
                rows={rows}
                labels={labels}
                label={label}
                update={(next) => {
                  report('')
                  choose(next)
                  if (!next.length) go('pick')
                }}
              />
            )}
            <footer>
              <button
                className="secondary"
                onClick={() => {
                  if (pair) return exit()
                  report('')
                  go('pick')
                }}
              >
                <ArrowLeft size={15} />
                返回选图
              </button>
              <button className="primary ae-build-btn" onClick={generate} disabled={!rows.length}>
                <Icon size={16} />
                {pair ? '生成离线对比' : '生成图册'}
              </button>
            </footer>
          </>
        ) : step === 'build' ? (
          <div className="ae-result">
            <Icon size={30} />
            <strong role="status">
              已核对 {count} / {order.length} 张
            </strong>
            <progress aria-label={artifact + '生成进度'} max={order.length} value={count} />
            <p>请保持此页在前台。切到后台会取消生成{pair ? '' : '并清除选择'}。</p>
            <button className="secondary" onClick={edit}>
              取消生成
            </button>
          </div>
        ) : (
          download && (
            <>
              <div className="ae-result">
                <CircleCheck size={36} />
                <strong role="status">{fileName}</strong>
                <span>
                  {rows.length} 张 · {(download.bytes / 1024 / 1024).toFixed(2)} MiB ·{' '}
                  {labels ? '含版号与轮次' : pair ? '仅 A/B 与尺寸' : '仅序号与尺寸'}
                </span>
                <p>下载后用浏览器打开，无需连接电脑。文件可被复制，撤销访问权限也无法收回已下载的副本。</p>
                <p>关闭窗口或切到后台，当前下载链接将失效。</p>
              </div>
              <footer>
                <button className="secondary" onClick={edit}>
                  {pair ? '返回核对' : '调整图册'}
                </button>
                <a
                  className="primary ae-download"
                  download={fileName}
                  href={download.href}
                  onClick={(e) => {
                    if (
                      !foreground() ||
                      route !== location.hash ||
                      operation.current?.href !== download.href
                    ) {
                      e.preventDefault()
                      exit()
                    }
                  }}
                >
                  <Download size={16} />
                  {pair ? '下载 HTML' : '下载图册'}
                </a>
              </footer>
            </>
          )
        )}
      </section>
    </Modal>
  )
}

function Thumbnail({ entry }: { entry: Entry }) {
  const { imageUrl } = useFeed()
  const [failed, fail] = useState(false)
  return failed ? (
    <ImageOff size={20} />
  ) : (
    <img
      src={imageUrl(entry.photo.id, 'tile')}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => fail(true)}
    />
  )
}
const position = (entry: Entry) => 'V' + entry.photo.snapshot.version + ' · 第 ' + entry.task.number + ' 轮'
function PairReview({
  rows,
  labels,
  label,
  denied,
}: {
  rows: Entry[]
  labels: boolean
  label: (value: boolean) => void
  denied: () => void
}) {
  const [preview, inspect] = useState<number>()
  const [a, b] = rows.map((row) => row.photo.snapshot)
  const split = a.width * b.height === a.height * b.width
  const target = preview !== undefined && rows[preview]
  return (
    <>
      <div className="pe-pair">
        {rows.map((row, i) => {
          const { width, height } = row.photo.snapshot
          const side = i ? 'B' : 'A'
          const title = projectTitle(row.project)
          return (
            <button
              key={row.key}
              className="ae-tile"
              aria-label={'放大核对 ' + side + ' 图'}
              aria-description={title + ' · ' + row.photo.name + ' · ' + position(row)}
              aria-haspopup="dialog"
              onClick={() => inspect(i)}
            >
              <span className="ae-photo">
                <Thumbnail entry={row} />
                <i>{side}</i>
                <Maximize2 size={14} />
              </span>
              <span className="ae-copy">
                {title !== row.project.name && <small title={title}>{title}</small>}
                <small>{position(row)}</small>
                <b title={row.photo.name}>{row.photo.name}</b>
                <span>
                  {width} × {height}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="ae-order">
        <b>{split ? '并排、单图与分界对比' : '比例不同，可并排或单独查看'}</b>
        <span>PNG 合计 ≤ {maximum} MiB</span>
      </div>
      <div className="ae-privacy">
        <ShieldAlert size={18} />
        <div>
          <b>请点图核对可见的个人信息</b>
          <p>文件嵌入两张归档原图，默认只标 A/B 和尺寸。不会附上项目名、文件名或任务文字。</p>
          <label>
            <input type="checkbox" checked={labels} onChange={(e) => label(e.target.checked)} />
            附上数字版号与轮次
          </label>
        </div>
      </div>
      {target && (
        <AlbumPreview
          pair
          photo={target.photo}
          source={(preview ? 'B' : 'A') + ' · ' + projectTitle(target.project) + ' · ' + position(target)}
          title={target.task.title}
          denied={denied}
          close={() => inspect(undefined)}
        />
      )}
    </>
  )
}
function Picker({
  entries,
  order,
  toggle,
  filter,
  change,
}: {
  entries: Entry[]
  order: string[]
  toggle: (id: string) => void
  filter: Filter
  change: (f: Filter) => void
}) {
  const projects = useMemo(
    () => new Map(entries.map((e) => [e.photo.project, projectTitle(e.project)])),
    [entries],
  )
  const { query, project } = filter
  const found = useMemo(() => {
    const words = query
      .toLowerCase()
      .replace(/第\s*(\d+)\s*轮/g, '第$1轮')
      .trim()
      .split(/\s+/u)
      .filter(Boolean)
    return entries.filter((r) => {
      if (project && r.photo.project !== project) return false
      const haystack = [r.project.name, r.photo.name, r.task.title].join(' ').toLowerCase()
      return words.every((w) => {
        const v = /^v(\d+)$/.exec(w),
          t = /^第?(\d+)轮$/.exec(w)
        return v
          ? r.photo.snapshot.version === Number(v[1])
          : t
            ? r.task.number === Number(t[1])
            : haystack.includes(w)
      })
    })
  }, [entries, query, project])
  const pages = Math.ceil(found.length / size)
  const page = Math.max(0, Math.min(filter.page, pages - 1))
  const selected = found.slice(page * size, page * size + size)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const move = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const columns = getComputedStyle(list.current!).gridTemplateColumns.split(' ').length
    const to =
      e.key === 'ArrowRight'
        ? index + 1
        : e.key === 'ArrowLeft'
          ? index - 1
          : e.key === 'ArrowDown'
            ? index + columns
            : e.key === 'ArrowUp'
              ? index - columns
              : -1
    if (selected[to]) {
      e.preventDefault()
      list.current?.querySelectorAll('button')[to]?.focus()
    }
  }
  return (
    <>
      <div className="ae-filter">
        <div>
          <Search size={15} />
          <input
            ref={input}
            aria-label="搜索图册成果"
            type="search"
            autoComplete="off"
            maxLength={160}
            spellCheck={false}
            placeholder="文件名、任务、V3 或第 2 轮"
            value={query}
            onChange={(e) => change({ ...filter, query: e.target.value, page: 0 })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape' && query) {
                e.preventDefault()
                e.stopPropagation()
                change({ ...filter, query: '', page: 0 })
              }
              if (e.key === 'ArrowDown' || e.key === 'Enter') {
                e.preventDefault()
                list.current?.querySelector('button')?.focus()
              }
            }}
          />
          {query && (
            <button
              aria-label="清空图册搜索"
              onClick={() => {
                change({ ...filter, query: '', page: 0 })
                input.current?.focus()
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
        <label>
          <Folder size={15} />
          <span>{project ? projects.get(project) || '项目不可见' : '全部项目'}</span>
          <ChevronDown size={14} />
          <select
            aria-label="筛选图册项目"
            value={project}
            onChange={(e) => change({ ...filter, project: e.target.value, page: 0 })}
          >
            <option value="">全部项目</option>
            {Array.from(projects).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ae-pager">
        <span role="status">{found.length} 张归档成果</span>
        {pages > 1 && (
          <div>
            <button
              disabled={page <= 0}
              aria-label="上一页"
              onClick={() => change({ ...filter, page: page - 1 })}
            >
              <ChevronLeft size={17} />
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button
              disabled={page + 1 >= pages}
              aria-label="下一页"
              onClick={() => change({ ...filter, page: page + 1 })}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </div>
      <div className="ae-grid ae-scroll" key={JSON.stringify([page, query, project])} ref={list}>
        {!selected.length && (
          <div className="ae-none">
            <Search size={22} />
            <strong>没有匹配的成果图</strong>
            <button className="secondary" onClick={() => change({ query: '', project: '', page: 0 })}>
              清除筛选
            </button>
          </div>
        )}
        {selected.map((r, i) => {
          const n = order.indexOf(r.key)
          const title = [
            projectTitle(r.project),
            r.photo.name,
            position(r),
            r.task.title,
            fullDate(r.photo.snapshot.captured),
          ].join(' · ')
          return (
            <button
              key={r.key}
              className="ae-tile"
              aria-pressed={n >= 0}
              aria-label={title}
              title={title}
              onClick={() => toggle(r.key)}
              onKeyDown={(e) => move(e, i)}
              disabled={n < 0 && order.length >= maxPages}
            >
              <span className="ae-photo">
                <Thumbnail entry={r} />
                <i>{n < 0 ? '' : n + 1}</i>
                <b>{position(r)}</b>
              </span>
              <span className="ae-copy">
                <small>{projectTitle(r.project)}</small>
                <b>{r.photo.name}</b>
                <span>{r.task.title}</span>
              </span>
            </button>
          )
        })}
      </div>
    </>
  )
}

function Review({
  denied,
  rows,
  labels,
  label,
  update,
}: {
  denied: () => void
  rows: Entry[]
  labels: boolean
  label: (v: boolean) => void
  update: (order: string[]) => void
}) {
  const list = useRef<HTMLOListElement>(null)
  const nextFocus = useRef<{ index: number; by: number } | null>(null)
  const [message, announce] = useState('')
  const [preview, inspect] = useState('')
  const target = rows.find((r) => r.key === preview)
  function move(i: number, by: number) {
    const keys = rows.map((r) => r.key)
    const [key] = keys.splice(i, 1)
    if (by) keys.splice(i + by, 0, key)
    nextFocus.current = { index: Math.min(keys.length - 1, i + by), by }
    update(keys)
    announce(by ? '已移至第 ' + (i + by + 1) + ' 张' : '已移除第 ' + (i + 1) + ' 张')
  }
  useLayoutEffect(() => {
    // A later animation frame could steal focus back to Remove after the
    // user has already focused a thumbnail and is about to press Enter.
    if (!nextFocus.current) return
    const { index, by } = nextFocus.current
    nextFocus.current = null
    const row = list.current?.children[index]
    if (!row) return
    const same = row.querySelector<HTMLButtonElement>(by < 0 ? '.ae-up' : by > 0 ? '.ae-down' : '.ae-remove')
    const control = same?.disabled
      ? row.querySelector<HTMLButtonElement>('button:is(.ae-up,.ae-down,.ae-remove):enabled')
      : same
    control?.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  }, [rows])
  return (
    <>
      <div className="ae-privacy">
        <ShieldAlert size={18} />
        <div>
          <b>请检查图中可见的个人信息</b>
          <p>默认仅附序号和尺寸，不附项目名、文件名或任务文字。图片中的内容仍然可见，点缩略图可放大核对。</p>
          <label>
            <input type="checkbox" checked={labels} onChange={(e) => label(e.target.checked)} />
            附上数字版号与轮次
          </label>
        </div>
      </div>
      <div className="ae-order">
        <b>页面顺序 · {rows.length} 张</b>
        <span role="status">{message || 'PNG 合计上限 ' + maximum + ' MiB'}</span>
      </div>
      <ol className="ae-pages ae-scroll" ref={list}>
        {rows.map((r, i) => (
          <li key={r.key}>
            <small>{pad(i + 1)}</small>
            <button
              className="ae-thumb"
              aria-haspopup="dialog"
              aria-label={'核对第 ' + (i + 1) + ' 张图片'}
              aria-description={projectTitle(r.project) + ' · ' + r.photo.name + ' · ' + position(r)}
              onClick={() => inspect(r.key)}
            >
              <Thumbnail entry={r} />
              <Maximize2 size={13} />
            </button>
            <span className="ae-line">
              <small>{projectTitle(r.project)}</small>
              <b title={r.photo.name}>{r.photo.name}</b>
              <span>{position(r)}</span>
            </span>
            <div>
              <button
                className="ae-up"
                title="上移"
                aria-label={'上移第 ' + (i + 1) + ' 张'}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp size={15} />
              </button>
              <button
                className="ae-down"
                title="下移"
                aria-label={'下移第 ' + (i + 1) + ' 张'}
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown size={15} />
              </button>
              <button
                className="ae-remove"
                title="移除"
                aria-label={'移除第 ' + (i + 1) + ' 张'}
                onClick={() => move(i, 0)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </li>
        ))}
      </ol>
      {target && (
        <AlbumPreview
          key={target.key}
          photo={target.photo}
          source={projectTitle(target.project) + ' · ' + position(target)}
          title={target.task.title}
          denied={denied}
          close={() => inspect('')}
        />
      )}
    </>
  )
}
