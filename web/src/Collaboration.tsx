import { projectTitle } from './ProjectTitle'
import { deviceTitle } from './DeviceIdentity'
import { usePeerReview } from './usePeerReview'
import { useImageCommand } from './CommandLinks'
import { useState, useEffect, useRef, useCallback, type PointerEvent } from 'react'
import {
  BadgeCheck,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Flag,
  Heart,
  History,
  Inbox,
  LockKeyhole,
  MessageSquarePlus,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Undo2,
} from 'lucide-react'
import { useFeed } from './feed'
import { useCollaboration, ReviewButton, type Workspace, type Mark } from './Collab'
import type { Issue } from './Issues'
import {
  copyText,
  fullDate,
  HttpError,
  pad,
  when,
  type ArchiveItem,
  type Task,
  type TaskActions,
} from './model'
import { Close, Modal, Spinner } from './ui'
import './collab.css'

type Rect = { x: number; y: number; w: number; h: number }
type Note = {
  id: string
  task: string
  image: string
  rect: Rect | null
  text: string
  done: boolean
  mobile: boolean
  created: number
  updated: number
}
type State = {
  local: boolean
  enabled: boolean
  device: string
  devices: { id: string; name: string; os: string }[]
  other: string
  remaining: number
  until: number
  rev: string
  marks: Mark[]
  notes: Note[]
  log: {
    id: string
    kind: string
    label: string
    mobile: boolean
    created: number
    task: string
    image: string
  }[]
}
function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  )
}
function useProject(project: string) {
  const { api } = useFeed()
  const ctx = useCollaboration()
  const [state, accept] = useState<State>()
  const [busy, lock] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [offline, disconnect] = useState(false)
  const [now, tick] = useState(Date.now)
  const baseline = useRef('')
  const serial = useRef(0)
  const pending = useRef(false)
  const retry = useRef({ key: '', id: '' })
  const read = useCallback(async () => {
    if (pending.current || document.hidden) return
    const generation = ++serial.current
    try {
      const data = await api<State | { same: true }>(
        'collab/status',
        { project, ...(baseline.current ? { known: baseline.current } : {}) },
        AbortSignal.timeout(12000),
      )
      if (generation !== serial.current) return
      if (!('same' in data)) {
        baseline.current = data.rev
        accept(data)
      }
      disconnect(false)
    } catch {
      if (generation !== serial.current) return
      baseline.current = ''
      accept(undefined)
      disconnect(true)
    }
  }, [api, project])
  useEffect(() => {
    void read()
    const timer = setInterval(read, 6000)
    const time = setInterval(() => tick(Date.now()), 1000)
    window.addEventListener('orbit:review', read)
    window.addEventListener('online', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      serial.current++
      clearInterval(timer)
      clearInterval(time)
      window.removeEventListener('orbit:review', read)
      window.removeEventListener('online', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [read])
  async function run(op: string, fields: object, hint: string) {
    if (pending.current || !ctx.available) return false
    pending.current = true
    lock(true)
    setError('')
    setNotice('')
    const generation = ++serial.current
    const administrative = op === 'enable' || op === 'disable'
    const key = JSON.stringify([op, fields])
    if (key !== retry.current.key) retry.current = { key, id: nonce() }
    try {
      const response = await api<State>(
        'collab/' + op,
        {
          project,
          ...fields,
          ...(!administrative && { nonce: retry.current.id }),
        },
        AbortSignal.timeout(20000),
      )
      if (generation !== serial.current) return false
      retry.current = { key: '', id: '' }
      accept(response)
      baseline.current = response.rev
      disconnect(false)
      setNotice(hint)
      window.dispatchEvent(new Event('orbit:review'))
      ctx.update()
      if (['milestone', 'issue', 'toggle'].includes(op)) void ctx.refresh()
      return true
    } catch (err) {
      if (generation === serial.current) {
        setError(err instanceof HttpError ? err.message : '尚未收到回执，正在核对电脑记录。请核对后再重试。')
        baseline.current = ''
        if (err instanceof HttpError && [401, 403, 409].includes(err.status)) accept(undefined)
        ctx.update()
        window.setTimeout(() => {
          if (generation === serial.current) void read()
        }, 100)
      }
      return false
    } finally {
      pending.current = false
      lock(false)
    }
  }
  const time = state ? Math.max(0, Math.ceil((state.until - now) / 1000)) : 0
  const active = !!state?.enabled && time > 0
  const writable = ctx.available && !!state && !busy && (state.local || (active && state.remaining > 0))
  const feedback = (
    <>
      {error && (
        <div className="co-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="co-ok" role="status">
          <BadgeCheck size={16} />
          {notice}
        </div>
      )}
      {offline && (
        <p className="co-error">
          无法读取协作记录，正在重连。
          <button className="text-link" onClick={read}>
            重试
          </button>
        </p>
      )}
      {!state && !offline && <Spinner label="正在核对项目授权" />}
    </>
  )
  return { project, state, busy, active, writable, run, feedback, minutes: Math.ceil(time / 60) }
}
type Control = ReturnType<typeof useProject>

function Markup({
  image,
  rect,
  change,
}: {
  image: ArchiveItem
  rect: Rect | null
  change?: (r: Rect | null) => void
}) {
  const feed = useFeed()
  const start = useRef<{ x: number; y: number; id: number } | undefined>(undefined)
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)),
      y: Math.max(0, Math.min(1, (e.clientY - b.top) / b.height)),
    }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const a = start.current
    if (!a || a.id !== e.pointerId || !change) return
    const b = point(e)
    const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
    change(r.w < 0.015 || r.h < 0.015 ? null : r)
  }
  return (
    <div
      className={'co-canvas' + (change ? ' drawing' : '')}
      onPointerDown={(e) => {
        if (!change || e.button !== 0 || start.current) return
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { ...point(e), id: e.pointerId }
      }}
      onPointerMove={move}
      onPointerUp={(e) => {
        if (start.current?.id === e.pointerId) {
          move(e)
          start.current = undefined
        }
      }}
      onPointerCancel={() => {
        start.current = undefined
      }}
      onLostPointerCapture={() => {
        start.current = undefined
      }}
    >
      <img
        src={feed.imageUrl(image.id, change ? 'large' : 'cover')}
        loading="lazy"
        alt={image.name}
        draggable={false}
      />
      {rect && (
        <div
          aria-label="修改区域"
          className="co-rect"
          style={{
            left: rect.x * 100 + '%',
            top: rect.y * 100 + '%',
            width: rect.w * 100 + '%',
            height: rect.h * 100 + '%',
          }}
        />
      )}
    </div>
  )
}
function NoteList({
  items,
  images,
  ctrl,
  go,
}: {
  items: Note[]
  images: ArchiveItem[]
  ctrl: Control
  go?: (id: string) => void
}) {
  const launch = useImageCommand(ctrl.project)
  const [copied, copy] = useState('')
  const [limit, expand] = useState(8)
  if (!items.length)
    return <p className="co-muted">暂无协作待办。可以提交下一轮需求，或在成果图上标注需要修改的位置。</p>
  return (
    <div className="co-list">
      {items.slice(0, limit).map((n) => {
        const image = images.find((i) => i.id === n.image)
        const coords =
          n.rect && [n.rect.x, n.rect.y, n.rect.w, n.rect.h].map((v) => Math.round(v * 100) + '%').join('、')
        const description =
          (image
            ? image.name +
              ' · V' +
              pad(image.snapshot.version) +
              (coords ? ' · 左、上、宽、高 ' + coords : '') +
              '。'
            : '') + n.text
        return (
          <article key={n.id} className={'co-note' + (n.done ? ' done' : '')}>
            <div className="co-line">
              <strong>{n.done ? '已处理' : '待处理'}</strong>
              <span>
                {n.mobile ? '手机提交' : '电脑记录'} · {fullDate(n.created)}
              </span>
            </div>
            {image && (
              <button className="co-thumb" onClick={() => go?.(image.id)} disabled={!go}>
                <Markup image={image} rect={n.rect} />
                <span>
                  {image.name} · V{pad(image.snapshot.version)} {go && <ArrowUpRight size={14} />}
                </span>
              </button>
            )}
            <p>{n.text}</p>
            <div className="co-line">
              <button
                className="text-link"
                onClick={async () => copy((await copyText(description)) ? n.id : '')}
              >
                <Copy size={14} />
                {copied === n.id ? '已复制' : '复制需求'}
              </button>
              {launch && (
                <button
                  className="text-link"
                  onClick={() => launch(image, n.text, n.task, n.rect ?? undefined)}
                >
                  <ArrowUpRight size={14} />
                  交给 Codex
                </button>
              )}
              {ctrl.state?.local && (
                <button
                  className="text-link"
                  disabled={!ctrl.writable}
                  onClick={() =>
                    ctrl.run('resolve', { id: n.id, done: !n.done }, n.done ? '已重新打开' : '已标为处理完成')
                  }
                >
                  {n.done ? <Undo2 size={14} /> : <Check size={14} />}
                  {n.done ? '重新打开' : '标为已处理'}
                </button>
              )}
            </div>
          </article>
        )
      })}
      {items.length > limit && (
        <button className="text-link" onClick={() => expand(limit + 8)}>
          加载更多
        </button>
      )}
    </div>
  )
}

