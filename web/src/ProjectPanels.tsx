import { useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileDiff,
  Folder,
  ImageOff,
  Images,
  Maximize2,
  Search,
  SplitSquareHorizontal,
} from 'lucide-react'
import { useFeed } from './feed'
import Gallery from './Gallery'
import { ReviewButton } from './Collab'
import {
  date,
  fullDate,
  type ArchiveItem,
  type Change,
  type Project,
  type Task,
  type TaskActions,
} from './model'
import { Empty, Spinner } from './ui'

type Props = { tasks: Task[]; actions: TaskActions }
type Pair = { primary: string; peer?: string }

function VersionCard({
  versions,
  tasks,
  actions,
  preview,
}: {
  versions: ArchiveItem[]
  tasks: Map<string, Task>
  actions: TaskActions
  preview: (pair: Pair) => void
}) {
  const { imageUrl } = useFeed()
  const [id, pick] = useState('')
  const [failed, fail] = useState('')
  const image = versions.find((p) => p.id === id) || versions[0]
  const task = tasks.get(image.task)
  const shot = image.snapshot
  const previous = versions.slice(versions.indexOf(image) + 1).find((p) => p.snapshot.digest !== shot.digest)
  return (
    <article className="desk-image">
      <button
        className="desk-picture"
        aria-label={'查看大图 · ' + image.name}
        onClick={() => preview({ primary: image.id })}
      >
        {failed !== image.id ? (
          <img
            key={image.id}
            alt={image.name}
            src={imageUrl(image.id, 'cover')}
            loading="lazy"
            decoding="async"
            onError={() => fail(image.id)}
          />
        ) : (
          <span>
            <ImageOff size={15} /> 暂时无法读取
          </span>
        )}
        <b>
          V{shot.version} · {date(shot.captured)}
        </b>
        <Maximize2 size={15} />
      </button>
      <div>
        <h3 title={image.name}>{image.name}</h3>
        {task && (
          <button className="desk-image-task" title={task.title} onClick={() => actions.open(task)}>
            <span>
              {shot.origin === 'watch' ? '关联任务' : '第 ' + task.number + ' 轮'} · {task.title}
            </span>
            <ArrowUpRight size={14} />
          </button>
        )}
        {shot.origin === 'baseline' && <small>首次归档时的现存图片</small>}
        {shot.origin === 'watch' && <small>目录监控按最近任务归类，图片可能来自其他操作。</small>}
        {versions.length > 1 && (
          <div className="desk-versions" role="group" aria-label="版本演进">
            {versions.map((p) => (
              <button
                key={p.id}
                aria-pressed={p.id === image.id}
                title={fullDate(p.snapshot.captured)}
                onClick={() => pick(p.id)}
              >
                <img alt="" src={imageUrl(p.id, 'tile')} loading="lazy" decoding="async" />V
                {p.snapshot.version}
              </button>
            ))}
          </div>
        )}
        <div className="desk-image-actions">
          <ReviewButton image={image} />
          {actions.inspect && (
            <button className="text-link" onClick={() => actions.inspect?.(image.id)}>
              版本详情 <ChevronRight size={14} />
            </button>
          )}
          {previous && (
            <button
              className="text-link desk-compare"
              onClick={() => preview({ primary: image.id, peer: previous.id })}
            >
              <SplitSquareHorizontal size={14} />
              {versions[versions.indexOf(image) + 1] === previous
                ? '对比上一版'
                : '与 V' + previous.snapshot.version + ' 对比'}
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export function ProjectGallery({
  tasks,
  actions,
  images,
  openArchive,
}: Props & {
  images: ArchiveItem[]
  openArchive: () => void
}) {
  const { imageUrl } = useFeed()
  const [limit, more] = useState(12)
  const [pair, setPair] = useState<Pair & { ids: string[] }>()
  const records = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const series = useMemo(() => {
    const grouped = new Map<string, ArchiveItem[]>()
    for (const p of images) {
      const key = p.snapshot.series
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key)!.push(p)
    }
    return [...grouped.values()]
  }, [images])
  const fallback = !series.length ? tasks.filter((t) => t.cover && t.cover.role !== 'input') : []
  const known = new Map(images.map((p) => [p.id, p]))
  const frames = pair?.ids.map((id) => known.get(id)).filter((p) => !!p)
  // Keep a stable order while the project receives new snapshots.
  const show = (versions: ArchiveItem[], selection: Pair) => {
    history.pushState({ orbitProjectPhoto: true }, '')
    setPair({ ...selection, ids: versions.map((p) => p.id).reverse() })
  }
  const close = () => (history.state?.orbitProjectPhoto ? history.back() : setPair(undefined))
  useEffect(() => {
    if (!pair) return
    const back = () => setPair(undefined)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [pair])
  const lost = pair && frames?.length !== pair.ids.length
  useEffect(() => {
    if (lost) close()
  }, [lost])
  return (
    <section className="desk-gallery">
      <div className="desk-section-head">
        <h2>{series.length ? '归档成果' : '任务图片'}</h2>
        {!!series.length && (
          <button className="text-link" onClick={openArchive}>
            进入画廊 <ArrowUpRight size={15} />
          </button>
        )}
      </div>
      {series.length ? (
        <div className="desk-gallery-grid">
          {series.slice(0, limit).map((versions) => (
            <VersionCard
              key={versions[0].snapshot.series}
              versions={versions}
              tasks={records}
              actions={actions}
              preview={(selection) => show(versions, selection)}
            />
          ))}
        </div>
      ) : fallback.length ? (
        <>
          <p>本项目暂时没有归档版本。以下图片来自当前工作区，可能随文件更新。</p>
          <div className="desk-gallery-grid">
            {fallback.slice(0, limit).map((t) => (
              <button className="desk-image" key={t.id} onClick={() => actions.open(t, 'result', true)}>
                <span className="desk-picture">
                  <img loading="lazy" src={imageUrl(t.cover!.id, 'cover')} alt={t.cover!.name} />
                </span>
                <strong>{t.title}</strong>
              </button>
            ))}
          </div>
        </>
      ) : (
        <Empty icon={Images} title="暂无项目成果" text="本项目有成果图或过程图后，会在这里显示。" />
      )}
      {limit < Math.max(series.length, fallback.length) && (
        <button className="load-more" onClick={() => more(limit + 12)}>
          加载更多图片
        </button>
      )}
      {pair && frames && !lost && (
        <Gallery
          historyMode
          images={frames}
          start={pair.ids.indexOf(pair.primary)}
          peer={pair.peer ? pair.ids.indexOf(pair.peer) : undefined}
          paired={!!pair.peer}
          close={close}
        />
      )}
    </section>
  )
}

type Entries = { task: string; changes: Change[] }[]
function summarize(entries: Entries, tasks: Task[]) {
  const known = new Map(tasks.map((t) => [t.id, t]))
  const files = new Map<
    string,
    {
      name: string
      folder: string
      add: number
      del: number
      edits: number
      latest: number
      history: { task: Task; change: Change }[]
    }
  >()
  for (const entry of entries) {
    const task = known.get(entry.task)
    if (!task) continue
    for (const change of entry.changes) {
      const name = change.name
      const row = files.get(name) || {
        name,
        folder: name.slice(0, name.lastIndexOf('/') + 1) || '根目录',
        add: 0,
        del: 0,
        edits: 0,
        latest: 0,
        history: [],
      }
      row.add += change.add
      row.del += change.del
      row.edits += change.edits
      row.latest = Math.max(row.latest, change.time)
      row.history.push({ task, change })
      files.set(name, row)
    }
  }
  for (const row of files.values()) row.history.sort((a, b) => b.change.time - a.change.time)
  return [...files.values()].sort((a, b) => b.latest - a.latest || b.edits - a.edits)
}

export function ProjectFiles({ project, tasks, actions }: Props & { project: Project }) {
  const { api } = useFeed()
  const [result, setResult] = useState<{ entries?: Entries }>({})
  const [attempt, retry] = useState(0)
  const [loading, load] = useState(true)
  const [folder, choose] = useState('')
  const [query, search] = useState('')
  const [limit, more] = useState(30)
  const revision = tasks
    .filter((t) => t.files)
    .map((t) => t.rev)
    .join(',')
  useEffect(() => {
    const controller = new AbortController()
    load(true)
    api<{ entries: Entries }>('project/' + project.id + '/files', undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({})
      })
      .finally(() => {
        if (!controller.signal.aborted) load(false)
      })
    return () => controller.abort()
  }, [project.id, revision, api, attempt])
  const all = useMemo(() => summarize(result.entries || [], tasks), [result.entries, tasks])
  if (!result.entries)
    return loading ? (
      <Spinner label="正在汇总文件改动" />
    ) : (
      <Empty title="暂时无法读取文件记录">
        <button className="secondary" onClick={() => retry(attempt + 1)}>
          重试
        </button>
      </Empty>
    )
  if (!all.length)
    return (
      <Empty
        title="暂无文件改动"
        icon={FileDiff}
        text="这里只统计成功的补丁记录。通过终端或其他软件改动的文件可能没有记录。"
      />
    )
  const folders = [...new Set(all.map((f) => f.folder))].sort()
  const active = folders.includes(folder) ? folder : ''
  const rows = all.filter(
    (f) => (!active || active === f.folder) && f.name.toLowerCase().includes(query.toLowerCase().trim()),
  )
  const sum = rows.reduce((r, f) => ({ add: r.add + f.add, del: r.del + f.del }), { add: 0, del: 0 })
  return (
    <section className="desk-files">
      <div className="desk-section-head">
        <h2>
          文件汇总 <span>{rows.length}</span>
        </h2>
        <span className="diff">
          <b>+{sum.add}</b>
          <em>−{sum.del}</em>
        </span>
      </div>
      <p>按文件路径汇总成功的补丁记录，增删行数按次累计。展开文件可查看关联任务。</p>
      <div className="desk-file-tools">
        <label className="project-search">
          <Search size={15} />
          <input
            aria-label="搜索文件"
            type="search"
            autoComplete="off"
            placeholder="搜索文件名或路径"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              more(30)
            }}
          />
        </label>
        <label className="select-input">
          <Folder size={15} />
          <span>{active || '全部目录'}</span>
          <ChevronDown size={14} />
          <select
            aria-label="选择目录"
            value={active}
            onChange={(e) => {
              choose(e.target.value)
              more(30)
            }}
          >
            <option value="">全部目录</option>
            {folders.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      {!rows.length && <Empty title="没有匹配的文件" />}
      {rows.slice(0, limit).map((row) => (
        <details key={row.name}>
          <summary>
            <ChevronRight size={15} />
            <code>{row.name}</code>
            <small>{row.edits} 次改动</small>
            <span className="diff">
              <b>+{row.add}</b>
              <em>−{row.del}</em>
            </span>
          </summary>
          {row.history.map(({ task, change }) => (
            <button key={task.id} onClick={() => actions.open(task, 'changes')}>
              <time title={fullDate(change.time)}>{date(change.time)}</time>
              <span>{task.title}</span>
              <ArrowUpRight size={14} />
            </button>
          ))}
        </details>
      ))}
      {rows.length > limit && (
        <button className="load-more" onClick={() => more(limit + 30)}>
          加载更多文件
        </button>
      )}
    </section>
  )
}
