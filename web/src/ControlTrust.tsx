import { projectTitle, projectStamp, useProjectReview } from './ProjectTitle'
import { deviceStamp, deviceTitle } from './DeviceIdentity'
import { useDeviceStampReview } from './Alongside'
import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  LockKeyhole,
  RotateCw,
  Search,
  ShieldCheck,
  ShieldMinus,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react'
import type { Hub, HubGate } from './ControlHub'
import { type Right, desktopRights } from './controlState'
import { type Project, fullDate, date, when } from './model'
import { ProjectMark } from './ui'
import { Choice, OrbitPlate, Sheet } from './ControlParts'
import { phoneTrustRows, PhoneTrustList } from './PhoneTrust'
import './ControlTrust.css'

type RemoveRight = Exclude<Right, 'execute'>
export type TrustRule = {
  project: string
  device: string
  until: number
  rights: Right[]
  active: boolean
  temporary: boolean
  automatic: boolean
  paused: boolean
  canRenew: boolean
}
export type TrustChange = {
  ticket: string
  projects: string[]
  device: string
  action: 'renew' | 'restrict' | 'revoke'
  days: 0 | 30 | 90
  remove: RemoveRight[]
  confirm: true
}
type Review = {
  epoch: number
  request: TrustChange
  before: TrustRule[]
  device: string
  peer: string
  names: string[]
  selection: string
  estimate: number
}
type ProjectIndex = Map<string, Project>
const day = 86400000
const actions = { renew: '续期', restrict: '收窄权限', revoke: '撤销' }
const symbols = { renew: CalendarClock, restrict: ShieldMinus, revoke: Trash2 }
const options: RemoveRight[] = ['approve', 'interrupt']
const periods = { all: '全部', soon: '即将到期', active: '接管中', unverified: '需核实' }
const current = (data: Hub) => data.serverTime ?? Date.now()
const due = (until: number, now: number) => until > now && until <= now + 7 * day
const compact = (until: number) => date(until, true) + ' ' + when(until)
const left = (until: number, now: number) =>
  until <= now ? '已到期' : until - now < day ? '不足 1 天' : '剩余 ' + Math.ceil((until - now) / day) + ' 天'
const rightsLabel = (rights: Right[]) =>
  (['execute', 'interrupt', 'approve'] as Right[])
    .filter((r) => rights.includes(r))
    .map((r) => (r === 'execute' ? '执行' : desktopRights[r]))
    .join(' · ')
export function deviceLabel(data: Hub, id: string) {
  const d = data.devices.find((d) => d.id === id)
  const ids = Array.from(
    new Set([...(data.management?.rules.map((r) => r.device) ?? []), ...data.devices.map((d) => d.id)]),
  )
  const no = ids.sort().indexOf(id) + 1
  if (!d) return '待核实设备 ' + no
  const label = [deviceTitle(d), d.os].filter(Boolean).join(' · ')
  const values = [d.name, label].join(' ')
  if (
    !label ||
    ids.some((value) => values.toLowerCase().includes(value.toLowerCase())) ||
    /[:@\\/\p{Cf}\p{Cc}]|\d{1,3}(?:\.\d{1,3}){3}|\.local\b|[a-f0-9]{16,}/iu.test(values)
  )
    return '已批准设备 ' + no
  return data.devices.filter((x) => deviceTitle(x) === deviceTitle(d) && x.os === d.os).length > 1
    ? label + ' · ' + no
    : label
}

export function canManage(data: Hub, request: TrustChange) {
  const { projects, device, action, days, remove, ticket } = request
  if (
    !data.local ||
    !data.management ||
    !ticket ||
    ticket !== data.management.ticket ||
    !projects.length ||
    new Set(projects).size !== projects.length
  )
    return false
  const now = current(data)
  const rules = data.management.rules.filter((r) => projects.includes(r.project) && r.device === device)
  if (rules.length !== projects.length || rules.some((r) => r.temporary || r.until <= now)) return false
  if (action === 'revoke') return days === 0 && remove.length === 0
  if (rules.some((r) => r.active)) return false
  if (action === 'renew')
    return (
      (days === 30 || days === 90) &&
      !remove.length &&
      data.devices.some((d) => d.id === device) &&
      rules.every((r) => r.canRenew && r.until < now + days * day)
    )
  return (
    action === 'restrict' &&
    days === 0 &&
    remove.length > 0 &&
    remove.every((r) => options.includes(r)) &&
    rules.some((rule) => remove.some((r) => rule.rights.includes(r)))
  )
}

