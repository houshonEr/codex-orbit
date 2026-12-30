import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Crosshair,
  Eye,
  FileDiff,
  Image,
  MessagesSquare,
} from 'lucide-react'
import { date, when, roles, type ArchiveState, type Task } from './model'
import { Cover, ProjectMark } from './ui'
import type { Row } from './ControlHub'
import { Sheet } from './ControlParts'
import './HubPreview.css'

// Freeze only order and identity, never titles, pictures or action tickets. Polling
// may reorder tasks while a user reads a card. Don't jump to a different turn.
const keyOf = (r: Row) => JSON.stringify([r.project.id, r.task.id, r.task.number])
type Deck = { keys: string[]; key: string; epoch: number }
export function usePreview(identify = keyOf) {
  const [deck, set] = useState<Deck>()
  return {
    identify,
    deck,
    close: () => set(undefined),
    select: (key: string) => set((d) => d && { ...d, key }),
    show: (rows: Row[], target: Row) =>
      set({ keys: rows.map(identify), key: identify(target), epoch: target.epoch }),
  }
}

function Picture({ task, archive }: { task: Task; archive?: ArchiveState }) {
  const [id, pick] = useState('')
  const snapshots = (archive?.items ?? [])
    .filter(
      (p) =>
        p.task === task.id && p.project === task.project && p.role !== 'input' && p.id !== task.cover?.id,
    )
    .sort((a, b) => b.snapshot.captured - a.snapshot.captured)
  const images = task.cover ? [task.cover, ...snapshots] : snapshots
  const index = Math.max(
    0,
    images.findIndex((p) => p.id === id),
  )
  const photo = images[index]
  return (
    <div className="pv-pictures">
      <figure className="pv-figure">
        <Cover key={photo?.id} task={{ ...task, cover: photo ?? null }} />
        {photo && (
          <figcaption>
            {roles[photo.role]}
            {photo.snapshot ? ' · V' + photo.snapshot.version : ''}
          </figcaption>
        )}
      </figure>
      {images.length > 1 && (
        <div className="pv-sequence">
          <button
            className="icon-btn"
            aria-label="上一张图片"
            disabled={index <= 0}
            onClick={() => pick(images[index - 1].id)}
          >
            <ChevronLeft size={17} />
          </button>
          <span role="status">
            本轮预览 {index + 1} / {images.length}
          </span>
          <button
            className="icon-btn"
            aria-label="下一张图片"
            disabled={index + 1 >= images.length}
            onClick={() => pick(images[index + 1].id)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </div>
  )
}

function Page({ row, archive }: { row: Row; archive?: ArchiveState }) {
  const { task, project, turn } = row
  const brief = task.brief
  const lead = task.step || brief?.focus || task.summary
  const extra = [brief?.focus, task.summary].find((s) => s && s !== lead && s !== task.title)
  const top = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const body = top.current?.closest('.popup-body')
    if (body) body.scrollTop = 0
  }, [])
  return (
    <article ref={top} className="pv-sheet">
      <div className="pv-line">
        <div className="pv-name">
          <ProjectMark project={project} />
          {project.name}
        </div>
        <span className="pv-round">第 {task.number} 轮</span>
      </div>
      <div className="pv-topic">
        <Picture task={task} archive={archive} />
        <div>
          <span className="pv-phase" data-wait={turn.approval || turn.state === 'interrupted'}>
            {turn.approval ? '待审批' : turn.state === 'interrupted' ? '已中断' : '进行中'}
            {turn.current ? ' · 当前接管' : ''}
          </span>
          <h3 aria-live="polite">{task.title}</h3>
          <small>
            {date(task.updated)} {when(task.updated)} 更新
          </small>
        </div>
      </div>
      <section className="pv-body">
        <div className="pv-line">
          <b>
            <Crosshair size={15} />
            当前进展
          </b>
          {brief && brief.total > 0 && (
            <span>
              计划 {brief.completed} / {brief.total}
            </span>
          )}
        </div>
        {brief && brief.total > 0 && (
          <progress aria-label="已完成计划" value={brief.completed} max={brief.total} />
        )}
        <p>{lead || '等待同步本轮进展。'}</p>
        {extra && <p className="pv-extra">{extra}</p>}
      </section>
      <div className="pv-stats">
        <span>
          <FileDiff size={15} />
          {task.files} 个文件
        </span>
        <span>
          <MessagesSquare size={15} />
          {task.messages} 条消息
        </span>
        <span>
          <Image size={15} />
          {task.imageCount} 张图
        </span>
      </div>
      {(task.added > 0 || task.removed > 0) && (
        <div className="pv-diff">
          本轮记录 · 新增 {task.added} 行 · 删除 {task.removed} 行
        </div>
      )}
    </article>
  )
}

export function Preview({
  preview,
  archive,
  rows,
  epoch,
  valid,
  local,
  locate,
}: {
  archive?: ArchiveState
  preview: ReturnType<typeof usePreview>
  rows: Row[]
  epoch: number
  valid: boolean
  local: boolean
  locate?: (row: Row) => void
}) {
  const { deck, select, close, identify } = preview
  const live = new Map(
    rows
      .filter(
        (r) =>
          r.task.state === r.turn.state &&
          (local || ['trusted', 'temporary', 'active'].includes(r.member.mode)),
      )
      .map((r) => [identify(r), r]),
  )
  const active = deck && valid && deck.epoch === epoch
  const row = active ? live.get(deck.key) : undefined
  const visible = active ? deck.keys.filter((k) => live.has(k)) : []
  const index = row ? visible.indexOf(identify(row)) : -1
  // A missing record is terminal for this view, even if a later refresh
  // restores the same task after a change in scope.
  const [expired, expire] = useState(false)
  useEffect(() => {
    if (!row) expire(true)
  }, [row])
  const ready = row && !expired && index >= 0
  useEffect(() => {
    if (!ready) return
    const move = (e: KeyboardEvent) => {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing ||
        (e.target instanceof Element && e.target.closest('.pv-sequence'))
      )
        return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      const next = visible[index + (e.key === 'ArrowLeft' ? -1 : 1)]
      if (next) select(next)
    }
    window.addEventListener('keydown', move)
    return () => window.removeEventListener('keydown', move)
  }, [ready, index, visible, select])
  return (
    <Sheet
      title="任务速览"
      icon={BookOpen}
      wide
      busy={false}
      close={close}
      footer={
        ready ? (
          <div className="pv-nav">
            <button
              className="secondary"
              aria-label="上一项任务"
              disabled={index <= 0}
              onClick={() => select(visible[index - 1])}
            >
              <ArrowLeft size={17} />
            </button>
            <span role="status">
              {index + 1} / {visible.length}
            </span>
            <button
              className="secondary"
              aria-label="下一项任务"
              disabled={index + 1 >= visible.length}
              onClick={() => select(visible[index + 1])}
            >
              <ArrowRight size={17} />
            </button>
            <button className="secondary pv-find" onClick={() => (locate ? locate(row) : close())}>
              {locate ? '定位卡片' : '返回列表'}
            </button>
          </div>
        ) : (
          <button className="secondary" onClick={close}>
            {locate ? '返回任务台' : '返回列表'}
          </button>
        )
      }
    >
      {ready ? (
        <>
          <Page archive={archive} key={keyOf(row)} row={row} />
          <div className="pv-hint">
            <Eye size={15} />
            {locate ? '只读浏览 · 仅限打开时筛选的任务' : '只读速览 · 返回列表后再选择要接管的任务'}
          </div>
        </>
      ) : (
        <p className="ct-alert" role="alert">
          <CircleAlert size={17} />
          连接、任务或权限已变化，请返回{locate ? '任务台' : '列表'}重新查看。
        </p>
      )}
    </Sheet>
  )
}
