import { useId, useMemo, useState } from 'react'
import {
  CalendarDays,
  Check,
  CircleAlert,
  FileDiff,
  Image,
  Mail,
  MessageSquareText,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import type { Board, Filter, Task } from './model'
import { Close, Modal } from './ui'
import './RecordFilters.css'

const choices = {
  result: { title: '最终回复', icon: MessageSquareText },
  files: { title: '文件改动', icon: FileDiff },
  unread: { title: '未读更新', icon: Mail },
  archived: { title: '归档成果图', icon: Image },
}
type Flag = keyof typeof choices
const flags = Object.keys(choices) as Flag[]
const modes = { any: '不限', yes: '有', no: '无' }
type Mode = keyof typeof modes
type Conditions = Record<Flag, Mode> & { from: string; to: string }
const initial: Conditions = { from: '', to: '', result: 'any', files: 'any', unread: 'any', archived: 'any' }
const dated = (c: Conditions) => !!(c.from || c.to)

// Local midnight to the next local midnight, including 23/25-hour days.
function boundary(value: string, after = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const [year, month, day] = value.split('-').map(Number)
  const d = new Date(value + 'T00:00:00')
  if (!year || d.getFullYear() !== year || d.getMonth() + 1 !== month || d.getDate() !== day) return NaN
  return after ? d.setHours(24, 0, 0, 0) : d.getTime()
}

export function useRecordFilters(
  board: Board | undefined,
  unread: Set<string>,
  now: number,
  period: number,
  changePeriod: (v: number) => void,
) {
  const [value, set] = useState(initial)
  const archive = board?.warning || board?.archive?.warning ? undefined : board?.archive?.items
  const results = useMemo(() => {
    if (!archive) return
    const index = new Set<string>()
    for (const p of archive) {
      if (p.role === 'result' && p.id && p.snapshot?.digest) index.add(p.project + '/' + p.task)
    }
    return index
  }, [archive])
  const count = Number(dated(value)) + flags.filter((k) => value[k] !== 'any').length
  const threshold = period
    ? [0, new Date(now).setHours(0, 0, 0, 0), now - 7 * 86400000, now - 30 * 86400000][period]
    : 0
  function evaluate(base: Task[], draft = value) {
    if (!period && draft === initial) return base
    if (draft.archived !== 'any' && !results) return []
    const start = draft.from ? boundary(draft.from) : draft.to ? -Infinity : threshold
    const end = draft.to ? boundary(draft.to, true) : Infinity
    const matches = (mode: Mode, yes: boolean) => mode === 'any' || yes === (mode === 'yes')
    return base.filter(
      (t) =>
        t.updated >= start &&
        t.updated < end &&
        matches(draft.result, t.hasResult) &&
        matches(draft.files, t.files > 0) &&
        matches(draft.unread, unread.has(t.id)) &&
        (draft.archived === 'any' || matches(draft.archived, !!results?.has(t.project + '/' + t.id))),
    )
  }
  return {
    value,
    custom: dated(value),
    active: count > 0,
    count,
    canCheck: !!results,
    evaluate,
    apply: (next: Conditions) => {
      if (dated(next)) changePeriod(0)
      set(next)
    },
    preset: (n: number) => {
      changePeriod(n)
      if (dated(value)) set({ ...value, from: '', to: '' })
    },
    reset: () => {
      set(initial)
      changePeriod(0)
    },
  }
}
type Details = ReturnType<typeof useRecordFilters>
type Props = {
  details: Details
  base: Task[]
  state: Filter
  period: string
  pending: boolean
  failed: boolean
}

export function FilterChips({ details }: { details: Details }) {
  const { value, apply } = details
  const dates =
    value.from && value.to
      ? value.from === value.to
        ? value.from
        : value.from + ' 至 ' + value.to
      : value.from
        ? value.from + ' 起'
        : '截至 ' + value.to
  function chip(label: string, next: Conditions) {
    return (
      <button key={label} aria-label={'移除筛选 · ' + label} onClick={() => apply(next)}>
        {label}
        <X size={13} />
      </button>
    )
  }
  return (
    <div className="rf-tags" role="group" aria-label="已选更多条件">
      {details.custom && chip(dates, { ...value, from: '', to: '' })}
      {flags.map(
        (k) => value[k] !== 'any' && chip(modes[value[k]] + choices[k].title, { ...value, [k]: 'any' }),
      )}
      {!details.canCheck && value.archived !== 'any' && (
        <span role="status">暂时无法核对归档，请同步后重试或移除此条件。</span>
      )}
    </div>
  )
}

export function MoreFilters({ details, base, state, period, pending, failed }: Props) {
  const [draft, edit] = useState<Conditions>()
  const [invalid, flag] = useState({ from: false, to: false })
  const form = useId()
  const [calendar, resetCalendar] = useState(0)
  function start(value: Conditions) {
    // Native date segments can still contain digits when their DOM value is empty.
    resetCalendar((n) => n + 1)
    edit(value)
    flag({ from: false, to: false })
  }
  const close = () => edit(undefined)
  function dateField(key: 'from' | 'to', label: string) {
    if (!draft) return
    const validate = (e: React.SyntheticEvent<HTMLInputElement>) => {
      const bad = !e.currentTarget.validity.valid
      flag((s) => (s[key] === bad ? s : { ...s, [key]: bad }))
    }
    return (
      <label className="rf-date">
        <span>{label}</span>
        <input
          type="date"
          aria-label={label}
          value={draft[key]}
          min="0001-01-01"
          max="9999-12-31"
          aria-invalid={invalid[key] || (key === 'to' && !!draft.from && !!draft.to && draft.to < draft.from)}
          onInput={validate}
          onKeyUp={validate}
          onBlur={validate}
          onInvalid={validate}
          onChange={(e) => edit({ ...draft, [key]: e.currentTarget.value })}
        />
      </label>
    )
  }
  const problem = !draft
    ? ''
    : invalid.from ||
        invalid.to ||
        (draft.from && !Number.isFinite(boundary(draft.from))) ||
        (draft.to && !Number.isFinite(boundary(draft.to)))
      ? '请填写完整、有效的日期。'
      : draft.from && draft.to && draft.to < draft.from
        ? '结束日期不能早于开始日期。'
        : draft.archived !== 'any' && !details.canCheck
          ? '无法核实归档成果图，请将这一项改为「不限」。'
          : ''
  const count =
    draft && !problem && !failed && !pending
      ? details.evaluate(base, draft).filter((t) => state === 'all' || t.state === state).length
      : undefined
  return (
    <>
      <button
        className="tool-btn rf-open"
        aria-label="更多筛选"
        aria-haspopup="dialog"
        aria-expanded={!!draft}
        aria-pressed={details.active}
        onClick={() => start(details.value)}
      >
        <SlidersHorizontal size={15} />
        更多筛选{details.active && <b>{details.count}</b>}
      </button>
      {draft && (
        <Modal className="rf-dialog" label="更多筛选" close={close}>
          <section>
            <header>
              <SlidersHorizontal size={18} />
              <h2>更多筛选</h2>
              <Close action={close} label="关闭更多筛选" />
            </header>
            <div className="rf-body">
              <form
                id={form}
                className="rf-dates"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (count === undefined) return
                  details.apply(draft)
                  close()
                }}
              >
                <div>
                  <CalendarDays size={15} />
                  <strong>更新时间</strong>
                  {(dated(draft) || invalid.from || invalid.to) && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => start({ ...draft, from: '', to: '' })}
                    >
                      清空日期
                    </button>
                  )}
                </div>
                <div className="rf-calendar" key={calendar}>
                  {dateField('from', '开始日期')}
                  {dateField('to', '结束日期')}
                </div>
                <p>
                  按本地日期，含起止当天。
                  {dated(draft)
                    ? '可只填一端，自选日期与时间预设互相替换。'
                    : '日期留空时沿用「' + period + '」。'}
                </p>
              </form>
              <div className="rf-criteria">
                {flags.map((k) => {
                  const { title, icon: Icon } = choices[k]
                  return (
                    <div key={k} className="rf-line">
                      <strong>
                        <Icon size={16} />
                        {title}
                      </strong>
                      <div role="group" aria-label={title}>
                        {(Object.keys(modes) as Mode[]).map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={k === 'archived' && !details.canCheck && v !== 'any'}
                            aria-pressed={draft[k] === v}
                            onClick={() => edit({ ...draft, [k]: v })}
                          >
                            {modes[v]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
              <p>
                {details.canCheck
                  ? '只计入本轮已归档的成果图，不含输入图、过程图和未归档原图。'
                  : '当前归档记录不可用，暂时无法筛选归档成果图。'}
              </p>
            </div>
            <footer>
              {problem && (
                <div className="rf-error" role="alert">
                  <CircleAlert size={15} />
                  {problem}
                </div>
              )}
              <div className="rf-total" role="status">
                {problem ? (
                  '请检查筛选条件'
                ) : failed ? (
                  '搜索暂时不可用'
                ) : pending ? (
                  '正在核对搜索结果…'
                ) : (
                  <>
                    符合当前条件 <b>{count}</b> 条
                  </>
                )}
              </div>
              <button className="text-link" onClick={() => start(initial)}>
                重置本面板
              </button>
              <button className="secondary" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={count === undefined} type="submit" form={form}>
                <Check size={15} />
                应用筛选
              </button>
            </footer>
          </section>
        </Modal>
      )}
    </>
  )
}
