import { projectTitle, useOpenedProject } from './ProjectTitle'
import { InboxTurnChanged, useInboxTurn } from './InboxTurn'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  MessagesSquare,
  RotateCw,
  Send,
} from 'lucide-react'
import { useFeed } from './feed'
import { HttpError, type Board } from './model'
import type { Entry } from './RelayTask'
import { ProjectMark, Spinner } from './ui'
import { Sheet } from './ControlParts'
import { Deadline, type Attention, type DialogueItem } from './DialogueDeadline'
import './relay.css'

type Status = {
  attention: Attention | null
  local: boolean
  enabled: boolean
  serverTime: number
  channel: string
  active: Entry | null
  history: Entry[]
}
type State = 'loading' | 'ready' | 'offline' | 'expired' | 'stale' | 'sending' | 'received' | 'unknown'
type Proof = { entry: Entry; channel: string; deadline: number }
// Stay read-only if the user leaves during delivery and opens the same reminder
// again. No answer, job id or authorization is stored outside the detail view.
let lastAttempt: { id: string; expires: number } | undefined
function remember(item: DialogueItem) {
  const entry = { id: item.id, expires: item.deadline }
  lastAttempt = entry
  window.setTimeout(
    () => {
      if (lastAttempt === entry) lastAttempt = undefined
    },
    Math.max(0, item.deadline - Date.now()),
  )
}
const same = (entry: Entry, known: Proof) =>
  entry.id === known.entry.id &&
  entry.request === known.entry.request &&
  JSON.stringify(entry.questions) === JSON.stringify(known.entry.questions)
