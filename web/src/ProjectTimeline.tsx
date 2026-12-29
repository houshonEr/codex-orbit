import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Columns2, FileDiff, ImageOff, SplitSquareHorizontal } from 'lucide-react'
import { useFeed } from './feed'
import Gallery from './Gallery'
import { pad, roles, when, type Photo, type Task, type TaskActions } from './model'
import { Close, Modal, StateBadge } from './ui'
import { TurnDesk, useTurn } from './TurnDesk'
import './evolution.css'

interface Props {
  items: Task[]
  all: Task[]
  actions: TaskActions
  now: number
  onMark: (task: string) => void
}
type Pair = [string, string]

function summary(task: Task) {
  return task.brief?.focus || task.step || task.summary || '暂时没有公开回复'
}

function sameImage(a?: Photo | null, b?: Photo | null) {
  if (!a || !b) return false
  if (a.snapshot && b.snapshot) return a.snapshot.digest === b.snapshot.digest
  return a.id === b.id || a.source === b.id || b.source === a.id
}

function pictureLabel(photo: Photo) {
  const s = photo.snapshot
  if (!s) return roles[photo.role] + ' · ' + photo.name
  return (s.origin === 'baseline' ? '现存版' : '已归档') + ' V' + s.version + ' · ' + photo.name
}

// Use the overview only. A comparison never needs to fetch a project's whole history.
function recommend(tasks: Task[], anchor?: Task): Pair {
  const visual = tasks.filter((t) => t.cover && t.cover.role !== 'input')
  const results = visual.filter((t) => t.state === 'done' && t.cover?.role === 'result')
  const subject = anchor ?? results[0] ?? visual[0] ?? tasks[0]
  const others = tasks.filter((t) => t.id !== subject.id)
  const distinct = (t: Task) => t.id !== subject.id && !sameImage(t.cover, subject.cover)
  const candidates = [results.filter(distinct), visual.filter(distinct), others].find((list) => list.length)!
  const other =
    candidates.find((t) => t.updated < subject.updated && t.thread === subject.thread) ??
    candidates.find((t) => t.updated < subject.updated) ??
    candidates.at(-1)!
  return other.updated <= subject.updated ? [other.id, subject.id] : [subject.id, other.id]
}

export default function ProjectTimeline({ items, all, actions, now, onMark }: Props) {
  const [pair, select] = useState<Pair>()
  // The board supplies all tasks in this project in newest-first order, independently of timeline filters.
  const tasks = all
  const canCompare = tasks.length > 1 && tasks[0].project !== 'unassigned'
  const a = pair && tasks.find((t) => t.id === pair[0])
  const b = pair && tasks.find((t) => t.id === pair[1])
  return (
    <>
      <TurnDesk
        items={items}
        tasks={tasks}
        now={now}
        actions={actions}
        mark={onMark}
        compare={canCompare ? (task) => select(recommend(tasks, task)) : undefined}
      />
      {canCompare && a && b && <Comparison tasks={tasks} a={a} b={b} select={select} open={actions.open} />}
    </>
  )
}

