import { projectTitle, projectStamp, useProjectReview } from './ProjectTitle'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  FileImage,
  Folder,
  GitFork,
  ImagePlus,
  Images,
  LockKeyhole,
  MessageCirclePlus,
  ScanLine,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { useFeed } from './feed'
import { pad, when, type Board, type Project } from './model'
import { ProjectMark } from './ui'
import { Choice, Sheet } from './ControlParts'
import { sameTurn, ThreadCheck, ThreadFinder, threadList } from './ThreadFinder'
import { active, modes, type Mode, type Gate, type ControlSeed, type Preview } from './controlState'

const effortLabels: Record<string, string> = {
  '': '跟随电脑',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
}
const sources = { new: MessageCirclePlus, resume: ArrowRight, fork: GitFork }

type Rect = { x: number; y: number; w: number; h: number }
function describe(box: Rect) {
  const percent = (n: number) => (n * 100).toFixed(1) + '%'
  return (
    '参考图框选区域（相对原图左上角）左 ' +
    percent(box.x) +
    '，上 ' +
    percent(box.y) +
    '，宽 ' +
    percent(box.w) +
    '，高 ' +
    percent(box.h) +
    '。'
  )
}

function Attachment({
  src,
  box,
  update,
}: {
  src: string
  box: Rect | null
  update?: (v: Rect | null) => void
}) {
  const [drawing, draw] = useState(false)
  const origin = useRef<{ x: number; y: number; id: number } | null>(null)
  function point(e: PointerEvent) {
    const b = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max((e.clientX - b.left) / b.width, 0)),
      y: Math.min(1, Math.max((e.clientY - b.top) / b.height, 0)),
    }
  }
  function move(e: PointerEvent) {
    const start = origin.current
    if (!start || start.id !== e.pointerId || !update) return
    const end = point(e)
    const r = {
      x: Math.min(end.x, start.x),
      y: Math.min(end.y, start.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    }
    update(r.w < 0.01 || r.h < 0.01 ? null : r)
  }
  return (
    <div className="ct-reference">
      <div
        className="ct-paper"
        data-drawing={!!update && drawing}
        onPointerDown={(e) => {
          if (!update || !drawing || origin.current || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          origin.current = { ...point(e), id: e.pointerId }
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (origin.current?.id === e.pointerId) {
            move(e)
            origin.current = null
          }
        }}
        onLostPointerCapture={() => {
          origin.current = null
        }}
      >
        <img src={src} draggable={false} alt="本次请求附图" />
        {box && (
          <span
            aria-label="本次框选区域"
            style={{
              left: box.x * 100 + '%',
              top: box.y * 100 + '%',
              width: box.w * 100 + '%',
              height: box.h * 100 + '%',
            }}
          />
        )}
      </div>
      {update && (
        <div className="ct-line">
          <button className="text-link" aria-pressed={drawing} onClick={() => draw(!drawing)}>
            <ScanLine size={15} />
            {drawing ? '结束框选' : '框选区域'}
          </button>
          {(drawing || box) && (
            <button className="text-link" disabled={!box} onClick={() => update(null)}>
              清除框选
            </button>
          )}
          <span className="ct-muted">
            {drawing ? '在图片上拖动，可重新框选' : box ? '随请求发送区域坐标' : '可指定需要调整的位置'}
          </span>
        </div>
      )}
    </div>
  )
}

// Re-encode before transfer to drop local file metadata and reduce mobile traffic.
async function compress(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 24 * 1024 * 1024)
    throw new Error('请选择 24 MB 以内的 PNG、JPEG 或 WebP。')
  const img = await createImageBitmap(file)
  try {
    const w = img.width,
      h = img.height
    if (!w || !h || w * h > 40000000) throw new Error('图片过大，请缩小后重试。')
    const scale = Math.min(1, 2048 / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(scale * w))
    canvas.height = Math.max(1, Math.round(scale * h))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法读取图片，请更换文件。')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL('image/png')
    const image = png.length < 5000000 ? png : canvas.toDataURL('image/jpeg', 0.88)
    if (!image.startsWith('data:image/') || image.length > 5300000)
      throw new Error('图片压缩后仍过大，请缩小后重试。')
    return image
  } finally {
    img.close()
  }
}

