import { projectTitle } from './ProjectTitle'
import { deviceTitle } from './DeviceIdentity'
import { usePeerReview } from './usePeerReview'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  CircleAlert,
  CircleCheckBig,
  Clock3,
  FileText,
  LockKeyhole,
  MessageCirclePlus,
  Monitor,
  Reply,
  RotateCw,
  ScanText,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import { useFeed } from './feed'
import { date, fullDate, HttpError, when, type Project, type Task, type TaskActions } from './model'
import { Empty, Spinner } from './ui'
import { ActiveTask, ConfirmDialog, HistoryPanel, Result, type Entry } from './RelayTask'
import './relay.css'

type Status = {
  rev: string
  channel: string
  serverTime: number
  page: number
  more: boolean
  local: boolean
  enabled: boolean
  devices: { id: string; name: string; os: string }[]
  device: string
  until: number
  remaining: number
  other: string
  busy: boolean
  active: Entry | null
  history: Entry[]
}
type Preview = { ticket: string; receipt: string; prompt: string; context: string; until: number }
interface Props {
  project: Project
  tasks: Task[]
  actions: TaskActions
  initialTask?: string
}

type Draft = { text: string; receipt?: string } & (
  | { kind: 'send'; task: string; source: string }
  | { kind: 'answer'; id: string; request: string; index: number }
)
type Recovery = { draft?: Draft; focus?: string; message: string; warning?: boolean }

// The mobile dashboard unmounts private views on disconnect. Keep one short-lived draft only
// in this tab, never a preview ticket. Read it back only after checking the current channel.
let memory: { scope: string; channel: string; expires: number; page: number; draft: Draft } | undefined
let expiry: number | undefined
function forget() {
  window.clearTimeout(expiry)
  memory = undefined
}
window.addEventListener('orbit:relay-reset', forget)
window.addEventListener('pagehide', forget)

function received(draft: Draft, reconnected: boolean): Recovery {
  const label = draft.kind === 'send' ? '提问' : '回复'
  return {
    focus: draft.receipt,
    message: (reconnected ? '重连已核实 · ' : '') + '电脑已收到' + label,
  }
}

