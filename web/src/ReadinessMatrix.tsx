import { projectTitle } from './ProjectTitle'
import { useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  Layers3,
  ListOrdered,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from 'lucide-react'
import type { Hub } from './ControlHub'
import type { Project } from './model'
import { ProjectMark } from './ui'
import './ReadinessMatrix.css'

const filters = {
  all: ['全部', Layers3],
  live: ['已连接', CircleCheck],
  choose: ['可选', ScanLine],
  busy: ['任务占用', ListOrdered],
  blocked: ['暂不可切换', ShieldAlert],
  empty: ['暂无轮次', Timer],
  setup: ['未授权', ShieldCheck],
} as const
type Filter = keyof typeof filters
export type Inspection = [Exclude<Filter, 'all'>, string]
type Check = {
  project: Project
  member: Hub['projects'][number]
  assessment: Inspection
  interrupted: number
  latest: { length: number }
}
type Props = {
  checks: Check[]
  local: boolean
  selected?: string
  pick: (id: string) => void
}

export function ReadinessMatrix({ checks, local, pick, selected }: Props) {
  const [filter, select] = useState<Filter>('all')
  const [detail, showDetail] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const keys = (Object.keys(filters) as Filter[]).filter((k) => local || k !== 'setup')
  const label = (key: Filter) => (local && key === 'choose' ? '待手机核对' : filters[key][0])
  const matches = (key: Filter) => checks.filter((row) => key === 'all' || row.assessment[0] === key)
  const rows = matches(filter).sort(
    (a, b) =>
      keys.indexOf(a.assessment[0]) - keys.indexOf(b.assessment[0]) ||
      a.project.name.localeCompare(b.project.name, 'zh'),
  )
  const focus = (toDetail: boolean) => {
    showDetail(toDetail)
    requestAnimationFrame(() => {
      window.scrollTo(0, 0)
      const source =
        panel.current?.querySelector<HTMLButtonElement>('.rm-back, .rm-row[aria-current="true"]') ??
        panel.current?.querySelector<HTMLButtonElement>('.rm-filter[aria-pressed="true"]')
      source?.focus({ preventScroll: true })
      if (!toDetail) source?.scrollIntoView({ block: 'nearest' })
    })
  }

  return (
    <section
      className="rm-panel"
      aria-label="项目概览"
      ref={panel}
      data-filtered={!detail && filter !== 'all'}
    >
      {detail ? (
        <button type="button" className="rm-back" onClick={() => focus(false)}>
          <ArrowLeft size={16} /> 返回项目概览
        </button>
      ) : (
        <>
          <div className="rm-head">
            <h2>项目概览</h2>
            <span>已授权 {checks.length - matches('setup').length} 个项目</span>
          </div>
          <div className="rm-filters" role="group" aria-label="按检查状态筛选">
            {keys.map((key) => {
              const Icon = filters[key][1]
              const count = matches(key).length
              return (
                <button
                  type="button"
                  className="rm-filter"
                  data-kind={key}
                  key={key}
                  aria-pressed={key === filter}
                  onClick={() => select(key)}
                >
                  <Icon size={17} />
                  <span>{label(key)}</span>
                  <b>{count}</b>
                </button>
              )
            })}
          </div>
          <p className="ct-note rm-help">
            {local ? '请在授权手机核对可选轮次。' : '可选轮次需在连接后核实窗口。'}
            点项目查看明细。
          </p>
          <div className="rm-list" key={filter}>
            {rows.map(({ project, member, assessment: [kind, reason], interrupted, latest }) => (
              <button
                key={project.id}
                type="button"
                className="rm-row"
                data-kind={kind}
                aria-current={selected === project.id}
                onClick={() => {
                  pick(project.id)
                  focus(true)
                }}
              >
                <span className="rm-project">
                  <i>
                    <ProjectMark project={project} size={19} />
                  </i>
                  <span>
                    <b>{projectTitle(project)}</b>
                    <small>
                      {member.mode === 'temporary'
                        ? '临时授权'
                        : member.mode === 'active'
                          ? '本次授权'
                          : member.mode === 'trusted'
                            ? '长期信任'
                            : '尚未授权'}
                    </small>
                  </span>
                </span>
                <span className="rm-kind">{label(kind)}</span>
                <span className="rm-turns">
                  进行中 {latest.length - interrupted} · 已中断 {interrupted}
                </span>
                <span className="rm-why">{reason}</span>
                <ChevronRight className="rm-arrow" size={17} />
              </button>
            ))}
            {!rows.length && (
              <p role="status" className="ct-note rm-none">
                没有符合此状态的项目
              </p>
            )}
          </div>
        </>
      )}
    </section>
  )
}
