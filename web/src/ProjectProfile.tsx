import { useState } from 'react'
import {
  Check,
  ChevronRight,
  Flag,
  ImageOff,
  Pencil,
  Pin,
  Plus,
  Settings2,
  Trash2,
  Wand2,
} from 'lucide-react'
import { useFeed } from './feed'
import { projectTitle } from './ProjectTitle'
import {
  date,
  fullDate,
  type ArchiveItem,
  type Project,
  type ProjectPatch,
  type Task,
  type TaskActions,
} from './model'
import { Close, Empty, Modal, StateBadge } from './ui'

const swatches = [
  ['', '自动'],
  ['#297568', '松绿'],
  ['#497b96', '湖蓝'],
  ['#a95234', '赤陶'],
  ['#957236', '琥珀'],
  ['#725e97', '鸢尾'],
  ['#a3506b', '蔷薇'],
]

type Props = { project: Project; actions: TaskActions }

function useChange({ project, actions }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (patch: ProjectPatch, done?: () => void) => {
    if (busy || !actions.manage) return
    setBusy(true)
    setError('')
    try {
      await actions.manage(project.id, patch)
      done?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    save,
    problem: error && (
      <p className="project-error" role="alert">
        {error}
      </p>
    ),
  }
}

export function ProjectControls({ project, actions, images }: Props & { images: ArchiveItem[] }) {
  const [open, show] = useState(false)
  const { busy, save, problem } = useChange({ project, actions })
  if (!actions.manage || project.id === 'unassigned') return null
  const pinned = !!project.profile?.pinned
  const title = pinned ? '取消置顶' : '置顶项目'
  return (
    <>
      <div className="project-controls">
        <button
          className="icon-btn project-pin"
          type="button"
          title={title}
          aria-label={title}
          aria-pressed={pinned}
          disabled={busy}
          onClick={() => save({ pinned: !pinned })}
        >
          <Pin size={16} fill={pinned ? 'currentColor' : 'none'} />
        </button>
        <button
          className="icon-btn project-settings"
          type="button"
          title="项目设置"
          aria-label="项目设置"
          onClick={() => show(true)}
        >
          <Settings2 size={17} />
        </button>
        {problem}
      </div>
      {open && (
        <ProfileDialog project={project} actions={actions} images={images} close={() => show(false)} />
      )}
    </>
  )
}

function ProfileDialog({
  project,
  actions,
  images,
  close,
}: Props & { images: ArchiveItem[]; close: () => void }) {
  const { imageUrl } = useFeed()
  const current = project.profile
  const [description, describe] = useState(current?.description ?? '')
  const [color, tint] = useState(current?.color || '')
  const [cover, select] = useState(current?.cover || '')
  const [archived, archive] = useState(!!current?.archived)
  const [limit, more] = useState(12)
  const { busy, save, problem } = useChange({ project, actions })
  const valid = images.some((p) => p.id === cover) ? cover : ''
  const exit = () => {
    if (!busy) close()
  }
  return (
    <Modal className="popup profile-dialog" label="项目设置" close={exit}>
      <form
        className="popup-inside"
        onSubmit={(e) => {
          e.preventDefault()
          void save({ description: description.trim(), archived, color, cover: valid }, close)
        }}
      >
        <header>
          <h2>项目设置</h2>
          <Close action={exit} />
        </header>
        <div className="popup-body">
          <strong className="dialog-project-name">{projectTitle(project)}</strong>
          <label className="profile-field">
            项目介绍 <small>{description.length} / 240</small>
            <textarea
              aria-label="项目介绍"
              autoComplete="off"
              value={description}
              maxLength={240}
              placeholder="记录目标、交付范围或当前阶段"
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          <h3>项目颜色</h3>
          <div className="profile-colors" role="group" aria-label="项目颜色">
            {swatches.map(([hex, label]) => (
              <button
                type="button"
                key={label}
                title={label}
                aria-label={label}
                aria-pressed={color === hex}
                data-color={hex}
                onClick={() => tint(hex)}
              >
                <span style={{ backgroundColor: hex }}>
                  {hex ? color === hex && <Check size={14} /> : <Wand2 size={14} />}
                </span>
              </button>
            ))}
          </div>
          <h3>项目封面</h3>
          <div className="profile-covers">
            <button type="button" data-photo="" aria-pressed={!valid} onClick={() => select('')}>
              <Wand2 size={16} />
              自动
            </button>
            {images.slice(0, limit).map((p) => (
              <button
                type="button"
                key={p.id}
                data-photo={p.id}
                aria-pressed={p.id === valid}
                onClick={() => select(p.id)}
                title={p.name + ' · ' + fullDate(p.snapshot.captured)}
              >
                <img src={imageUrl(p.id, 'tile')} alt={p.name} loading="lazy" decoding="async" />
                <span>V{p.snapshot.version}</span>
              </button>
            ))}
          </div>
          {images.length > limit && (
            <button type="button" className="text-link" onClick={() => more(limit + 12)}>
              更多封面
            </button>
          )}
          {!images.length && <p>有归档图片后，可在这里选择封面。</p>}
          {cover && !valid && (
            <p>
              <ImageOff size={14} />
              原封面不可用，已切换为自动。
            </p>
          )}
          <div className="profile-archive-row">
            <div>
              <h3>归档项目</h3>
              <p>移入星轨的「已归档」列表。Codex 中的任务与文件保持原样。</p>
            </div>
            <button
              type="button"
              className="switch profile-archived"
              role="switch"
              aria-checked={archived}
              aria-label="归档项目"
              onClick={() => archive(!archived)}
            >
              <i />
            </button>
          </div>
          {problem}
        </div>
        <footer>
          <button type="button" className="secondary" disabled={busy} onClick={exit}>
            取消
          </button>
          <button className="primary profile-save" disabled={busy}>
            {busy ? '正在保存' : '保存设置'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

interface MilestoneProps extends Props {
  tasks: Task[]
  mark: (id: string | null) => void
}

export function MilestoneDialog({
  project,
  tasks,
  actions,
  mark,
  initial,
}: MilestoneProps & { initial: string }) {
  const milestones = project.profile?.milestones ?? []
  const marked = new Set(milestones.map((m) => m.task))
  const existing = milestones.find((m) => m.task === initial)
  const [task, choose] = useState(initial || tasks.find((t) => !marked.has(t.id))?.id || '')
  const [note, edit] = useState(existing?.note ?? '')
  const { busy, save, problem } = useChange({ project, actions })
  const close = () => {
    if (!busy) mark(null)
  }
  const title = existing ? '编辑里程碑' : '添加里程碑'
  return (
    <Modal className="popup milestone-dialog" label={title} close={close}>
      <form
        className="popup-inside"
        onSubmit={(e) => {
          e.preventDefault()
          void save({ milestone: { task, note: note.trim() } }, close)
        }}
      >
        <header>
          <h2>{title}</h2>
          <Close action={close} />
        </header>
        <div className="popup-body">
          <label className="profile-field">
            关联任务
            <select
              aria-label="选择任务"
              value={task}
              disabled={!!existing}
              onChange={(e) => choose(e.target.value)}
            >
              {tasks.map((t) => (
                <option key={t.id} value={t.id} disabled={marked.has(t.id) && initial !== t.id}>
                  {date(t.updated)} · {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="profile-field">
            里程碑备注 <small>{note.length} / 120</small>
            <textarea
              aria-label="里程碑备注"
              value={note}
              autoComplete="off"
              placeholder="这轮任务达成了什么？（选填）"
              maxLength={120}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {problem}
        </div>
        <footer>
          {existing && (
            <button
              type="button"
              className="text-link milestone-remove"
              disabled={busy}
              onClick={() => save({ milestone: { task, note: null } }, close)}
            >
              <Trash2 size={15} />
              移除标记
            </button>
          )}
          <button type="button" className="secondary" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="primary milestone-save" disabled={busy || !tasks.some((t) => t.id === task)}>
            {busy ? '正在保存' : '保存里程碑'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

export function Milestones({ project, tasks, actions, mark }: MilestoneProps) {
  const rows = new Map(project.profile?.milestones.map((m) => [m.task, m]))
  const chosen = tasks.filter((t) => rows.has(t.id))
  const canEdit = actions.manage && project.id !== 'unassigned'
  const { busy, save, problem } = useChange({ project, actions })
  return (
    <section className="desk-milestones">
      <div className="desk-section-head">
        <h2>项目里程碑</h2>
        {canEdit && tasks.length > chosen.length && (
          <button className="secondary milestone-add" onClick={() => mark('')}>
            <Plus size={15} />
            添加里程碑
          </button>
        )}
      </div>
      {problem}
      {!chosen.length ? (
        <Empty
          icon={Flag}
          title="还没有里程碑"
          text={
            canEdit
              ? '在任务时间轴点旗帜，标记关键成果和决定。'
              : '在关联账号的电脑上，可以为本项目标记里程碑。'
          }
        />
      ) : (
        <ol>
          {chosen.map((task) => {
            const item = rows.get(task.id)!
            return (
              <li key={task.id}>
                <div className="milestone-stamp">
                  <Flag size={15} />
                  <time title={fullDate(task.updated)}>{date(task.updated, true)}</time>
                  <StateBadge state={task.state} mini />
                  {canEdit && (
                    <div>
                      <button
                        className="icon-btn milestone-edit"
                        title="编辑里程碑"
                        aria-label="编辑里程碑"
                        onClick={() => mark(task.id)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-btn milestone-remove"
                        title="移除里程碑"
                        aria-label="移除里程碑"
                        disabled={busy}
                        onClick={() => save({ milestone: { task: task.id, note: null } })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
                <button className="milestone-task" onClick={() => actions.open(task)}>
                  {task.title}
                  <ChevronRight size={16} />
                </button>
                {item.note && <p>{item.note}</p>}
                <small>标记于 {fullDate(item.created)}</small>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
