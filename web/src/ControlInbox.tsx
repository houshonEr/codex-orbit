import { projectTitle } from './ProjectTitle'
import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Inbox,
  Link2,
  MessagesSquare,
  MessageCircleQuestion,
  Monitor,
  RotateCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  X,
} from 'lucide-react'
import { type Board, when } from './model'
import { type InboxItem } from './controlState'
import { Deadline, type DialogueItem } from './DialogueDeadline'
import { ProjectMark, Spinner } from './ui'
import { Choice, OrbitPlate } from './ControlParts'
import './ControlInbox.css'

const categories = { all: '全部', approve: '待审批', answer: '待答复', join: '需接入' }
const icons = { approve: ShieldCheck, answer: MessageCircleQuestion, join: Link2 }
export const inboxSources = {
  dialogue: '文字对话',
  desktop: 'Codex 桌面',
  control: '星轨控制',
  terminal: '共享终端',
  background: 'Codex 后台',
}
const sourceIcons = {
  dialogue: MessagesSquare,
  desktop: Monitor,
  control: SlidersHorizontal,
  terminal: SquareTerminal,
  background: Server,
}
type Source = keyof typeof inboxSources
export type InboxFilter = {
  query: string
  project: string
  source?: Source | ''
  category: keyof typeof categories
  item?: InboxItem | DialogueItem
  reviewed?: string[]
}
const initial: InboxFilter = { query: '', project: '', category: 'all' }
type Change = (filter?: InboxFilter) => void
const fold = (s: string) => s.normalize('NFKC').toLowerCase()
const hint = '用空格或中点组合，如「桌面 · 图例 第3轮」。不查审批正文。'

// A round qualifier always refers to the actual turn. Bare numbers can
// still match ordinary text, but never part of another turn number.
function terms(query: string) {
  const words = fold(query)
    .replace(/(^|[\s·・])(?:第\s*)?(\d+)\s*轮(?=$|[\s·・])/g, '$1第$2轮')
    .split(/[\s·・]+/u)
    .filter(Boolean)
  return [...new Set(words)].map((word) => {
    const round = /^第(\d+)轮$/.exec(word)?.[1]
    return { word, round: round?.replace(/^0+(?=\d)/, ''), numeric: /^\d+$/.test(word) }
  })
}

