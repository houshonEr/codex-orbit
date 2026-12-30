import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { BookMarked, BookmarkPlus, Check, ChevronRight, CircleAlert, ImageOff, Trash2 } from 'lucide-react'
import { Picture, shortDate, version } from './ArchiveViews'
import { useFeed } from './feed'
import { when, type ArchiveItem, type Info, type Task } from './model'
import { Modal, Close } from './ui'
import './SavedPairs.css'

const cap = 12
const token = /^[0-9a-f]{24}$/
export function pairScope(view: string, access?: Info) {
  if (!token.test(view)) return ''
  if (
    access?.role === 'local' &&
    access.transport === 'local' &&
    access.account?.state === 'ready' &&
    access.account.stamp === view
  )
    return 'orbit.pairs.local.' + view
  if (
    access?.role === 'mobile' &&
    access.transport === 'tailnet' &&
    access.view === view &&
    (access.verification === 'device' || access.verification === 'chatgpt')
  )
    return 'orbit.pairs.' + access.verification + '.' + view
  return ''
}

// Keep only an ordered pair of opaque snapshot ids and content fingerprints.
// All display fields and image URLs must come from the live scoped archive.
export const stamp = (p: ArchiveItem) => p.id + p.snapshot.digest
type Pair = [string, string]
const keyOf = ([a, b]: Pair) => (a < b ? a + b : b + a)
function valid(row: unknown): row is Pair {
  return (
    Array.isArray(row) &&
    row.length === 2 &&
    row.every((x) => typeof x === 'string' && /^[0-9a-f]{48}$/.test(x)) &&
    row[0].slice(0, 24) !== row[1].slice(0, 24)
  )
}
function read(scope: string): Pair[] | null {
  if (!scope) return null
  try {
    const raw = localStorage.getItem(scope)
    if (raw === null) return []
    if (raw.length > cap * 112) return null
    const rows = JSON.parse(raw)
    return Array.isArray(rows) &&
      rows.length <= cap &&
      rows.every(valid) &&
      new Set(rows.map(keyOf)).size === rows.length
      ? rows
      : null
  } catch {
    return null
  }
}

