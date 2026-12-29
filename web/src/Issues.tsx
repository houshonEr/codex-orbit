import { useState } from 'react'
import {
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  CircleCheckBig,
  CircleHelp,
  CirclePause,
  CircleX,
  ListChecks,
  ListFilter,
  NotebookPen,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { useFeed } from './feed'
import { date, fullDate, relative, type Project, type Task, type TaskActions } from './model'
import { Modal, Close } from './ui'

const kinds = {
  question: ['等你回复', CircleHelp],
  failed: ['任务失败', CircleX],
  interrupted: ['任务中断', CirclePause],
  pending: ['待跟进', ListChecks],
  manual: ['手动记录', NotebookPen],
} as const
export interface Issue {
  id: string
  kind: keyof typeof kinds
  task: string
  text: string
  updated: number
  resolved: boolean
}
type Write =
  | { op: 'resolve' | 'reopen' | 'remove'; id: string }
  | { op: 'add'; task: string; text: string }
  | { op: 'edit'; id: string; task: string; text: string }
interface Props {
  project: Project
  actions: TaskActions
  byId: Map<string, Task>
  issues: Issue[]
  reload: () => void
  now: number
}
function IssueDialog({
  issue,
  byId,
  save,
  busy,
  error,
  close,
}: {
  issue?: Issue
  byId: Map<string, Task>
  save: (change: Write) => void
  busy: boolean
  error: string
  close: () => void
}) {
  const [task, choose] = useState(issue?.task || '')
  const [text, write] = useState(issue?.text || '')
  const [removing, remove] = useState(false)
  const title = issue ? '编辑问题' : '添加问题'
  const exit = () => {
    if (!busy) close()
  }
  const valid = !!text.trim() && (!task || byId.has(task))
  return (
    <Modal label={title} className="popup issue-dialog" close={exit}>
      <form
        className="popup-inside"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid || busy || removing) return
          const fields = { task, text: text.trim() }
          save(issue ? { op: 'edit', id: issue.id, ...fields } : { op: 'add', ...fields })
        }}
      >
        <header>
          <h2>{title}</h2>
          <Close action={exit} />
        </header>
        <div className="popup-body">
          <label className="profile-field">
            问题内容 <small>{text.length} / 200</small>
            <textarea
              aria-label="问题内容"
              value={text}
              maxLength={200}
              autoComplete="off"
              autoFocus
              placeholder="记录待确认的细节或需要跟进的事情"
              disabled={busy || removing}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <label className="profile-field">
            关联任务（可选）
            <select
              aria-label="关联任务"
              value={task}
              disabled={busy || removing}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">仅关联项目</option>
              {[...byId.values()].map((t) => (
                <option key={t.id} value={t.id}>
                  {date(t.updated)} · {t.title}
                </option>
              ))}
            </select>
          </label>
          <p className="assistant-note">
            保存在当前账号和工作区，已授权设备也能查看。记录问题不会向 Codex 发送消息。
          </p>
          {error && (
            <p className="project-error" role="alert">
              {error}
            </p>
          )}
          {removing && (
            <p className="project-error" role="alert">
              删除后无法恢复这条手动记录。
            </p>
          )}
          <div className="issue-dialog-actions">
            {issue && !removing && (
              <button
                type="button"
                className="text-link issue-remove"
                disabled={busy}
                onClick={() => remove(true)}
              >
                <Trash2 size={15} /> 删除
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => (removing ? remove(false) : exit())}
            >
              取消
            </button>
            {removing && issue ? (
              <button
                type="button"
                className="primary danger"
                disabled={busy}
                onClick={() => save({ op: 'remove', id: issue.id })}
              >
                确认删除
              </button>
            ) : (
              <button type="submit" className="primary" disabled={busy || !valid}>
                保存问题
              </button>
            )}
          </div>
        </div>
      </form>
    </Modal>
  )
}