export function PhoneTrust({ data, projects }: { data: Hub; projects: ProjectIndex }) {
  if (!data.serverTime || data.local) return null
  const rules = phoneTrustRows(data, projects)
  if (!rules.length) return null
  // A changed scope closes the read-only sheet. Ordinary polls (including
  // ticket rotation and task progress) preserve the search and scroll.
  return <TrustSummary key={JSON.stringify(rules)} rules={rules} now={data.serverTime} />
}

function TrustSummary({ rules, now }: { rules: ReturnType<typeof phoneTrustRows>; now: number }) {
  const [open, show] = useState(false)
  const soon = rules.filter((m) => due(m.until, now))
  const first = soon[0]
  return (
    <>
      <div className={first ? 'ct-panel tm-warning' : 'tm-summary'}>
        <div className="ct-between">
          <h2>
            <CalendarClock size={18} />
            {first ? soon.length + ' 个项目的信任即将到期' : '已有 ' + rules.length + ' 个项目信任此手机'}
          </h2>
          <button className="secondary" onClick={() => show(true)}>
            查看信任详情
            <ChevronRight size={15} />
          </button>
        </div>
        {first && (
          <p>
            「<bdi>{first.title}</bdi>」{left(first.until, now)}
            ，请在电脑「全项目任务台」中管理信任。
          </p>
        )}
      </div>
      {open && (
        <Sheet
          title="本手机的项目信任"
          icon={Smartphone}
          close={() => show(false)}
          busy={false}
          footer={
            <button className="secondary" onClick={() => show(false)}>
              返回
            </button>
          }
        >
          <PhoneTrustList
            rules={rules.map((r) => ({ ...r, soon: due(r.until, now), remaining: left(r.until, now) }))}
          />
        </Sheet>
      )}
    </>
  )
}

function sameSelection(data: Hub, rules: TrustRule[]) {
  return rules.every((prev) =>
    data.management?.rules.some(
      (r) =>
        r.project === prev.project &&
        r.device === prev.device &&
        r.until === prev.until &&
        r.temporary === prev.temporary &&
        r.active === prev.active &&
        r.automatic === prev.automatic &&
        r.paused === prev.paused &&
        r.canRenew === prev.canRenew &&
        r.rights.length === prev.rights.length &&
        r.rights.every((right) => prev.rights.includes(right)),
    ),
  )
}
function updated(change: Review, r: TrustRule) {
  return change.request.action !== 'restrict' || change.request.remove.some((v) => r.rights.includes(v))
}
function applied(change: Review, after: TrustRule[]) {
  const { action, remove } = change.request
  return change.before.every((prev) => {
    const next = after.find((r) => r.project === prev.project)
    if (action === 'revoke') return !next
    if (!next || prev.device !== next.device) return false
    const expected = prev.rights.filter((right) => !remove.some((v) => v === right))
    return (
      expected.length === next.rights.length &&
      expected.every((right) => next.rights.includes(right)) &&
      (action === 'renew' ? next.until > prev.until : next.until === prev.until)
    )
  })
}
function Diff({ change, after }: { change: Review; after?: TrustRule[] }) {
  const { request, estimate, before, names } = change
  return (
    <div className="tm-diffs">
      {before.map((r, i) => {
        const next = after?.find((rule) => rule.project === r.project && rule.device === r.device)
        const renew = request.action === 'renew'
        const revoke = request.action === 'revoke'
        return (
          <div className="tm-diff" key={r.project}>
            <b>
              {names[i]}
              {!updated(change, r) && ' · 权限无需调整'}
            </b>
            <div className="tm-arrow">
              <span>{renew ? compact(r.until) : rightsLabel(r.rights)}</span>
              <ArrowRight size={15} />
              <strong>
                {revoke
                  ? after
                    ? '已撤销'
                    : '移除信任'
                  : renew
                    ? compact(next?.until ?? estimate)
                    : rightsLabel(
                        next?.rights ?? r.rights.filter((right) => !request.remove.some((v) => v === right)),
                      )}
              </strong>
            </div>
            {renew && <small>权限保持不变 · {rightsLabel(r.rights)}</small>}
            {request.action === 'restrict' && <small>期限保持不变 · {compact(r.until)}</small>}
            {r.active && <small>{after ? '本次接管已结束' : '接管中 · 本次接管将结束'}</small>}
          </div>
        )
      })}
    </div>
  )
}

