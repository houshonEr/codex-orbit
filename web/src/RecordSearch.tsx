import { projectTitle } from './ProjectTitle'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, CircleHelp, SearchCheck, RotateCw, TextSearch, ArrowRight } from 'lucide-react'
import { useFeed } from './feed'
import type { Board, Task, Detail, Project } from './model'
import { Close, Empty, Modal, Spinner } from './ui'
import './RecordSearch.css'

// A→B→A is three different visits. A late result must never become current
// merely because its text happens to match the input again.
type Reply = { visit: object; board: Board; ids?: Set<string> }
export function useRecordSearch(query: string, board: Board) {
  const { api, view } = useFeed()
  const [attempt, again] = useState(0)
  const visit = useMemo(() => ({ query, api, view, attempt }), [query, api, view, attempt])
  const [reply, accept] = useState<Reply>()
  const refresh = useRef<((b: Board) => void) | null>(null)
  useEffect(() => {
    if (!visit.query) return
    let disposed = false,
      queued: Board | undefined,
      active: AbortController | undefined
    let timer: number, deadline: number
    async function read() {
      if (!queued || disposed) return
      const current = queued
      queued = undefined
      const controller = new AbortController()
      active = controller
      deadline = window.setTimeout(() => controller.abort(), 12000)
      try {
        const ids = await visit.api<string[]>('search', { q: visit.query }, controller.signal)
        if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || controller.signal.aborted)
          throw new Error()
        if (!disposed) {
          const found = new Set(ids)
          const visible = current.tasks.filter((t) => found.has(t.id)).map((t) => t.id)
          accept({ visit, board: current, ids: new Set(visible) })
        }
      } catch {
        if (!disposed) accept({ visit, board: current })
      } finally {
        clearTimeout(deadline)
        active = undefined
        if (!disposed && queued) void read()
      }
    }
    // Coalesce board polls instead of cancelling a slow search every 4 s.
    refresh.current = (snapshot) => {
      queued = snapshot
      if (!active) {
        clearTimeout(timer)
        timer = window.setTimeout(read, 160)
      }
    }
    return () => {
      disposed = true
      clearTimeout(timer)
      clearTimeout(deadline)
      refresh.current = null
      active?.abort()
    }
  }, [visit])
  useEffect(() => {
    refresh.current?.(board)
  }, [board, visit])
  const current = reply?.visit === visit ? reply : undefined
  const waiting = !!query && current?.board !== board
  const hits = useMemo(() => {
    if (!current?.ids) return
    if (!waiting) return current.ids
    // While refreshing, retain only the exact unchanged records already matched.
    const old = new Map(current.board.tasks.filter((t) => current.ids!.has(t.id)).map((t) => [t.id, t]))
    const projects = new Map(current.board.projects.map((p) => [p.id, p.name]))
    const same = new Set(board.projects.filter((p) => projects.get(p.id) === p.name).map((p) => p.id))
    return new Set(
      board.tasks
        .filter((t) => {
          const previous = old.get(t.id)
          return (
            previous?.rev &&
            previous.rev === t.rev &&
            previous.thread === t.thread &&
            previous.project === t.project &&
            previous.number === t.number &&
            previous.started === t.started &&
            previous.title === t.title &&
            previous.updated === t.updated &&
            same.has(t.project)
          )
        })
        .map((t) => t.id),
    )
  }, [current, board, waiting])
  return { hits, waiting, visit, failed: !!query && !waiting && !hits, retry: () => again((n) => n + 1) }
}

