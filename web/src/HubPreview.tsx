import { projectTitle } from './ProjectTitle'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
  ListChecks,
  Maximize2,
  MessagesSquare,
} from 'lucide-react'
import { date, when, roles, type Board, type Photo, type Task } from './model'
import { Cover, ProjectMark } from './ui'
import type { HubGate, Row } from './ControlHub'
import { comparisonPairs, CompareLink, PreviewCompare } from './PreviewCompare'
import { PreviewProgress } from './PreviewProgress'
import { PreviewZoom, zoomTarget } from './PreviewZoom'
import { useFeed } from './feed'
import { Sheet } from './ControlParts'
import './HubPreview.css'

// Freeze only order and identity, never titles, pictures or action tickets. Polling
// may reorder tasks while a user reads a card. Don't jump to a different turn.
const keyOf = ({ project, task, turn, member, source }: Row) =>
  JSON.stringify([
    project.id,
    task.id,
    task.thread,
    task.number,
    task.started,
    turn.state,
    member.mode,
    member.until,
    member.rights,
    member.trustedUntil,
    member.trustedRights,
    source,
  ])
export { keyOf as previewKey }
type Deck = { keys: string[]; key: string; epoch: number }
export function usePreview() {
  const [deck, set] = useState<Deck>()
  return {
    deck,
    close: () => set(undefined),
    select: (key: string) => set((d) => d && { ...d, key }),
    show: (rows: Row[], target: Row) =>
      set({ keys: rows.map(keyOf), key: keyOf(target), epoch: target.epoch }),
  }
}

