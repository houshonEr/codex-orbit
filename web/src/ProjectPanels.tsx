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
import { date, type ArchiveItem, type Change, type Project, type Task, type TaskActions } from './model'
import { Empty, Spinner } from './ui'
import { useVersions, VersionBar, VersionEmpty, VersionPicker, type VersionGroup } from './VersionFinder'
import { FileHistory, FilePicker, type FileItem } from './ProjectFileTurns'

type Props = { tasks: Task[]; actions: TaskActions }
type Pair = { primary: string; peer?: string }

function VersionCard({
  group,
  select,
  filtered,
  tasks,
  actions,
  preview,
}: {
  group: VersionGroup
  select: (image: ArchiveItem) => void
  filtered: boolean
  tasks: Map<string, Task>
  actions: TaskActions
  preview: (pair: Pair) => void
}) {
  const { imageUrl } = useFeed()
  const [failed, fail] = useState('')
  const { versions, current: image } = group
  if (!image)
    return (
      <article className="desk-image vf-recover" role="status">
        <ImageOff size={24} />
        <strong>已选版本已变化或不可见</strong>
        <span>请重新选择本组可用的版本。</span>
        <button className="secondary" onClick={() => select(group.matches[0])}>
          查看 V{group.matches[0].snapshot.version}
        </button>
      </article>
    )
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
        <VersionPicker group={group} records={tasks} select={select} filtered={filtered} />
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
  const finder = useVersions(tasks, images)
  const { limit, more, records, groups, grouped, known, proof, select, term } = finder
  const [pair, setPair] = useState<Pair & { ids: string[] }>()
  const fallback =
    !grouped.size && !finder.board?.warning
      ? tasks.filter((t) => t.cover && !t.cover.snapshot && t.cover.role !== 'input')
      : []
  const frames = pair?.ids.map((id) => known.get(id)).filter((p) => !!p)
  // Keep a stable order while the project receives new snapshots.
  const show = (versions: ArchiveItem[], selection: Pair) => {
    const current = versions.find((p) => p.id === selection.primary)
    if (!current) return
    select(current)
    history.pushState({ orbitProjectPhoto: true }, '')
    setPair({ ...selection, ids: versions.map((p) => proof.get(p)!).reverse() })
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
        <h2>{grouped.size ? '归档成果' : '任务图片'}</h2>
        {!!grouped.size && (
          <button className="text-link" onClick={openArchive}>
            进入画廊 <ArrowUpRight size={15} />
          </button>
        )}
      </div>
      <VersionBar finder={finder} />
      {groups.length ? (
        <div className="desk-gallery-grid">
          {groups.slice(0, limit).map((group) => (
            <VersionCard
              key={group.key}
              group={group}
              filtered={!!term}
              select={select}
              tasks={records}
              actions={actions}
              preview={(selection) => show(group.versions, selection)}
            />
          ))}
        </div>
      ) : term ? (
        <VersionEmpty reset={() => finder.change('')} />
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
      {limit < Math.max(groups.length, term ? 0 : fallback.length) && (
        <button className="load-more" onClick={() => more(limit + 12)}>
          加载更多图片
        </button>
      )}
      {pair && frames && !lost && (
        <Gallery
          board={finder.board}
          historyMode
          images={frames}
          start={frames.findIndex((p) => p.id === pair.primary)}
          peer={pair.peer ? frames.findIndex((p) => p.id === pair.peer) : undefined}
          paired={!!pair.peer}
          close={close}
        />
      )}
    </section>
  )
}

type Entries = { task: string; changes: Change[] }[]

// The project endpoint returns one cumulative patch record per path per turn.
// Match the visible board before using any totals. The files response can arrive
// from a different refresh even if the project itself has not changed.
function summarize(entries: Entries, tasks: Task[]) {
  const known = new Map(tasks.map((t) => [t.id, t]))
  const files = new Map<string, FileItem>()
  const turns = []
  for (const entry of entries) {
    const task = known.get(entry.task)
    if (!task) continue
    if (!Array.isArray(entry.changes) || entry.changes.length !== task.files) return
    const paths = new Set<string>()
    let latest = 0,
      added = 0,
      removed = 0
    for (const change of entry.changes) {
      const name = change.name
      if (
        !name ||
        paths.has(name) ||
        ![change.add, change.del, change.time, change.edits].every((n) => Number.isSafeInteger(n) && n >= 0)
      )
        return
      paths.add(name)
      const row: FileItem = files.get(name) || {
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
      latest = Math.max(latest, change.time)
      added += change.add
      removed += change.del
    }
    if (added !== task.added || removed !== task.removed) return
    turns.push({ task, latest })
    known.delete(entry.task)
  }
  if (known.size) return
  for (const row of files.values())
    row.history.sort((a, b) => b.change.time - a.change.time || b.task.updated - a.task.updated)
  turns.sort(
    (a, b) => b.latest - a.latest || b.task.updated - a.task.updated || a.task.id.localeCompare(b.task.id),
  )
  return {
    files: [...files.values()],
    turns,
    folders: [...new Set([...files.values()].map((f) => f.folder))].sort(),
  }
}

export function ProjectFiles(props: Props & { project: Project }) {
  const { view, computer } = useFeed()
  return <FilePanel key={JSON.stringify([view, computer, props.project.id])} {...props} />
}

function FilePanel({ project, tasks, actions }: Props & { project: Project }) {
  const { api } = useFeed()
  const [attempt, retry] = useState(0)
  const [folder, choose] = useState('')
  const [query, search] = useState('')
  const [turn, select] = useState('')
  const [bySize, sort] = useState(false)
  const [repeated, multi] = useState(false)
  const [notice, notify] = useState('')
  const [limit, more] = useState(30)
  const known = useMemo(
    () => tasks.filter((t) => t.project === project.id && t.files > 0),
    [tasks, project.id],
  )
  const revision = JSON.stringify(known.map((t) => [t.id, t.rev, t.files, t.added, t.removed]))
  const request = useMemo(
    () => ({ api, id: project.id, revision, attempt }),
    [api, project.id, revision, attempt],
  )
  const [result, setResult] = useState<{ request: typeof request; entries?: Entries }>()
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(() => {
      active = false
      controller.abort()
      setResult({ request })
    }, 15000)
    request
      .api<{ entries: Entries }>('project/' + request.id + '/files', undefined, controller.signal)
      .then((data) => {
        if (active) setResult({ request, entries: data.entries })
      })
      .catch(() => {
        if (active) setResult({ request })
      })
      .finally(() => clearTimeout(timer))
    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [request])
  const data = useMemo(
    () =>
      result?.request === request && Array.isArray(result.entries)
        ? summarize(result.entries, known)
        : undefined,
    [request, result, known],
  )
  const missingTurn = !!(data && turn && !data.turns.some((t) => t.task.id === turn))
  const missingFolder = !!(data && folder && !data.folders.includes(folder))
  useEffect(() => {
    if (!missingTurn && !missingFolder) return
    if (missingTurn) select('')
    if (missingFolder) choose('')
    notify(
      '所选' +
        (missingTurn && missingFolder ? '轮次和目录' : missingTurn ? '轮次' : '目录') +
        '已无补丁记录，已清除对应筛选。',
    )
    more(30)
  }, [missingTurn, missingFolder])
  if (result?.request !== request || missingTurn || missingFolder) return <Spinner label="正在汇总文件改动" />
  if (!data)
    return (
      <Empty title={result.entries ? '文件记录与任务列表暂不同步' : '暂时无法读取文件记录'}>
        <button className="secondary" onClick={() => retry(attempt + 1)}>
          重试
        </button>
      </Empty>
    )
  if (!data.files.length)
    return (
      <Empty
        title="暂无文件改动"
        icon={FileDiff}
        text="这里只统计成功的补丁记录。通过终端或其他软件改动的文件可能没有记录。"
      />
    )
  const keyword = query.toLowerCase().trim()
  const matched = data.files.filter(
    (f) => (!folder || folder === f.folder) && f.name.toLowerCase().includes(keyword),
  )
  const frequent = matched.filter((f) => f.history.length > 1)
  const rows = turn
    ? matched.flatMap((f) => {
        const hit = f.history.find((h) => h.task.id === turn)
        return hit
          ? [
              {
                ...f,
                add: hit.change.add,
                del: hit.change.del,
                latest: hit.change.time,
                edits: hit.change.edits,
                history: [hit],
              },
            ]
          : []
      })
    : repeated
      ? frequent
      : matched
  rows.sort(
    (a, b) =>
      (bySize ? b.add + b.del - a.add - a.del : 0) ||
      b.latest - a.latest ||
      b.edits - a.edits ||
      a.name.localeCompare(b.name),
  )
  const sum = rows.reduce((r, f) => ({ add: r.add + f.add, del: r.del + f.del }), { add: 0, del: 0 })
  function resetPage() {
    more(30)
    notify('')
  }
  function clear() {
    resetPage()
    choose('')
    search('')
    select('')
    multi(false)
  }
  return (
    <section className="desk-files ft-panel" aria-label="文件汇总">
      <div className="desk-section-head">
        <h2>
          文件汇总 <span>{rows.length}</span>
        </h2>
        <span className="diff">
          <b>+{sum.add}</b>
          <em>−{sum.del}</em>
        </span>
      </div>
      <p>仅汇总成功补丁中的文件路径，增删行数按次累计，不代表净变化。终端或其他软件的改动可能未计入。</p>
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
              resetPage()
            }}
          />
        </label>
        <label className="select-input">
          <Folder size={15} />
          <span>{folder || '全部目录'}</span>
          <ChevronDown size={14} />
          <select
            aria-label="选择目录"
            value={folder}
            onChange={(e) => {
              choose(e.target.value)
              resetPage()
            }}
          >
            <option value="">全部目录</option>
            {data.folders.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <FilePicker
          turns={data.turns}
          value={turn}
          change={(id) => {
            select(id)
            multi(false)
            resetPage()
          }}
        />
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="ft-options">
        {turn ? (
          <button
            className="ft-reset"
            onClick={() => {
              select('')
              resetPage()
            }}
          >
            全部轮次
          </button>
        ) : (
          <button
            className="ft-many"
            aria-pressed={repeated}
            onClick={() => {
              multi(!repeated)
              resetPage()
            }}
          >
            仅看多轮 <b>{frequent.length}</b>
          </button>
        )}
        <div className="toggle" role="group" aria-label="文件排序">
          <button
            aria-pressed={!bySize}
            onClick={() => {
              sort(false)
              resetPage()
            }}
          >
            最近改动
          </button>
          <button
            aria-pressed={bySize}
            title="按新增与删除行数之和排序"
            onClick={() => {
              sort(true)
              resetPage()
            }}
          >
            改动量
          </button>
        </div>
      </div>
      {!rows.length && (
        <Empty title="没有匹配的文件">
          <button className="secondary" onClick={clear}>
            清除筛选
          </button>
        </Empty>
      )}
      {rows.slice(0, limit).map((row) => (
        <FileHistory key={JSON.stringify([turn, row.name])} row={row} actions={actions} />
      ))}
      {rows.length > limit && (
        <button className="load-more" onClick={() => more(limit + 30)}>
          加载更多文件
        </button>
      )}
    </section>
  )
}