export function SearchStatus({
  search,
  total,
}: {
  search: ReturnType<typeof useRecordSearch>
  total: number
}) {
  const { waiting, visit, retry, failed } = search
  const [delayed, slow] = useState<object>()
  useEffect(() => {
    if (!waiting) return
    const id = window.setTimeout(() => slow(visit), 1500)
    return () => {
      clearTimeout(id)
      slow(undefined)
    }
  }, [waiting, visit])
  useEffect(() => {
    const move = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        !['ArrowDown', 'ArrowUp'].includes(e.key) ||
        !(e.target instanceof HTMLElement) ||
        document.querySelector('dialog[open]')
      )
        return
      const input = document.querySelector<HTMLInputElement>('.search-input input')
      const selector = e.target.matches('.rs-match') ? '.rs-match' : '.stretch'
      const options = Array.from(document.querySelectorAll<HTMLButtonElement>('.records .task ' + selector))
      const position = options.indexOf(e.target as HTMLButtonElement)
      if (position < 0 && e.target !== input) return
      const dest =
        e.key === 'ArrowDown' ? options[position + 1] : position === 0 ? input : options[position - 1]
      if (!dest) return
      e.preventDefault()
      dest.focus({ preventScroll: true })
      if (dest !== input) dest.scrollIntoView({ block: 'center' })
    }
    document.addEventListener('keydown', move)
    return () => document.removeEventListener('keydown', move)
  }, [])
  if (failed)
    return (
      <div role="alert" className="rs-error">
        <Empty
          icon={CircleHelp}
          title="搜索暂时不可用"
          text="未能取得搜索结果。请检查电脑连接，再用原关键词重试。"
        >
          <button className="secondary" onClick={retry}>
            <RotateCw size={15} />
            重新搜索
          </button>
        </Empty>
      </div>
    )
  if (waiting)
    return (
      <div className="rs-wait">
        <Spinner
          label={
            delayed === visit
              ? '仍在等待电脑返回结果…'
              : total
                ? '正在核对最新记录'
                : '正在搜索请求、进展和结果'
          }
        />
        {delayed === visit && (
          <button className="secondary" onClick={retry}>
            <RotateCw size={15} />
            重新搜索
          </button>
        )}
      </div>
    )
  if (!total)
    return (
      <span className="rs-announcement" role="status">
        检索完成，0 条记录。
      </span>
    )
  return (
    <div role="status" className="rs-guide">
      <TextSearch size={16} />
      <span className="rs-announcement">检索到 {total} 条任务。</span>
      <span>{terms(visit.query).length > 1 ? '关键词需全部出现。' : ''}点开匹配标签，可核对原文片段。</span>
    </div>
  )
}

const terms = (q: string) => Array.from(new Set(q.toLowerCase().split(/\s+/u).filter(Boolean)))
type Field = [string, string[]]
type Match = { name: string; before: string; marked: string; after: string }
function locations(query: string, task: Task, project: Project) {
  const visible = [
    ['标题', task.title],
    ['项目', project.name],
    ['摘要', task.summary],
    ['当前步骤', task.step ?? ''],
    ['图片名', task.cover?.name ?? ''],
  ]
  const keys = terms(query),
    missing = new Set(keys)
  const labels: string[] = []
  for (const [name, value] of visible) {
    const text = value.toLowerCase()
    const matches = keys.filter((k) => text.includes(k))
    if (matches.length) labels.push(name)
    matches.forEach((k) => missing.delete(k))
  }
  if (missing.size) labels.push('详情匹配')
  return labels
}