function stamp(t: Task) {
  const d = new Date(t.updated)
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${when(t.updated)} · 第 ${t.number} 轮`
}

function choosePictures(left: Photo[], right: Photo[], chosen: Pair) {
  const a = left.find((img) => img.id === chosen[0])
  const b = right.find((img) => img.id === chosen[1])
  const pick = (images: Photo[], except?: Photo) =>
    images.find((img) => img.role === 'result' && !sameImage(img, except)) ??
    images.find((img) => img.role === 'review' && !sameImage(img, except)) ??
    images.find((img) => img.role !== 'input')
  const first = a ?? pick(left, b)
  const second = b ?? pick(right, first)
  return [a ?? pick(left, second), second]
}

function Comparison({
  a,
  b,
  tasks,
  select,
  open,
}: {
  a: Task
  b: Task
  tasks: Task[]
  select: (pair?: Pair) => void
  open: (task: Task) => void
}) {
  const { imageUrl } = useFeed()
  const left = useTurn(a)
  const right = useTurn(b)
  const [chosen, choose] = useState<Pair>(['', ''])
  const [failed, fail] = useState<string[]>([])
  const [gallery, show] = useState<Photo[]>()
  const [first, second] = choosePictures(left.detail?.images ?? [], right.detail?.images ?? [], chosen)
  const missing = first && second && (failed.includes(first.id) || failed.includes(second.id))
  const same = sameImage(first, second)
  const archived = first?.snapshot && second?.snapshot
  const baseline = first?.snapshot?.origin === 'baseline' || second?.snapshot?.origin === 'baseline'
  const ready = first && second && !same && !missing
  const shared = new Set(left.detail?.changes.map((c) => c.name))
  const common = new Set(right.detail?.changes.filter((c) => shared.has(c.name)).map((c) => c.name))
  // Keep the back gesture local to each layer. No task, project or image identifiers in history.
  useEffect(() => {
    if (!history.state?.orbitCompare) history.pushState({ orbitCompare: true }, '')
    const back = (event: PopStateEvent) => {
      if (event.state?.orbit) return
      if (!event.state?.orbitGallery) show(undefined)
      if (!event.state?.orbitCompare) select()
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [select])
  const close = () => (history.state?.orbitCompare ? history.back() : select())
  const preview = (images: Photo[]) => {
    history.pushState({ orbitCompare: true, orbitGallery: true }, '')
    show(images)
  }

  return (
    <>
      <Modal className="evo-dialog" label="跨轮对比" close={close}>
        <div className="evo-sheet">
          <header>
            <h2>
              <Columns2 size={18} />
              跨轮对比
            </h2>
            <Close action={close} label="关闭跨轮对比" />
          </header>
          <div className="evo-columns">
            {[left, right].map(({ task, detail, pending, retry }, i) => {
              const side = i ? 'B' : 'A'
              const photo = i ? second : first
              const other = i ? a : b
              return (
                <section key={side} aria-label={'任务 ' + side}>
                  <label className="select-input">
                    <b>{side}</b>
                    <span>{stamp(task)}</span>
                    <ChevronDown size={14} />
                    <select
                      aria-label={'选择任务 ' + side}
                      value={task.id}
                      onChange={(e) => {
                        const id = e.target.value
                        select(i ? [a.id, id] : [id, b.id])
                        choose(i ? [chosen[0], ''] : ['', chosen[1]])
                      }}
                    >
                      {tasks.map((t) => (
                        <option key={t.id} disabled={other.id === t.id} value={t.id}>
                          {stamp(t)} · {t.title}
                          {t.imageCount ? ' · 有图' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <h3>
                    <button onClick={() => open(task)} title={task.title}>
                      <span>{task.title}</span>
                      <ChevronRight size={14} />
                    </button>
                  </h3>
                  <StateBadge state={task.state} mini />
                  <p>{summary(task)}</p>
                  {pending ? (
                    <p role="status">正在读取…</p>
                  ) : !detail ? (
                    <button className="text-link" onClick={retry}>
                      读取失败，重试
                    </button>
                  ) : (
                    <>
                      <div className="evo-preview">
                        {photo && !failed.includes(photo.id) ? (
                          <button onClick={() => preview([photo])} aria-label={'放大图片 ' + side}>
                            <img
                              src={imageUrl(photo.id, 'cover')}
                              alt={photo.name}
                              onError={() => fail((ids) => [...ids, photo.id])}
                            />
                          </button>
                        ) : (
                          <>
                            <ImageOff size={18} />
                            {photo ? '图片不可读取' : detail.images.length ? '仅有输入图' : '未记录图片'}
                          </>
                        )}
                      </div>
                      {!!detail.images.length && (
                        <label className="select-input">
                          <span>{photo ? pictureLabel(photo) : '选择输入图'}</span>
                          <ChevronDown size={14} />
                          <select
                            aria-label={'选择图片 ' + side}
                            value={photo?.id || ''}
                            onChange={(e) => {
                              const id = e.target.value
                              choose(i ? [chosen[0], id] : [id, chosen[1]])
                            }}
                          >
                            {!photo && (
                              <option value="" disabled>
                                选择输入图
                              </option>
                            )}
                            {detail.images.map((img) => (
                              <option key={img.id} value={img.id}>
                                {pictureLabel(img)}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                </section>
              )
            })}
          </div>
          <div className="evo-note">
            {ready && (
              <button className="primary" onClick={() => preview([first, second])}>
                <SplitSquareHorizontal size={16} />
                滑动对照
              </button>
            )}
            <span>
              {same && (archived ? '两份归档的图片内容相同，请换图。' : '两轮引用同一文件，请换图。')}
              {baseline
                ? '现存版仅记录开始归档时的文件，无法还原覆盖前的内容。'
                : archived
                  ? ready
                    ? '两图均已归档，打开对照可查看采集时间。'
                    : '两图均已归档。'
                  : first || second
                    ? '未归档图片取自当前文件，覆盖后的旧图无法还原。'
                    : '可选择同项目的其他轮次查看记录。'}
            </span>
          </div>
          <div className="evo-files">
            <h3>
              <FileDiff size={16} />
              文件改动{common.size > 0 && <span>两轮均改动 {common.size} 个文件</span>}
            </h3>
            <div className="evo-columns">
              {[left, right].map(({ task, detail, pending }, i) => (
                <section key={task.id}>
                  <strong>
                    {i ? 'B' : 'A'} · {task.files} 个文件
                  </strong>
                  {task.files > 0 && (
                    <div className="evo-count">
                      +{task.added} <span>−{task.removed}</span>
                    </div>
                  )}
                  {detail?.changes.map((file) => (
                    <div key={file.name} className={common.has(file.name) ? 'both' : ''}>
                      <code>{file.name}</code>
                      {common.has(file.name) && <small>共同改动</small>}
                    </div>
                  ))}
                  {!!task.files && !detail && !pending && <p>文件列表暂不可用</p>}
                </section>
              ))}
            </div>
          </div>
        </div>
      </Modal>
      {gallery && <Gallery images={gallery} start={0} paired={gallery.length === 2} close={close} />}
    </>
  )
}