// An old read may arrive after a grant or revocation. Never replay a write on reconnect.
function useRelay(project: string) {
  const { api, view } = useFeed()
  const scope = view + ':' + project
  const [status, setStatus] = useState<Status>()
  const [recovery, recover] = useState<Recovery>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [offline, disconnect] = useState('')
  const version = useRef(0)
  const pending = useRef(false)
  const reading = useRef(false)
  const baseline = useRef<{ rev: string; page: number; channel: string; until: number } | null>(null)
  const accept = useCallback((data?: Status) => {
    if (!data || data.channel !== baseline.current?.channel) recover(undefined)
    if (data?.active?.answerUntil) data.active.answerUntil += Date.now() - data.serverTime
    baseline.current = data
      ? {
          rev: data.rev,
          page: data.page,
          channel: data.channel,
          until: data.local ? Infinity : Date.now() + data.until - data.serverTime,
        }
      : null
    setStatus(data)
  }, [])
  const save = useCallback(
    (draft: Draft) => {
      const current = baseline.current
      if (!current?.channel) return
      forget()
      if (!draft.text) return
      const expires = Math.min(current.until, Date.now() + 600000)
      memory = { scope, channel: current.channel, draft, expires, page: current.page }
      expiry = window.setTimeout(forget, Math.max(0, expires - Date.now()))
    },
    [scope],
  )
  const refresh = useCallback(async () => {
    if (document.hidden || pending.current || reading.current) return
    const serial = version.current
    reading.current = true
    try {
      const previous = baseline.current
      const data = await api<Status | { same: true }>('relay/status', {
        project,
        ...(!previous && memory?.scope === scope && { page: memory.page }),
        ...(previous && { known: previous.rev, page: previous.page }),
      })
      if (serial !== version.current || 'same' in data) return
      if (
        memory &&
        (memory.scope !== scope || memory.channel !== data.channel || memory.expires <= Date.now())
      )
        forget()
      const draft = memory?.draft
      let next = data
      let restored: Recovery | undefined
      if (!previous && draft) {
        restored = { draft, message: '已恢复未发送的草稿，请核对后再发送。' }
        if (draft.kind === 'send' && draft.receipt) {
          // Invalidate a still-unused preview under the same server lock as sending. A delayed
          // original request cannot race the next preview, even if the first reply was lost.
          const verified = await api<Status & { delivery: 'received' | 'unsent' | 'unknown' }>(
            'relay/verify',
            {
              project,
              channel: data.channel,
              receipt: draft.receipt,
            },
          )
          if (serial !== version.current || memory?.draft !== draft) return
          if (verified.delivery === 'received' || !data.page) next = verified
          if (verified.delivery === 'received') restored = received(draft, true)
          else if (verified.delivery === 'unknown')
            restored = {
              draft,
              warning: true,
              message: '未找到这次回执，草稿已恢复。请先检查最近记录，避免重复发送。',
            }
        } else if (draft.kind === 'answer' && data.active?.request !== draft.request) {
          const entry =
            data.active?.id === draft.id ? data.active : data.history.find((e) => e.id === draft.id)
          restored =
            draft.receipt && entry?.exchanges[draft.index]?.answer === draft.text.trim()
              ? received(draft, true)
              : { message: '这条提问已处理或过期，请查看对话记录。', warning: true }
        }
        if (!restored.draft) forget()
      } else if (draft?.kind === 'answer' && data.active?.request !== draft.request) {
        forget()
        recover(undefined)
      }
      accept(next)
      if (restored) recover(restored)
      disconnect('')
    } catch (e) {
      if (serial === version.current) {
        if (e instanceof HttpError && [401, 403, 409].includes(e.status)) forget()
        accept()
        disconnect(e instanceof HttpError ? e.message : '暂时无法连接电脑，正在重新检查。')
      }
    } finally {
      reading.current = false
    }
  }, [api, project, scope, accept])
  useEffect(() => {
    void refresh()
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      version.current++
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])
  const live = !!status?.active || !!offline
  useEffect(() => {
    const timer = window.setInterval(refresh, live ? 2000 : 5000)
    return () => window.clearInterval(timer)
  }, [live, refresh])
  async function act<T extends Status | Preview = Status>(op: string, fields: object, delivery?: Draft) {
    if (pending.current) return
    const serial = ++version.current
    pending.current = true
    setBusy(true)
    fail('')
    if (delivery) save(delivery)
    try {
      const reply = await api<T>('relay/' + op, { project, page: baseline.current?.page ?? 0, ...fields })
      if (serial !== version.current) return
      if ('local' in reply) accept(reply)
      if (delivery) {
        forget()
        recover(received(delivery, false))
      }
      return reply
    } catch (e) {
      if (serial !== version.current) return
      if (e instanceof HttpError && e.status < 500 && ![401, 403, 409].includes(e.status)) {
        if (delivery) save({ ...delivery, receipt: undefined })
        fail(e.message)
      } else {
        if (e instanceof HttpError && [401, 403].includes(e.status)) forget()
        accept()
        disconnect(
          e instanceof HttpError
            ? e.message
            : delivery
              ? '正在自动核实回执，不会重复发送。'
              : '连接中断，正在重新检查。',
        )
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return {
    status,
    busy,
    error,
    clear: () => fail(''),
    offline,
    refresh,
    act,
    recovery,
    save,
    dismiss: () => recover(undefined),
  }
}

export type Controls = Pick<
  ReturnType<typeof useRelay>,
  'busy' | 'error' | 'act' | 'clear' | 'save' | 'recovery' | 'dismiss'
>
const durations = [
  [30, '30 分钟'],
  [120, '2 小时'],
  [480, '8 小时'],
] as const
function Access({
  project,
  status,
  actions,
  control,
  review,
}: {
  project: Project
  status: Status
  actions: TaskActions
  control: Controls
  review: ReturnType<typeof usePeerReview>
}) {
  const [minutes, choose] = useState(30)
  const { peer: selected, confirm, expired, pick, begin, cancel, reset } = review
  const title = selected ? deviceTitle(selected) + ' · ' + selected.os : ''
  const other = projectTitle(actions.projects.find((p) => p.id === status.other))
  const change = async () => {
    if (!confirm || (confirm === 'enable' && !selected)) return
    const ok = await control.act(
      confirm,
      confirm === 'enable'
        ? { device: selected?.id, minutes, confirm: true }
        : { expectedDevice: status.device, expectedUntil: status.until },
    )
    if (ok) reset()
  }
  const start = () => {
    control.clear()
    begin()
  }
  const expiry =
    (date(status.until) === date(Date.now()) ? '' : date(status.until) + ' ') + when(status.until)
  const message = (
    <span className="relay-expiry" title={fullDate(status.until)}>
      <Clock3 size={14} />
      {expiry} 到期 · 还可发 {status.remaining} 次
    </span>
  )
  if (!status.local)
    return (
      <div className="relay-lease">
        <strong>
          <ShieldCheck size={15} />
          已授权
        </strong>
        {message}
      </div>
    )
  return (
    <section className="relay-access">
      <header>
        <h2>
          <Smartphone size={18} />
          手机对话
        </h2>
        <span className="relay-badge" data-active={status.enabled}>
          {status.enabled ? '已开启' : '未开启'}
        </span>
      </header>
      {expired && (
        <p className="relay-note" role="status">
          设备、项目或授权已变化，请重新选择并核对。
        </p>
      )}
      {status.enabled ? (
        <>
          <strong>{title || '当前设备暂不可用'}</strong>
          {message}
          <p className="relay-note">授权仅限本项目。到期、重启星轨或撤销授权都会停止此手机正在进行的对话。</p>
          <button className="secondary relay-disable" disabled={control.busy} onClick={start}>
            关闭手机对话
          </button>
        </>
      ) : status.other ? (
        <p className="relay-note">
          {other ? '请先在「' + other + '」中关闭手机对话。' : '已有其他项目授权，请先关闭。'}
        </p>
      ) : !status.devices.length ? (
        <p className="relay-note">
          先从电脑的「手机访问 → 外出访问」授权一台 Tailscale 设备，再到此处开启对话。
        </p>
      ) : (
        <>
          <p className="relay-note">选一台已有查看权限的设备，临时允许它在本项目内发起文字对话。</p>
          <label className="relay-choice">
            <Smartphone size={15} />
            <span>{title || '选择已授权设备'}</span>
            <ChevronDown size={15} />
            <select aria-label="对话设备" value={selected?.id || ''} onChange={(e) => pick(e.target.value)}>
              <option value="">选择已授权设备</option>
              {status.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {deviceTitle(d)} · {d.os}
                </option>
              ))}
            </select>
          </label>
          <div className="relay-durations" role="group" aria-label="授权时长">
            {durations.map(([n, label]) => (
              <button key={n} aria-pressed={n === minutes} onClick={() => choose(n)}>
                {label}
              </button>
            ))}
          </div>
          <button className="secondary relay-enable" disabled={!selected || control.busy} onClick={start}>
            <LockKeyhole size={15} /> 开启手机对话
          </button>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm === 'enable' ? '开启手机对话' : '关闭手机对话'}
          label={confirm === 'enable' ? '确认开启' : '确认关闭'}
          control={control}
          disabled={confirm === 'enable' && !selected}
          action={change}
          close={cancel}
          danger={confirm === 'disable'}
        >
          <div className="relay-review">
            <b>{projectTitle(project)}</b>
            <p>
              {title || '当前设备暂不可用'}
              {' · ' +
                (confirm === 'enable' ? durations.find(([n]) => n === minutes)?.[1] : expiry + ' 到期')}
            </p>
          </div>
          {confirm === 'enable' ? (
            <>
              <p>
                此设备可以在当前项目向 Codex 发送最多 10
                次文字请求，使用你当前账号的额度。每次追问也计入，回答澄清问题不另计次数。
              </p>
              <p>请确认设备由你保管。授权到期或关闭时，手机正在进行的对话会停止。重启星轨后需要重新开启。</p>
            </>
          ) : (
            <p>将停止此设备正在进行的对话并收回发送权限。原来的看板查看权限保持不变。</p>
          )}
        </ConfirmDialog>
      )}
    </section>
  )
}