// Read just the selected record. Keep one small extract per matching field,
// never the response object, original files, image URLs or absolute paths.
function excerpts(query: string, task: Task, project: Project, d: Detail) {
  if (
    d.id !== task.id ||
    d.thread !== task.thread ||
    d.started !== task.started ||
    d.project !== task.project ||
    d.number !== task.number ||
    d.updated !== task.updated ||
    d.title !== task.title ||
    d.state !== task.state ||
    (d.rev !== undefined && d.rev !== task.rev)
  )
    return
  const fields: Field[] = [
    ['标题', [d.title]],
    ['项目', [project.name]],
    ['任务请求', d.requests.map((x) => x.text)],
    ['进展', d.notes.map((x) => x.text)],
    ['结果', [d.result]],
    ['计划', d.plan.map((x) => x.text)],
    ['改动文件', d.changes.map((x) => x.name)],
    ['图片名', d.images.map((x) => x.name)],
    ['成果文件', d.artifacts.map((x) => x.relative)],
    ['对话名称', [d.conversation]],
  ]
  const words = terms(query)
  const rows: Match[] = []
  for (const [name, sources] of fields) {
    for (const raw of sources) {
      if (!raw) continue
      const text =
        /文件|图片名/.test(name) && /^(?:[a-z]:|[\\/])/i.test(raw) ? raw.split(/[\\/]/).at(-1)! : raw
      const folded = text.toLowerCase()
      const word = words.find((k) => folded.includes(k))
      if (!word) continue
      const index = folded.indexOf(word)
      const start = Math.max(0, index - 29)
      const end = index + word.length
      if (text.slice(index, end).toLowerCase() !== word) continue
      rows.push({
        name,
        before: (start ? '…' : '') + text.slice(start, index),
        marked: text.slice(index, end),
        after: text.slice(end, end + 52) + (text.length > end + 52 ? '…' : ''),
      })
      break
    }
  }
  return rows
}
type Props = { query: string; task: Task; project: Project; open: () => void }
export function RecordMatch(props: Props) {
  const { query, task, project } = props
  const labels = useMemo(() => locations(query, task, project), [query, task, project])
  const [shown, show] = useState(false)
  return (
    <>
      <button
        type="button"
        className="rs-match"
        aria-haspopup="dialog"
        aria-label={'核对命中 · ' + task.title + ' · ' + labels.join('、')}
        onClick={() => show(true)}
      >
        <SearchCheck size={15} aria-hidden="true" />
        <span>{labels.join(' · ')}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      {shown && <Evidence {...props} close={() => show(false)} />}
    </>
  )
}
function Evidence({ query, task, project, open, close }: Props & { close: () => void }) {
  const { api } = useFeed()
  const [round, retry] = useState(0)
  const [result, set] = useState<Match[] | 'changed' | 'failed'>()
  useEffect(() => {
    const ctl = new AbortController()
    const timer = window.setTimeout(() => ctl.abort(), 10000)
    let live = true
    void api<Detail>('task/' + encodeURIComponent(task.id), undefined, ctl.signal)
      .then((detail) => {
        if (live) set(excerpts(query, task, project, detail) ?? 'changed')
      })
      .catch(() => {
        if (live) set('failed')
      })
      .finally(() => clearTimeout(timer))
    return () => {
      live = false
      clearTimeout(timer)
      ctl.abort()
    }
  }, [api, query, round, task.id, task.rev, project.name])
  return (
    <Modal close={close} label="核对命中" className="popup rs-dialog">
      <div className="popup-inside">
        <header>
          <h2>
            <TextSearch size={20} />
            核对命中
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body rs-body">
          <div className="rs-id">
            <span>
              {projectTitle(project)} · 第 {task.number} 轮
            </span>
            <strong>{task.title}</strong>
          </div>
          <div className="rs-query">
            搜索词 <bdi>{query}</bdi>
          </div>
          {!result ? (
            <Spinner label="正在核对这一轮任务" />
          ) : result === 'failed' ? (
            <div role="alert">
              暂时无法核对这一轮任务。
              <button
                className="secondary"
                onClick={() => {
                  set(undefined)
                  retry((n) => n + 1)
                }}
              >
                重试
              </button>
            </div>
          ) : result === 'changed' ? (
            <p role="status">任务已更新，请关闭后重新核对。</p>
          ) : result.length ? (
            <>
              <ul className="rs-excerpts">
                {result.map((row) => (
                  <li key={row.name}>
                    <b>{row.name}</b>
                    <p>
                      {row.before}
                      <mark>{row.marked}</mark>
                      {row.after}
                    </p>
                  </li>
                ))}
              </ul>
              <small>每类展示一处匹配，可打开任务查看上下文。</small>
            </>
          ) : (
            <p role="status">当前详情中未能核实相同的文字片段。</p>
          )}
        </div>
        <footer>
          <button className="secondary" onClick={close}>
            返回结果
          </button>
          <button
            className="primary"
            disabled={!Array.isArray(result)}
            onClick={() => {
              close()
              open()
            }}
          >
            打开任务 <ArrowRight size={15} />
          </button>
        </footer>
      </div>
    </Modal>
  )
}
