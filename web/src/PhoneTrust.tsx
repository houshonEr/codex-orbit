import { projectTitle } from './ProjectTitle'
import { useLayoutEffect, useRef, useState } from 'react'
import { CalendarClock, Layers3, Monitor, Search, ShieldCheck, X } from 'lucide-react'
import type { Hub } from './ControlHub'
import { Choice } from './ControlParts'
import { desktopRights, rights, type Right } from './controlState'
import { fullDate, type Project } from './model'
import './PhoneTrust.css'

const all: Right[] = ['execute', 'interrupt', 'approve']
const valid = (items?: Right[]): items is Right[] =>
  Array.isArray(items) &&
  items.length > 0 &&
  new Set(items).size === items.length &&
  items.every((r) => all.includes(r))
const timestamp = (ms?: number): ms is number =>
  !!ms && ms > 0 && Number.isSafeInteger(ms) && Number.isFinite(new Date(ms).getTime())

// Retain only the visible project's name and the two independent scopes.
// Don't infer a trust from a temporary lease or use its rights for filtering.
export function phoneTrustRows(hub: Hub, projects: Map<string, Project>) {
  const now = hub.serverTime
  if (hub.local !== false || !timestamp(now)) return []
  return hub.projects
    .flatMap((m) => {
      const project = projects.get(m.project)
      if (
        !project ||
        m.project === 'unassigned' ||
        !timestamp(m.trustedUntil) ||
        m.trustedUntil <= now ||
        !valid(m.trustedRights) ||
        !m.trustedRights.includes('execute') ||
        !timestamp(m.until) ||
        m.until <= now ||
        !['trusted', 'active', 'temporary'].includes(m.mode)
      )
        return []
      const temporary = m.mode === 'temporary'
      if (m.mode === 'active' && (hub.activeProject !== m.project || m.until > m.trustedUntil)) return []
      if (temporary && (hub.temporaryProject !== m.project || hub.temporaryUntil !== m.until)) return []
      if (m.mode !== 'trusted' && !valid(m.rights)) return []
      const name = project.name.trim()
      const hidden =
        !name ||
        /[\\/@]|[a-f0-9]{24}/i.test(name) ||
        [m.project, m.ticket, m.switchRef].some((v) => v && v.length >= 6 && name.includes(v))
      return [
        {
          id: m.project,
          name: hidden ? '项目名称已隐藏' : name,
          title: hidden ? '项目名称已隐藏' : projectTitle(project).trim(),
          until: m.trustedUntil,
          rights: [...m.trustedRights].sort(),
          session:
            m.mode === 'trusted' ? undefined : { temporary, until: m.until, rights: [...m.rights].sort() },
        },
      ]
    })
    .sort((a, b) => a.until - b.until || a.id.localeCompare(b.id))
}

type Rule = ReturnType<typeof phoneTrustRows>[number] & { soon: boolean; remaining: string }
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const limit = 8

function Scope({ items, temporary = false }: { items: Right[]; temporary?: boolean }) {
  return (
    <div className="pt-rights">
      {all
        .filter((r) => items.includes(r))
        .map((r) => (
          <span key={r}>{temporary ? rights[r] : desktopRights[r]}</span>
        ))}
    </div>
  )
}

function Entry({ rule }: { rule: Rule }) {
  const live = rule.session
  return (
    <article className="tm-read pt-entry">
      <div className="pt-name">
        <ShieldCheck size={17} aria-hidden />
        <strong>
          <bdi>{rule.title}</bdi>
        </strong>
        <span className="tm-when" data-soon={rule.soon}>
          {rule.remaining}
        </span>
      </div>
      <div role="group" aria-label="长期信任">
        <p>
          信任至 <time dateTime={new Date(rule.until).toISOString()}>{fullDate(rule.until)}</time>
        </p>
        <Scope items={rule.rights} />
      </div>
      {live && (
        <div className="pt-live" role="group" aria-label={live.temporary ? '临时控制' : '本次接管'}>
          <div>
            {live.temporary ? <Layers3 size={15} /> : <Monitor size={15} />}
            <b>{live.temporary ? '临时控制' : '本次接管'}</b>
            <time dateTime={new Date(live.until).toISOString()}>{fullDate(live.until)} 到期</time>
          </div>
          <Scope items={live.rights} temporary={live.temporary} />
          {live.temporary && <small>本次仅使用临时控制权限。</small>}
        </div>
      )}
    </article>
  )
}

export function PhoneTrustList({ rules }: { rules: Rule[] }) {
  const [query, search] = useState('')
  const [soon, narrow] = useState(false)
  const [right, filter] = useState('')
  const [count, show] = useState(limit)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    input.current?.closest('.popup-body')?.scrollTo(0, 0)
    show(limit)
  }, [query, soon, right])
  const text = normalize(query)
  const found = rules.filter(
    (rule) =>
      normalize(rule.name).includes(text) &&
      (!right || (right === 'only' ? rule.rights.length === 1 : rule.rights.some((r) => r === right))),
  )
  const due = found.filter((r) => r.soon)
  const matches = soon ? due : found
  return (
    <div className="pt-list">
      <div className="pt-tools">
        <div className="pt-search">
          <Search size={16} aria-hidden />
          <input
            ref={input}
            type="text"
            inputMode="search"
            autoComplete="off"
            aria-label="搜索信任项目"
            placeholder="按项目名称查找"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label="清除项目搜索"
              onClick={() => {
                search('')
                input.current?.focus()
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="pt-options" role="group" aria-label="筛选长期信任">
          <button
            type="button"
            className="secondary"
            aria-label="7 天内到期"
            aria-pressed={soon}
            onClick={() => narrow(!soon)}
          >
            <CalendarClock size={15} aria-hidden />7 天内到期 <b>{due.length}</b>
          </button>
          <Choice title="筛选长期信任权限" selected={right} select={filter}>
            <option value="">全部权限</option>
            <option value="approve">含单次审批</option>
            <option value="interrupt">含暂停本轮</option>
            <option value="only">仅执行</option>
          </Choice>
        </div>
        <div className="pt-count">
          <span role="status">
            长期信任 · 匹配 {matches.length} / {rules.length} 项
          </span>
          {query || soon || right ? (
            <button
              type="button"
              onClick={() => {
                search('')
                narrow(false)
                filter('')
              }}
            >
              重置筛选
            </button>
          ) : (
            <span>按到期时间排序</span>
          )}
        </div>
      </div>
      {matches.slice(0, count).map((rule) => (
        <Entry key={rule.id} rule={rule} />
      ))}
      {!matches.length && <p className="pt-empty">没有符合筛选条件的项目</p>}
      {matches.length > count && (
        <button type="button" className="secondary" onClick={() => show(count + limit)}>
          显示更多项目 · 剩余 {matches.length - count} 项
        </button>
      )}
      <p className="pt-note">手机仅可查看。要调整项目信任，请在电脑打开「全项目任务台 → 管理信任」。</p>
    </div>
  )
}
