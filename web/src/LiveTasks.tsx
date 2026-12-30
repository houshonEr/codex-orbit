import { useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  CircleAlert,
  ListOrdered,
  MessagesSquare,
  Monitor,
  Radio,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Undo2,
} from 'lucide-react'
import { fullDate, pad, relative, when, type Project, type Task, type TaskActions } from './model'
import { active, type Gate, type NativeMessage } from './controlState'
import { Sheet } from './ControlParts'
import { LiveRoute, queueRisk } from './LiveTools'
import { useOpenedProject, projectStamp, useProjectReview } from './ProjectTitle'
import { DesktopConnect, DesktopPair, DetailTitle, MobileCodex, OfficialGuide } from './Desktop'
import './Live.css'

type Props = {
  gate: Gate
  project: Project
  tasks: Task[]
  inspect?: string
  actions: TaskActions
}

const origin = { running: '共享终端', approval: '等待审批', input: '等待答复' }
const messages = {
  sending: '正在提交',
  queued: '原生队列中',
  checking: '正在核对',
  removing: '正在撤回',
  gone: '已离开队列',
  uncertain: '结果待核实',
  failed: '未送达 · 请核对电脑会话',
}
const note = '请在原客户端核对最新结果，避免重复提交。'
function Progress({ task }: { task: Task }) {
  const current = task.step || task.brief?.focus || task.summary
  return (
    <>
      <div className="ct-stack">
        <h3>{task.title}</h3>
        <div className="ct-meta">
          <span>第 {task.number} 轮</span>
          <time title={fullDate(task.started)}>{when(task.started)} 开始</time>
          {task.files > 0 && <span>改动 {task.files} 个文件</span>}
        </div>
      </div>
      {current && current !== task.title && (
        <div className="ct-progress">
          <Activity size={16} />
          <p>{current}</p>
        </div>
      )}
    </>
  )
}

