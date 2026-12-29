import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheckBig,
  CircleHelp,
  CirclePause,
  CircleX,
  Clock3,
  Copy,
  History,
  MessageCirclePlus,
  Monitor,
  Reply,
  RotateCw,
  Send,
  Smartphone,
  Square,
  Trash2,
} from 'lucide-react'
import { Rich } from './Detail'
import { copyText, date, fullDate, when, type Task, type TaskActions } from './model'
import { Modal, Close } from './ui'
import type { Controls } from './Relay'

const states = {
  starting: '正在连接',
  waiting: '等你补充',
  running: '正在处理',
  done: '已完成',
  failed: '未完成',
  cancelled: '已停止',
} as const
interface Question {
  header: string
  question: string
  options: { label: string; description: string }[]
}
export interface Entry {
  id: string
  task: string
  source: string
  prompt: string
  state: keyof typeof states
  result: string
  error: string
  created: number
  mobile: boolean
  exchanges: { question: string; answer: string }[]
  request: string
  questions: Question[]
  answerUntil?: number
}
interface Common {
  control: Controls
  entry: Entry
}

export function ConfirmDialog({
  title,
  label,
  cancel = '取消',
  action,
  close,
  control,
  disabled = false,
  danger = false,
  children,
}: {
  title: string
  label: string
  cancel?: string
  action: () => void
  close: () => void
  control: Controls
  disabled?: boolean
  danger?: boolean
  children: ReactNode
}) {
  const exit = () => {
    if (!control.busy) {
      control.clear()
      close()
    }
  }
  return (
    <Modal label={title} className="popup relay-dialog" close={exit}>
      <div className="popup-inside">
        <header>
          <h2>{title}</h2>
          <Close action={exit} />
        </header>
        <div className="popup-body">{children}</div>
        <footer>
          {control.error && (
            <p className="project-error" role="alert">
              {control.error}
            </p>
          )}
          <button className="secondary" disabled={control.busy} onClick={exit}>
            {cancel}
          </button>
          <button
            className={'primary' + (danger ? ' danger' : '')}
            onClick={action}
            disabled={disabled || control.busy}
          >
            {control.busy ? <RotateCw className="spin" size={15} /> : !danger && <Check size={15} />}
            {label}
          </button>
        </footer>
      </div>
    </Modal>
  )
}

function Origin({ entry }: { entry: Entry }) {
  return (
    <div className="relay-origin">
      {entry.mobile ? <Smartphone size={14} /> : <Monitor size={14} />}
      {entry.mobile ? '手机' : '电脑'}
      {entry.source ? '追问' : '发起'}
      <time title={fullDate(entry.created)}>
        {date(entry.created)} {when(entry.created)}
      </time>
    </div>
  )
}

function Thread({ entry }: { entry: Entry }) {
  return (
    <>
      <Origin entry={entry} />
      <div className="relay-message">{entry.prompt}</div>
      {entry.exchanges.map((e, i) => (
        <div key={i} className="relay-exchange">
          <p>{e.question}</p>
          <div className="relay-message">{e.answer}</div>
        </div>
      ))}
    </>
  )
}