type Props = {
  scope: string
  photos: Map<string, ArchiveItem>
  tasks: Map<string, Task>
  projects: Map<string, string>
  pair?: ArchiveItem[]
  children?: ReactNode
  restore: (images: ArchiveItem[]) => void
}
const unavailable = '浏览器存储不可用，请检查网站数据权限。'
export function SavedPairs({ scope, photos, tasks, projects, pair, restore, children }: Props) {
  const { view, imageUrl } = useFeed()
  const [rows, setRows] = useState(() => read(scope))
  const [open, show] = useState(false)
  const [remove, ask] = useState<Pair | 'all'>()
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const request = useRef<AbortController | null>(null)
  const latest = useRef({ photos, tasks, projects })
  useLayoutEffect(() => {
    latest.current = { photos, tasks, projects }
  }, [photos, tasks, projects])
  const selected: Pair | undefined = pair?.length === 2 ? [stamp(pair[0]), stamp(pair[1])] : undefined
  const existing = selected && rows?.find((row) => keyOf(row) === keyOf(selected))
  const same = existing && existing[0] === selected?.[0]
  const full = rows?.length === cap && !existing
  function stop() {
    request.current?.abort()
    request.current = null
    wait(false)
  }
  function close() {
    stop()
    ask(undefined)
    show(false)
    report('')
  }
  useLayoutEffect(() => {
    if (!scope) return
    function refresh(event: StorageEvent) {
      if (event.key !== scope && event.key !== null) return
      stop()
      ask(undefined)
      report('')
      setRows(read(scope))
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [scope])
  // Only changes to this selection or grant invalidate work in flight. A
  // background poll for unrelated tasks can replace the archive maps.
  useLayoutEffect(() => {
    report('')
    wait(false)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [scope, selected?.[0], selected?.[1]])
  if (!scope || !rows)
    return pair ? (
      <div className="sp-bar sp-disabled">
        <span>{scope ? unavailable : '当前仅可临时对比，无法核实账号或归档范围。'}</span>
        {children}
      </div>
    ) : null
  if (!pair && !rows.length) return null
  const current = rows
  function resolve(row: Pair, library = { photos, tasks, projects }) {
    const found = row.flatMap((id) => {
      const p = library.photos.get(id.slice(0, 24))
      return p &&
        token.test(p.id) &&
        token.test(p.snapshot.digest) &&
        stamp(p) === id &&
        library.projects.has(p.project) &&
        library.tasks.get(p.task)?.project === p.project
        ? [p]
        : []
    })
    return found.length === 2 ? found : undefined
  }
  function update(next?: Pair[]) {
    const actual = read(scope)
    ask(undefined)
    if (JSON.stringify(actual) !== JSON.stringify(current)) {
      setRows(actual)
      report('保存列表已变化，请重新核对。')
      return false
    }
    if (!next) return true
    try {
      if (next.length) localStorage.setItem(scope, JSON.stringify(next))
      else localStorage.removeItem(scope)
      setRows(next)
      report('')
      if (!next.length) close()
      return true
    } catch {
      report(unavailable)
      return false
    }
  }
  async function check(row: Pair, save: boolean) {
    if (request.current || !valid(row)) return
    const images = resolve(row)
    if (!images) return report('快照已变化，请重新选择。')
    const controller = new AbortController()
    request.current = controller
    const timer = setTimeout(() => controller.abort(), 9000)
    wait(true)
    report('')
    try {
      await Promise.all(
        images.map(async (p) => {
          const response = await fetch(imageUrl(p.id, 'tile'), {
            headers: { 'X-Orbit-View': view },
            cache: 'no-store',
            signal: controller.signal,
          })
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw Error()
          const image = await createImageBitmap(await response.blob())
          image.close()
        }),
      )
      const checked = resolve(row, latest.current)
      if (controller.signal.aborted || !checked) throw Error()
      if (save) {
        if (!same && !full) update([row, ...current.filter((item) => keyOf(item) !== keyOf(row))])
      } else if (update()) {
        close()
        restore(checked)
      }
    } catch {
      if (request.current === controller) report('无法核实两张快照，请检查连接和图片权限后重试。')
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        wait(false)
      }
    }
  }
  const list = (
    <button
      className="sp-open"
      onClick={() => {
        setRows(read(scope))
        report('')
        show(true)
      }}
      aria-label="已存对比"
      disabled={busy}
    >
      <BookMarked size={15} />
      已存对比 <b>{rows.length}</b>
    </button>
  )
  const issue = error && (
    <span role="status" className="sp-error">
      <CircleAlert size={15} />
      {error}
    </span>
  )
  const dialog = open && (
    <Modal className="sp-modal" label="已存对比" close={() => (remove ? ask(undefined) : close())}>
      <section>
        <header>
          <BookMarked size={20} />
          <h2>已存对比</h2>
          <small>
            {rows.length} / {cap}
          </small>
          <Close action={close} label="关闭已存对比" />
        </header>
        <p>仅在此浏览器保存 A/B 顺序，不同步。移除记录不会删除快照。</p>
        {issue}
        <div className="sp-list">
          {rows.map((row, i) => {
            const images = resolve(row)
            return (
              <article className="sp-row" key={row.join('')}>
                <button
                  className="sp-restore"
                  aria-label={'打开对比 ' + (i + 1)}
                  disabled={!images || busy || !!remove}
                  onClick={() => check(row, false)}
                >
                  {images ? (
                    images.map((photo, index) => (
                      <span className="sp-shot" key={photo.id}>
                        <span>
                          <Picture photo={photo} small />
                          <b>{index ? 'B' : 'A'}</b>
                        </span>
                        <span>
                          <strong>{photo.name}</strong>
                          <small>
                            {projects.get(photo.project)} · 第 {tasks.get(photo.task)!.number} 轮
                          </small>
                          <small>
                            {version(photo)} · {shortDate(photo.snapshot.captured)}{' '}
                            {when(photo.snapshot.captured)}
                          </small>
                        </span>
                      </span>
                    ))
                  ) : (
                    <span className="sp-missing">
                      <ImageOff size={17} />
                      快照缺失或已变化，暂时无法打开。
                    </span>
                  )}
                  {images && <ChevronRight size={18} />}
                </button>
                <button
                  className="sp-trash"
                  aria-label={'移除对比 ' + (i + 1)}
                  disabled={busy || !!remove}
                  onClick={() => ask(row)}
                >
                  <Trash2 size={16} />
                </button>
              </article>
            )
          })}
        </div>
        <footer>
          {remove ? (
            <>
              <strong>
                {remove === 'all'
                  ? '清空此账号的 ' + rows.length + ' 组对比？'
                  : '移除第 ' + (rows.indexOf(remove) + 1) + ' 组对比？'}
              </strong>
              <button className="secondary" onClick={() => ask(undefined)}>
                取消
              </button>
              <button
                className="primary"
                onClick={() => update(remove === 'all' ? [] : rows.filter((row) => row !== remove))}
              >
                {remove === 'all' ? '确认清空' : '确认移除'}
              </button>
            </>
          ) : (
            <>
              <span>{busy ? '正在核对两张快照…' : '点击图片，按原顺序打开'}</span>
              <button className="text-link" disabled={busy || !rows.length} onClick={() => ask('all')}>
                清空记录
              </button>
            </>
          )}
        </footer>
      </section>
    </Modal>
  )
  return (
    <>
      {pair ? (
        <div className="sp-bar">
          <span>
            {full ? (
              '已存满 12 组，请先移除一组。'
            ) : (
              <>
                仅此浏览器，不同步<i> · </i>
                <span>当前账号最多 {cap} 组</span>
              </>
            )}
          </span>
          {rows.length > 0 && list}
          <button
            className="sp-save"
            data-saved={!!same}
            disabled={busy || !selected || same || full || !resolve(selected)}
            onClick={() => selected && check(selected, true)}
          >
            {same ? <Check size={15} /> : <BookmarkPlus size={15} />}
            {same ? '已保存' : existing ? '更新顺序' : busy && !open ? '核对中…' : '保存对比'}
          </button>
          {children}
          {!open && issue}
        </div>
      ) : (
        list
      )}
      {dialog}
    </>
  )
}