export function TrustManager({
  data,
  gate,
  projects,
  back,
}: {
  data: Hub
  gate: HubGate
  projects: ProjectIndex
  back: () => void
}) {
  const [query, search] = useState('')
  const [device, pick] = useState('')
  const [period, filter] = useState<keyof typeof periods>('all')
  const [scope, select] = useState<TrustRule[]>([])
  const [action, choose] = useState<TrustChange['action']>('renew')
  const [days, duration] = useState<30 | 90>(30)
  const [remove, setRemove] = useState<RemoveRight[]>([])
  const [review, verify] = useState<Review>()
  const [result, complete] = useState<{ change: Review; after: TrustRule[]; time: number }>()
  const [uncertain, lost] = useState(false)
  const { busy, fresh } = gate
  const rules = data.management!.rules
  const now = current(data)
  const devices = Array.from(new Set(rules.map((r) => r.device)))
  const rawName = (r: TrustRule) =>
    projects.get(r.project)?.name ?? '不可用项目 ' + (rules.findIndex((x) => x.project === r.project) + 1)
  const name = (r: TrustRule) => projectTitle(projects.get(r.project)) || rawName(r)
  const identity = (items: TrustRule[]) => projectStamp(...items.map((r) => projects.get(r.project)))
  const sameProjects = useProjectReview(
    review?.selection,
    ...(review?.before.map((r) => projects.get(r.project)) ?? []),
  )
  const match = (r: TrustRule, period: keyof typeof periods) =>
    period === 'all' ||
    (period === 'soon'
      ? due(r.until, now)
      : period === 'active'
        ? r.active
        : !r.canRenew && !r.active && !r.temporary)
  const found = rules
    .filter(
      (r) =>
        (!device || r.device === device) &&
        [
          rawName(r),
          deviceLabel(data, r.device),
          rightsLabel(r.rights),
          ...r.rights.map((right) => desktopRights[right]),
          r.automatic ? '自动接管' : '',
        ]
          .join(' ')
          .normalize('NFKC')
          .toLowerCase()
          .replace(/\s+/g, '')
          .includes(query.normalize('NFKC').toLowerCase().replace(/\s+/g, '')),
    )
    .sort((a, b) => a.until - b.until)
  const shown = found.filter((r) => match(r, period))
  const owner = scope[0]?.device
  const peer = data.devices.find((d) => d.id === owner)
  const samePeer = useDeviceStampReview(review?.peer, peer)
  const active = scope.some((r) => r.active)
  const eligible = shown.filter((r) => !r.temporary && (!owner || r.device === owner))
  const oneDevice = new Set(eligible.map((r) => r.device)).size === 1
  const next: TrustChange = {
    ticket: data.management!.ticket,
    device: owner ?? '',
    projects: scope.map((r) => r.project),
    action,
    days: action === 'renew' ? days : 0,
    remove: action === 'restrict' ? remove : [],
    confirm: true,
  }
  const changed = !sameSelection(data, scope)
  const valid = fresh && !busy && !changed && canManage(data, next)
  const validReview =
    review &&
    sameProjects &&
    samePeer &&
    review.epoch === gate.epoch &&
    valid &&
    canManage(data, review.request) &&
    review.device === deviceLabel(data, review.request.device) &&
    review.names.every((n, i) => name(review.before[i]) === n)
  const hint = !scope.length
    ? '勾选同一台设备的项目。'
    : changed
      ? '所选项目已变化，请清空后重选。'
      : active && action !== 'revoke'
        ? '接管中只可撤销。若要续期或收窄权限，请先结束本次接管。'
        : action === 'renew' && scope.some((r) => !r.canRenew || !data.devices.some((d) => d.id === r.device))
          ? '设备或项目无法核实。只能收窄权限或撤销。'
          : action === 'renew' && !valid
            ? '新期限须晚于每个项目的原到期时间。'
            : action === 'restrict' && !valid
              ? '请勾选至少一项已授予的权限。'
              : ''
  function begin() {
    if (!valid) return
    gate.clear()
    lost(false)
    complete(undefined)
    verify({
      epoch: gate.epoch,
      request: next,
      before: scope,
      names: scope.map(name),
      selection: identity(scope),
      device: deviceLabel(data, owner),
      peer: deviceStamp(peer),
      estimate: now + days * day,
    })
  }
  async function submit() {
    if (!review || !validReview || uncertain) return
    const response = await gate.submit(review.request)
    if (
      !response ||
      typeof response !== 'object' ||
      !response.management ||
      !applied(review, response.management.rules)
    ) {
      lost(true)
      return
    }
    complete({ change: review, after: response.management.rules, time: current(response) })
    select([])
    verify(undefined)
    setRemove([])
    pick('')
    filter('all')
    search('')
    choose('renew')
    window.scrollTo(0, 0)
  }
  const Icon = symbols[action]
  return (
    <div className="content subpage ct-page hb-page tm-page">
      <header className="ct-hero tm-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" /> TRUST SETTINGS
          </span>
          <h1>管理信任</h1>
          <span className="ct-note">
            {rules.length} 个项目 · {devices.length} 台设备 · {rules.filter((r) => due(r.until, now)).length}{' '}
            项将在 7 天内到期
          </span>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          <button className="secondary" disabled={busy} onClick={back}>
            <ArrowLeft size={15} />
            返回任务台
          </button>
          <button className="icon-btn" disabled={busy} onClick={gate.read} aria-label="同步项目信任">
            <RotateCw size={17} />
          </button>
        </div>
      </header>
      {!review && gate.error && (
        <p role="alert" className="ct-alert">
          <CircleAlert size={16} />
          {gate.error}
        </p>
      )}
      {result && (
        <section role="status" className="ct-panel tm-result">
          <div className="ct-between">
            <h2>
              <CheckCircle2 size={17} />已{actions[result.change.request.action]} ·{' '}
              {result.change.before.filter((r) => updated(result.change, r)).length} 个项目
            </h2>
            <button className="icon-btn" aria-label="收起变更回执" onClick={() => complete(undefined)}>
              <X size={16} />
            </button>
          </div>
          <span className="ct-note">
            {result.change.device} · {fullDate(result.time)}
          </span>
          <Diff change={result.change} after={result.after} />
        </section>
      )}
      <div className="tm-grid">
        <section className="ct-stack tm-main">
          <div className="hb-tools">
            <div className="pk-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="搜索项目信任"
                placeholder="搜索项目、设备或权限"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <Choice
              title="筛选信任设备"
              selected={device ? String(devices.indexOf(device)) : ''}
              select={(v) => pick(v === '' ? '' : devices[Number(v)])}
            >
              <option value="">全部设备</option>
              {devices.map((id, i) => (
                <option key={id} value={i}>
                  {deviceLabel(data, id)}
                </option>
              ))}
            </Choice>
          </div>
          <div className="hb-tabs tm-tabs" role="group" aria-label="筛选信任状态">
            {(Object.keys(periods) as (keyof typeof periods)[]).map((key) => (
              <button
                key={key}
                aria-label={periods[key]}
                aria-pressed={period === key}
                onClick={() => filter(key)}
              >
                {periods[key]}
                <small>{found.filter((r) => match(r, key)).length}</small>
              </button>
            ))}
          </div>
          <div className="ct-between">
            <span className="ct-note">
              <Clock3 size={14} />
              按到期时间排序
            </span>
            <button
              className="text-link"
              disabled={!oneDevice || busy || !fresh}
              onClick={() => select(eligible)}
            >
              选中同设备项目
            </button>
          </div>
          {shown.map((r) => {
            const selected = scope.some((v) => v.project === r.project)
            const disabled = busy || !fresh || (!selected && (r.temporary || (!!owner && r.device !== owner)))
            const p = projects.get(r.project)
            return (
              <label
                key={r.project}
                className="ct-panel tm-rule"
                data-selected={selected}
                data-disabled={disabled}
              >
                <input
                  type="checkbox"
                  aria-label={'选择 ' + name(r)}
                  checked={selected}
                  disabled={disabled}
                  onChange={(e) =>
                    select(e.target.checked ? [...scope, r] : scope.filter((v) => v.project !== r.project))
                  }
                />
                <span className="tm-identity">
                  <strong className="ct-route">
                    {p && <ProjectMark project={p} />}
                    {name(r)}
                  </strong>
                  <span className="ct-note">
                    <Smartphone size={14} />
                    {deviceLabel(data, r.device)}
                  </span>
                </span>
                <span className="tm-deadline">
                  <b className="tm-when" data-soon={due(r.until, now)}>
                    {left(r.until, now)}
                  </b>
                  <small>{compact(r.until)}</small>
                </span>
                <span className="tm-tags">
                  {(['execute', 'interrupt', 'approve'] as Right[])
                    .filter((right) => r.rights.includes(right))
                    .map((right) => (
                      <span key={right}>{desktopRights[right]}</span>
                    ))}
                  {r.automatic && <span>{r.paused ? '自动接管已暂停' : '自动接管'}</span>}
                  {r.active ? (
                    <em>接管中 · 仅可撤销</em>
                  ) : r.temporary ? (
                    <em>临时控制中 · 暂不可改</em>
                  ) : !r.canRenew ? (
                    <em>需核实 · 不可续期</em>
                  ) : null}
                </span>
              </label>
            )
          })}
          {!shown.length && (
            <section className="ct-panel hb-empty">
              <LockKeyhole size={23} />
              <h2>{rules.length ? '暂无匹配项目' : '暂无项目信任'}</h2>
              <p className="ct-note">
                {rules.length ? '请调整筛选条件。' : '可返回任务台，为已批准的手机添加项目信任。'}
              </p>
            </section>
          )}
        </section>
        <aside className="ct-panel tm-editor">
          <div className="ct-between">
            <h2>
              <ShieldCheck size={17} />
              已选 {scope.length} 个项目
            </h2>
            {scope.length > 0 && (
              <button className="text-link" onClick={() => select([])}>
                清空选择
              </button>
            )}
          </div>
          {owner && (
            <div className="tm-scope">
              <b>{deviceLabel(data, owner)}</b>
              <p>{scope.map(name).join('、')}</p>
            </div>
          )}
          <div className="tm-actions" role="group" aria-label="变更方式">
            {(Object.keys(actions) as (keyof typeof actions)[]).map((key) => {
              const Symbol = symbols[key]
              return (
                <button
                  key={key}
                  disabled={active && key !== 'revoke'}
                  aria-pressed={action === key}
                  onClick={() => choose(key)}
                >
                  <Symbol size={17} />
                  {actions[key]}
                </button>
              )
            })}
          </div>
          {action === 'renew' ? (
            <>
              <div className="dt-days">
                {([30, 90] as const).map((d) => (
                  <button key={d} className="secondary" aria-pressed={days === d} onClick={() => duration(d)}>
                    {d} 天
                  </button>
                ))}
              </div>
              <p className="ct-note">
                从确认时起计算，保留当前权限。预计到期时间为 {compact(now + days * day)}。
              </p>
            </>
          ) : action === 'restrict' ? (
            <>
              {options.map((r) => (
                <label className="ct-check" key={r}>
                  <input
                    type="checkbox"
                    checked={remove.includes(r)}
                    onChange={(e) =>
                      setRemove(e.target.checked ? [...remove, r] : remove.filter((v) => v !== r))
                    }
                  />
                  移除{desktopRights[r]}
                </label>
              ))}
              <p className="ct-note">保留执行、选取任务和锁屏接管。重新增加权限需在电脑重新授权。</p>
            </>
          ) : (
            <p className="ct-alert">撤销后须在电脑重新授权。现有接管将结束，桌面任务继续运行。</p>
          )}
          {hint && <p className="ct-note tm-hint">{hint}</p>}
          <button className="primary" disabled={!valid} onClick={begin}>
            核对变更
            <ArrowRight size={16} />
          </button>
        </aside>
      </div>
      {review && (
        <Sheet
          title={'核对' + actions[action]}
          icon={Icon}
          busy={busy}
          wide
          close={() => verify(undefined)}
          error={gate.error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={() => verify(undefined)}>
                返回
              </button>
              {validReview && !uncertain && (
                <button
                  className={'primary' + (action === 'revoke' ? ' danger' : '')}
                  onClick={submit}
                  disabled={busy}
                >
                  确认{actions[action]}
                </button>
              )}
            </>
          }
        >
          {uncertain || (!validReview && !busy) ? (
            <p role="alert">
              {uncertain
                ? '未能核实变更结果，请返回查看最新状态。未自动重试。'
                : '项目、设备或授权状态已变化，请返回重新核对。'}
            </p>
          ) : (
            <>
              <div className="ct-between">
                <strong className="ct-line">
                  <Smartphone size={18} />
                  {review.device}
                </strong>
                <b>{review.names.length} 个项目</b>
              </div>
              <Diff change={review} />
              <p className={action === 'revoke' ? 'ct-alert' : 'ct-note'}>
                {action === 'renew'
                  ? '从本次确认起续期 ' + days + ' 天。上方为预计到期时间，不会增加权限。'
                  : action === 'restrict'
                    ? '仅移除所选权限，已执行的操作不受影响。恢复权限需要重新授权。'
                    : '将移除所选项目的长期信任并结束现有接管。原桌面任务继续执行，下次需在电脑重新授权。'}
              </p>
            </>
          )}
        </Sheet>
      )}
    </div>
  )
}
