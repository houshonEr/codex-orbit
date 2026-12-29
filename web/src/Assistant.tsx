import { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CircleCheckBig,
  Compass,
  FileChartColumn,
  Layers3,
  ListChecks,
  Sparkles,
} from 'lucide-react'
import { useFeed } from './feed'
import {
  date,
  fullDate,
  reportRanges,
  when,
  type ArchiveItem,
  type Project,
  type Task,
  type TaskActions,
} from './model'
import { Empty, Spinner } from './ui'
import { IssueList, type Issue } from './Issues'
import './assistant.css'

type Point = { text: string; task: string }
type Stats = Record<
  'total' | 'done' | 'running' | 'failed' | 'interrupted' | 'files' | 'versions' | 'marks',
  number
>
type Summary = {
  range: string
  generated: number
  stats: Stats
  previous: Stats | null
  summary: string
  changes: Point[]
  verification: Point[]
  next: Point[]
  issues: Issue[]
}
interface Props {
  startIssues?: boolean
  project: Project
  tasks: Task[]
  actions: TaskActions
  images: ArchiveItem[]
  now: number
}

const metrics = [
  ['done', '完成任务'],
  ['files', '改动文件'],
  ['versions', '成果版本'],
  ['marks', '里程碑'],
] as const
const groups = [
  ['changes', '核心改动', Layers3],
  ['verification', '验证记录', CircleCheckBig],
  ['next', '下一步', Compass],
] as const

function SummaryCard({ data }: { data: Summary }) {
  const { summary, stats, previous, generated, range } = data
  return (
    <div className="assistant-plate">
      <header>
        <Sparkles size={16} />
        <h3>阶段摘要</h3>
        <time title={fullDate(generated)}>本机整理 · {when(generated)}</time>
      </header>
      <p>{summary}</p>
      <div className="assistant-stats">
        {metrics.map(([key, label]) => {
          const delta = previous ? stats[key] - previous[key] : 0
          return (
            <div key={key}>
              <span>{label}</span>
              <div>
                <b>{stats[key]}</b>
                {previous && (
                  <span title={'上期 ' + previous[key]}>
                    {delta === 0 ? '持平' : (delta > 0 ? '+' : '−') + Math.abs(delta)}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <small>
        按任务更新时间统计{previous && ' · 较前 ' + (range === '1' ? '24 小时' : range + ' 天') + ' 对比'}
      </small>
    </div>
  )
}

function Evidence({ data, actions, byId }: { data: Summary; actions: TaskActions; byId: Map<string, Task> }) {
  const { imageUrl } = useFeed()
  return (
    <>
      {groups.map(
        ([key, title, Icon]) =>
          data[key].length > 0 && (
            <section className="assistant-points" key={key}>
              <h3>
                <Icon size={17} />
                {title}
              </h3>
              {data[key].map(({ task: id, text }, i) => {
                const task = byId.get(id)
                const cover = key === 'changes' && task?.cover?.role === 'result' && task.cover
                return (
                  <button
                    key={id + ':' + i}
                    className="assistant-point"
                    disabled={!task}
                    title={task?.title}
                    onClick={() => task && actions.open(task, task.hasResult ? 'result' : 'progress')}
                  >
                    {cover && (
                      <img
                        src={imageUrl(cover.id, 'tile')}
                        alt={cover.name}
                        decoding="async"
                        loading="lazy"
                      />
                    )}
                    <span>
                      {text}
                      {task && (
                        <small>
                          {date(task.updated)} · 第 {task.number} 轮　{task.title}
                        </small>
                      )}
                    </span>
                    <ArrowUpRight size={15} />
                  </button>
                )
              })}
            </section>
          ),
      )}
      <p className="assistant-note">
        根据本机的任务、计划和回复自动整理。点击条目可核对原文。验证记录来自原回复，星轨不会重新运行检查。
      </p>
    </>
  )
}

export default function ProjectAssistant({ project, tasks, actions, images, now, startIssues }: Props) {
  const { api } = useFeed()
  const [range, setRange] = useState('7')
  const [pane, show] = useState(startIssues ? 'issues' : 'brief')
  const [result, receive] = useState<Summary>()
  const [error, fail] = useState(false)
  const [nonce, refresh] = useState(0)
  const reload = () => refresh((x) => x + 1)
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const taskRev = tasks.map((t) => t.rev).join(',')
  const imageRev = images.map((i) => i.id).join(',')
  const marks = project.profile?.milestones.map((m) => m.task).join(',')
  useEffect(() => {
    const controller = new AbortController()
    fail(false)
    api<Summary>('project/' + project.id + '/assistant?range=' + range, undefined, controller.signal)
      .then((reply) => {
        if (!controller.signal.aborted) receive(reply)
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          receive(undefined)
          fail(true)
        }
      })
    return () => controller.abort()
  }, [api, range, project.id, project.issueRev, taskRev, imageRev, marks, nonce])
  const data = result?.range === range ? result : undefined
  const open = data?.issues.filter((issue) => !issue.resolved).length
  return (
    <section className="assistant" aria-label="项目助理">
      <div className="assistant-mobile" role="group" aria-label="助理视图">
        <button aria-pressed={pane === 'brief'} onClick={() => show('brief')}>
          <Sparkles size={15} /> 阶段摘要
        </button>
        <button aria-pressed={pane === 'issues'} onClick={() => show('issues')}>
          <ListChecks size={15} /> 问题追踪{!!open && <b>{open}</b>}
        </button>
      </div>
      {error ? (
        <Empty title="暂时无法整理项目" text="请检查电脑连接并重新读取本机记录。">
          <button className="secondary" onClick={reload}>
            重试
          </button>
        </Empty>
      ) : (
        <div className="assistant-columns" data-pane={pane}>
          <section className="assistant-brief">
            <div className="assistant-top">
              <h2>
                <Sparkles size={18} /> 项目助理
              </h2>
              <label className="select-input">
                <CalendarDays size={15} />
                <span>{reportRanges.find(([k]) => k === range)?.[1]}</span>
                <ChevronDown size={13} />
                <select aria-label="摘要范围" value={range} onChange={(e) => setRange(e.target.value)}>
                  {reportRanges.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {actions.report && (
                <button
                  className="secondary"
                  disabled={!data?.stats.total}
                  onClick={() => actions.report?.(project.id, range)}
                >
                  <FileChartColumn size={15} /> 阶段报告
                </button>
              )}
            </div>
            {!data ? (
              <Spinner label="正在整理项目进展" />
            ) : !data.stats.total ? (
              <Empty
                title={range === 'milestones' ? '还没有里程碑' : '这个范围没有任务'}
                text={
                  range === 'milestones'
                    ? '在电脑的任务时间轴上点击旗帜，即可标记里程碑。'
                    : '试试其他时间范围。'
                }
              >
                {range !== 'all' && (
                  <button className="secondary" onClick={() => setRange('all')}>
                    查看全部记录
                  </button>
                )}
              </Empty>
            ) : (
              <>
                <SummaryCard data={data} />
                <Evidence data={data} actions={actions} byId={byId} />
              </>
            )}
          </section>
          {result ? (
            <IssueList
              project={project}
              actions={actions}
              byId={byId}
              issues={result.issues}
              reload={reload}
              now={now}
            />
          ) : (
            <Spinner label="正在读取问题" />
          )}
        </div>
      )}
    </section>
  )
}