function Composer({
  tasks,
  actions,
  status,
  control,
  current,
  source,
  choose,
  stopFollow,
  prompt,
  write,
  onSent,
}: {
  tasks: Task[]
  actions: TaskActions
  status: Status
  control: Controls
  current: string
  source?: Entry
  choose: (task: string) => void
  stopFollow: () => void
  prompt: string
  write: (value: string) => void
  onSent: (data: Status) => void
}) {
  const [preview, show] = useState<Preview>()
  const [expired, expire] = useState(false)
  const task = tasks.find((t) => t.id === current)
  const blocked = status.busy || (!status.local && status.remaining <= 0)
  useEffect(() => {
    if (!preview) return
    const timer = window.setTimeout(() => expire(true), 120000)
    return () => window.clearTimeout(timer)
  }, [preview])
  const prepare = async () => {
    const draft = await control.act<Preview>('preview', {
      task: current,
      source: source?.id || '',
      prompt: prompt.trim(),
    })
    if (draft) {
      show(draft)
      expire(false)
    }
  }
  const send = async () => {
    if (!preview || expired) return
    const reply = await control.act(
      'send',
      { ticket: preview.ticket, confirm: true },
      {
        kind: 'send',
        receipt: preview.receipt,
        text: prompt,
        task: current,
        source: source?.id || '',
      },
    )
    if (reply) {
      show(undefined)
      onSent(reply)
    } else expire(true)
  }
  return (
    <section className="relay-start">
      <header>
        <h2>
          <MessageCirclePlus size={19} />
          {source ? '继续追问' : '新建对话'}
        </h2>
        <span className="relay-badge">仅文字</span>
      </header>
      <p className="relay-note">
        单独向 Codex 提问。只发送你核对过的文字，不读写项目文件，不运行命令，也不会回复到原对话。
      </p>
      {source ? (
        <div className="relay-follow">
          <Reply size={16} />
          <span>{source.prompt}</span>
          <button className="icon-btn" onClick={stopFollow} aria-label="取消追问">
            <X size={15} />
          </button>
        </div>
      ) : (
        <div className="relay-ref">
          <label className="relay-choice">
            <FileText size={15} />
            <span>{task?.title || '引用任务（可选）'}</span>
            <ChevronDown size={15} />
            <select
              aria-label="引用任务"
              value={current}
              disabled={control.busy}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">不引用任务</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {date(t.updated)} · {t.title}
                </option>
              ))}
            </select>
          </label>
          {task && (
            <button
              className="icon-btn"
              aria-label="打开引用的任务"
              title="打开引用的任务"
              onClick={() => actions.open(task)}
            >
              <ArrowUpRight size={16} />
            </button>
          )}
        </div>
      )}
      <div className="relay-input">
        <textarea
          aria-label="对话内容"
          maxLength={2000}
          placeholder={
            source
              ? '围绕这条回复继续提问…'
              : task
                ? '例如，请梳理这轮任务还需要确认的事项。'
                : '例如，帮我整理一份移动端验收清单。'
          }
          value={prompt}
          autoComplete="off"
          disabled={control.busy}
          onChange={(e) => write(e.target.value)}
        />
        <span>{prompt.length} / 2000</span>
      </div>
      {blocked && (
        <p className="relay-warning">
          {status.busy ? '已在处理另一条对话，请稍后再发。' : '本次授权次数已用完，请在电脑上重新开启。'}
        </p>
      )}
      {control.error && !preview && (
        <p className="project-error" role="alert">
          {control.error}
        </p>
      )}
      <footer>
        <p className="relay-note">
          {source
            ? '引用上一轮提问与回复的节选。'
            : task
              ? '引用任务的请求与回复或进展节选。'
              : '未选择引用，只发送本次输入。'}
        </p>
        <button
          className="primary"
          disabled={!prompt.trim() || control.busy || blocked || (!!current && !task)}
          onClick={prepare}
        >
          <ScanText size={16} />
          预览发送
        </button>
      </footer>
      {preview && (
        <ConfirmDialog
          title="核对发送内容"
          label="确认发送"
          action={send}
          control={control}
          close={() => show(undefined)}
          disabled={expired || blocked}
          cancel="返回修改"
        >
          <p className="relay-warning">确认后，以下文字会发给 Codex，使用当前账号额度。请移除敏感信息。</p>
          <div className="relay-review">
            <b>你的提问</b>
            <p>{preview.prompt}</p>
          </div>
          {preview.context && (
            <div className="relay-review">
              <b>一同发送的引用</b>
              <p>{preview.context}</p>
            </div>
          )}
          <p className="relay-note">
            {expired
              ? '请返回重新预览。'
              : blocked
                ? '暂时无法发送，请返回检查对话状态。'
                : '预览在 ' + when(preview.until, true) + ' 失效。'}
          </p>
        </ConfirmDialog>
      )}
    </section>
  )
}