export function LiveSheet({
  gate,
  project,
  task,
  linked,
  close,
  actions,
}: {
  gate: Gate
  project: Project
  task?: Task
  linked: boolean
  close: () => void
  actions: TaskActions
}) {
  const { status, busy, can, act, clear } = gate
  const [stage, step] = useState<'inspect' | 'write' | 'review' | 'desktop'>('inspect')
  const [text, edit] = useState('')
  const sharing = !!(task && status.live?.tasks[task.id])
  const valid = useOpenedProject(project) && task && linked === sharing && (status.local || gate.enabled)
  const occupied = !!gate.desktop || status.jobs.some(active)
  const permitted = !gate.desktop && can('execute') && (status.local || status.live?.nativeAllowed)
  const writing = stage === 'write'
  const preview = stage === 'review'
  const stable = valid && (!linked || status.live?.host === 'online') && (stage === 'inspect' || permitted)
  const message = text.trim()
  const already =
    task &&
    status.live?.messages.some(
      (m) => m.task === task.id && m.text === message && !['gone', 'failed'].includes(m.state),
    )
  const submit = async () => {
    if (!stable || busy) return
    if (linked) {
      if (
        !occupied &&
        (await act('attach', { task: task.id, confirm: true }, '已请求接入，请核对当前轮次。'))
      )
        close()
      return
    }
    if (!permitted) return
    if (writing && (!message || already)) return
    if (!preview) {
      clear()
      step(writing ? 'review' : 'write')
      return
    }
    if (
      !already &&
      message &&
      (await act(
        'native/add',
        { task: task.id, text: message, confirm: true },
        '已提交下一轮留言，请核对下方队列状态。',
      ))
    )
      close()
  }
  const back = () => {
    if (stage === 'inspect' || !stable) close()
    else {
      clear()
      step(preview ? 'write' : 'inspect')
    }
  }
  if (stage === 'desktop')
    return (
      <DesktopConnect
        gate={gate}
        project={project}
        candidates={task && !sharing ? [task] : []}
        close={close}
      />
    )
  return (
    <Sheet
      title={linked ? '接入当前轮次' : preview ? '核对下一轮留言' : writing ? '下一轮留言' : '原客户端任务'}
      busy={busy}
      close={close}
      icon={linked ? Radio : stage === 'inspect' ? Monitor : MessagesSquare}
      error={gate.error}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={back}>
            {preview && stable ? '返回修改' : '返回'}
          </button>
          {stable && (linked ? !occupied : permitted) && (
            <button
              className="primary"
              disabled={busy || (stage !== 'inspect' && (!message || !!already))}
              onClick={submit}
            >
              {linked ? '确认接入' : preview ? '确认提交留言' : writing ? '预览留言' : '下一轮留言'}
            </button>
          )}
        </>
      }
    >
      <LiveRoute project={project} />
      {!stable ? (
        <p role="alert">任务、连接或授权已变化，请返回核对最新状态。</p>
      ) : (
        <>
          {stage === 'inspect' ? <Progress task={task} /> : <h3>{task.title}</h3>}
          {linked ? (
            <>
              <div className="lv-guide">
                <div>
                  <Radio size={17} />
                  <div>
                    <b>与电脑同步当前轮次</b>
                    <p>沿用共享终端的执行环境，不会重复发送任务。其他设备也可以继续操作。</p>
                  </div>
                </div>
                <div>
                  <ShieldCheck size={17} />
                  <div>
                    <b>{status.local ? '在电脑操作' : '本设备可操作'}</b>
                    <p>
                      {[
                        can('execute') ? '追加指令与答复' : null,
                        can('interrupt') ? '暂停与中断' : null,
                        can('approve') ? '处理审批' : null,
                      ]
                        .filter(Boolean)
                        .join('、')}
                      。一端处理后，其他端的旧审批会失效。
                    </p>
                  </div>
                </div>
              </div>
              <p className={occupied ? 'ct-alert' : 'ct-note'}>
                {occupied
                  ? '当前项目已有任务接入。请先完成该任务或回原终端处理。'
                  : '关闭手机页面或撤销手机权限后，这一轮仍由电脑执行。'}
              </p>
            </>
          ) : stage === 'inspect' ? (
            <>
              <div className="lv-guide">
                {status.parked && (
                  <div>
                    <Monitor size={17} />
                    <div>
                      <b>桌面接管已切出</b>
                      <p>需要切回时，请在全项目任务台选择可用的轮次并确认。此处仍可按原授权处理普通任务。</p>
                    </div>
                  </div>
                )}
                {!status.parked &&
                  status.desktop?.supported &&
                  !occupied &&
                  !status.jobs.some((j) => j.state === 'queued') && (
                    <div>
                      <Monitor size={17} />
                      <div>
                        <b>桌面接管</b>
                        <p>
                          {status.local
                            ? '授权手机后，可核对原窗口及本机 Codex 后台服务。'
                            : status.desktop.selectable
                              ? '已获准选择这条对话。连接后会核对原窗口及本机 Codex 后台服务。'
                              : '请在电脑点「连接桌面任务」或开启「允许手机选任务」。无需另开共享终端。'}
                        </p>
                        {(status.local || (status.desktop.selectable && can('execute'))) && gate.enabled && (
                          <button className="text-link" disabled={busy} onClick={() => step('desktop')}>
                            连接桌面任务 <ArrowUpRight size={15} />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                <div>
                  <Smartphone size={17} />
                  <div>
                    <b>通过官方应用操作</b>
                    <p>
                      若已配对，在 ChatGPT 手机应用的 Codex
                      或「远程」中选择这台电脑，找到对应项目和对话。可用操作以官方客户端为准。
                    </p>
                  </div>
                </div>
                <DetailTitle task={task} />
                <OfficialGuide />
                {status.local ? <DesktopPair /> : <MobileCodex />}
              </div>
              <p className="ct-note">
                {gate.desktop
                  ? '本项目已在接管桌面对话。提交下一轮留言前，请先断开接管。'
                  : permitted
                    ? '只想安排后续工作？可提交下一轮留言。本轮仍按原要求执行。'
                    : '如需提交下一轮留言，请在电脑的手机控制设置中单独开启留言权限。'}
              </p>
            </>
          ) : (
            <>
              {writing ? (
                <label className="ct-stack">
                  <b>本轮结束后执行</b>
                  <textarea
                    aria-label="留言内容"
                    rows={5}
                    maxLength={2000}
                    value={text}
                    onChange={(e) => edit(e.target.value)}
                    placeholder="例如：下一轮先总结验证结果，再等我确认。"
                  />
                </label>
              ) : (
                <div className="ct-preview">{message}</div>
              )}
              {!!already && <p role="alert">已有相同留言，先核对原生队列。</p>}
              <div className="ct-alert">
                <CircleAlert size={16} />
                {queueRisk}
              </div>
              <p className="ct-note">
                将发给第 {task.number}{' '}
                轮所在的原对话，使用电脑账号额度。不会加入当前轮次，也不受星轨暂停队列影响。
              </p>
            </>
          )}
          {stage === 'inspect' && (
            <button
              className="text-link"
              disabled={busy}
              onClick={() => {
                close()
                actions.open(task, 'progress')
              }}
            >
              查看本轮进度
              <ArrowUpRight size={15} />
            </button>
          )}
        </>
      )}
    </Sheet>
  )
}

function Message({
  row,
  gate,
  task,
  project,
}: {
  row: NativeMessage
  gate: Gate
  task?: Task
  project: Project
}) {
  const { status, busy, act, clear } = gate
  const [confirm, ask] = useState<string>()
  const allowed =
    useProjectReview(confirm, project) &&
    (status.local || (status.live?.nativeAllowed && gate.can('execute') && row.mobile))
  const queued = row.state === 'queued' && row.checkable !== false
  const cancel = async () => {
    if (
      allowed &&
      !busy &&
      queued &&
      (await act('native/cancel', { id: row.id, confirm: true }, '已请求撤回，请核对原生队列。'))
    )
      ask(undefined)
  }
  const close = () => {
    clear()
    ask(undefined)
  }
  return (
    <article className="lv-message" data-message={row.state}>
      <div className="ct-between">
        <span className="ct-meta">
          <ListOrdered size={14} />
          {messages[row.state]}
        </span>
        <time className="ct-muted" title={fullDate(row.created)}>
          {row.mobile ? '手机' : '电脑'} · {when(row.created)}
        </time>
      </div>
      {row.state === 'gone' ? (
        <details>
          <summary>查看留言</summary>
          <p>{row.text}</p>
        </details>
      ) : (
        <>
          {task && <b>{task.title}</b>}
          <p>{row.text}</p>
        </>
      )}
      {row.state === 'uncertain' && <p className="ct-note">{note}</p>}
      {row.state === 'gone' && <p className="ct-note">可能已开始执行，也可能已撤回。请以原客户端为准。</p>}
      {allowed && row.checkable !== false && (queued || row.state === 'uncertain') && (
        <div className="ct-line">
          <button
            className="text-link"
            disabled={busy}
            onClick={() => act('native/check', { id: row.id }, '已请求核对留言状态。')}
          >
            <RefreshCw size={14} />
            核对状态
          </button>
          {queued && (
            <button
              className="text-link"
              disabled={busy}
              onClick={() => {
                clear()
                ask(projectStamp(project))
              }}
            >
              <Undo2 size={14} />
              撤回留言
            </button>
          )}
        </div>
      )}
      {confirm && (
        <Sheet
          title="撤回下一轮留言"
          icon={Undo2}
          close={close}
          busy={busy}
          error={gate.error}
          footer={
            <>
              <button className="secondary" disabled={busy} onClick={close}>
                返回
              </button>
              {queued && allowed && (
                <button className="primary danger" onClick={cancel} disabled={busy}>
                  确认撤回留言
                </button>
              )}
            </>
          }
        >
          <LiveRoute project={project} />
          {task && <h3>{task.title}</h3>}
          <div className="ct-preview">{row.text}</div>
          {queued && allowed ? (
            <p>仅在留言仍处于原生队列时可以撤回。不会中断或回滚已经执行的操作。</p>
          ) : (
            <p role="alert">留言状态或权限已变化，请返回核对。</p>
          )}
        </Sheet>
      )}
    </article>
  )
}

export function LiveTasks({ gate, project, tasks, inspect, actions }: Props) {
  const { status, busy, time, clear } = gate
  const live = status.live
  const [selection, select] = useState<{ id: string; linked: boolean } | undefined>(() =>
    inspect && tasks.some((t) => t.id === inspect)
      ? { id: inspect, linked: !!live?.tasks[inspect] }
      : undefined,
  )
  const [all, more] = useState(false)
  const [older, expand] = useState(false)
  if (!live || (!tasks.length && !live.messages.length && !selection)) return null
  const sorted = tasks.slice().sort((a, b) => priority(live.tasks[b.id]) - priority(live.tasks[a.id]))
  const close = () => select(undefined)
  const present = selection && tasks.find((t) => t.id === selection.id)
  return (
    <section className="ct-panel lv-tasks">
      {tasks.length > 0 && (
        <>
          <div className="ct-between">
            <h2>
              <Monitor size={18} />
              电脑上的任务 <small>{pad(tasks.length)}</small>
            </h2>
            <span className="ct-muted">按轮次接入</span>
          </div>
          {!status.local &&
            !status.parked &&
            !gate.desktop &&
            status.desktop?.supported &&
            !status.desktop.selectable &&
            tasks.some((t) => !live.tasks[t.id]) && (
              <p className="ct-note">请在电脑选择「连接桌面任务」或开启「允许手机选任务」，无需另开终端。</p>
            )}
          <div className="lv-list">
            {sorted.slice(0, all ? undefined : 3).map((task) => {
              const state = live.tasks[task.id]
              const waiting = state === 'input' || state === 'approval'
              const Icon = state ? Radio : Monitor
              const focus = task.step || task.brief?.focus || task.summary
              return (
                <button
                  key={task.id}
                  className="lv-row"
                  data-source={state ? 'shared' : 'independent'}
                  data-waiting={waiting}
                  disabled={busy}
                  onClick={() => {
                    clear()
                    select({ id: task.id, linked: !!state })
                  }}
                >
                  <span className="lv-badge">
                    <Icon size={18} />
                  </span>
                  <span className="lv-hint">
                    <span className="ct-meta">
                      <strong>{state ? origin[state] : '独立客户端'}</strong>
                      <span>第 {task.number} 轮</span>
                      <time>{relative(task.updated, time)}</time>
                    </span>
                    <b>{task.title}</b>
                    {focus && focus !== task.title && <span className="ct-note">{focus}</span>}
                  </span>
                  <span className="lv-link">
                    {state ? '接入本轮' : '处理方式'}
                    <ChevronRight size={15} />
                  </span>
                </button>
              )
            })}
          </div>
          {tasks.length > 3 && (
            <button className="text-link" onClick={() => more(!all)}>
              {all ? '收起' : '查看全部任务'}
            </button>
          )}
        </>
      )}
      {!!live.messages.length && (
        <div className="ct-stack">
          <div className="ct-between">
            <h2>
              <MessagesSquare size={17} />
              下一轮留言
            </h2>
            <span className="ct-muted">原客户端队列</span>
          </div>
          {live.messages.slice(0, older ? undefined : 3).map((row) => (
            <Message
              key={row.id}
              gate={gate}
              row={row}
              task={tasks.find((t) => t.id === row.task)}
              project={project}
            />
          ))}
          {live.messages.length > 3 && (
            <button className="text-link" onClick={() => expand(!older)}>
              {older ? '收起留言' : '查看全部留言'}
            </button>
          )}
        </div>
      )}
      {selection && (
        <LiveSheet
          key={selection.id}
          gate={gate}
          project={project}
          task={present}
          linked={selection.linked}
          close={close}
          actions={actions}
        />
      )}
    </section>
  )
}

function priority(state?: string) {
  return !state ? 0 : state === 'running' ? 1 : 2
}
