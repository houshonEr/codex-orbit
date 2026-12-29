import { useEffect, useRef, useState } from 'react'
import {
  Archive as Box,
  ArchiveRestore,
  Camera,
  ChevronRight,
  Download,
  FolderPlus,
  HardDrive,
  History,
  ImagePlus,
  SplitSquareHorizontal,
  Trash2,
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
} from './model'
import Gallery from './Gallery'
import { useFeed } from './feed'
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
    ['review', '同时保存过程图', '包括公开进展中的图片。输入图只可手动保存。'],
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
                      {projectFor(board.projects, im.project).name} · 第 {tasks.get(im.task)?.number} 轮
                    </span>
                    <span>{fullDate(im.snapshot.captured)}</span>
                  </div>
                  <button
                    className="icon-btn"
                    disabled={busy}
                    aria-label={'移除快照 ' + im.name + ' V' + im.snapshot.version}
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
                {snap.origin === 'baseline' ? '初始快照' : snap.origin === 'manual' ? '手动保存' : '自动保存'}{' '}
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
