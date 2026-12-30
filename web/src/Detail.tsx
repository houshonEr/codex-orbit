import { ContinueTask } from './CommandLinks'
import { useFeed } from './feed'
import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {
  Activity,
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  Clock3,
  Copy,
  File,
  FileDiff,
  Flag,
  FolderOpen,
  ListChecks,
  ListFilter,
  MessageSquareText,
  MessagesSquare,
  Radio,
  ScanSearch,
  ScrollText,
  Smartphone,
  Target,
  Terminal,
  Timer,
  UserRound,
} from 'lucide-react'
import {
  copyText,
  date,
  elapsed,
  fullDate,
  projectFor,
  relative,
  states,
  when,
  type Detail,
  type Note,
  type Photo,
  type Tab,
  type Task,
  type TaskActions,
} from './model'
import { Close, Empty, Modal, ProjectLabel, SaveButton, Spinner, StateBadge, StateGlyph } from './ui'
import TaskLink from './TaskLink'
import Gallery, { ImageStrip } from './Gallery'
import { TaskArchive, type ArchiveControl } from './Storage'
import Trace, { ActivityOverview } from './Trace'
import { ReplyReader } from './ReplyReader'
import './brief.css'

export function Rich({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          a({ href, children }) {
            if (!href?.match(/^https?:\/\//i)) return <span className="file-ref">{children}</span>
            return (
              <a href={href} rel="noreferrer noopener" target="_blank">
                {children}
                <ArrowUpRight size={12} />
              </a>
            )
          },
          img({ alt }) {
            return <span className="file-ref">{alt || '图片'}</span>
          },
          table({ children }) {
            return (
              <div className="table-wrap">
                <table>{children}</table>
              </div>
            )
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  )
}

function Original({ entries }: { entries: Note[] }) {
  if (!entries.length) return null
  return (
    <details className="requests">
      <summary>
        <UserRound size={16} />
        原始请求{entries.length > 1 && <span>{entries.length}</span>}
        <ChevronRight size={16} />
      </summary>
      {entries.map((m, i) => (
        <div className="request" key={i}>
          {i > 0 && <h4>补充 · {when(m.time)}</h4>}
          <p>{m.text}</p>
        </div>
      ))}
    </details>
  )
}

function PlanMeter({ detail: d }: { detail: Detail }) {
  const total = d.plan.length
  const done = d.plan.filter((p) => p.status === 'completed').length
  if (!total) return null
  return (
    <span
      className="plan-meter"
      aria-label="计划已完成"
      role="progressbar"
      aria-valuenow={done}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuetext={`已完成 ${done} 项，共 ${total} 项`}
    >
      <span aria-hidden className={total > 18 ? 'continuous' : ''}>
        {total <= 18 ? (
          d.plan.map((p, i) => (
            <i
              key={i}
              className={p.status === 'completed' ? 'done' : isActiveStep(d, p.status) ? 'current' : ''}
            />
          ))
        ) : (
          <i className="done" style={{ flexBasis: (done / total) * 100 + '%' }} />
        )}
      </span>
      <b>
        {done} / {total}
      </b>
    </span>
  )
}

function isActiveStep(detail: Detail, status: string) {
  return detail.state === 'running' && (status === 'in_progress' || status === 'inProgress')
}

function TaskBrief({ detail: d, openPlan }: { detail: Detail; openPlan: () => void }) {
  const digest = d.digest
  const plan = !!d.plan.length
  const goal = digest?.goal
  const changes = digest?.changes ?? d.highlights.slice(0, 3)
  const checks = digest?.verification ?? []
  const pending = digest?.pending ?? []
  const points = changes.length + checks.length + pending.length
  // A short answer reads better in full. Live questions stay next to their original wording.
  const show = d.result.length >= 90 && (points > 1 || (points > 0 && d.result.length > 260))
  if (!show && !plan) return null
  const rows = [
    { icon: Target, label: '目标', lines: goal && goal !== d.title ? [goal] : [] },
    { icon: FileDiff, label: d.files ? '核心改动' : '结果要点', lines: changes },
    { icon: ScanSearch, label: '验证记录', lines: checks },
    { icon: Flag, label: '待办与问题', lines: pending, attention: true },
  ]
  return (
    <section className="result-summary task-brief" aria-label={show ? '任务摘要' : '计划进度'}>
      {show && (
        <>
          <div className="detail-heading">
            <h3>
              <ListFilter size={17} />
              任务摘要
            </h3>
            <span>本机提取</span>
          </div>
          <dl>
            {rows
              .filter((r) => r.lines.length)
              .map(({ icon: Icon, label, lines, attention }) => (
                <div key={label} className={attention ? 'brief-attention' : ''}>
                  <dt>
                    <Icon size={14} />
                    {label}
                  </dt>
                  <dd>
                    {lines.map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                  </dd>
                </div>
              ))}
          </dl>
        </>
      )}
      {plan && (
        <button className="brief-plan" onClick={openPlan}>
          <span>
            <ListChecks size={16} />
            计划进度
            <PlanMeter detail={d} />
            <ChevronRight size={15} />
          </span>
          {d.brief?.stage && (
            <span className="brief-stage">
              <CircleDot size={14} />
              {d.brief.stage}
            </span>
          )}
        </button>
      )}
    </section>
  )
}

function Progress({ detail: d }: { detail: Detail }) {
  const [ascending, order] = useState(false)
  const notes = d.notes.map((m, i) => ({ ...m, step: i + 1 }))
  const first = { text: '收到任务请求', time: d.started, step: 0, kind: 'start' }
  const last = {
    text:
      d.state === 'done'
        ? '本轮已完成'
        : d.state === 'unknown'
          ? '未记录结束事件，状态待确认'
          : '任务' + states[d.state],
    time: d.end || d.updated,
    step: -1,
    kind: 'end',
  }
  const followups = d.requests.slice(1).map((m, i) => ({ ...m, step: d.notes.length + 1 + i, kind: 'user' }))
  const events = [
    first,
    ...[...notes, ...followups].sort((a, b) => a.time - b.time),
    ...(d.state === 'running' ? [] : [last]),
  ]
  const jump = (i: number) => {
    const point = document.getElementById('note-' + (i + 1))
    point?.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
    point?.animate([{ backgroundColor: '#e0eddd' }, { backgroundColor: 'transparent' }], { duration: 2200 })
  }
  return (
    <section className="progress-content">
      <Trace detail={d} jump={jump} />
      {!!d.plan.length && (
        <div className="task-plan">
          <h3>
            <ListChecks size={17} />
            任务计划
            <PlanMeter detail={d} />
          </h3>
          {d.plan.map((p, i) => {
            const done = p.status === 'completed'
            const active = isActiveStep(d, p.status)
            const Icon = done ? CircleCheck : active ? CircleDot : Circle
            return (
              <p key={i} className={active ? 'plan-active' : done ? 'plan-done' : ''}>
                <Icon role="img" aria-label={done ? '已完成' : active ? '进行中' : '未标记完成'} size={15} />
                {p.text}
              </p>
            )
          })}
        </div>
      )}
      <div className="detail-heading">
        <h3>
          进展记录 <span>{notes.length}</span>
        </h3>
        <button onClick={() => order(!ascending)} className="text-link">
          {ascending ? '从早到晚 ↓' : '最新在前 ↓'}
        </button>
      </div>
      <ol className="timeline">
        {(ascending ? events : events.reverse()).map((e) => (
          <li key={e.step} id={'note-' + e.step} className={e.step <= 0 ? 'edge' : ''}>
            <i />
            {e.step > 0 ? (
              <time>
                {date(e.time)} · {when(e.time, true)}
              </time>
            ) : (
              <time>{fullDate(e.time)}</time>
            )}
            {e.kind === 'question' && <span className="timeline-tag">Codex 提问</span>}
            {e.kind === 'user' && <span className="timeline-tag">补充请求</span>}
            <div>{e.step > 0 ? <Rich text={e.text} /> : <strong>{e.text}</strong>}</div>
          </li>
        ))}
      </ol>
      {!notes.length && <p className="muted">这轮任务没有单独的进度说明。</p>}
      <Original entries={d.requests} />
    </section>
  )
}
const operation = { add: '新增', delete: '删除', update: '修改', move: '移动' }

const directoryOf = (file: string) => file.substring(0, file.lastIndexOf('/') + 1) || '根目录'

function DiffBar({ add, del, max }: { add: number; del: number; max: number }) {
  return (
    <span aria-hidden className="diff-bar">
      <i style={{ width: (add / max) * 100 + '%' }} />
      <i style={{ width: (del / max) * 100 + '%' }} />
    </span>
  )
}

function Changes({ detail: d }: { detail: Detail }) {
  const [selected, choose] = useState('')
  const [expanded, expand] = useState(false)
  if (!d.changes.length)
    return (
      <Empty
        icon={FileDiff}
        title="没有可显示的补丁记录"
        text="终端命令或外部软件产生的文件变动，可能只在回复中提到。"
      />
    )
  const byDir = new Map<string, { folder: string; add: number; del: number; files: number }>()
  for (const change of d.changes) {
    const folder = directoryOf(change.name)
    const group = byDir.get(folder) || { folder, add: 0, del: 0, files: 0 }
    group.add += change.add
    group.del += change.del
    group.files++
    byDir.set(folder, group)
  }
  const groups = [...byDir.values()].sort((a, b) => b.add + b.del - a.add - a.del || b.files - a.files)
  const largest = Math.max(1, groups[0].add + groups[0].del)
  const active = byDir.has(selected) ? selected : ''
  const visible = active ? d.changes.filter((c) => directoryOf(c.name) === active) : d.changes
  const maxChange = visible.reduce((a, c) => Math.max(a, c.add + c.del), 1)
  return (
    <section>
      <div className="detail-heading">
        <h3>
          <FileDiff size={16} />
          改动文件 <span>{d.files}</span>
        </h3>
        <span className="diff">
          <b>+{d.added}</b>
          <em>−{d.removed}</em>
        </span>
      </div>
      <p className="muted caption">
        按补丁记录累计增删行，同一文件可能多次修改。通过终端直接写入的文件可能未计入。
      </p>
      {groups.length > 1 && (
        <section className="folder-chart" aria-label="按目录筛选文件">
          <div>
            <strong>目录分布</strong>
            <button className="text-link" aria-pressed={!active} onClick={() => choose('')}>
              全部 {d.files} 个文件
            </button>
          </div>
          {groups
            .filter((g, i) => expanded || i < 4 || g.folder === active)
            .map((g) => (
              <button
                className="folder-row"
                key={g.folder}
                title={g.folder + ' · ' + g.files + ' 个文件'}
                onClick={() => choose(g.folder === active ? '' : g.folder)}
                aria-pressed={g.folder === active}
              >
                <span className="dir-name">{g.folder}</span>
                <span className="diff">
                  <b>+{g.add}</b>
                  <em>−{g.del}</em>
                </span>
                <DiffBar add={g.add} del={g.del} max={largest} />
              </button>
            ))}
          {groups.length > 4 && (
            <button className="text-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              {expanded ? '收起目录' : '查看全部 ' + groups.length + ' 个目录'}
            </button>
          )}
        </section>
      )}
      {active && (
        <div className="dir-filter">
          <span>
            {active} · {visible.length} 个文件
          </span>
          <button className="text-link" onClick={() => choose('')}>
            清除筛选
          </button>
        </div>
      )}
      <ul className="changes">
        {visible.map((c) => (
          <li key={c.name}>
            <File size={16} />
            <div>
              <strong>{c.name}</strong>
              <small>
                {operation[c.kind]} · {c.edits} 次记录 · {when(c.time)}
              </small>
            </div>
            <div className="diff file-diff">
              <b>+{c.add}</b>
              <em>−{c.del}</em>
              <DiffBar add={c.add} del={c.del} max={maxChange} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Deliverables({ items, local }: { items: Detail['artifacts']; local: boolean }) {
  const { api } = useFeed()
  const [notice, setNotice] = useState({ id: '', text: '' })
  async function copyPath(item: Detail['artifacts'][number]) {
    try {
      const path = local ? (await api<{ path: string }>('location/' + item.id)).path : item.relative
      setNotice({ id: item.id, text: (await copyText(path)) ? '已复制' : '复制失败' })
    } catch {
      setNotice({ id: item.id, text: '文件已移动' })
    }
    setTimeout(() => setNotice((old) => (old.id === item.id ? { id: '', text: '' } : old)), 2200)
  }
  if (!items?.length) return null
  return (
    <details className="requests deliverables">
      <summary>
        <FolderOpen size={16} />
        成果文件 <span>{items.length}</span>
        <ChevronRight size={16} />
      </summary>
      <div className="delivery-files">
        <p className="caption">
          {local ? '复制路径后可在资源管理器中打开。' : '文件保存在电脑上，以下为工作区内的相对路径。'}
        </p>
        {items.map((item) => (
          <div key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <small>{item.relative}</small>
            </div>
            <button className="text-link" onClick={() => copyPath(item)}>
              <Copy size={13} />
              {notice.id === item.id ? notice.text : local ? '复制路径' : '复制相对路径'}
            </button>
          </div>
        ))}
      </div>
    </details>
  )
}

function Result({
  detail: d,
  revision,
  archive,
  openImage,
  tab,
  local,
}: {
  detail: Detail
  revision?: string
  archive?: ArchiveControl
  openImage: (index: number, compare?: boolean) => void
  tab: (tab: Tab) => void
  local: boolean
}) {
  const [copied, setCopied] = useState('')
  const copy = async () => {
    setCopied((await copyText(d.result)) ? '已复制' : '复制失败')
    setTimeout(() => setCopied(''), 2000)
  }
  const latest = d.notes.at(-1)
  const hasResult = !!d.result
  const followup = d.requests.at(-1)
  const replied = d.state === 'running' && latest && followup && latest.time < followup.time
  return (
    <div className="result">
      {!hasResult && (latest || !d.plan.length || d.state !== 'running') && (
        <div className={'live-update ' + d.state}>
          <div className="detail-heading">
            <h3>
              {d.state === 'running' ? <Radio size={16} /> : <Activity size={16} />}
              {d.news.kind === 'question' ? '等待回复' : '最新进展'}
            </h3>
            <time>{when(replied ? followup.time : latest?.time || d.updated)}</time>
          </div>
          {replied ? (
            <p>已收到补充请求，等待 Codex 更新进展。</p>
          ) : latest ? (
            <Rich text={latest.text} />
          ) : (
            <p>
              {d.state === 'running'
                ? '已收到请求，等待 Codex 返回第一条进展。'
                : '本轮没有留下进度说明或最终回复。'}
            </p>
          )}
          {d.news.kind === 'question' && <p className="muted">请在 Codex 中回复。</p>}
          {d.state === 'unknown' && <p className="muted">该轮未记录结束事件，请在 Codex 中确认当前状态。</p>}
          {!!d.notes.length && (
            <button className="text-link" onClick={() => tab('progress')}>
              查看全部 {d.notes.length} 条进展
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      )}
      <TaskBrief detail={d} openPlan={() => tab('progress')} />
      <div className="references">
        <Original entries={d.requests} />
        <Deliverables items={d.artifacts} local={local} />
      </div>
      <ImageStrip images={d.images} open={openImage} />
      {archive && <TaskArchive detail={d} control={archive} />}
      {!d.images.length && <ActivityOverview detail={d} open={() => tab('progress')} />}
      {hasResult && (
        <section className="reply">
          <div className="detail-heading">
            <h3 tabIndex={-1}>
              <MessageSquareText size={16} />
              最终回复
            </h3>
            <ReplyReader detail={d} revision={revision}>
              <Rich text={d.result} />
            </ReplyReader>
            <button className="text-link" onClick={copy}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied || '复制回复'}
            </button>
          </div>
          <Rich text={d.result} />
        </section>
      )}
      {!!d.files && (
        <button className="change-link" onClick={() => tab('changes')}>
          <FileDiff size={17} />
          <span>{d.files} 个改动文件</span>
          <span className="diff">
            <b>+{d.added}</b>
            <em>−{d.removed}</em>
          </span>
          <ChevronRight size={15} />
        </button>
      )}
    </div>
  )
}

interface Props {
  archive?: ArchiveControl
  task: Task
  actions: TaskActions
  tasks: Task[]
  tab: Tab
  setTab: (t: Tab) => void
  now: number
  initialImage: boolean
  close: () => void
  toast: string
  local: boolean
  canLink: boolean
}
export default function DetailPanel({
  archive,
  task,
  actions,
  tasks,
  tab,
  setTab,
  now,
  initialImage,
  close,
  toast,
  local,
  canLink,
}: Props) {
  const { api } = useFeed()
  const [loaded, setLoaded] = useState<{ detail: Detail; revision: string }>()
  const detail = loaded?.detail
  const [failed, setFailed] = useState(false)
  const [nonce, again] = useState(0)
  const [link, setLink] = useState(false)
  const initial = useRef(initialImage)
  const [gallery, show] = useState<{ images: Photo[]; start: number; paired: boolean } | null>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    api<Detail>('task/' + task.id, undefined, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return
        setLoaded({ detail: d, revision: task.rev })
        setFailed(false)
        if (initial.current && d.images.length) {
          show({ images: d.images, start: 0, paired: false })
          initial.current = false
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [task.id, task.rev, nonce, api])
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [tab])
  const mark = actions.read
  useEffect(() => {
    if (
      !detail ||
      failed ||
      gallery ||
      link ||
      (tab !== 'result' && !(tab === 'progress' && detail.state === 'running'))
    )
      return
    const view = () => {
      if (!document.hidden && !document.documentElement.dataset.shield) mark(detail)
    }
    view()
    document.addEventListener('visibilitychange', view)
    return () => document.removeEventListener('visibilitychange', view)
  }, [detail, tab, failed, gallery, link, mark])
  useEffect(() => {
    if (!canLink) setLink(false)
  }, [canLink])
  const thread =
    task.project?.trim() && task.thread?.trim()
      ? tasks
          .filter((t) => t.project === task.project && t.thread === task.thread)
          .sort((a, b) => b.number - a.number)
      : [task]
  const d = detail
  const tabs: [Tab, string, number?][] = [
    ['result', task.state === 'running' ? '任务概况' : '任务结果'],
    ['progress', '进展', task.messages],
    ['changes', '文件', task.files],
    ['thread', '同一对话', thread.length],
  ]
  return (
    <Modal className="detail" label="任务详情" close={close}>
      <div className="detail-panel">
        <header className="panel-bar">
          <ProjectLabel project={projectFor(actions.projects, task.project)} />
          <ChevronRight size={13} />
          <span>第 {task.number} 轮</span>
          <SaveButton task={task} actions={actions} />
          {canLink && (
            <button
              className="icon-btn task-link-btn"
              aria-label="在手机上查看这轮任务"
              title="在手机上查看这轮任务"
              onClick={() => setLink(true)}
            >
              <Smartphone size={18} />
            </button>
          )}
          <Close action={close} label="关闭任务详情" />
        </header>
        <div className="detail-lead">
          <div className="detail-status">
            <StateBadge state={task.state} />
            {task.archived && <span className="archived">对话已归档</span>}
            {tab === 'result' && d?.result && (d.images.length > 0 || d.result.length > 180) && !failed && (
              <button
                className="text-link jump-reply"
                onClick={() => {
                  const reply = body.current?.querySelector<HTMLElement>('.reply > .detail-heading h3')
                  reply?.focus({ preventScroll: true })
                  reply?.scrollIntoView({ block: 'start', inline: 'nearest' })
                }}
              >
                <ArrowDown size={14} /> 直达回复
              </button>
            )}
          </div>
          <h2>{task.title}</h2>
          <div className="task-facts">
            <span title={fullDate(task.started)}>
              <Clock3 size={14} />
              {date(task.started, true)} {when(task.started)}
            </span>
            {task.state === 'running' || task.duration > 0 ? (
              <span>
                <Timer size={14} />
                {task.state === 'running'
                  ? '已运行 ' + elapsed(now - task.started)
                  : '用时 ' + elapsed(task.duration, true)}
              </span>
            ) : null}
            {task.commands > 0 && (
              <span title="已记录的命令数">
                <Terminal size={14} />
                {task.commands} 条命令
              </span>
            )}
          </div>
        </div>
        <div className="tabs detail-tabs" role="group" aria-label="任务详情选项卡">
          {tabs.map(([id, name, count]) => (
            <button key={id} onClick={() => setTab(id)} aria-pressed={tab === id}>
              {name}
              {id === 'result' && actions.unread.has(task.id) && (
                <i className="unread-mark" aria-label="有未读更新" />
              )}
              {count !== undefined && <span>{count}</span>}
            </button>
          ))}
        </div>
        <div className="detail-scroll" ref={body}>
          {failed ? (
            <Empty title="暂时无法读取任务详情">
              <button
                className="secondary"
                onClick={() => {
                  setFailed(false)
                  again((n) => n + 1)
                }}
              >
                重试
              </button>
            </Empty>
          ) : !d ? (
            <Spinner label="正在读取任务" />
          ) : tab === 'result' ? (
            <Result
              detail={d}
              revision={task.id === d.id ? loaded?.revision : undefined}
              archive={archive}
              local={local}
              openImage={(start, paired = false) => show({ start, paired, images: d.images })}
              tab={setTab}
            />
          ) : tab === 'progress' ? (
            <Progress detail={d} />
          ) : tab === 'changes' ? (
            <Changes detail={d} />
          ) : (
            <section>
              <div className="detail-heading">
                <h3>
                  <MessagesSquare size={16} />
                  同一对话中的任务
                </h3>
              </div>
              <p className="muted caption">{d.conversation}</p>
              <div className="thread-list">
                {thread.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => actions.open(t)}
                    aria-current={t.id === task.id || undefined}
                  >
                    <span className={'glyph ' + t.state}>
                      <StateGlyph state={t.state} />
                    </span>
                    <div>
                      <strong>{t.title}</strong>
                      <small>
                        第 {t.number} 轮 · {states[t.state]} · {relative(t.updated, now)}
                      </small>
                    </div>
                    {t.id === task.id ? <b>当前</b> : <ChevronRight size={16} />}
                  </button>
                ))}
              </div>
            </section>
          )}
          {d && actions.relay && task.project !== 'unassigned' && tab === 'result' && (
            <button className="secondary dialogue-cite" onClick={() => actions.relay?.(task)}>
              <MessagesSquare size={16} /> 引用本轮追问 <ChevronRight size={14} />
            </button>
          )}
          {d && (tab === 'result' || (task.state === 'running' && tab === 'progress')) && (
            <ContinueTask task={task} />
          )}
          {d && (
            <div className="detail-end">
              <ScrollText size={13} />
              来自本机 Codex · {when(task.updated)} 更新
            </div>
          )}
        </div>
        {toast && (
          <div role="status" className="toast">
            {toast}
          </div>
        )}
        {gallery && <Gallery {...gallery} close={() => show(null)} />}
        {link && canLink && <TaskLink task={task} close={() => setLink(false)} />}
      </div>
    </Modal>
  )
}
