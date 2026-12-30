import { useEffect, useRef, useState } from 'react'
import {
  Archive as Box,
  ArchiveRestore,
  Camera,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Download,
  FolderOpen,
  FolderPlus,
  HardDrive,
  History,
  ImagePlus,
  RefreshCw,
  SplitSquareHorizontal,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  type ArchiveItem,
  type ArchiveState,
  type Board,
  type Detail,
  fullDate,
  projectFor,
  roles,
  when,
} from './model'
import Gallery from './Gallery'
import { useFeed } from './feed'
import { projectTitle } from './ProjectTitle'
import { Close, Modal } from './ui'
import './storage.css'

export type ArchiveControl = {
  state: ArchiveState
  edit: boolean
  jump: (id: string) => void
  refresh: () => Promise<void>
}

function capacity(n: number) {
  if (n < 1024) return n + ' B'
  const step = n < 2 ** 20 ? 1 : n < 2 ** 30 ? 2 : 3
  return (n / 1024 ** step).toFixed(1) + ['', ' KB', ' MB', ' GB'][step]
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请重试。'
}

type WatchInfo = {
  available: string[]
  free: number | null
  last: number
  failed: number
  folders: {
    id: string
    project: string
    folder: string
    checked?: number
    error?: string
    files?: number
    failed?: number
    missing?: number
    pending?: number
  }[]
}

