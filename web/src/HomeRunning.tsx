import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, CircleHelp, Folder, Mail, SearchX, X } from 'lucide-react'
import type { Project, Task } from './model'
import './HomeRunning.css'

const batch = 6
type Focus = 'all' | 'question' | 'unread'
const normalize = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase()
const titles = new Intl.Collator('zh-CN', { numeric: true })

// Use ids, never display labels or position, for the actual selection. A
// duplicate's number follows the project list, not the changing task order.
function projectLabels(projects: Project[]) {
  const groups = new Map<string, number>()
  for (const p of projects) {
    const key = normalize(p.name)
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  const ranks = new Map<string, number>()
  return new Map(
    [...projects]
      .sort((a, b) => titles.compare(a.name, b.name) || a.id.localeCompare(b.id))
      .map((p) => {
        const key = normalize(p.name)
        const rank = (ranks.get(key) ?? 0) + 1
        ranks.set(key, rank)
        return [p.id, groups.get(key)! > 1 ? '同名 ' + rank + ' · ' + p.name : p.name]
      }),
  )
}

// State belongs to Home, not a particular column: moving the panel between
// columns or changing the card layout keeps this visit's selection intact.
export function useRunning(running: Task[], projects: Project[], unread: Set<string>) {
  const [project, choose] = useState('')
  const [kind, filter] = useState<Focus>('all')
  const [limit, expand] = useState(batch)
  const tools = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<number | null>(null)
  const active = !!project || kind !== 'all'
  function reset() {
    choose('')
    filter('all')
    expand(batch)
  }
  useEffect(() => {
    if (!running.length) reset()
  }, [running.length])
  useLayoutEffect(() => {
    const index = nextFocus.current
    if (index === null) return
    nextFocus.current = null
    const cards = tools.current
      ?.closest('.live-section')
      ?.querySelectorAll<HTMLButtonElement>('.task .stretch')
    cards?.[index]?.focus()
  }, [limit])
  const { labels, groups } = useMemo(() => {
    const labels = projectLabels(projects)
    const groups = new Map<string, Task[]>()
    for (const t of running) {
      const id = labels.has(t.project) ? t.project : 'unassigned'
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id)!.push(t)
    }
    if (groups.has('unassigned') && !labels.has('unassigned')) labels.set('unassigned', '未归类')
    return { labels, groups }
  }, [running, projects])
  if (!active && running.length <= 2 && groups.size <= 1) return { items: running }
  const selected = project ? (groups.get(project) ?? []) : running
  const questions = selected.filter((t) => t.news.kind === 'question')
  const updates = selected.filter((t) => unread.has(t.id))
  const hits = kind === 'question' ? questions : kind === 'unread' ? updates : selected
  const items = hits.slice(0, limit)
  const missing = !!project && !labels.has(project)
  const label = project ? (labels.get(project) ?? '项目已不在看板') : '全部项目'
  const options = Array.from(labels).filter(([id]) => groups.has(id) || id === project)
  const empty = missing
    ? '所选项目已不在当前看板。'
    : !selected.length
      ? '此项目暂无进行中的任务。'
      : kind === 'question'
        ? '当前范围没有等你回复的任务。'
        : '当前范围没有未读更新。'

  function toggle(value: Focus) {
    filter(kind === value ? 'all' : value)
    expand(batch)
  }
  return {
    items,
    tools: (
      <div ref={tools} className="rn-toolbar">
        <div className="rn-tools" role="group" aria-label="筛选进行中任务">
          <label className="rn-project" data-active={!!project} title={label}>
            <Folder size={15} aria-hidden />
            <strong>{label}</strong>
            <b>{selected.length}</b>
            <ChevronDown size={15} aria-hidden />
            <select
              aria-label="筛选进行中项目"
              value={project}
              onChange={(e) => {
                choose(e.target.value)
                expand(batch)
              }}
            >
              <option value="">全部项目 · {running.length}</option>
              {missing && (
                <option value={project} disabled>
                  项目已不在看板
                </option>
              )}
              {options.map(([id, name]) => (
                <option key={id} value={id}>
                  {name} · {groups.get(id)?.length ?? 0}
                </option>
              ))}
            </select>
          </label>
          <div className="rn-flags">
            <button
              aria-label="仅看等你回复"
              aria-description={questions.length + ' 项'}
              aria-pressed={kind === 'question'}
              onClick={() => toggle('question')}
            >
              <CircleHelp size={15} />
              等你回复 <b>{questions.length}</b>
            </button>
            <button
              aria-label="仅看未读更新"
              aria-description={updates.length + ' 项'}
              aria-pressed={kind === 'unread'}
              onClick={() => toggle('unread')}
            >
              <Mail size={15} />
              未读更新 <b>{updates.length}</b>
            </button>
          </div>
          {active && (
            <button className="rn-clear" aria-label="清除进行中筛选" title="清除进行中筛选" onClick={reset}>
              <X size={16} />
              <span>清除</span>
            </button>
          )}
        </div>
        {!hits.length && (
          <div className="rn-empty" role="status">
            <SearchX size={18} />
            <span>{empty}</span>
            <button className="text-link" onClick={reset}>
              查看全部进行中
            </button>
          </div>
        )}
      </div>
    ),
    more: items.length < hits.length && (
      <button
        className="rn-more"
        onClick={(e) => {
          if (e.detail === 0) nextFocus.current = items.length
          expand((n) => n + batch)
        }}
      >
        <span>继续查看</span>
        <b>
          {items.length} / {hits.length}
        </b>
        <ChevronDown size={15} />
      </button>
    ),
  }
}
