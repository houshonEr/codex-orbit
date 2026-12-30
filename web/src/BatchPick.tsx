import { useLayoutEffect, useRef, useState } from 'react'
import { CheckCheck, Search, X } from 'lucide-react'
import type { Hub } from './ControlHub'
import { Choice } from './ControlParts'
import { deviceLabel } from './ControlTrust'
import { deviceStamp } from './DeviceIdentity'
import { accessStamp } from './SwitchRights'
import { ProjectMark } from './ui'
import type { Project } from './model'
import './BatchPick.css'

type Selection = { id: string; identity: string }
const searchKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
const unsafe = /[\\/:@\p{Cf}\p{Cc}]|[a-f0-9]{16,}|\d{1,3}(?:\.\d{1,3}){3}|\.local\b/iu

// Only display names and local ordinals belong in the picker. Keep the
// original identity in memory, separate from search and presentation.
export function useBatchPick(
  data: Hub,
  projects: Map<string, Project>,
  label: (id: string, name: string) => string,
  fresh: boolean,
) {
  const [device, pick] = useState<Selection>()
  const [scope, include] = useState<Selection[]>([])
  const [query, search] = useState('')
  const [only, narrow] = useState(false)
  const [changed, notify] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const options = useRef(new Map<string, string>())
  const phones = data.devices.map((d) => {
    const display = deviceLabel(data, d.id)
    if (!options.current.has(d.id)) options.current.set(d.id, String(options.current.size + 1))
    const value = options.current.get(d.id)!
    const caption = unsafe.test(display) ? '已批准设备 ' + value : display
    return { id: d.id, value, caption, identity: JSON.stringify([deviceStamp(d), caption]) }
  })
  const phone = phones.find((d) => d.identity === device?.identity)
  const ids = [...projects.keys()].sort()
  const available = data.projects.flatMap((m) => {
    const project = projects.get(m.project)
    if (!project || m.mode !== 'available' || !m.project || m.project === 'unassigned') return []
    const raw = project.name.trim()
    const name =
      !raw || unsafe.test(raw) || raw.toLowerCase() === project.id.toLowerCase()
        ? '项目 ' + (ids.indexOf(project.id) + 1) + '（名称已隐藏）'
        : label(project.id, raw)
    const identity = JSON.stringify([accessStamp(m), project.name, name])
    return [{ id: project.id, identity, project, name }]
  })
  const byId = new Map(available.map((p) => [p.id, p]))
  const selected = scope.flatMap((s) => {
    const p = byId.get(s.id)
    return p && s.identity === p.identity ? [p] : []
  })
  const lost = selected.length !== scope.length || (!!device && !phone)
  const unique =
    data.projects.length === new Set(data.projects.map((m) => m.project)).size &&
    phones.length === new Set(phones.map((d) => d.id)).size
  const limit = Number.isSafeInteger(data.free) ? Math.max(0, data.free) : 0
  const room = Math.max(0, limit - selected.length)
  const chosen = new Set(selected.map((s) => s.id))
  const word = searchKey(query)
  const rows = available.filter((p) => (!only || chosen.has(p.id)) && searchKey(p.name).includes(word))
  const remaining = rows.filter((p) => !chosen.has(p.id))
  const visible = new Set(rows.map((p) => p.id))
  const hidden = selected.filter((p) => !visible.has(p.id)).length
  const all = rows.length > 0 && !remaining.length
  const action = all
    ? word || only
      ? '取消当前选择'
      : '取消全选'
    : !room
      ? '已达上限'
      : remaining.length > room
        ? '选择前 ' + room + ' 个未选项'
        : word
          ? '全选筛选结果'
          : '全选可用项目'

  // If a selected identity goes away, remove only the affected selection.
  // Even restoring an identical label later cannot re-check that item.
  useLayoutEffect(() => {
    if (!fresh || !lost) return
    if (!phone) pick(undefined)
    include(selected.map(({ id, identity }) => ({ id, identity })))
    notify(true)
  }, [fresh, lost, phone, selected])
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, only])
  function bulk() {
    if (all) {
      include(scope.filter((p) => !visible.has(p.id)))
    } else include([...scope, ...remaining.slice(0, room).map(({ id, identity }) => ({ id, identity }))])
  }
  function restore(onlySelected = false) {
    search('')
    narrow(onlySelected)
    input.current?.focus()
  }
  const valid = !!(
    fresh &&
    data.local &&
    data.setup &&
    unique &&
    !lost &&
    phone?.id &&
    selected.length &&
    selected.length <= limit
  )
  // A reordered response or a task progress update is harmless. Device,
  // eligibility or capacity changes require a completely new review.
  const proof = JSON.stringify([
    limit,
    phones.map((p) => p.identity).sort(),
    available.map((p) => p.identity).sort(),
  ])
  const fields = (
    <>
      {!phones.length ? (
        <p className="ct-alert">请先在「手机访问」批准设备。</p>
      ) : (
        <Choice
          title="选择已批准的手机"
          label="选择已批准的手机"
          selected={phone?.value ?? ''}
          select={(value) => {
            const d = phones.find((d) => d.value === value)
            pick(d ? { id: d.id, identity: d.identity } : undefined)
          }}
        >
          <option value="">请选择设备</option>
          {phones.map((d) => (
            <option key={d.id} value={d.value}>
              {d.caption}
            </option>
          ))}
        </Choice>
      )}
      {changed && (
        <p className="ct-alert" role="status">
          部分项目或设备已变化，已取消对应选择，请重新核对。
        </p>
      )}
      <section className="bp-pick" aria-label="项目范围">
        <div className="bp-heading">
          <b>项目范围</b>
          <span role="status">
            已选 <strong>{selected.length}</strong> / {limit}
          </span>
          {available.length > 0 && limit > 0 && (
            <button
              type="button"
              className="text-link"
              onClick={bulk}
              disabled={!rows.length || (!all && !room) || !unique}
            >
              {action}
            </button>
          )}
        </div>
        {!unique ? (
          <p className="ct-alert">项目或设备信息重复，请重新核对任务台。</p>
        ) : !available.length || !limit ? (
          <p className="ct-note">暂无可添加项目，请检查已有信任和剩余名额。</p>
        ) : (
          <>
            <div className="bp-tools">
              <div className="bp-search">
                <Search size={16} aria-hidden />
                <input
                  type="text"
                  aria-label="搜索可添加项目"
                  autoComplete="off"
                  placeholder="按项目名搜索"
                  ref={input}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Escape' && query) {
                      e.preventDefault()
                      e.stopPropagation()
                      search('')
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      list.current?.querySelector<HTMLInputElement>('input:enabled')?.focus()
                    }
                  }}
                />
                {query && (
                  <button aria-label="清除项目搜索" onClick={() => restore(only)}>
                    <X size={15} />
                  </button>
                )}
              </div>
              <button className="bp-only" type="button" aria-pressed={only} onClick={() => narrow(!only)}>
                <CheckCheck size={16} />
                只看已选
              </button>
            </div>
            <div className="bp-count" role="status">
              <span>当前显示 {rows.length} 项</span>
              {hidden > 0 && (
                <button onClick={() => restore(true)}>另有 {hidden} 项已选 · 查看全部已选</button>
              )}
              {selected.length > limit && <b>超出名额，请取消部分选择</b>}
            </div>
            {rows.length ? (
              <div className="hb-scope bp-list" ref={list}>
                {rows.map((p) => (
                  <label key={p.id} className="ct-check">
                    <input
                      type="checkbox"
                      checked={chosen.has(p.id)}
                      disabled={!chosen.has(p.id) && !room}
                      onChange={(e) =>
                        include(
                          e.target.checked
                            ? [...scope, { id: p.id, identity: p.identity }]
                            : scope.filter((s) => s.id !== p.id),
                        )
                      }
                    />
                    <ProjectMark project={p.project} />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="bp-empty">
                <span>{word ? '没有匹配的项目' : '尚未选择项目'}</span>
                <button className="text-link" onClick={() => restore()}>
                  清除筛选
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </>
  )
  const summary = (
    <section className="bp-review" aria-label="全部已选项目">
      <div className="bp-heading">
        <b>全部已选项目 · {selected.length}</b>
        {hidden > 0 && <span>含筛选时未显示的 {hidden} 项</span>}
      </div>
      <div className="hb-scope bp-list">
        {selected.map((p, i) => (
          <div key={p.id} className="ct-route">
            <small>{String(i + 1).padStart(2, '0')}</small>
            <ProjectMark project={p.project} />
            <strong>{p.name}</strong>
            {!visible.has(p.id) && <span className="bp-other">筛选外</span>}
          </div>
        ))}
      </div>
    </section>
  )
  return {
    device: phone?.id ?? '',
    name: phone?.caption,
    scope: selected.map((p) => p.id),
    valid,
    proof,
    fields,
    summary,
  }
}