function WatchFolders({ board, refresh }: { board: Board; refresh: () => Promise<void> }) {
  const { api } = useFeed()
  const archive = board.archive!
  const [info, setInfo] = useState<WatchInfo>()
  const [editing, edit] = useState(false)
  const [busy, work] = useState(false)
  const [error, report] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [project, choose] = useState('')
  const [folder, change] = useState('')
  const [existing, include] = useState(false)
  useEffect(() => {
    if (busy) return
    const controller = new AbortController()
    const signal = controller.signal
    let waiting = false
    const check = async () => {
      if (waiting || document.hidden) return
      waiting = true
      try {
        const status = await api<WatchInfo>('archive/watch', { op: 'status' }, signal)
        if (!signal.aborted) {
          setInfo(status)
          setUnavailable(false)
        }
      } catch {
        if (!signal.aborted) setUnavailable(true)
      } finally {
        waiting = false
      }
    }
    check()
    const timer = window.setInterval(check, 6000)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [api, busy, archive.enabled, archive.items.length])
  async function update(op: 'add' | 'remove' | 'retry', id?: string) {
    work(true)
    report('')
    try {
      const data = op === 'add' ? { op, project, folder, includeExisting: existing } : { op, id }
      const status = await api<WatchInfo>('archive/watch', data)
      setInfo(status)
      setUnavailable(false)
      if (op === 'add') {
        edit(false)
        choose('')
        change('')
        include(false)
      }
      await refresh()
    } catch (err) {
      report(message(err))
    } finally {
      work(false)
    }
  }
  const folders = (info?.folders || []).filter((f) => board.projects.some((p) => p.id === f.project))
  const available = board.projects.filter((p) => info?.available.includes(p.id))
  const low = info?.free != null && info.free < 256 * 1024 ** 2
  const attention =
    unavailable ||
    !!archive.warning ||
    low ||
    !!info?.failed ||
    folders.some((f) => f.error || f.failed || f.missing)
  return (
    <section className="watch-panel" aria-label="归档健康与目录监控">
      <header>
        <strong className={attention ? 'watch-alert' : ''}>
          {attention ? <TriangleAlert size={15} /> : <CircleCheck size={15} />}
          {attention
            ? '归档需检查'
            : !info
              ? '正在检查归档'
              : !archive.enabled
                ? '自动采集已暂停'
                : '归档正常'}
        </strong>
        <button className="text-link" disabled={busy} onClick={() => update('retry')}>
          <RefreshCw size={13} className={busy ? 'spin' : ''} />
          重新检查
        </button>
      </header>
      {unavailable ? (
        <p className="watch-alert">暂时无法检查，稍后会自动重试。</p>
      ) : (
        info && (
          <div className="watch-facts">
            <span>
              归档磁盘可用 <b>{info.free == null ? '未知' : capacity(info.free)}</b>
            </span>
            <span>{info.last ? '最近保存于 ' + fullDate(info.last) : '还没有归档记录'}</span>
            {low && <span className="watch-alert">请释放磁盘空间。低于 256 MB 时暂停目录采集。</span>}
            {info.failed > 0 && (
              <span className="watch-alert">{info.failed} 项自动归档失败，请检查源文件。</span>
            )}
          </div>
        )
      )}
      <div className="watch-heading">
        <strong>
          <FolderOpen size={15} />
          目录监控{folders.length > 0 && ' · ' + folders.length}
        </strong>
        <button
          className="text-link"
          aria-expanded={editing}
          disabled={busy || !info}
          onClick={() => {
            edit(!editing)
            report('')
          }}
        >
          {editing ? <X size={14} /> : <FolderPlus size={14} />}
          {editing ? '收起' : '添加目录'}
        </button>
      </div>
      {!folders.length && !editing && <p>默认关闭。指定项目输出目录后，星轨会在后台保存新增或覆盖的图片。</p>}
      {folders.map((f) => (
        <article className="watch-rule" key={f.id}>
          <div>
            <strong>{projectTitle(projectFor(board.projects, f.project))}</strong>
            <code>{f.folder}</code>
          </div>
          <button
            className="text-link"
            disabled={busy}
            aria-description={projectTitle(projectFor(board.projects, f.project)) + ' · ' + f.folder}
            onClick={() => update('remove', f.id)}
          >
            停止监控
          </button>
          {!archive.enabled ? (
            <p>已暂停，开启自动保存后继续。</p>
          ) : f.error ? (
            <p className="watch-alert">{f.error}</p>
          ) : (
            <p title={f.checked ? fullDate(f.checked) : undefined}>
              {f.checked ? '最近检查 ' + when(f.checked, true) + ' · ' + f.files + ' 张图片' : '等待首次检查'}
              {!!f.pending &&
                f.pending > (f.failed || 0) &&
                ' · ' + (f.pending - (f.failed || 0)) + ' 项待处理'}
            </p>
          )}
          {!!f.failed && (
            <p className="watch-alert">{f.failed} 张图片未能保存，请检查是否正在写入、损坏或超过大小限制。</p>
          )}
          {!!f.missing && (
            <p className="watch-alert">{f.missing} 个源文件已移走或不可读。已保存的版本仍可查看。</p>
          )}
        </article>
      ))}
      {!!folders.length && <p>仅监控本层。停止监控会保留已归档版本。</p>}
      {editing && (
        <form
          className="watch-form"
          onSubmit={(e) => {
            e.preventDefault()
            update('add')
          }}
        >
          {!archive.enabled ? (
            <p>请先开启「自动保存成果图」。</p>
          ) : !available.length ? (
            <p>当前账号没有可用的单根目录项目。</p>
          ) : (
            <>
              <label>
                监控项目
                <span>
                  <select
                    required
                    aria-label="监控项目"
                    value={project}
                    onChange={(e) => {
                      choose(e.target.value)
                      change('')
                      include(false)
                    }}
                  >
                    <option value="" disabled>
                      请选择项目
                    </option>
                    {available.map((p) => (
                      <option key={p.id} value={p.id}>
                        {projectTitle(p)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={15} />
                </span>
              </label>
              <label>
                项目内相对目录
                <input
                  type="text"
                  required
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={220}
                  placeholder="例如 output/charts"
                  value={folder}
                  onChange={(e) => change(e.target.value)}
                />
              </label>
              <label className="watch-existing">
                <input type="checkbox" checked={existing} onChange={(e) => include(e.target.checked)} />
                同时保存已有图片
              </label>
              <p>请选择专用输出目录。只检查本层，最多 400 个条目。每个账号最多添加 6 个目录。</p>
              <p>
                目录内所有符合条件的图片均可被已授权手机查看。图片按项目最近更新的任务归类，实际来源可能与该轮无关。
              </p>
              <button className="primary" disabled={busy || !project || !folder.trim()}>
                开始监控
              </button>
            </>
          )}
        </form>
      )}
      {error && (
        <p role="alert" className="watch-alert">
          {error}
        </p>
      )}
    </section>
  )
}

export function StorageDialog({
  board,
  refresh,
  close,
}: {
  board: Board
  refresh: () => Promise<void>
  close: () => void
}) {
  const a = board.archive!
  const [busy, working] = useState(false)
  const [error, report] = useState('')
  const [manage, setManage] = useState(false)
  const [search, find] = useState('')
  const [pending, ask] = useState('')
  const [limit, more] = useState(12)
  const { api, url, view, imageUrl } = useFeed()
  const options = [
    ['enabled', '自动保存成果图', '星轨运行时在后台保存，关闭网页也能继续。'],
    ['review', '同时保存过程图', '包括公开进展中的图片。任务中的输入图需手动保存，监控目录按单独规则处理。'],
  ] as const
  const tasks = new Map(board.tasks.map((t) => [t.id, t]))
  const rows = a.items.filter((im) =>
    [im.name, projectFor(board.projects, im.project).name, tasks.get(im.task)?.title]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  async function update(data: { enabled: boolean; review: boolean } | { image: string }) {
    report('')
    working(true)
    try {
      await api('archive/' + ('image' in data ? 'remove' : 'settings'), data)
      await refresh()
      ask('')
    } catch (err) {
      report(message(err))
    } finally {
      working(false)
    }
  }
  return (
    <Modal className="popup vault-dialog" close={close} label="成果存储">
      <div className="popup-inside">
        <header>
          <h2>
            <HardDrive size={20} />
            成果存储
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body preferences">
          <div className="vault-stats">
            <span>
              <b>{capacity(a.bytes)}</b>已用空间
            </span>
            <span>
              <b>{a.items.length}</b>归档版本
            </span>
            <span>
              <b>{a.files}</b>独立图片
            </span>
          </div>
          {(a.warning || error || a.bytes >= 10 * 1024 ** 3) && (
            <p className="form-error" role="status">
              {error || a.warning || '已归档超过 10 GB，建议导出并整理。星轨不会自动删除快照。'}
            </p>
          )}
          {options.map(([key, label, explain]) => (
            <div className="preference" key={key}>
              <div>
                <strong>{label}</strong>
                <p>{explain}</p>
              </div>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-label={label}
                aria-checked={a[key]}
                disabled={busy || (key === 'review' && !a.enabled)}
                onClick={() => update({ enabled: a.enabled, review: a.review, [key]: !a[key] })}
              >
                <i />
              </button>
            </div>
          ))}
          <WatchFolders board={board} refresh={refresh} />
          <div className="vault-principles">
            <p>
              <Box size={16} />
              当前账号 · 仅存本机 · 相同内容去重
            </p>
            <p>快照按原尺寸保存为静态 PNG，长期保留。导出包包含当前可见的图片和版本索引，请妥善保管。</p>
            <p>关闭自动保存会停止新采集。重新开启时会补录仍可读取的现存成果。已授权手机可查看并下载快照。</p>
          </div>
          <div className="vault-operations">
            {a.items.length > 0 && (
              <a className="secondary" download href={url('archive/export') + '?view=' + view}>
                <Download size={15} />
                导出 ZIP
              </a>
            )}
            <button
              className="secondary"
              disabled={!a.items.length}
              aria-expanded={manage}
              onClick={() => {
                setManage(!manage)
                ask('')
              }}
            >
              <ArchiveRestore size={15} />
              {manage ? '收起管理' : '管理版本'}
            </button>
          </div>
          {manage && !!a.items.length && (
            <section className="vault-clean">
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  find(e.target.value)
                  more(12)
                  ask('')
                }}
                placeholder="搜索图片、项目或任务"
                aria-label="筛选待管理版本"
              />
              {!rows.length && <p className="caption">没有找到匹配的版本。</p>}
              {rows.slice(0, limit).map((im) => (
                <article key={im.id}>
                  <img src={imageUrl(im.id, 'tile')} alt="" loading="lazy" />
                  <div>
                    <strong>
                      {im.name} · V{im.snapshot.version}
                    </strong>
                    <span>
                      {projectTitle(projectFor(board.projects, im.project))} · 第 {tasks.get(im.task)?.number}{' '}
                      轮
                    </span>
                    <span>{fullDate(im.snapshot.captured)}</span>
                  </div>
                  <button
                    className="icon-btn"
                    disabled={busy}
                    aria-label={'移除快照 ' + im.name + ' V' + im.snapshot.version}
                    aria-description={projectTitle(projectFor(board.projects, im.project))}
                    onClick={() => ask(im.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                  {pending === im.id && (
                    <div className="vault-confirm">
                      <p>永久移除此快照？无法撤销。保留项目源文件及其他版本。</p>
                      <div className="button-row">
                        <button className="secondary" onClick={() => ask('')}>
                          取消
                        </button>
                        <button
                          className="primary danger"
                          disabled={busy}
                          onClick={() => update({ image: im.id })}
                        >
                          确认移除
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {rows.length > limit && (
                <button className="text-link" onClick={() => more(limit + 12)}>
                  加载更多版本
                </button>
              )}
            </section>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function TaskArchive({ control, detail }: { control: ArchiveControl; detail: Detail }) {
  const { edit, state, jump, refresh } = control
  const { api, url, view } = useFeed()
  const [file, assign] = useState<File>()
  const [busy, work] = useState('')
  const [notice, tell] = useState('')
  const [pair, choose] = useState<{ images: ArchiveItem[]; start: number; peer: number }>()
  const fileInput = useRef<HTMLInputElement>(null)
  const free = detail.images.filter((im) => !im.snapshot)
  const saved = detail.images.filter((im) => im.snapshot)
  useEffect(() => {
    if (!pair) return
    const back = () => choose(undefined)
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [pair])
  async function save(id?: string) {
    work(id || 'file')
    tell('')
    try {
      if (id) await api('archive/save', { image: id, task: detail.id })
      else if (file) {
        const result = await fetch(url('archive/import'), {
          method: 'POST',
          headers: {
            'X-Orbit': '1',
            'X-Orbit-View': view,
            'X-Orbit-Task': detail.id,
            'Content-Type': 'application/octet-stream',
            'X-Orbit-Name': encodeURIComponent(file.name),
          },
          body: file,
          signal: AbortSignal.timeout(45000),
        })
        if (!result.ok) throw new Error((await result.json()).error || '图片导入失败。')
        assign(undefined)
      }
      await refresh()
      tell('已保存到成果画廊。')
    } catch (error) {
      tell(message(error))
    } finally {
      work('')
    }
  }
  if (!edit && !detail.images.length) return null
  return (
    <section className={'task-archive' + (!detail.images.length ? ' compact' : '')} aria-label="本轮快照">
      <div className="task-archive-title">
        <span>
          <Box size={15} />
          {saved.length ? '已归档 ' + saved.length + ' 张' : '本轮快照'}
        </span>
        {edit && (
          <>
            <input
              type="file"
              hidden
              ref={fileInput}
              accept="image/png,image/webp,image/jpeg,image/bmp,image/gif,image/avif"
              aria-label="选择要补充的图片"
              onChange={(e) => {
                const choice = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (!choice) return
                if (choice.size > 30 * 1024 ** 2) {
                  assign(undefined)
                  tell('文件不能大于 30 MB。')
                } else {
                  assign(choice)
                  tell('')
                }
              }}
            />
            <button className="text-link" disabled={!!busy} onClick={() => fileInput.current?.click()}>
              <ImagePlus size={14} />
              补充图片
            </button>
          </>
        )}
      </div>
      {saved.map((im) => {
        const snap = im.snapshot!
        const images = state.items.filter((p) => p.snapshot.series === snap.series).reverse()
        const start = images.findIndex((p) => p.id === im.id)
        let prev = start - 1
        while (prev >= 0 && images[prev].snapshot.digest === snap.digest) prev--
        return (
          <div key={im.id} className="snap-entry">
            <div>
              <strong>{im.name}</strong>
              <small>
                {
                  { baseline: '初始快照', manual: '手动保存', auto: '自动保存', watch: '目录监控' }[
                    snap.origin
                  ]
                }{' '}
                · V{snap.version} · {snap.width} × {snap.height}
              </small>
            </div>
            <div className="snap-actions">
              {prev >= 0 && (
                <button
                  className="text-link"
                  onClick={() => {
                    history.pushState({ ...history.state, orbitQuickCompare: true }, '')
                    choose({ images, start, peer: prev })
                  }}
                >
                  <SplitSquareHorizontal size={14} />
                  与上一版对比
                </button>
              )}
              <button className="text-link" onClick={() => jump(im.id)}>
                <History size={14} />
                版本记录
                <ChevronRight size={12} />
              </button>
            </div>
          </div>
        )
      })}
      {free.map((im) => (
        <div key={im.id} className="snap-entry">
          <div>
            <strong>{im.name}</strong>
            <small>{roles[im.role]} · 当前文件，尚未归档</small>
          </div>
          {edit && (
            <button className="text-link store-one" disabled={!!busy} onClick={() => save(im.id)}>
              <Camera size={14} />
              {busy === im.id ? '保存中' : '保存快照'}
            </button>
          )}
        </div>
      ))}
      {saved.some((im) => im.snapshot?.origin === 'baseline') && (
        <p className="caption">初始快照记录首次采集时的文件，可能与任务完成时不同。</p>
      )}
      {saved.some((im) => im.snapshot?.origin === 'watch') && (
        <p className="caption">监控图片按项目最近更新的任务归类，实际来源可能与该轮无关。</p>
      )}
      {file && (
        <div className="snap-import">
          <strong>{file.name}</strong>
          <p>保存为本轮成果，已授权手机可查看。此对话内同名补充图归入同一版本组。</p>
          <div className="button-row">
            <button className="secondary" disabled={!!busy} onClick={() => assign(undefined)}>
              <X size={14} />
              取消
            </button>
            <button className="primary" disabled={!!busy} onClick={() => save()}>
              <FolderPlus size={14} />
              {busy ? '保存中' : '加入本轮'}
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="caption">
          {notice}
        </p>
      )}
      {pair && (
        <Gallery
          {...pair}
          paired
          historyMode
          close={() => (history.state?.orbitQuickCompare ? history.back() : choose(undefined))}
        />
      )}
    </section>
  )
}
