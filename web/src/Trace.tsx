import { useState } from 'react'
import { Activity, ChevronDown, ChevronRight } from 'lucide-react'
import { type Detail, type Task, when, fullDate } from './model'

function Bars({ values, current = -1 }: { values: number[]; current?: number }) {
  const peak = Math.max(...values, 1)
  return (
    <svg className="bars" aria-hidden viewBox={'0 0 ' + values.length * 5 + ' 32'} preserveAspectRatio="none">
      {values.map((v, i) => {
        const h = v ? Math.max(3, Math.round((v * 30) / peak)) : 1.5
        return (
          <rect
            key={i}
            x={i * 5 + 0.6}
            y={31 - h}
            width={3.8}
            height={h}
            rx=".85"
            opacity={current === i ? 1 : v ? 0.54 + (v / peak) * 0.46 : 0.3}
            fill={i === current ? 'var(--orange)' : 'currentColor'}
          />
        )
      })}
    </svg>
  )
}
export function MiniActivity({ task, action }: { task: Task; action: () => void }) {
  if (!task.activity?.some(Boolean)) return null
  return (
    <button className="mini-trace" onClick={action} title="按时间查看任务活动" aria-label="查看任务活动分布">
      <Bars values={task.activity} />
    </button>
  )
}

const series = [
  ['commands', '命令', '#538b7d'],
  ['patches', '补丁', '#c56d43'],
  ['notes', '进展', '#42638a'],
] as const

export function ActivityOverview({ detail, open }: { detail: Detail; open: () => void }) {
  const { activity, tracks, started, updated } = detail
  if (!tracks || !activity.some(Boolean) || updated <= started) return null
  const peak = Math.max(...activity)
  return (
    <button type="button" className="activity-overview" onClick={open} aria-label="查看各时段的活动和进展">
      <span className="activity-title">
        <Activity size={16} /> 活动分布
        <span>
          查看进展 <ChevronRight size={14} />
        </span>
      </span>
      <svg aria-hidden className="stack-chart" viewBox="0 0 280 50" preserveAspectRatio="none">
        {activity.map((count, i) => {
          const x = 10 * i + 1.5
          if (!count) return <rect key={i} x={x} y={48.5} width={7} height={1.5} fill="#d9d8c6" />
          const scale = 49 / peak
          let baseline = 50
          return (
            <g key={i}>
              {series.map(([type, , color]) => {
                const height = tracks[type][i] * scale
                baseline -= height
                return <rect key={type} x={x} y={baseline} width={7} height={height} fill={color} />
              })}
            </g>
          )
        })}
      </svg>
      <span className="trace-label">
        <time title={fullDate(started)}>{when(started, true)}</time>
        <time title={fullDate(updated)}>{when(updated, true)}</time>
      </span>
      <span className="activity-legend">
        {series.map(([type, label, color]) => {
          const total = tracks[type].reduce((a, b) => a + b, 0)
          return total ? (
            <span key={type}>
              <i style={{ background: color }} />
              {label} {total}
            </span>
          ) : null
        })}
      </span>
    </button>
  )
}

export default function Trace({ detail: d, jump }: { detail: Detail; jump: (i: number) => void }) {
  const [selected, select] = useState(-1)
  if (!d.activity?.some(Boolean) || d.updated <= d.started) return null
  const size = d.activity.length
  const span = (d.updated - d.started) / size
  const peak = d.activity.indexOf(Math.max(...d.activity))
  const index = selected === -1 ? peak : selected
  const start = d.started + index * span
  const end = start + span
  const matches = d.notes
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => n.time >= start && (n.time < end || index === size - 1))
  const first = matches.at(0)
  const range = when(start, true) + ' – ' + when(end, true)
  return (
    <div className="trace">
      <div className="detail-heading">
        <h3>
          <Activity size={16} />
          活动分布
        </h3>
        <span>{selected === -1 ? '最活跃时段' : '所选时段'}</span>
      </div>
      <div className="trace-chart">
        <Bars values={d.activity} current={index} />
        <input
          type="range"
          aria-label="按时段查看活动"
          min={0}
          max={size - 1}
          value={index}
          aria-valuetext={range + '，' + d.activity[index] + ' 项活动'}
          onChange={(e) => select(+e.target.value)}
        />
      </div>
      <div className="trace-label">
        <time title={fullDate(d.started)}>{when(d.started, true)}</time>
        <time title={fullDate(d.updated)}>{when(d.updated, true)}</time>
      </div>
      <div className="trace-readout">
        <span className="mono">{range}</span>
        <strong>{d.activity[index]} 项活动</strong>
        {first && (
          <button className="text-link" onClick={() => jump(first.i)}>
            定位进展
            <ChevronDown size={12} />
          </button>
        )}
      </div>
      <p>
        {d.tracks && series.map(([key, label]) => label + ' ' + d.tracks[key][index]).join(' · ')}
        　拖动图表查看各时段。
      </p>
    </div>
  )
}