function pictures(task: Task, archive: Board['archive']) {
  const snapshots = (archive?.items ?? [])
    .filter(
      (p) =>
        p.task === task.id && p.project === task.project && p.role !== 'input' && p.id !== task.cover?.id,
    )
    .sort((a, b) => b.snapshot.captured - a.snapshot.captured)
  return task.cover ? [task.cover, ...snapshots] : snapshots
}
function Picture({
  task,
  images,
  index,
  pick,
  expand,
  children,
}: {
  task: Task
  images: Photo[]
  index: number
  pick: (id: string) => void
  expand?: () => void
  children: ReactNode
}) {
  const photo = images[index]
  return (
    <div className="pv-pictures">
      <figure className="pv-figure">
        <Cover key={photo?.id} task={{ ...task, cover: photo ?? null }} />
        {photo && (
          <figcaption>
            {roles[photo.role]}
            {photo.snapshot ? ' · V' + photo.snapshot.version : ' · 未归档'}
          </figcaption>
        )}
        {expand && (
          <button className="pz-open" onClick={expand}>
            <span>
              <Maximize2 size={13} />
              查看大图
            </span>
          </button>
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
      {children}
    </div>
  )
}

function Page({ row, children, progress }: { row: Row; children: ReactNode; progress: () => void }) {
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
          {projectTitle(project)}
        </div>
        <span className="pv-round">第 {task.number} 轮</span>
      </div>
      <div className="pv-topic">
        {children}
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
        <button className="pv-progress-link" onClick={progress}>
          <ListChecks size={16} />
          查看计划与改动
          <ChevronRight size={16} />
        </button>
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
  board,
  rows,
  gate,
  valid,
  list,
  local,
  locate,
  quick,
}: {
  board: Board
  preview: ReturnType<typeof usePreview>
  list?: boolean
  rows: Row[]
  gate: Pick<HubGate, 'epoch' | 'sampled' | 'current' | 'data'>
  valid: boolean
  local: boolean
  locate?: (row: Row) => void
  quick?: boolean
}) {
  const { deck, close } = preview
  const { epoch, data, sampled } = gate
  const { view } = useFeed()
  const [id, pick] = useState('')
  const [comparison, compare] = useState('')
  const [missing, warn] = useState<false | 'photo' | 'pair'>(false)
  const [zoom, expand] = useState('')
  const [review, inspect] = useState(false)
  const scroll = useRef<{ top: number; trigger: string } | undefined>(undefined)
  const back = useRef<HTMLDivElement>(null)
  function select(key: string) {
    pick('')
    warn(false)
    preview.select(key)
  }
  const live = new Map(
    rows
      .filter(
        (r) =>
          r.task.state === r.turn.state &&
          (local || ['trusted', 'temporary', 'active'].includes(r.member.mode)),
      )
      .map((r) => [keyOf(r), r]),
  )
  const active = deck && valid && deck.epoch === epoch
  const row = active ? live.get(deck.key) : undefined
  const visible = active ? deck.keys.filter((k) => live.has(k)) : []
  const index = row ? visible.indexOf(keyOf(row)) : -1
  // A missing record is terminal for this view, even if a later refresh
  // restores the same task after a change in scope.
  const [expired, expire] = useState(false)
  useEffect(() => {
    if (!row) expire(true)
    if (local || !row || !data?.serverTime) return
    const wait = sampled + row.member.until - data.serverTime - performance.now()
    if (wait > 30000) return
    const timer = window.setTimeout(() => expire(true), Math.max(0, Math.ceil(wait)))
    return () => window.clearTimeout(timer)
  }, [row, local, sampled, data?.serverTime])
  const ready = row && !expired && index >= 0
  const target = ready ? row.task : undefined
  const images = useMemo(() => (target ? pictures(target, board.archive) : []), [target, board.archive])
  const imageIndex = Math.max(
    0,
    images.findIndex((p) => p.id === id),
  )
  const photo = images[imageIndex]
  const shot = useMemo(() => zoomTarget(board, view, target, photo), [board, view, target, photo])
  const pairs = useMemo(() => (target ? comparisonPairs(board, target, photo) : []), [target, board, photo])
  // Keep the chosen archive records pinned even when another version arrives.
  // A missing exact match closes the view; never substitute another baseline.
  const pair = pairs.find((p) => (comparison ? p.key === comparison : p.previous))
  const comparing = !!comparison && !!pair
  const checking = ready && review
  const large = !!zoom && shot?.key === zoom
  const nested = comparing || checking || large
  function remember(trigger: string) {
    scroll.current = { top: back.current?.closest('.popup-body')?.scrollTop ?? 0, trigger }
    pick(images[imageIndex]?.id ?? '')
  }
  function leave(failed: false | 'photo' | 'pair' = false) {
    inspect(false)
    compare('')
    expand('')
    warn(failed)
  }
  // Browser Back must step out of the picture first. Keep only a navigation
  // flag, never the image, project, turn or authorization on the history stack.
  useLayoutEffect(() => {
    if (!zoom) return
    const back = () => leave()
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      if (history.state?.orbitPreviewPhoto) history.back()
    }
  }, [zoom])
  useLayoutEffect(() => {
    if (comparison && !comparing) leave('pair')
    if (zoom && !large) leave('photo')
    if (!comparison && !review && !zoom && scroll.current && back.current) {
      const body = back.current.closest('.popup-body')
      if (body) body.scrollTop = scroll.current.top
      const trigger = body?.querySelector<HTMLButtonElement>(scroll.current.trigger)
      scroll.current = undefined
      trigger?.focus({ preventScroll: true })
    }
  }, [comparison, comparing, review, zoom, large])
  useLayoutEffect(() => {
    if (!ready || nested) return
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
  }, [ready, nested, index, visible, select])
  return (
    <Sheet
      title={large ? '成果大图' : checking ? '本轮计划与改动' : comparing ? '成果图对照' : '任务速览'}
      icon={large ? Maximize2 : checking ? ListChecks : BookOpen}
      wide
      busy={false}
      backOnEscape={nested}
      close={nested ? () => leave() : close}
      footer={
        nested ? (
          <button className="secondary" onClick={() => leave()}>
            <ArrowLeft size={16} />
            返回速览
          </button>
        ) : ready ? (
          <div className="pv-nav" data-quick={quick}>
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
            {quick && locate && (
              <button className="secondary pv-back" onClick={close}>
                返回列表
              </button>
            )}
            <button className="secondary pv-find" onClick={() => (locate ? locate(row) : close())}>
              {locate ? (list ? '定位当前行' : '定位卡片') : '返回列表'}
            </button>
          </div>
        ) : (
          <button className="secondary" onClick={close}>
            {locate && !quick ? '返回任务台' : '返回列表'}
          </button>
        )
      }
    >
      {large && shot && row ? (
        <PreviewZoom
          key={shot.key}
          target={shot}
          project={projectTitle(row.project)}
          turn={row.task.number}
          current={gate.current}
          unavailable={(expired) => (expired ? expire(true) : leave('photo'))}
        />
      ) : checking ? (
        <PreviewProgress key={keyOf(row)} row={row} current={gate.current} unavailable={() => expire(true)} />
      ) : comparing && pair ? (
        <PreviewCompare
          key={pair.key}
          pair={pair}
          pairs={pairs}
          choose={(key) => {
            if (gate.current()) compare(key)
            else leave('pair')
          }}
          unavailable={() => leave('pair')}
        />
      ) : ready ? (
        <>
          <Page
            key={keyOf(row)}
            row={row}
            progress={() => {
              if (!gate.current()) return
              remember('.pv-progress-link')
              inspect(true)
            }}
          >
            <Picture
              task={row.task}
              images={images}
              index={imageIndex}
              expand={
                shot
                  ? () => {
                      if (!gate.current()) return
                      remember('.pz-open')
                      if (history.state?.orbitPreviewPhoto) history.replaceState(null, '')
                      history.pushState({ orbitPreviewPhoto: true }, '')
                      expand(shot.key)
                      warn(false)
                    }
                  : undefined
              }
              pick={(next) => {
                pick(next)
                warn(false)
              }}
            >
              {pair && (
                <CompareLink
                  pair={pair}
                  open={() => {
                    if (!gate.current()) return
                    remember('.pv-compare-link')
                    compare(pair.key)
                    warn(false)
                  }}
                />
              )}
              {missing && (
                <p className="pv-no-pair" role="status">
                  原快照已变化或无法读取，已退出{missing === 'photo' ? '大图' : '对照'}。
                </p>
              )}
            </Picture>
          </Page>
          <div ref={back} className="pv-hint">
            <Eye size={15} />
            {quick
              ? '只读速览 · 定位仅高亮当前行，不会切换任务'
              : locate
                ? '只读浏览 · 仅限打开时筛选的任务'
                : '只读速览 · 返回列表后再选择要接管的任务'}
          </div>
        </>
      ) : (
        <p className="ct-alert" role="alert">
          <CircleAlert size={17} />
          连接、任务或权限已变化，请返回{locate && !quick ? '任务台' : '列表'}重新查看。
        </p>
      )}
    </Sheet>
  )
}