export function ControlForm({
  gate,
  board,
  project,
  seed,
  close,
  choose,
}: {
  gate: Gate
  board: Board
  project: Project
  seed: ControlSeed
  close: () => void
  choose: (id: string) => void
}) {
  const { imageUrl } = useFeed()
  const { status, time, busy, act } = gate
  const entries = useMemo(
    () => threadList(board.tasks, project.id, status.jobs),
    [board.tasks, project.id, status.jobs],
  )
  const images = useMemo(
    () => board.archive?.items.filter((i) => i.project === project.id) ?? [],
    [board.archive, project.id],
  )
  const source = board.tasks.find((t) => t.project === project.id && t.id === seed.task)
  const [mode, setMode] = useState<Mode>(seed.mode ?? (seed.task ? 'resume' : 'new'))
  const [origin, setOrigin] = useState(() => entries.find((e) => e.task.thread === source?.thread)?.task)
  const [changedTurn, invalidate] = useState(false)
  const [prompt, write] = useState(seed.prompt || '')
  const [writable, allow] = useState(false)
  const [model, changeModel] = useState('')
  const [effort, changeEffort] = useState('')
  const [image, pick] = useState(seed.image ?? '')
  const [upload, setUpload] = useState('')
  const [box, mark] = useState<Rect | null>(() =>
    images.some((i) => i.id === seed.image) ? (seed.box ?? null) : null,
  )
  const [loading, load] = useState(false)
  const [issue, warn] = useState('')
  const [showGallery, setGallery] = useState(false)
  const [ticket, confirm] = useState<
    Preview & { queue: boolean; thread: string; task: string; selection: string }
  >()
  const sameProject = useProjectReview(ticket?.selection, project)
  const candidate = origin && entries.find((e) => e.task.thread === origin.thread)
  const stale =
    !!origin &&
    (!candidate || !sameTurn(candidate.task, origin) || candidate.task.archived !== origin.archived)
  // Never silently advance a reviewed selection to a newer turn, even if a
  // later poll happens to show the old source again.
  useEffect(() => {
    if (stale) invalidate(true)
  }, [stale])
  const invalid = stale || changedTurn
  const selected = mode === 'new' || invalid ? undefined : candidate?.task
  const snapshot = images.find((i) => i.id === image)
  const src = snapshot ? imageUrl(snapshot.id, 'large') : upload
  const file = useRef<HTMLInputElement>(null)
  const inUse = status.jobs.find(active)
  const waiting = status.jobs.filter((j) => j.state === 'queued')
  const occupied = !!inUse || status.paused || waiting.length > 0
  const targetError =
    mode === 'new'
      ? ''
      : invalid
        ? '原对话的最新轮次已变化，请重新选择。已保留草稿。'
        : !selected
          ? '请选择要继续的原始对话。'
          : selected.archived
            ? '原对话已归档，请先在电脑上恢复。'
            : candidate?.reason
              ? '此对话正在执行。请在控制页核对桌面接管或追加指令等可用操作。'
              : ''
  const text = prompt.trim() + (box ? '\n\n' + describe(box) : '')
  const imageError = image && !snapshot ? '原快照已不可用，请重新选择。' : ''
  const blocked = !!targetError || !!imageError || !prompt.trim() || text.length > 6000 || busy || loading
  const canChoose = !prompt && !image && !upload && !origin && mode === 'new' && !loading && !busy
  function clearImage() {
    mark(null)
    pick('')
    setUpload('')
    warn('')
  }
  async function attach(f: File) {
    load(true)
    warn('')
    try {
      const data = await compress(f)
      clearImage()
      setUpload(data)
      setGallery(false)
    } catch (err) {
      warn(
        err instanceof Error && !(err instanceof DOMException) ? err.message : '无法读取此图片，请更换文件。',
      )
    } finally {
      load(false)
    }
  }
  async function preview(queue: boolean) {
    if (blocked) return
    const task = selected?.id ?? ''
    const data = await gate.preview({
      mode,
      task,
      ...(selected && { expectedThread: selected.thread }),
      prompt: text,
      image,
      upload,
      write: writable,
      model: model.trim(),
      effort,
      queue,
    })
    if (data)
      confirm({ ...data, queue, task, selection: projectStamp(project), thread: selected?.thread ?? '' })
  }
  if (ticket) {
    const expired = time >= ticket.until
    const changed =
      !!targetError ||
      !!imageError ||
      ticket.thread !== (selected?.thread ?? '') ||
      ticket.task !== (selected?.id ?? '')
    const problem = !sameProject
      ? '项目名称或同名编号已变化，请返回修改并重新预览。'
      : expired
        ? '预览已过期，请返回重新预览。'
        : ticket.task && invalid
          ? '原对话的最新轮次已变化，请返回修改并重新选择。'
          : changed
            ? '原对话或图片已变化，请返回重新核对。'
            : !ticket.queue && occupied
              ? '项目已忙碌或暂停，请返回后加入队列。'
              : ''
    return (
      <Sheet
        key="confirm"
        title="确认远程任务"
        icon={Send}
        wide
        busy={busy}
        close={() => confirm(undefined)}
        error={problem || gate.error}
        footer={
          <>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                gate.clear()
                confirm(undefined)
              }}
            >
              返回修改
            </button>
            <button
              className="primary"
              disabled={busy || !!problem}
              onClick={async () => {
                if (
                  await act(
                    'send',
                    { ticket: ticket.ticket, confirm: true },
                    '电脑已收到任务 · ' + ticket.id.slice(-8).toUpperCase(),
                    ticket.id,
                  )
                )
                  close()
              }}
            >
              <Send size={15} />
              {busy ? '正在提交' : ticket.queue ? '确认加入队列' : '确认执行'}
            </button>
          </>
        }
      >
        <div className="ct-line ct-route">
          <ProjectMark project={project} />
          <b>{projectTitle(project)}</b>
          <ArrowRight size={14} />
          {modes[mode]}
          {ticket.queue ? ' · 按队列执行' : ''}
        </div>
        {ticket.task && candidate && !changed && <ThreadCheck entry={candidate} />}
        <div className="ct-preview">{ticket.prompt}</div>
        {src && (
          <div className="ct-attach">
            <b>
              <FileImage size={15} />
              {ticket.caption || '参考图'}
            </b>
            <Attachment src={src} box={box} />
          </div>
        )}
        <div className="ct-meta">
          <span>
            <Folder size={15} />
            {writable ? '可写入项目' : '只读分析'}
          </span>
          <span>模型 · {model.trim() || '跟随电脑'}</span>
          <span>推理 · {effortLabels[effort]}</span>
        </div>
        <p className="ct-note">
          确认后会使用当前账号额度。电脑可能读取项目外文件，本机插件、钩子和 MCP 也可能生效。
          {writable ? '允许修改项目文件。' : ''}
          {ticket.queue ? '排队任务在轮到它且队列未暂停时自动开始。' : ''}预览于 {when(ticket.until, true)}{' '}
          失效。
        </p>
      </Sheet>
    )
  }
  const icon = sources[mode]
  return (
    <Sheet
      key="compose"
      title="新建远程任务"
      icon={icon}
      wide
      busy={busy}
      close={close}
      error={issue || imageError || gate.error}
      footer={
        <>
          <span className="ct-muted">
            {status.paused
              ? '队列已暂停'
              : inUse
                ? '当前项目有任务执行中'
                : waiting.length
                  ? '本项目已有排队任务'
                  : '先预览，再确认'}
          </span>
          <button
            className={occupied ? 'primary' : 'secondary'}
            disabled={blocked}
            onClick={() => preview(true)}
          >
            加入队列
          </button>
          {!occupied && (
            <button className="primary" disabled={blocked} onClick={() => preview(false)}>
              预览执行
              <ArrowRight size={15} />
            </button>
          )}
        </>
      }
    >
      <Choice
        title="目标项目"
        label="执行项目"
        selected={project.id}
        before={<ProjectMark project={project} />}
        locked={!canChoose}
        select={choose}
      >
        {board.projects
          .filter((p) => p.id !== 'unassigned')
          .map((p) => (
            <option value={p.id} key={p.id}>
              {projectTitle(p)}
            </option>
          ))}
      </Choice>
      <div className="ct-stack">
        <div className="ct-tabs" role="group" aria-label="对话方式">
          {(Object.keys(modes) as Mode[]).map((m) => {
            const Icon = sources[m]
            return (
              <button
                key={m}
                aria-pressed={mode === m}
                disabled={busy}
                onClick={() => {
                  gate.clear()
                  setMode(m)
                }}
              >
                <Icon size={15} />
                {modes[m]}
              </button>
            )
          })}
        </div>
        {mode !== 'new' && (
          <>
            <ThreadFinder
              entries={entries}
              selected={invalid ? undefined : candidate}
              pick={(item) => {
                gate.clear()
                setOrigin(item)
                invalidate(false)
              }}
            />
            {targetError && origin ? (
              <div className="ct-alert">
                <CircleAlert size={15} />
                {targetError}
              </div>
            ) : (
              <>
                {candidate && <ThreadCheck entry={candidate} />}
                <p className="ct-note">
                  {mode === 'resume'
                    ? '从原对话的最新进度继续。'
                    : '从原对话的最新进度创建分支，仍使用同一项目目录。'}
                </p>
              </>
            )}
          </>
        )}
      </div>
      <div className="ct-stack">
        <label className="ct-editor">
          <textarea
            aria-label="任务要求"
            disabled={busy}
            rows={5}
            value={prompt}
            onChange={(e) => write(e.target.value)}
            maxLength={6000}
            placeholder="描述要做的修改、保留哪些内容，以及如何验收…"
          />
          <small data-long={text.length > 6000}>{text.length} / 6000</small>
        </label>
        <div className="ct-line">
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void attach(f)
              e.target.value = ''
            }}
          />
          <button className="secondary" disabled={loading || busy} onClick={() => file.current?.click()}>
            <ImagePlus size={15} />
            {loading ? '读取中…' : '上传图片'}
          </button>
          {!!images.length && (
            <button
              className="secondary"
              disabled={loading || busy}
              aria-pressed={showGallery}
              onClick={() => setGallery(!showGallery)}
            >
              <Images size={15} />
              引用成果
            </button>
          )}
          <span className="ct-muted">限 1 张</span>
        </div>
        {showGallery && (
          <Choice
            title="引用快照"
            selected={image}
            select={(value) => {
              clearImage()
              pick(value)
              setGallery(false)
            }}
          >
            <option value="">选择本项目的成果版本</option>
            {images.map((i) => (
              <option value={i.id} key={i.id}>
                {i.name} · V{pad(i.snapshot.version)} · {i.snapshot.width}×{i.snapshot.height}
              </option>
            ))}
          </Choice>
        )}
        {(image || src) && (
          <div className="ct-attach">
            <div className="ct-between">
              <b>
                <FileImage size={15} />
                {snapshot
                  ? snapshot.name + ' · V' + pad(snapshot.snapshot.version)
                  : upload
                    ? '本机参考图'
                    : '快照已不可用'}
              </b>
              <button className="icon-btn" aria-label="移除图片" onClick={clearImage}>
                <X size={16} />
              </button>
            </div>
            {src && <Attachment key={image || 'upload'} src={src} box={box} update={mark} />}
          </div>
        )}
      </div>
      <div className="ct-stack">
        <strong>执行范围</strong>
        <div className="ct-tabs" role="group" aria-label="执行范围">
          <button aria-pressed={!writable} onClick={() => allow(false)}>
            <LockKeyhole size={15} />
            只读分析
          </button>
          <button aria-pressed={writable} onClick={() => allow(true)}>
            <Folder size={15} />
            允许写入项目
          </button>
        </div>
        <span className="ct-note">
          {writable
            ? '允许 Codex 在当前项目内修改文件。操作受电脑上的权限策略约束。'
            : '以只读沙箱启动，仍可能读取项目外文件。'}
        </span>
      </div>
      <details className="ct-advanced">
        <summary>
          <SlidersHorizontal size={16} /> 模型与推理 <span>{model.trim() || effortLabels[effort]}</span>
          <ChevronDown size={15} />
        </summary>
        <div className="ct-split">
          <label>
            模型标识
            <input
              type="text"
              value={model}
              onChange={(e) => changeModel(e.target.value)}
              placeholder="留空跟随电脑"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={80}
            />
          </label>
          <Choice title="推理强度" label="推理强度" selected={effort} select={changeEffort}>
            {Object.entries(effortLabels).map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
          </Choice>
        </div>
        <p className="ct-note">使用当前账号可用的模型和推理强度，填写不支持的组合可能导致任务失败。</p>
      </details>
    </Sheet>
  )
}
