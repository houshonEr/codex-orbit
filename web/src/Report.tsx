import { useEffect, useState } from 'react'
import {
  Archive,
  Check,
  ChevronDown,
  Download,
  FileCode2,
  FileText,
  NotebookText,
  RotateCw,
  ShieldCheck,
} from 'lucide-react'
import type { Board, Project } from './model'
import { useFeed } from './feed'
import { Modal, Close } from './ui'
import './report.css'

const formats = [
  ['html', 'HTML', '离线图文', FileCode2],
  ['pdf', 'PDF', 'A4 分页', FileText],
  ['md', 'Markdown', '文字日志', NotebookText],
  ['zip', 'ZIP', '报告与原图', Archive],
] as const
type Format = (typeof formats)[number][0]

export function ReportDialog({
  board,
  project,
  local,
  close,
}: {
  board: Board
  project: Project
  local: boolean
  close: () => void
}) {
  const feed = useFeed()
  const [range, setRange] = useState('all')
  const [files, setFiles] = useState(false)
  const [images, setImages] = useState(true)
  const [format, select] = useState<Format>('html')
  const [busy, setBusy] = useState(false)
  const [error, show] = useState('')
  const [controller] = useState(() => new AbortController())
  useEffect(() => () => controller.abort(), [controller])
  const marks = new Set(project.profile?.milestones.map((m) => m.task))
  const since = range === '7' || range === '30' ? Date.now() - Number(range) * 86400000 : 0
  const selected = board.tasks.filter(
    (t) => t.project === project.id && t.updated >= since && (range !== 'milestones' || marks.has(t.id)),
  )
  const ids = new Set(selected.map((t) => t.id))
  const snaps = (board.archive?.items || []).filter(
    (i) => i.project === project.id && ids.has(i.task) && i.role === 'result',
  )
  const hero = snaps.find((i) => i.id === project.profile?.cover) ?? snaps[0]
  const params = new URLSearchParams({
    view: feed.view,
    format,
    range,
    images: images ? '1' : '0',
    files: files ? '1' : '0',
  })
  const link = feed.url('project/' + project.id + '/report?' + params)
  const save = async () => {
    if (busy || !selected.length) return
    show('')
    setBusy(true)
    try {
      const anchor = document.createElement('a')
      anchor.download = 'Orbit-report-' + new Date().toISOString().slice(0, 10) + '.' + format
      if (format === 'zip') anchor.href = link
      else {
        const r = await fetch(link, {
          headers: { 'X-Orbit-View': feed.view },
          signal: controller.signal,
          cache: 'no-store',
        })
        if (!r.ok) throw new Error((await r.json()).error || '生成失败，请重新同步。')
        const data = await r.blob()
        if (controller.signal.aborted) return
        const uri = URL.createObjectURL(data)
        anchor.href = uri
        window.setTimeout(() => URL.revokeObjectURL(uri), 60000)
      }
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } catch (e) {
      if (!controller.signal.aborted) show(e instanceof Error ? e.message : '报告下载失败，请再试一次。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal className="popup report-popup" label="项目报告" close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <NotebookText size={20} />
            项目报告
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body">
          <section className="report-plate">
            <div>
              <small>ORBIT　/　PROJECT REPORT</small>
              <h3>{project.name}</h3>
              <p>
                {ids.size} 轮任务　·　{selected.filter((t) => marks.has(t.id)).length} 个里程碑
                {images && !!snaps.length ? '　·　' + snaps.length + ' 版成果' : ''}
              </p>
            </div>
            {hero && images && <img src={feed.imageUrl(hero.id, 'tile')} alt="" />}
          </section>
          <fieldset disabled={busy}>
            <label className="report-range">
              报告范围
              <span>
                <select
                  aria-label="报告范围"
                  value={range}
                  onChange={(e) => {
                    setRange(e.target.value)
                    show('')
                  }}
                >
                  <option value="all">全部记录</option>
                  <option value="7">最近 7 天</option>
                  <option value="30">最近 30 天</option>
                  <option value="milestones">仅里程碑</option>
                </select>
                <ChevronDown size={15} />
              </span>
            </label>
            <div role="group" aria-label="报告格式" className="report-formats">
              {formats
                .filter(([key]) => local || key !== 'zip')
                .map(([key, label, hint, Icon]) => (
                  <button
                    key={key}
                    data-format={key}
                    aria-pressed={key === format}
                    onClick={() => {
                      select(key)
                      show('')
                    }}
                  >
                    <Icon size={20} />
                    <b>{label}</b>
                    <small>{hint}</small>
                    {key === format && <Check size={14} />}
                  </button>
                ))}
            </div>
            {!!board.archive && (
              <label className="report-check">
                <input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />
                <span>
                  附上已归档成果{images && !!snaps.length && '（' + snaps.length + ' 版）'}
                  <small>
                    {!snaps.length
                      ? '当前范围没有成果快照。'
                      : format === 'zip'
                        ? '含范围内的全部成果 PNG、索引及图文报告。'
                        : format === 'md'
                          ? '列出成果版本与保存时间，不嵌入图片。'
                          : '展示最近六组成果在所选范围内的首版和末版。'}
                  </small>
                </span>
              </label>
            )}
            <label className="report-check">
              <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
              <span>列出补丁改动文件及增删统计</span>
            </label>
          </fieldset>
          <p className="report-note">
            <ShieldCheck size={16} />
            报告按任务更新时间筛选，含项目介绍、里程碑备注、改动摘要和待办。文件可能包含私人信息，分享前请核对。
          </p>
          {(error || !ids.size) && (
            <p className="form-error" role="alert">
              {error || '这个范围没有任务，请选择其他范围。'}
            </p>
          )}
          <button className="primary report-download" disabled={!ids.size || busy} onClick={save}>
            {busy ? <RotateCw className="spin" size={16} /> : <Download size={16} />}
            {busy ? '正在生成报告…' : '导出 ' + formats.find((x) => x[0] === format)?.[1]}
          </button>
        </div>
      </div>
    </Modal>
  )
}