function Desk({
  project,
  tasks,
  actions,
  initialTask,
  status,
  control,
  review,
}: Props & { status: Status; control: Controls; review: ReturnType<typeof usePeerReview> }) {
  const notice = control.recovery
  const draft = notice?.draft?.kind === 'send' ? notice.draft : undefined
  const [prompt, write] = useState(draft?.text ?? '')
  const [current, choose] = useState(draft?.task ?? initialTask ?? '')
  const [follow, setFollow] = useState(draft?.source ?? '')
  const [focus, pick] = useState(notice?.focus ?? '')
  const start = useRef<HTMLDivElement>(null)
  const active = status.active
  const source = status.history.find((entry) => entry.id === follow)
  const selected = status.history.find((entry) => entry.id === focus)
  const go = () => window.requestAnimationFrame(() => start.current?.scrollIntoView({ block: 'start' }))
  const onSent = (data: Status) => {
    write('')
    setFollow('')
    choose('')
    pick(data.active?.id || data.history[0]?.id || '')
    go()
  }
  const show = (id: string) => {
    control.clear()
    control.dismiss()
    pick(id)
    go()
  }
  const ask = (entry: Entry) => {
    choose('')
    setFollow(entry.id)
    show('')
  }
  const loadPage = async (page: number) => {
    if (await control.act('status', { page })) {
      setFollow('')
      pick('')
    }
  }
  useEffect(() => {
    if (active && !prompt) pick(active.id)
  }, [active?.id])
  useEffect(() => {
    if (!active && prompt) control.save({ kind: 'send', text: prompt, task: current, source: follow })
  }, [active, prompt, current, follow, control.save])
  return (
    <div className="relay-layout">
      <div ref={start} className="relay-main">
        {!status.local && <Access {...{ project, status, control, actions, review }} />}
        {notice && (
          <div className="relay-receipt" data-warning={!!notice.warning} role="status">
            {notice.warning ? <CircleAlert size={16} /> : <CircleCheckBig size={16} />}
            <span>
              {notice.message}
              {notice.focus && <small>回执 {notice.focus.slice(-8).toUpperCase()}</small>}
            </span>
            <button className="icon-btn" aria-label="关闭对话提示" onClick={control.dismiss}>
              <X size={15} />
            </button>
          </div>
        )}
        {active ? (
          <ActiveTask key={active.id} entry={active} control={control} />
        ) : selected ? (
          <Result
            key={selected.id}
            entry={selected}
            local={status.local}
            control={control}
            tasks={tasks}
            actions={actions}
            ask={ask}
            close={() => show('')}
          />
        ) : follow && !source ? (
          <Empty title="原对话已不可用">
            <button className="secondary" onClick={() => setFollow('')}>
              取消追问
            </button>
          </Empty>
        ) : (
          <Composer
            {...{ tasks, actions, status, control, current, source, choose, prompt, onSent }}
            write={(value) => {
              control.dismiss()
              if (!value) forget()
              write(value)
            }}
            stopFollow={() => setFollow('')}
          />
        )}
      </div>
      <aside className="relay-rail">
        {status.local && <Access {...{ project, status, control, actions, review }} />}
        <HistoryPanel
          key={status.page}
          page={status.page}
          hasMore={status.more}
          loadPage={loadPage}
          history={status.history}
          selected={focus}
          open={show}
          disabled={!!active || control.busy}
        />
      </aside>
    </div>
  )
}

export default function Relay(props: Props) {
  const { status, offline, refresh, ...control } = useRelay(props.project.id)
  const review = usePeerReview(props.project, status)
  return (
    <section className="relay" aria-label="项目对话">
      {offline ? (
        <Empty icon={Monitor} title="暂时无法确认对话状态" text={offline}>
          <button className="secondary" onClick={refresh}>
            <RotateCw size={14} />
            重新检查
          </button>
        </Empty>
      ) : !status ? (
        <Spinner label="正在核对对话权限" />
      ) : !status.local && !status.enabled ? (
        <section className="relay-closed">
          <LockKeyhole size={23} />
          <h2>这台设备当前只能查看</h2>
          <p>
            在电脑上打开「{projectTitle(props.project)}
            」的「对话」，选择这台设备和授权时长，再点「开启手机对话」。
          </p>
          <button className="secondary" onClick={refresh}>
            <CircleCheckBig size={15} />
            检查授权
          </button>
        </section>
      ) : (
        <Desk key={status.channel} {...props} status={status} control={control} review={review} />
      )}
    </section>
  )
}
