import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Laptop, MonitorOff, Search, Settings2, Smartphone, X } from 'lucide-react'
import { relative, type AccessDevice, type RemoteInfo, type Verification } from './model'
import './DeviceList.css'

const filters = { all: '全部设备', approved: '已授权', pending: '未授权', unavailable: '暂不可用' }
type Filter = keyof typeof filters
type Action = 'edit' | 'revoke' | 'all'
type Selection = { action: Action; id: string; stamp: string }
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

// Use the same labels as control, chat and collaboration. Older servers
// omit labels, so retain local numbering for their full inventory.
function identify(devices: AccessDevice[]) {
  const groups = new Map<string, string[]>()
  for (const d of devices) {
    const name = normalize(d.name)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(d.id)
  }
  for (const ids of groups.values()) ids.sort()
  return devices.map((d) => {
    const ids = groups.get(normalize(d.name))!
    const duplicate = !!d.label || ids.length > 1
    const label = d.label || (duplicate ? d.name + ' · 同名 ' + (ids.indexOf(d.id) + 1) : d.name)
    return { ...d, label, duplicate }
  })
}
export type ListedDevice = ReturnType<typeof identify>[number]

// Reachability and session counts can change while reading. A different
// account, device identity, verification setting or approval requires review.
function stamp(account: string | undefined, rows: ListedDevice[], id: string) {
  return JSON.stringify([
    account,
    rows
      .filter((r) => (id ? r.id === id : r.approved))
      .map((r) => JSON.stringify([r.id, r.name, r.label, r.os, r.approved, r.mode, !!r.unavailable]))
      .sort(),
  ])
}