function Answer({ entry, control }: Common) {
  const draft = control.recovery?.draft
  const [text, setText] = useState(
    draft?.kind === 'answer' && draft.id === entry.id && draft.request === entry.request ? draft.text : '',
  )
  const [now, tick] = useState(Date.now)
  const left = Math.max(0, Math.ceil(((entry.answerUntil || 0) - now) / 1000))
  const expired = !!entry.answerUntil && left === 0
  useEffect(() => {
    if (!entry.answerUntil || expired) return
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [entry.answerUntil, expired])
  const countdown = entry.answerUntil ? (
    <span className="relay-countdown" data-urgent={left <= 60} role="timer">
      <Clock3 size={14} />
      {expired ? '已到回复时限' : '剩余 ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')}
    </span>
  ) : null
  const answer = {
    kind: 'answer',
    id: entry.id,
    request: entry.request,
    index: entry.exchanges.length,
  } as const
  const write = (value: string) => {
    setText(value)
    control.dismiss()
    control.save({ ...answer, text: value })
  }
  const [confirm, show] = useState(false)
  const item = entry.questions[0]
  const send = async () => {
    const ok = await control.act(
      'answer',
      {
        id: entry.id,
        request: entry.request,
        answer: text.trim(),
        confirm: true,
      },
      { ...answer, text, receipt: entry.id },
    )
    if (ok) show(false)
  }
  if (!item || entry.questions.length !== 1)
    return <p className="relay-warning">暂时无法读取这条提问。请等待同步，或停止对话再试。</p>
  return (
    <div className="relay-answer">
      <h3>
        <CircleHelp size={17} />
        {item.header || '请补充说明'}
        {countdown}
      </h3>
      <p>{item.question}</p>
      {item.options.length > 0 && (
        <div className="relay-options" role="group" aria-label="回复选项">
          {item.options.map((option, i) => (
            <button
              key={i}
              aria-pressed={option.label === text}
              disabled={control.busy || expired || option.label.length > 1000}
              onClick={() => write(option.label)}
            >
              <i>{option.label === text ? <Check size={15} /> : i + 1}</i>
              <span>
                {option.label}
                {option.description && <small>{option.description}</small>}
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
          disabled={control.busy || expired}
          placeholder={item.options.length ? '选择上方选项，或自己填写…' : '写下你的回复…'}
          onChange={(e) => write(e.target.value)}
        />
        <span>{text.length} / 1000</span>
      </div>
      <footer>
        <p className="relay-note">{entry.mobile ? '补充回复不另计次数。' : '仅用于继续当前对话。'}</p>
        <button
          className="primary"
          disabled={control.busy || expired || !text.trim()}
          onClick={() => {
            control.clear()
            show(true)
          }}
        >
          <Send size={15} />
          核对回复
        </button>
      </footer>
      {confirm && (
        <ConfirmDialog
          title="核对回复"
          label="确认回复"
          control={control}
          action={send}
          disabled={expired}
          close={() => show(false)}
          cancel="返回修改"
        >
          <p>{item.question}</p>
          {countdown}
          <div className="relay-review">
            <b>发给 Codex 的回复</b>
            <p>{text.trim()}</p>
          </div>
          <p className="relay-note">这条回复用于继续当前文字对话。请勿提供密码、密钥或其他敏感信息。</p>
        </ConfirmDialog>
      )}
    </div>
  )
}

export function ActiveTask({ entry, control }: Common) {
  const [confirm, show] = useState(false)
  const waiting = entry.state === 'waiting'
  const stop = async () => {
    const ok = await control.act('cancel', { id: entry.id })
    if (ok) show(false)
  }
  return (
    <section className="relay-active">
      <header>
        <h2 aria-live="polite">
          {waiting ? <CircleHelp size={18} /> : <RotateCw size={17} className="spin" />}
          {states[entry.state]}
        </h2>
        <button
          className="text-link"
          disabled={control.busy}
          onClick={() => {
            control.clear()
            show(true)
          }}
        >
          <Square size={13} />
          停止对话
        </button>
      </header>
      <Thread entry={entry} />
      {waiting ? (
        <Answer key={entry.request} entry={entry} control={control} />
      ) : (
        <>
          {entry.result && <Rich text={entry.result} />}
          <p className="relay-note">本轮最长 15 分钟。可以先离开，稍后回到这个项目查看结果。</p>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title="停止这轮对话？"
          label="确认停止"
          control={control}
          danger
          action={stop}
          close={() => show(false)}
        >
          <p>本轮会结束并保留一条停止记录。已发送的内容无法撤回。</p>
        </ConfirmDialog>
      )}
    </section>
  )
}

export function Result({
  entry,
  control,
  local,
  tasks,
  actions,
  ask,
  close,
}: Common & {
  local: boolean
  tasks: Task[]
  actions: TaskActions
  ask: (item: Entry) => void
  close: () => void
}) {
  const [confirm, show] = useState(false)
  const [notice, setNotice] = useState('')
  const task = tasks.find((t) => t.id === entry.task)
  const done = entry.state === 'done'
  const remove = async () => {
    const ok = await control.act('delete', { id: entry.id })
    if (ok) close()
  }
  return (
    <section className="relay-result">
      <header>
        <h2 aria-live="polite">
          {done ? (
            <CircleCheckBig size={18} />
          ) : entry.state === 'cancelled' ? (
            <CirclePause size={18} />
          ) : (
            <CircleX size={18} />
          )}
          {states[entry.state]}
        </h2>
        <button className="secondary" onClick={close}>
          <MessageCirclePlus size={15} />
          新建对话
        </button>
      </header>
      <Thread entry={entry} />
      {entry.result && <Rich text={entry.result} />}
      {entry.error && <p className="relay-warning">{entry.error}</p>}
      {task && (
        <button className="relay-source" onClick={() => actions.open(task)}>
          <ArrowUpRight size={15} />
          <span>原任务 · {task.title}</span>
        </button>
      )}
      <footer>
        {local && (
          <button
            className="icon-btn relay-delete"
            aria-label="删除这条记录"
            title="删除这条记录"
            disabled={control.busy}
            onClick={() => {
              control.clear()
              show(true)
            }}
          >
            <Trash2 size={15} />
          </button>
        )}
        {entry.result && (
          <button
            className="text-link"
            onClick={async () => setNotice((await copyText(entry.result)) ? '已复制' : '请手动复制')}
          >
            <Copy size={14} />
            {notice || '复制回复'}
          </button>
        )}
        {done && (
          <button className="primary" onClick={() => ask(entry)}>
            <Reply size={15} />
            继续追问
          </button>
        )}
      </footer>
      {confirm && (
        <ConfirmDialog
          title="删除这条记录？"
          label="确认删除"
          danger
          action={remove}
          control={control}
          close={() => show(false)}
        >
          <p>仅删除星轨保存的这条对话记录，无法恢复。其他记录和历史快照保留。</p>
        </ConfirmDialog>
      )}
    </section>
  )
}

export function HistoryPanel({
  page,
  hasMore,
  loadPage,
  history,
  selected,
  open,
  disabled,
}: {
  page: number
  hasMore: boolean
  loadPage: (page: number) => void
  history: Entry[]
  selected: string
  open: (id: string) => void
  disabled: boolean
}) {
  const [limit, more] = useState(6)
  return (
    <section className="relay-history">
      <header>
        <h2>
          <History size={17} /> 最近对话
        </h2>
        <small>{page === 0 && !hasMore ? '本项目' : '第 ' + (page + 1) + ' 页'}</small>
      </header>
      {(page > 0 || hasMore) && (
        <nav className="relay-pages" aria-label="对话翻页">
          <button className="text-link" disabled={disabled || !page} onClick={() => loadPage(page - 1)}>
            上一页
          </button>
          <button className="text-link" disabled={disabled || !hasMore} onClick={() => loadPage(page + 1)}>
            下一页
          </button>
        </nav>
      )}
      {history.length ? (
        <>
          {history.slice(0, limit).map((item) => (
            <button
              key={item.id}
              className="relay-entry"
              title={item.prompt}
              aria-pressed={selected === item.id}
              disabled={disabled}
              onClick={() => open(item.id)}
            >
              <span>
                {item.mobile ? <Smartphone size={14} /> : <Monitor size={14} />}
                <time title={fullDate(item.created)}>
                  {date(item.created)} {when(item.created)}
                </time>
                <small>{states[item.state]}</small>
              </span>
              <span>{item.prompt}</span>
              <ChevronRight size={15} />
            </button>
          ))}
          {history.length > limit && (
            <button className="text-link" onClick={() => more(limit + 6)}>
              查看更多
            </button>
          )}
        </>
      ) : (
        <div className="relay-blank">
          <Clock3 size={17} />
          <p>本项目结束的对话会出现在这里。</p>
        </div>
      )}
    </section>
  )
}