export function IssueList({ project, actions, byId, issues, now, reload }: Props) {
  const { api } = useFeed()
  const [resolved, select] = useState(false)
  const [kind, filter] = useState('')
  const [limit, more] = useState(10)
  const [draft, edit] = useState<Issue | null>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const canEdit = !!actions.manage && project.id !== 'unassigned'
  const openCount = issues.filter((i) => !i.resolved).length
  const rows = issues.filter((i) => i.resolved === resolved && (!kind || i.kind === kind))
  const changeDraft = (value?: Issue | null) => {
    edit(value)
    fail('')
  }
  const save = async (change: Write) => {
    if (busy || !canEdit) return
    setBusy(true)
    fail('')
    try {
      await api('project/issue', { project: project.id, ...change })
      if (change.op === 'add') {
        select(false)
        filter('')
      }
      edit(undefined)
      reload()
    } catch (e) {
      fail(e instanceof Error ? e.message : '保存失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="assistant-issues">
      <div className="assistant-top">
        <h2>
          <ListChecks size={19} /> 问题追踪
        </h2>
        {canEdit && (
          <button className="secondary issue-add" disabled={busy} onClick={() => changeDraft(null)}>
            <Plus size={15} />
            添加问题
          </button>
        )}
      </div>
      <div className="issue-sheet">
        <div className="issue-filters" role="group" aria-label="问题筛选">
          {[false, true].map((state) => (
            <button
              key={String(state)}
              aria-pressed={resolved === state}
              onClick={() => {
                select(state)
                more(10)
              }}
            >
              {state ? '已解决' : '待处理'} <span>{state ? issues.length - openCount : openCount}</span>
            </button>
          ))}
          <label className="select-input">
            <ListFilter size={14} />
            <span>{kinds[kind as keyof typeof kinds]?.[0] || '全部类型'}</span>
            <ChevronDown size={13} />
            <select
              aria-label="问题类型"
              value={kind}
              onChange={(e) => {
                filter(e.target.value)
                more(10)
              }}
            >
              <option value="">全部类型</option>
              {Object.entries(kinds).map(([key, [label]]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="assistant-note">
          覆盖整个项目，含自动提取的线索。{canEdit ? '标记只更新星轨记录。' : '请在关联账号的电脑上管理。'}
        </p>
        {error && draft === undefined && (
          <p className="project-error" role="alert">
            {error}
          </p>
        )}
        {rows.slice(0, limit).map((issue) => {
          const [label, Icon] = kinds[issue.kind]
          const task = byId.get(issue.task)
          return (
            <article key={issue.id} className="issue-row" data-kind={issue.kind}>
              <div className="issue-meta">
                <b>
                  <Icon size={14} />
                  {label}
                </b>
                <time title={fullDate(issue.updated)}>{relative(issue.updated, now)}</time>
                {canEdit && issue.kind === 'manual' && (
                  <button
                    className="icon-btn"
                    disabled={busy}
                    aria-label="编辑问题"
                    title="编辑问题"
                    onClick={() => changeDraft(issue)}
                  >
                    <Pencil size={14} />
                  </button>
                )}
              </div>
              <p>{issue.text}</p>
              <div className="issue-actions">
                {task && (
                  <button
                    className="issue-source"
                    title={task.title}
                    onClick={() => actions.open(task, task.hasResult ? 'result' : 'progress')}
                  >
                    <ArrowUpRight size={14} />
                    <span>{task.title}</span>
                  </button>
                )}
                {canEdit && (
                  <button
                    className="text-link"
                    disabled={busy}
                    onClick={() => save({ op: resolved ? 'reopen' : 'resolve', id: issue.id })}
                  >
                    {resolved ? (
                      <>
                        <RotateCcw size={14} />
                        重新打开
                      </>
                    ) : (
                      <>
                        <CircleCheckBig size={14} />
                        标为解决
                      </>
                    )}
                  </button>
                )}
              </div>
            </article>
          )
        })}
        {!rows.length && (
          <div className="issue-empty">
            <CheckCheck size={21} />
            {kind ? '没有匹配的问题' : resolved ? '还没有已解决的问题' : '暂无待处理问题'}
            {kind && (
              <button className="text-link" onClick={() => filter('')}>
                查看所有类型
              </button>
            )}
          </div>
        )}
        {rows.length > limit && (
          <button className="load-more" onClick={() => more(limit + 10)}>
            更多问题 · {rows.length - limit}
          </button>
        )}
      </div>
      {canEdit && draft !== undefined && (
        <IssueDialog
          issue={draft || undefined}
          byId={byId}
          save={save}
          busy={busy}
          error={error}
          close={() => changeDraft()}
        />
      )}
    </section>
  )
}