export function InboxEntry({ count, show, busy }: { count: number; show: Change; busy: boolean }) {
  return (
    <button
      className="secondary ib-open"
      aria-label="审批与待办"
      disabled={busy}
      data-waiting={!!count}
      onClick={() => show(initial)}
    >
      <Inbox size={16} />
      审批与待办<b>{count}</b>
    </button>
  )
}
export function inboxRows(board: Board, filter: InboxFilter, items?: (InboxItem | DialogueItem)[]) {
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const tasks = new Map<string, Board['tasks'][number] | undefined>()
  for (const t of board.tasks) tasks.set(t.id, tasks.has(t.id) || t.archived ? undefined : t)
  const words = terms(filter.query)
  const valid = (items ?? []).flatMap((item) => {
    const project = projects.get(item.project)
    if (!project) return []
    const t = tasks.get(item.task)
    const task = t?.project === project.id ? t : undefined
    const title =
      task?.title ||
      (item.source === 'dialogue'
        ? '文字对话等你回复'
        : item.kind === 'approval'
          ? '核对本次操作请求'
          : '答复当前任务的问题')
    return [{ item, project, task, title }]
  })
  const matches = valid.filter(({ item, project, title, task }) => {
    if (filter.project && filter.project !== project.id) return false
    if (!words.length) return true
    // Match only the task summary fields already available here. Keeping
    // each field separate prevents the end of one from completing another.
    const fields = [
      project.name,
      title,
      task?.step ?? '',
      inboxSources[item.source],
      categories[item.action],
      item.action === 'join' ? (item.kind === 'approval' ? '审批' : '答复') : '',
    ].map((field) => fold(field).replace(/\s+/g, ''))
    return words.every(({ word, round, numeric }) =>
      round
        ? round === String(task?.number)
        : (numeric && word === String(task?.number)) || fields.some((field) => field.includes(word)),
    )
  })
  const found = matches.filter(({ item }) => !filter.source || item.source === filter.source)
  const category = ({ item }: (typeof matches)[number]) =>
    filter.category === 'all' || filter.category === item.action
  const counts = new Map<Source, number>()
  for (const row of matches) {
    const key = row.item.source
    if (category(row)) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const rows = found
    .filter(category)
    .sort(
      (a, b) =>
        Number(b.item.source === 'dialogue') - Number(a.item.source === 'dialogue') ||
        Number(a.item.action === 'join') - Number(b.item.action === 'join') ||
        (a.item.created || Infinity) - (b.item.created || Infinity),
    )
  return { valid, found, rows, counts }
}

export function InboxList({
  items,
  homeNames,
  board,
  loaded,
  offline,
  read,
  fresh,
  filter,
  change,
}: {
  items?: (InboxItem | DialogueItem)[]
  homeNames?: (id: string, name: string) => string
  board: Board
  loaded: boolean
  offline: boolean
  read: () => void
  fresh: boolean
  filter: InboxFilter
  change: Change
}) {
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const prefix = useId()
  useEffect(() => {
    if (homeNames) heading.current?.focus({ preventScroll: true })
  }, [])
  const update = (value: Partial<InboxFilter>) => change({ ...filter, ...value })
  const { valid, found, rows, counts } = inboxRows(board, filter, items)
  const selected = board.projects.find((p) => p.id === filter.project)
  const scoped = homeNames && selected
  const filtered = !!(filter.query || filter.source || filter.project || filter.category !== 'all')
  const sources = new Set(valid.map((r) => r.item.source))
  const projects = new Set(valid.map((r) => r.project.id))
  const reset = (
    <button
      className="text-link"
      onClick={() => {
        change(initial)
        search.current?.focus()
      }}
    >
      重置筛选
    </button>
  )
  function move(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      update({ query: '' })
      search.current?.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    const options = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('.ib-view:not(:disabled)') ?? [],
    )
    if (!options.length) return
    e.preventDefault()
    const i = options.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowUp' && i === 0) search.current?.focus()
    else
      options[
        e.key === 'ArrowDown' ? Math.min(i + 1, options.length - 1) : i === -1 ? options.length - 1 : i - 1
      ]?.focus()
  }
  return (
    <div className="content subpage ct-page hb-page ib-page" data-home-list={!!homeNames}>
      <header className="ct-hero ib-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" /> REVIEW DESK
          </span>
          <h1 tabIndex={-1} ref={heading}>
            审批与待办
          </h1>
          <span className="ct-note">
            {loaded
              ? scoped
                ? '所选项目 · ' + valid.filter((r) => r.project.id === filter.project).length + ' 项待处理'
                : valid.length + ' 项待处理 · ' + projects.size + ' 个项目'
              : '正在同步待办'}
          </span>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          <button className="secondary" onClick={() => change()}>
            <ArrowLeft size={15} />
            {homeNames ? '返回任务台' : '返回控制'}
          </button>
          <button className="icon-btn" aria-label="同步待办" onClick={read}>
            <RotateCw size={17} />
          </button>
        </div>
      </header>
      {offline && (
        <p className="ct-alert" role="alert">
          <CircleAlert size={16} />
          暂时无法同步待办。已暂停操作，连接恢复后将重新核对。
        </p>
      )}
      <div className="ib-columns">
        <aside className="ct-panel ib-aside">
          <h2>
            <Inbox size={17} />
            待办分类
          </h2>
          <div className="ib-tabs" role="group" aria-label="按待办类型筛选">
            {(Object.keys(categories) as InboxFilter['category'][]).map((key) => {
              const Icon = key === 'all' ? Inbox : icons[key]
              return (
                <button
                  key={key}
                  data-action={key}
                  aria-label={categories[key]}
                  aria-pressed={filter.category === key}
                  onClick={() => update({ category: key })}
                >
                  <Icon size={17} />
                  {categories[key]}
                  <b>{found.filter((r) => key === 'all' || r.item.action === key).length}</b>
                </button>
              )
            })}
          </div>
          <p className="ct-note">打开时重新核对原请求。每项单独处理，接入任务不会替你批准或答复。</p>
        </aside>
        <section className="ct-stack ib-main">
          <div className="hb-tools ib-tools">
            <div className="pk-search">
              <Search size={16} />
              <input
                type="search"
                placeholder="搜索项目、任务、步骤、来源或轮次"
                aria-label="搜索待办"
                aria-describedby={prefix + '-hint'}
                autoComplete="off"
                value={filter.query}
                ref={search}
                onChange={(e) => update({ query: e.target.value })}
                onKeyDown={move}
              />
              {filter.query && (
                <button
                  className="icon-btn"
                  aria-label="清空搜索"
                  onClick={() => {
                    update({ query: '' })
                    search.current?.focus()
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
            <Choice title="筛选待办项目" selected={filter.project} select={(id) => update({ project: id })}>
              <option value="">全部项目</option>
              {filter.project && !selected && (
                <option value={filter.project} disabled>
                  原项目已不可用
                </option>
              )}
              {board.projects
                .filter((p) => p.id === filter.project || projects.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {projectTitle(p)}
                  </option>
                ))}
            </Choice>
            <Choice
              title="筛选待办来源"
              selected={filter.source ?? ''}
              select={(source) => update({ source: source as InboxFilter['source'] })}
            >
              <option value="">全部来源</option>
              {(Object.keys(inboxSources) as Source[])
                .filter((source) => sources.has(source) || source === filter.source)
                .map((source) => (
                  <option key={source} value={source}>
                    {inboxSources[source]} · {counts.get(source) ?? 0}
                  </option>
                ))}
            </Choice>
          </div>
          <div className="ib-summary ct-note">
            <span id={prefix + '-hint'} hidden={filtered}>
              {hint}
            </span>
            {filtered && loaded && !offline && (
              <>
                <span role="status">
                  匹配 {rows.length} 项{selected && ' · ' + projectTitle(selected)}
                </span>
                {reset}
              </>
            )}
          </div>
          {!loaded && !offline && <Spinner label="正在同步待办" />}
          <div ref={list} className="ib-list" onKeyDown={move}>
            {rows.map(({ item, project, task, title }, index) => {
              const Icon = icons[item.action]
              const Origin = sourceIcons[item.source]
              const id = prefix + '-' + index
              const label =
                item.action === 'approve' ? '查看审批' : item.action === 'answer' ? '查看问题' : '查看接入'
              return (
                <article
                  className="ct-panel ib-item"
                  data-source={item.source}
                  data-action={item.action}
                  key={item.id}
                >
                  <div className="ct-between">
                    <span className="hb-project" id={id + '-project'}>
                      <ProjectMark project={project} />
                      {projectTitle(project)}
                    </span>
                    {item.source === 'dialogue' ? (
                      <Deadline deadline={item.deadline} />
                    ) : (
                      <b className="ib-tag">
                        <Icon size={14} />
                        {item.action === 'join'
                          ? item.kind === 'approval'
                            ? '需接入 · 审批'
                            : '需接入 · 答复'
                          : categories[item.action]}
                      </b>
                    )}
                  </div>
                  <h2>{title}</h2>
                  <div className="ct-between ib-foot">
                    <span className="ct-note ib-context" id={id + '-source'}>
                      <span>
                        <Origin size={14} aria-hidden />
                        {inboxSources[item.source]}
                      </span>
                      {task && <span>第 {task.number} 轮</span>}
                      {item.created > 0 && <span>{when(item.created)}</span>}
                    </span>
                    <button
                      className="secondary ib-view"
                      disabled={!fresh}
                      aria-label={label + ' · ' + title}
                      aria-describedby={id + '-project ' + id + '-source'}
                      onClick={() => update({ item })}
                    >
                      {label}
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
          {loaded && !offline && !rows.length && (
            <div className="ct-panel hb-empty">
              <CheckCircle2 size={28} />
              <h2>{!items ? '当前服务未提供待办' : valid.length ? '暂无匹配待办' : '暂无待办'}</h2>
              <p className="ct-note">
                {valid.length ? '可减少关键词或切换来源。' : '有新的审批或问题时会显示在这里。'}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