function matches(item: DialogueItem, data: Status) {
  const a = data.attention
  const e = data.active
  return a &&
    a.id === item.id &&
    a.project === item.project &&
    a.task === item.task &&
    a.created === item.created &&
    a.until === item.until &&
    e &&
    e.id &&
    e.task === item.task &&
    e.state === 'waiting' &&
    e.request &&
    e.answerUntil === item.until &&
    e.questions.length === 1 &&
    e.questions[0].question.trim()
    ? e
    : undefined
}
export function DialogueReply({
  item,
  board,
  local,
  back,
  next,
  onChange,
}: {
  item: DialogueItem
  board: Board
  local: boolean
  back: () => void
  next: ReactNode
  onChange: () => void
}) {
  const { api } = useFeed()
  const [state, set] = useState<State>('loading')
  const [proof, show] = useState<Proof>()
  const [text, edit] = useState('')
  const [review, verify] = useState(false)
  const [acknowledged, confirmReceipt] = useState(false)
  const [error, fail] = useState('')
  const version = useRef(0)
  const mounted = useRef(false)
  const writing = useRef(false),
    reading = useRef(false),
    fresh = useRef(false),
    retired = useRef(false)
  const original = useRef<Proof | undefined>(undefined)
  const submitted = useRef('')
  const project = board.projects.find((p) => p.id === item.project)
  const sameProject = useOpenedProject(project)
  const { task, stale } = useInboxTurn(board, item)
  const deadline = proof?.deadline ?? item.deadline
  const close = useCallback(
    (reason: State) => {
      fresh.current = false
      retired.current = true
      original.current = undefined
      submitted.current = ''
      set(reason)
      show(undefined)
      verify(false)
      edit('')
      fail('')
      onChange()
    },
    [onChange],
  )
  const read = useCallback(async () => {
    if (!mounted.current || document.hidden || retired.current || reading.current || writing.current) return
    const id = version.current
    reading.current = true
    try {
      const data = await api<Status>('relay/status', { project: item.project }, AbortSignal.timeout(12000))
      if (id !== version.current || document.hidden || retired.current) return
      const prev = original.current
      if (
        data.local !== local ||
        !data.channel ||
        (!local && !data.enabled) ||
        (prev && prev.channel !== data.channel)
      ) {
        window.dispatchEvent(new Event('orbit:relay-reset'))
        close('stale')
        return
      }
      if (submitted.current && prev) {
        const e = [data.active, ...data.history].find((e) => e?.id === prev.entry.id)
        const receipt = e?.exchanges[prev.entry.exchanges.length]
        if (receipt?.question === prev.entry.questions[0].question && receipt?.answer === submitted.current)
          close('received')
        else set('unknown')
        return
      }
      const until = Math.min(prev?.deadline ?? item.deadline, Date.now() + item.until - data.serverTime)
      if (until <= Date.now()) {
        close('expired')
        return
      }
      const entry = matches(item, data)
      if (!entry || (prev && !same(entry, prev))) {
        close('stale')
        return
      }
      if (lastAttempt?.id === item.id && lastAttempt.expires > Date.now()) {
        set('unknown')
        return
      }
      const current = { entry, channel: data.channel, deadline: until }
      original.current = current
      fresh.current = true
      show(current)
      set('ready')
    } catch (e) {
      if (id !== version.current || retired.current) return
      fresh.current = false
      if (e instanceof HttpError && [401, 403, 409].includes(e.status)) {
        if (e.status !== 409) window.dispatchEvent(new Event('orbit:relay-reset'))
        close('stale')
        return
      }
      verify(false)
      set(submitted.current ? 'unknown' : 'offline')
    } finally {
      reading.current = false
      if (id !== version.current && !document.hidden && !writing.current && !retired.current) void read()
    }
  }, [api, item, local, close])
  useEffect(() => {
    mounted.current = true
    void read()
    const timer = window.setInterval(read, 2200)
    const refresh = () => {
      fresh.current = false
      if (!writing.current) {
        version.current++
        verify(false)
        void read()
      }
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    return () => {
      version.current++
      mounted.current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [read])
  useEffect(() => {
    if (retired.current) return
    const timer = window.setTimeout(
      () => {
        if (!retired.current && !submitted.current) close('expired')
      },
      Math.max(0, deadline - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [deadline, close])
  const send = async () => {
    const known = original.current
    if (
      !review ||
      stale ||
      !sameProject ||
      !known ||
      !fresh.current ||
      document.hidden ||
      document.visibilityState !== 'visible' ||
      writing.current ||
      retired.current ||
      submitted.current ||
      !text.trim() ||
      text.length > 1000 ||
      !project
    )
      return
    if (Date.now() >= known.deadline) {
      close('expired')
      return
    }
    const id = ++version.current
    writing.current = true
    remember(item)
    submitted.current = text.trim()
    set('sending')
    verify(false)
    try {
      const response = await api<Status>(
        'relay/answer',
        {
          project: item.project,
          id: known.entry.id,
          request: known.entry.request,
          answer: text.trim(),
          confirm: true,
        },
        AbortSignal.timeout(18000),
      )
      if (id !== version.current) return
      if (response.local === local && response.channel === known.channel && (local || response.enabled))
        confirmReceipt(true)
      close(response.local === local && response.channel === known.channel ? 'received' : 'stale')
    } catch (e) {
      if (id !== version.current) return
      if (e instanceof HttpError && [401, 403, 409].includes(e.status)) {
        if (e.status !== 409) window.dispatchEvent(new Event('orbit:relay-reset'))
        close('stale')
        return
      }
      if (e instanceof HttpError && e.status === 400) {
        if (lastAttempt?.id === item.id) lastAttempt = undefined
        submitted.current = ''
        if (known.deadline <= Date.now()) close('expired')
        else {
          set('ready')
          fail(e.message)
        }
        return
      }
      set('unknown')
    } finally {
      writing.current = false
      if (id === version.current && submitted.current) void read()
    }
  }
  const q = proof?.entry.questions[0]
  const busy = state === 'sending'
  return (
    <div className="content subpage ct-page ib-detail dl-detail">
      <div className="ct-between">
        <button className="secondary" disabled={busy} onClick={back}>
          <ArrowLeft size={15} />
          返回待办
        </button>
        <button
          className="icon-btn"
          aria-label="重新核对文字对话"
          disabled={busy || retired.current}
          onClick={read}
        >
          <RotateCw size={17} />
        </button>
      </div>
      <section className="ct-panel ib-paper dl-panel">
        <div className="ct-between">
          {project && (
            <b className="ct-route">
              <ProjectMark project={project} />
              {projectTitle(project)}
            </b>
          )}
          <span className="ct-line ct-note">
            <MessagesSquare size={15} />
            文字对话
          </span>
        </div>
        <div className="ct-between">
          <h1 tabIndex={-1}>回复原问题</h1>
          {!stale && !retired.current && !submitted.current && <Deadline deadline={deadline} />}
        </div>
        {task && (
          <span className="ct-note">
            第 {task.number} 轮 · {task.title}
          </span>
        )}
        {stale && !busy && state !== 'unknown' && state !== 'received' ? (
          <InboxTurnChanged dialogue />
        ) : state === 'loading' || busy ? (
          <Spinner label={busy ? '正在提交回复' : '正在核对文字对话权限'} />
        ) : !sameProject && state === 'ready' ? (
          <p className="ct-alert" role="alert">
            项目名称或同名编号已变化，请返回待办重新核对。
          </p>
        ) : !project || state === 'expired' || state === 'stale' ? (
          <div className="ct-stack ib-stale dl-stale" role="alert">
            <CircleAlert size={24} />
            <h2>{state === 'expired' ? '已到回复时限' : '原问题已失效'}</h2>
            <p>
              {state === 'expired' ? '回复期限已过。' : '问题已处理或文字对话权限已变化。'}
              请返回待办查看最新状态。
            </p>
          </div>
        ) : state !== 'ready' ? (
          <div role="status" className="dl-status ct-stack" data-state={state}>
            <h2>
              {state === 'received' ? <CheckCircle2 size={18} /> : <CircleAlert size={18} />}
              {state === 'received' ? '电脑已收到回复' : state === 'unknown' ? '回复尚未核实' : '连接中断'}
            </h2>
            <p>
              {state === 'received'
                ? '本次回复用于继续原文字对话，后续结果请在项目对话中查看。'
                : state === 'unknown'
                  ? '本次回复的结果尚不确定。请先核对项目对话记录，此处不会重发。'
                  : '正在重新检查原问题。连接恢复后，请重新核对回复。'}
            </p>
            {state !== 'received' && (
              <button className="secondary" onClick={read}>
                <RotateCw size={16} />
                重新核对
              </button>
            )}
          </div>
        ) : (
          q &&
          proof && (
            <>
              <div className="dl-question">
                <h3>
                  <CircleHelp size={17} />
                  {q.header || '请补充说明'}
                </h3>
                <p>{q.question}</p>
              </div>
              {q.options.length > 0 && (
                <div className="relay-options" role="group" aria-label="回复选项">
                  {q.options.map((opt, i) => (
                    <button
                      key={i}
                      disabled={opt.label.length > 1000}
                      aria-pressed={text === opt.label}
                      onClick={() => edit(opt.label)}
                    >
                      <i>{text === opt.label ? <Check size={15} /> : i + 1}</i>
                      <span>
                        {opt.label}
                        {opt.description && <small>{opt.description}</small>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="relay-input">
                <textarea
                  aria-label="补充回复"
                  value={text}
                  maxLength={1000}
                  autoComplete="off"
                  placeholder="选择选项或填写回复，请勿提供敏感信息"
                  onChange={(e) => edit(e.target.value)}
                />
                <span>{text.length} / 1000</span>
              </div>
              {error && (
                <p className="ct-alert" role="alert">
                  {error}
                </p>
              )}
              <div className="ct-between">
                <span className="ct-note">仅回复这条文字对话</span>
                <button
                  className="primary"
                  disabled={!text.trim()}
                  onClick={() => {
                    fail('')
                    verify(true)
                  }}
                >
                  <Send size={15} />
                  核对回复
                </button>
              </div>
              {review && (
                <Sheet
                  title="核对回复"
                  busy={false}
                  icon={MessagesSquare}
                  close={() => verify(false)}
                  footer={
                    <>
                      <button className="secondary" onClick={() => verify(false)}>
                        返回修改
                      </button>
                      <button className="primary" onClick={send}>
                        确认回复
                      </button>
                    </>
                  }
                >
                  <div className="ct-between">
                    <b className="ct-route">
                      <ProjectMark project={project} />
                      {projectTitle(project)}
                    </b>
                    <Deadline deadline={deadline} />
                  </div>
                  <div className="dl-question">
                    <h3>{q.header || '原问题'}</h3>
                    <p>{q.question}</p>
                  </div>
                  <h3>发给 Codex 的回复</h3>
                  <div className="ct-preview">{text.trim()}</div>
                  <p className="ct-note">
                    这条回复仅用于继续当前文字对话。请勿提供密码、密钥或其他敏感信息。
                  </p>
                </Sheet>
              )}
            </>
          )
        )}
      </section>
      {project && acknowledged && state === 'received' && !stale && next}
    </div>
  )
}