export function useDeviceList(
  info: RemoteInfo | undefined,
  busy: boolean,
  policy: Record<Verification, [string, string]>,
) {
  const [query, search] = useState('')
  const [filter, choose] = useState<Filter>('all')
  const [selection, select] = useState<Selection>()
  const [changed, notify] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const group = useRef<HTMLDivElement>(null)
  const prior = useRef<Selection | undefined>(undefined)
  const owner = useRef(info?.account)
  const devices = identify(info?.devices ?? [])
  const counts = {
    all: devices.length,
    approved: devices.filter((d) => d.approved).length,
    pending: devices.filter((d) => !d.approved).length,
    unavailable: devices.filter((d) => d.unavailable).length,
  }
  const word = normalize(query)
  const rows = devices.filter(
    (d) =>
      (filter === 'all' ||
        (filter === 'approved' ? d.approved : filter === 'pending' ? !d.approved : d.unavailable)) &&
      normalize(d.name).includes(word),
  )
  const checking =
    selection && selection.stamp === stamp(info?.account, devices, selection.id) ? selection : undefined
  const selected = devices.find((d) => d.id === checking?.id)
  const tools = devices.length > 2 || !!query || filter !== 'all'
  function begin(action: Action, id = '') {
    if (busy) return
    notify(false)
    select({ action, id, stamp: stamp(info?.account, devices, id) })
  }
  function end() {
    select(undefined)
  }
  function clearSelection() {
    prior.current = undefined
    end()
  }
  function reset() {
    clearSelection()
    notify(false)
    search('')
    choose('all')
  }
  useLayoutEffect(() => {
    if (owner.current !== info?.account) {
      owner.current = info?.account
      reset()
    }
    if (selection && !checking) {
      end()
      notify(true)
    }
  }, [info?.account, checking, selection])
  useLayoutEffect(() => {
    const last = prior.current
    prior.current = checking
    if (!last || checking || busy) return
    const list = group.current
    const index = rows.findIndex((d) => d.id === last.id)
    const row = list?.querySelectorAll<HTMLElement>('.device-item')[index]
    const button = row?.querySelector<HTMLButtonElement>(last.action === 'revoke' ? '.revoke' : 'button')
    const next = button ?? row ?? input.current ?? list
    next?.focus()
  }, [checking, busy, rows])

  const list = info && (
    <div className="device-group dv-list" ref={group} tabIndex={-1} role="region" aria-label="我的设备">
      <div className="device-subhead">
        <strong>我的设备</strong>
        <span role="status">
          {tools && (word || filter !== 'all')
            ? '匹配 ' + rows.length + ' / ' + devices.length + ' 台'
            : info.approved + ' 台已授权'}
        </span>
      </div>
      {tools && (
        <div className="dv-tools">
          <label className="dv-search">
            <Search size={15} aria-hidden />
            <input
              ref={input}
              type="text"
              inputMode="search"
              autoComplete="off"
              spellCheck={false}
              aria-label="搜索设备名称"
              placeholder="搜索设备名称"
              value={query}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  e.stopPropagation()
                  search('')
                  clearSelection()
                }
              }}
              onChange={(e) => {
                clearSelection()
                notify(false)
                search(e.target.value)
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="清除设备搜索"
                onClick={() => {
                  clearSelection()
                  search('')
                  input.current?.focus()
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <label className="dv-select" data-active={filter !== 'all'}>
            <select
              aria-label="筛选设备状态"
              value={filter}
              onChange={(e) => {
                clearSelection()
                notify(false)
                choose(e.target.value as Filter)
              }}
            >
              {(Object.keys(filters) as Filter[]).map((k) => (
                <option value={k} key={k}>
                  {filters[k]} · {counts[k]}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden />
          </label>
        </div>
      )}
      {changed && (
        <p className="dv-change" role="status">
          设备或授权已变化，请重新核对后再选择。
        </p>
      )}
      {!rows.length &&
        (query || filter !== 'all' ? (
          <div className="dv-empty">
            <p>没有符合条件的设备</p>
            <button
              className="text-link"
              onClick={() => {
                reset()
                input.current?.focus()
              }}
            >
              清除筛选
            </button>
          </div>
        ) : (
          <p className="muted">手机连接到你的 Tailscale 私网后会自动出现在这里。</p>
        ))}
      {rows.map((d) => {
        const Icon = d.unavailable ? MonitorOff : d.phone ? Smartphone : Laptop
        return (
          <div
            key={d.id}
            className="device-item"
            role="group"
            aria-label={d.label}
            tabIndex={-1}
            data-approved={d.approved}
            data-unavailable={!!d.unavailable}
          >
            <span className={'peer-icon' + (d.online && !d.unavailable ? ' online' : '')} aria-hidden>
              <Icon size={18} />
              {!d.unavailable && <i />}
            </span>
            <div>
              <div className="dv-title">
                <bdi>
                  <b>{d.label}</b>
                </bdi>
                <span className="dv-tag">{d.approved ? '已授权' : '未授权'}</span>
              </div>
              <p>
                {d.unavailable ? (
                  <span className="dv-alert">暂不可用</span>
                ) : (
                  <>
                    <bdi>{d.os}</bdi> · {d.online ? '在线' : '离线'}
                  </>
                )}
                {d.approved && d.mode ? ' · ' + policy[d.mode][0] : ''}
              </p>
              {d.unavailable ? (
                <p>{d.approved ? '仍保留授权，可撤销。' : '请先检查私网连接。'}</p>
              ) : (
                !!d.lastUsed && (
                  <p>
                    {relative(d.lastUsed, Date.now())}访问 · {d.sessions} 个会话
                  </p>
                )
              )}
            </div>
            {d.approved ? (
              <div className="device-controls">
                {!d.unavailable && (
                  <button
                    className="icon-btn"
                    aria-label={'修改 ' + d.label + ' 的验证方式'}
                    title="验证方式"
                    disabled={busy}
                    onClick={() => begin('edit', d.id)}
                  >
                    <Settings2 size={16} />
                  </button>
                )}
                <button
                  className="text-link revoke"
                  aria-description={d.label}
                  disabled={busy}
                  onClick={() => begin('revoke', d.id)}
                >
                  撤销
                </button>
              </div>
            ) : (
              !d.unavailable && (
                <button
                  className="secondary"
                  aria-description={d.label}
                  disabled={busy}
                  onClick={() => begin('edit', d.id)}
                >
                  授权
                </button>
              )
            )}
          </div>
        )
      })}
    </div>
  )
  return {
    list,
    device: checking?.action === 'edit' ? selected : undefined,
    revoking: checking?.action === 'revoke' ? selected : undefined,
    all: checking?.action === 'all',
    disable: () => begin('all'),
    end,
  }
}