export function Review({ image, close }: { image: ArchiveItem; close: () => void }) {
  const launch = useImageCommand(image.project)
  const ctrl = useProject(image.project)
  const { state, writable, run } = ctrl
  const [rect, change] = useState<Rect | null>(null)
  const [text, write] = useState('')
  const [confirm, preview] = useState(false)
  const [selecting, select] = useState(false)
  const [arming, arm] = useState(false)
  const mark = state?.marks.find((m) => m.image === image.id)
  const notes = state?.notes.filter((n) => n.image === image.id) ?? []
  const exit = () => {
    if (!ctrl.busy) close()
  }
  return (
    <Modal label="标注与选版" className="popup co-dialog" close={exit}>
      <div className="popup-inside">
        <header>
          <h2>
            <ScanLine size={19} />
            标注与选版
          </h2>
          <Close action={exit} />
        </header>
        <div className="popup-body co-body">
          <div className="co-line">
            <b>{image.name}</b>
            <span>
              V{pad(image.snapshot.version)} · {image.snapshot.width} × {image.snapshot.height}
            </span>
          </div>
          <div className="co-figure">
            <Markup
              image={image}
              rect={rect}
              change={writable && !confirm && selecting ? change : undefined}
            />
          </div>
          {ctrl.feedback}
          {state && (state.local || ctrl.active) ? (
            <>
              <div className="co-buttons">
                <button
                  className="secondary"
                  disabled={!writable || confirm}
                  aria-pressed={!!mark?.liked}
                  onClick={() =>
                    run(
                      'mark',
                      { image: image.id, kind: 'liked', value: !mark?.liked },
                      mark?.liked ? '已取消满意标记' : '满意标记已同步',
                    )
                  }
                >
                  <Heart size={16} fill={mark?.liked ? 'currentColor' : 'none'} />
                  {mark?.liked ? '满意' : '标为满意'}
                </button>
                <button
                  className="secondary"
                  disabled={!writable || confirm}
                  aria-pressed={!!mark?.chosen}
                  onClick={() => arm(!arming)}
                >
                  <BadgeCheck size={16} />
                  {mark?.chosen ? '已选用' : '选用此版'}
                </button>
                <button
                  className="secondary"
                  aria-pressed={selecting}
                  disabled={!writable || confirm}
                  onClick={() => {
                    select(!selecting)
                    arm(false)
                  }}
                >
                  <ScanLine size={16} />
                  {selecting ? '结束框选' : '框选区域'}
                </button>
              </div>
              {arming && (
                <div className="co-verify">
                  <p>
                    {mark?.chosen
                      ? '取消此版本的选用标记？'
                      : '将此版设为这组图片的选用版本，保留所有历史版本。'}
                  </p>
                  <div className="co-line">
                    <button className="text-link" onClick={() => arm(false)}>
                      取消
                    </button>
                    <button
                      className="primary"
                      disabled={!writable}
                      onClick={async () => {
                        if (
                          await run(
                            'mark',
                            { image: image.id, kind: 'chosen', value: !mark?.chosen },
                            mark?.chosen ? '已取消选用' : '选用版本已同步至电脑',
                          )
                        )
                          arm(false)
                      }}
                    >
                      确认{mark?.chosen ? '取消选用' : '选用'}
                    </button>
                  </div>
                </div>
              )}
              <div className="co-line">
                <span>
                  {selecting
                    ? '在图片上拖动框选，重新拖动可更换位置。'
                    : rect
                      ? '已选局部区域'
                      : '未框选时意见针对整张图。'}
                </span>
                {(selecting || rect) && !confirm && (
                  <button className="text-link" disabled={!rect} onClick={() => change(null)}>
                    清除选区
                  </button>
                )}
              </div>
              {!confirm ? (
                <>
                  <textarea
                    aria-label="修改意见"
                    value={text}
                    onChange={(e) => write(e.target.value)}
                    maxLength={800}
                    placeholder="写下修改意见，保留原图和历史版本…"
                  />
                  {launch && (
                    <button
                      className="secondary"
                      disabled={!writable || arming || !text.trim()}
                      onClick={() => {
                        launch(image, text.trim(), image.task, rect ?? undefined)
                      }}
                    >
                      <ArrowUpRight size={16} />
                      交给 Codex · 先预览
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={!writable || !text.trim() || arming}
                    onClick={() => {
                      select(false)
                      preview(true)
                    }}
                  >
                    预览修改意见
                  </button>
                </>
              ) : (
                <div className="co-verify">
                  <b>发送至电脑协作待办 · {rect ? '局部修改' : '整图意见'}</b>
                  <p>{text}</p>
                  <small>只记录需求，不会自动运行 Codex。</small>
                  <div className="co-line">
                    <button className="text-link" disabled={ctrl.busy} onClick={() => preview(false)}>
                      返回修改
                    </button>
                    <button
                      className="primary"
                      disabled={!writable}
                      onClick={async () => {
                        if (
                          await run(
                            'note',
                            { image: image.id, task: image.task, rect, text: text.trim() },
                            '已送达电脑 · 修改意见已进入协作待办',
                          )
                        ) {
                          preview(false)
                          write('')
                          change(null)
                        }
                      }}
                    >
                      确认提交
                    </button>
                  </div>
                </div>
              )}
              {!state.local && (
                <small>
                  本次协作剩余 {state.remaining} 次 · {when(state.until)} 到期
                </small>
              )}
              {!!notes.length && <NoteList items={notes} ctrl={ctrl} images={[image]} />}
            </>
          ) : (
            state && <p>协作授权已结束，请在电脑上重新开启。</p>
          )}
        </div>
      </div>
    </Modal>
  )
}

function Access({
  ctrl,
  project,
  actions,
}: {
  ctrl: Control
  project: Workspace['project']
  actions: TaskActions
}) {
  const { state, run, busy, active } = ctrl
  const [minutes, period] = useState(30)
  const { peer, expired, confirm, pick, begin, cancel, reset } = usePeerReview(project, state, true)
  const armed = confirm === 'enable'
  const title = peer ? deviceTitle(peer) + ' · ' + peer.os : ''
  if (!state) return null
  return (
    <div className="co-access">
      <div className="co-line">
        <b>
          <ShieldCheck size={16} /> 手机协作
        </b>
        <strong>{active ? '已授权' : '未开启'}</strong>
      </div>
      {state.local && expired && (
        <p role="status" className="co-error">
          设备、项目或授权已变化，请重新选择并核对。
        </p>
      )}
      {active ? (
        <>
          {state.local && <strong>{title || '当前设备暂不可用'}</strong>}
          <p>
            剩余 {state.remaining} 次 · {when(state.until)} 到期
          </p>
          {state.local && (
            <button
              className="secondary"
              disabled={busy}
              onClick={async () => {
                if (
                  await run(
                    'disable',
                    { expectedDevice: state.device, expectedUntil: state.until },
                    '已撤销协作，保留原查看权限',
                  )
                )
                  reset()
              }}
            >
              关闭手机协作
            </button>
          )}
          {!state.local && state.remaining === 0 && <p>本次操作次数已用完。请在电脑上重新开启。</p>}
        </>
      ) : !state.local ? (
        <p>请在电脑上打开本项目的「协作」，选择此设备并开启手机协作。查看权限保留。</p>
      ) : state.other ? (
        <>
          <p>已有其他项目开放协作，请先在原项目关闭。</p>
          <button className="text-link" onClick={() => actions.collaborate?.(state.other)}>
            前往已授权项目
          </button>
        </>
      ) : state.enabled ? (
        <p>协作已到期，正在重新核对设备。</p>
      ) : !state.devices.length ? (
        <p>请先在电脑「手机访问」中批准自己的外出设备。</p>
      ) : (
        <>
          <p>限定当前项目与一台外出设备。支持图片选版、标注、提交需求、记录里程碑和管理问题。</p>
          <label>
            授权设备
            <span className="co-peer">
              <span aria-hidden>{title || '请选择协作设备'}</span>
              <ChevronDown size={15} aria-hidden />
              <select
                aria-label="协作设备"
                disabled={armed || busy}
                value={peer?.id || ''}
                onChange={(e) => pick(e.target.value)}
              >
                <option value="">请选择协作设备</option>
                {state.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {deviceTitle(d)} · {d.os}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label>
            有效期
            <select
              aria-label="协作时长"
              disabled={armed || busy}
              value={minutes}
              onChange={(e) => period(Number(e.target.value))}
            >
              <option value={30}>30 分钟</option>
              <option value={120}>2 小时</option>
              <option value={480}>8 小时</option>
            </select>
          </label>
          {armed && peer ? (
            <div className="co-verify">
              <b>确认授权 {title}</b>
              <p>
                {projectTitle(project)} · {minutes} 分钟内最多 30 次。可读取本项目待办，不授予执行或对话权限。
              </p>
              <div className="co-line">
                <button className="text-link" disabled={busy} onClick={cancel}>
                  取消
                </button>
                <button
                  disabled={busy}
                  className="primary"
                  onClick={async () => {
                    if (await run('enable', { device: peer.id, minutes, confirm: true }, '手机协作已开启'))
                      reset()
                  }}
                >
                  确认授权协作
                </button>
              </div>
            </div>
          ) : (
            <button className="secondary" disabled={busy || !peer} onClick={begin}>
              <Smartphone size={16} />
              开启手机协作
            </button>
          )}
        </>
      )}
      <small>与对话授权分开管理 · 重启后自动关闭</small>
    </div>
  )
}

function Composer({ ctrl, tasks, images }: { ctrl: Control; tasks: Task[]; images: ArchiveItem[] }) {
  const [mode, select] = useState('note')
  const [task, choose] = useState('')
  const [text, write] = useState('')
  const [preview, check] = useState(false)
  const limit = mode === 'note' ? 800 : mode === 'issue' ? 200 : 120
  const target = tasks.find((t) => t.id === task)
  const image = images.find((i) => i.task === task)
  async function submit() {
    const fields =
      mode === 'milestone'
        ? { task, note: text.trim() }
        : mode === 'issue'
          ? { task, text: text.trim() }
          : { task, image: '', rect: null, text: text.trim() }
    if (
      await ctrl.run(
        mode,
        fields,
        mode === 'note'
          ? '已送达电脑 · 已加入协作待办'
          : mode === 'issue'
            ? '已添加到项目问题'
            : '里程碑已保存',
      )
    ) {
      write('')
      check(false)
    }
  }
  return (
    <div className="co-compose">
      <div className="co-buttons">
        {[
          ['note', '下一轮需求'],
          ['issue', '添加问题'],
          ['milestone', '里程碑'],
        ].map(([k, v]) => (
          <button
            key={k}
            disabled={preview}
            className="secondary"
            aria-pressed={mode === k}
            onClick={() => select(k)}
          >
            {v}
          </button>
        ))}
      </div>
      {preview ? (
        <>
          <div className="co-verify">
            <b>{target?.title || '整个项目'}</b>
            <p>{text}</p>
            <small>只更新星轨项目资料，不会自动执行任务。</small>
          </div>
          <div className="co-line">
            <button disabled={ctrl.busy} className="text-link" onClick={() => check(false)}>
              返回修改
            </button>
            <button className="primary" onClick={submit} disabled={!ctrl.writable || (!!task && !target)}>
              确认提交
            </button>
          </div>
        </>
      ) : (
        <>
          <select aria-label="关联轮次" value={task} onChange={(e) => choose(e.target.value)}>
            <option value="">{mode === 'milestone' ? '请选择任务轮次' : '整个项目 · 可关联一轮任务'}</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                第 {t.number} 轮 · {t.title}
              </option>
            ))}
          </select>
          {image && (
            <div className="co-line">
              <span>{image.name}</span>
              <ReviewButton image={image} />
            </div>
          )}
          <textarea
            aria-label="协作内容"
            placeholder={
              mode === 'note'
                ? '描述下一轮需要调整的内容…'
                : mode === 'issue'
                  ? '记录待解决的问题…'
                  : '记录此轮的重要进展…'
            }
            value={text}
            onChange={(e) => write(e.target.value)}
            maxLength={limit}
          />
          <div className="co-line">
            <span>
              {text.length} / {limit}
            </span>
            <button
              className="primary"
              disabled={
                !ctrl.writable || text.length > limit || !text.trim() || (mode === 'milestone' && !target)
              }
              onClick={() => check(true)}
            >
              预览提交
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export function ProjectActivity({ project, actions, tasks, images }: Workspace) {
  const ctrl = useProject(project.id)
  const { state, active, writable } = ctrl
  const { api } = useFeed()
  const { available } = useCollaboration()
  const [tab, show] = useState('notes')
  const [issues, setIssues] = useState<Issue[]>()
  const [issueError, fail] = useState(false)
  const [open, compose] = useState(false)
  useEffect(() => {
    if (tab !== 'issues' || !state || !available || (!state.local && !active)) return
    const request = new AbortController()
    fail(false)
    api<{ issues: Issue[] }>('project/' + project.id + '/assistant?range=all', undefined, request.signal)
      .then((d) => {
        if (!request.signal.aborted) setIssues(d.issues)
      })
      .catch(() => {
        if (!request.signal.aborted) fail(true)
      })
    return () => request.abort()
  }, [api, tab, project.id, project.issueRev, state?.rev, active, available])
  const content = state && (active || state.local)
  const notes = state?.notes || []
  const count = notes.filter((n) => !n.done).length
  const marks = new Set(state?.marks.filter((m) => m.chosen).map((m) => m.image))
  const chosen = images.filter((i) => marks.has(i.id))
  if (!available) return <p className="co-muted">当前连接不可用，请刷新后再试。</p>
  return (
    <section className="co-workspace" aria-label="项目协作">
      <div className="co-main">
        <div className="co-line">
          <h2>
            <Inbox size={19} />
            协作待办 <span>{count} 项待处理</span>
          </h2>
          {content && (
            <button className="primary" onClick={() => compose(!open)} disabled={ctrl.busy}>
              <MessageSquarePlus size={16} />
              {open ? '收起编辑' : '提交需求'}
            </button>
          )}
        </div>
        {content && !state.local && (
          <small className="co-muted">
            手机协作 · 剩余 {state.remaining} 次 · {ctrl.minutes} 分钟后到期
          </small>
        )}
        {ctrl.feedback}
        {content && open && <Composer ctrl={ctrl} tasks={tasks} images={images} />}
        {content && (
          <>
            <div className="co-buttons">
              {[
                ['notes', '待办'],
                ['issues', '问题'],
                ['log', '操作记录'],
              ].map(([k, v]) => (
                <button key={k} className="secondary" aria-pressed={k === tab} onClick={() => show(k)}>
                  {v}
                </button>
              ))}
            </div>
            {tab === 'notes' ? (
              <NoteList items={notes} ctrl={ctrl} images={images} go={actions.inspect} />
            ) : tab === 'log' ? (
              <div className="co-list">
                {state.log.length ? (
                  state.log.map((l) => (
                    <div key={l.id} className="co-row">
                      <History size={15} />
                      <b>{l.label}</b>
                      <span>
                        {l.mobile ? '手机' : '电脑'} · {fullDate(l.created)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="co-muted">暂无操作记录</p>
                )}
              </div>
            ) : issueError ? (
              <p role="alert">暂时无法读取问题。</p>
            ) : !issues ? (
              <Spinner />
            ) : !issues.length ? (
              <p className="co-muted">暂时没有问题</p>
            ) : (
              <div className="co-list">
                {issues.map((i) => (
                  <div key={i.id} className="co-row">
                    <Flag size={15} />
                    <span>{i.text || '待跟进事项'}</span>
                    <button
                      className="text-link"
                      disabled={!writable}
                      onClick={() =>
                        ctrl.run(
                          'toggle',
                          { id: i.id, resolved: !i.resolved },
                          i.resolved ? '已重新打开问题' : '已解决问题',
                        )
                      }
                    >
                      {i.resolved ? '重新打开' : '标为解决'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {!content && state && (
          <p className="co-muted">
            <LockKeyhole size={18} /> 当前设备仅有查看权限。协作授权不会改变电脑上的 Codex 任务。
          </p>
        )}
      </div>
      <aside>
        <Access ctrl={ctrl} project={project} actions={actions} />
        {images.length > 0 && (
          <div className="co-access">
            <div className="co-line">
              <b>
                <Clock3 size={16} /> {chosen.length ? '已选用' : '最近成果'}
              </b>
              <span>{chosen.length || Math.min(3, images.length)} 张</span>
            </div>
            {(chosen.length ? chosen : images.slice(0, 3)).map((i) => (
              <div className="co-line" key={i.id}>
                <button className="text-link" onClick={() => actions.inspect?.(i.id)}>
                  {i.name} · V{pad(i.snapshot.version)}
                </button>
                <ReviewButton image={i} />
              </div>
            ))}
          </div>
        )}
      </aside>
    </section>
  )
}
