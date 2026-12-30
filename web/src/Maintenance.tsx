import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  CircleAlert,
  CircleCheck,
  DatabaseBackup,
  Download,
  FileArchive,
  HardDrive,
  History,
  LockKeyhole,
  PackageOpen,
  RefreshCw,
  RotateCw,
  ScanLine,
  Smartphone,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react'
import { useFeed } from './feed'
import { HttpError } from './model'
import { Modal, Close, Spinner } from './ui'
import { UpgradeReview, useUpgradeReview, type Upgrade } from './UpgradeReview'
import './maintenance.css'

type Status = {
  upgrade?: Upgrade
  version: string
  projects: number
  tasks: number
  versions: number
  photos: number
  bytes: number
  free: number
  devices: number
  online: boolean
  archiving: boolean
  warning: boolean
  limit: number
}
type Audit = { verified: number; missing: number; databases: number; healthy: boolean }
type Release = { version: string; newer: boolean }
const releases = 'https://github.com/houshonEr/codex-orbit/releases'
const labels = {
  versions: '快照版本',
  photos: '去重图片',
  profiles: '项目资料',
  milestones: '里程碑',
  issues: '问题记录',
  dialogues: '已结束对话',
  marks: '选版标记',
  notes: '协作待办',
}
const keys = Object.keys(labels) as (keyof typeof labels)[]
type Counts = Record<keyof typeof labels, number>
type Ticket = { ticket: string; until: number; counts: Counts }
type Backup = Ticket & { size: number }
type Result = { added: Counts; hidden: number }
type Preview = Ticket & Result
const tabs = [
  ['status', '状态与更新', Activity],
  ['backup', '私有备份', DatabaseBackup],
  ['restore', '合并恢复', History],
] as const

type Tab = (typeof tabs)[number][0]
type Action = 'info' | 'check' | 'update' | 'backup' | 'preview' | 'restore' | 'discard'
function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  const step = Math.min(4, Math.floor(Math.log2(bytes) / 10))
  return Number((bytes / 1024 ** step).toFixed(1)) + [' B', ' KB', ' MB', ' GB', ' TB'][step]
}

function Inventory({ info }: { info: Status }) {
  return (
    <section className="maint-plate" aria-label="当前账号概览">
      <svg aria-hidden="true" viewBox="-90 -90 180 180" fill="none" stroke="currentColor">
        <circle r="83" strokeDasharray="1 6.25" strokeWidth="6" />
        <circle r="68" opacity=".45" />
        <circle r="51" strokeDasharray="3 5" />
        <ellipse rx="83" ry="30" transform="rotate(-32)" />
        <ellipse rx="30" ry="83" transform="rotate(-32)" />
        <circle r="5" cx="44" cy="-51" fill="currentColor" />
        <path fill="currentColor" d="M0 -26 5 -5 23 0 5 5 0 26 -5 5 -23 0 -5 -5Z" />
      </svg>
      <small>ORBIT　/　LOCAL</small>
      <div>
        <strong>{size(info.bytes)}</strong>
        <span>本机数据</span>
      </div>
      <p>
        {info.projects} 个项目 · {info.tasks} 轮任务 · {info.versions} 版快照
      </p>
    </section>
  )
}

function Plan({ counts, result }: { counts?: Counts; result: Result }) {
  return (
    <div className="maint-plan">
      <table aria-label={counts ? '合并计划' : '恢复结果'}>
        <thead>
          <tr>
            <th scope="col">内容</th>
            {counts && <th scope="col">备份内</th>}
            <th scope="col">{counts ? '预计新增' : '已新增'}</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((key) => (
            <tr key={key}>
              <th scope="row">{labels[key]}</th>
              {counts && <td>{counts[key]}</td>}
              <td>{result.added[key] ? '+' + result.added[key] : '0'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.hidden > 0 && <p>{result.hidden} 版快照暂时隐藏，待这台电脑同步到对应任务后显示。</p>}
    </div>
  )
}

export default function Maintenance({
  close,
  refresh,
  version,
  unavailable,
}: {
  unavailable: boolean
  close: () => void
  refresh: () => Promise<void>
  version: string
}) {
  const feed = useFeed()
  const review = useUpgradeReview(unavailable)
  const [opened] = useState(version)
  const [replaced, markReplaced] = useState(false)
  const obsolete = replaced || version !== opened
  const [tab, select] = useState<Tab>('status')
  const [info, setInfo] = useState<Status>()
  const [audit, setAudit] = useState<Audit>()
  const [release, setRelease] = useState<Release>()
  const [backup, setBackup] = useState<Backup>()
  const [plan, setPlan] = useState<Preview>()
  const [result, setResult] = useState<Result>()
  const [confirmed, confirm] = useState(false)
  const [busy, setBusy] = useState<Action>()
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  // Never reuse a transfer ticket or an idle sample from a replaced process.
  useEffect(() => {
    if (!obsolete) return
    markReplaced(true)
    request.current?.abort()
  }, [obsolete])
  const pending = Boolean(busy)
  const newRecords = plan && keys.some((key) => plan.added[key] > 0)
  const entry = tab === 'backup' ? backup : tab === 'restore' ? plan : undefined

  async function run(action: Action, work: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(action)
    setError('')
    try {
      await work(AbortSignal.any([controller.signal, AbortSignal.timeout(600000)]))
    } catch (e) {
      if (!controller.signal.aborted) {
        if (action === 'info') {
          // A manual refresh shows the failure in the upgrade panel itself.
          if (!info) setError('无法读取本机状态，请先保留旧服务。检查连接后重试。')
          return
        }
        // A second tab can evict a transfer before the local expiry timer fires.
        if (e instanceof HttpError && e.status === 410 && entry) clear(entry)
        setError(
          e instanceof HttpError
            ? e.message
            : action === 'restore'
              ? '未收到恢复结果，请先刷新看板核对数据，再重新预检。'
              : '操作超时或连接中断，请检查本机服务并重试。',
        )
      }
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(undefined)
      }
    }
  }

  async function read(signal: AbortSignal) {
    const finish = review.start()
    const scope = AbortSignal.any([signal, AbortSignal.timeout(30000)])
    try {
      const next = await feed.api<Status>('maintenance/info', undefined, scope)
      scope.throwIfAborted()
      if (!next) throw new Error('无法读取维护状态')
      if (next.version !== opened) {
        markReplaced(true)
        return
      }
      finish(next)
      setInfo(next)
    } catch (error) {
      if (!signal.aborted) finish()
      throw error
    }
  }

  useEffect(() => {
    run('info', read)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [])

  function clear(entry: Ticket) {
    if (entry === backup) setBackup(undefined)
    if (entry === plan) {
      setPlan(undefined)
      confirm(false)
    }
  }

  function discard(entry: Ticket) {
    run('discard', async (signal) => {
      await feed.api('maintenance/discard', { ticket: entry.ticket }, signal)
      clear(entry)
    })
  }

  useEffect(() => {
    if (!entry || pending) return
    const expiry = window.setTimeout(
      () => {
        clear(entry)
        setError(entry === backup ? '下载链接已过期，请重新创建备份。' : '预检已过期，请重新选择备份。')
      },
      Math.max(0, entry.until - Date.now()),
    )
    return () => window.clearTimeout(expiry)
  }, [entry, pending])

  function check() {
    setAudit(undefined)
    run('check', async (signal) => {
      setAudit(await feed.api<Audit>('maintenance/check', {}, signal))
      await read(signal)
    })
  }

  function update() {
    setRelease(undefined)
    run('update', async (signal) => {
      const latest = await feed.api<Release>('maintenance/update', {}, signal)
      if (!/^\d+\.\d+\.\d+$/.test(latest.version)) throw new HttpError('无法识别版本，请在发布页核对。', 502)
      setRelease(latest)
    })
  }

  function create() {
    run('backup', async (signal) => {
      setBackup(await feed.api<Backup>('maintenance/backup', {}, signal))
    })
  }

  function preview(zip: File) {
    if (!info) return
    setResult(undefined)
    confirm(false)
    if (!zip.size || zip.size > info.limit) {
      setError('请选择非空的 ZIP 备份，大小不超过 ' + size(info.limit) + '。')
      return
    }
    run('preview', async (signal) => {
      const response = await fetch(feed.url('maintenance/preview'), {
        method: 'POST',
        body: zip,
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Orbit': '1',
          'X-Orbit-View': feed.view,
        },
        cache: 'no-store',
        signal,
      })
      const json = await response.json()
      if (!response.ok) throw new HttpError(json.error || '无法读取备份，请重新选择。', response.status)
      setPlan(json)
    })
  }

  function restore() {
    if (!confirmed || !plan || !newRecords) return
    confirm(false)
    run('restore', async (signal) => {
      const merged = await feed.api<Result>(
        'maintenance/restore',
        { ticket: plan.ticket, confirm: true },
        signal,
      )
      setResult(merged)
      setPlan(undefined)
      setAudit(undefined)
      await Promise.all([read(signal), refresh()]).catch(() =>
        setError('恢复已完成，请刷新网页查看最新数据。'),
      )
    })
  }
  if (obsolete)
    return (
      <Modal className="popup maintenance-popup" label="维护中心" close={close}>
        <div className="popup-inside">
          <header>
            <h2>
              <Wrench size={20} />
              维护中心
            </h2>
            <Close action={close} />
          </header>
          <div className="popup-body">
            <p role="alert" className="maint-alert">
              <CircleAlert size={16} />
              电脑上的星轨版本已变化，原检查结果、下载链接和恢复预检已失效。
            </p>
            <p>请关闭后重新打开维护中心。如果刚才正在恢复，请先核对看板数据，避免重复操作。</p>
            <button className="secondary" onClick={close}>
              关闭并返回看板
            </button>
          </div>
        </div>
      </Modal>
    )
  const installed = info?.version || version
  const leave = () => {
    if (busy === 'restore') return
    if (!busy) {
      // Only the current dialog can reuse these tickets. The service also expires them after 15 minutes.
      void (async () => {
        for (const item of [plan, backup]) {
          if (item) await feed.api('maintenance/discard', { ticket: item.ticket }).catch(() => {})
        }
      })()
    }
    close()
  }

  return (
    <Modal className="popup maintenance-popup" label="维护中心" close={leave}>
      <div className="popup-inside">
        <header>
          <h2>
            <Wrench size={20} />
            维护中心<small>v{installed}</small>
          </h2>
          {busy === 'restore' ? <RotateCw className="spin" size={17} /> : <Close action={leave} />}
        </header>
        <div className="popup-body">
          {!info &&
            (busy ? (
              <Spinner label="正在读取本机状态" />
            ) : (
              <button className="secondary" onClick={() => run('info', read)}>
                重试
              </button>
            ))}
          {info && (
            <>
              <nav aria-label="维护项目">
                {tabs.map(([key, title, Icon]) => (
                  <button
                    key={key}
                    aria-pressed={tab === key}
                    disabled={pending}
                    onClick={() => {
                      if (tab !== key) {
                        select(key)
                        setError('')
                        confirm(false)
                      }
                    }}
                  >
                    <Icon size={16} />
                    {title}
                  </button>
                ))}
              </nav>
              {tab === 'status' && (
                <>
                  <Inventory info={info} />
                  <div className="maint-summary">
                    <p>
                      <HardDrive size={16} />
                      可用 {size(info.free)}
                      <span>
                        {info.photos} 张去重图片 · 自动归档{info.archiving ? '已开启' : '已关闭'}
                      </span>
                    </p>
                    <p>
                      <Smartphone size={16} />
                      {info.devices} 台已授权<span>外出访问{info.online ? '已开启' : '未开启'}</span>
                    </p>
                  </div>
                  {info.warning && (
                    <p className="maint-alert">
                      <CircleAlert size={16} />
                      部分数据读取异常，请重新同步并检查「成果存储」。
                    </p>
                  )}
                  <UpgradeReview sample={review.sample} busy={pending} refresh={() => run('info', read)} />
                  <section className="maint-row">
                    <div>
                      <h3>
                        <ScanLine size={18} />
                        数据完整性
                      </h3>
                      <p>核对本机数据库和快照文件。</p>
                    </div>
                    <button className="secondary" disabled={pending} onClick={check}>
                      {busy === 'check' ? (
                        <>
                          <RotateCw className="spin" size={15} />
                          检查中
                        </>
                      ) : audit ? (
                        '重新检查'
                      ) : (
                        '开始自检'
                      )}
                    </button>
                    {audit && (
                      <div role="status" className={audit.healthy ? 'maint-success' : 'maint-alert'}>
                        {audit.healthy ? <CircleCheck size={17} /> : <CircleAlert size={17} />}
                        <p>
                          {audit.healthy ? '自检通过' : '需要处理'} · {audit.databases} 个数据库 · 已验证{' '}
                          {audit.verified} 张图片{audit.missing > 0 ? ' · 异常 ' + audit.missing + ' 张' : ''}
                          {!audit.healthy && (
                            <>
                              <br />
                              请保留现有文件，先核对磁盘与备份。
                            </>
                          )}
                        </p>
                      </div>
                    )}
                  </section>
                  <section className="maint-row">
                    <div>
                      <h3>
                        <PackageOpen size={18} />
                        星轨更新
                      </h3>
                      <p>点击检查时才会连接 GitHub。</p>
                    </div>
                    <button className="secondary" disabled={pending} onClick={update}>
                      {busy === 'update' ? (
                        <>
                          <RefreshCw className="spin" size={15} />
                          检查中
                        </>
                      ) : (
                        '检查更新'
                      )}
                    </button>
                    {release && (
                      <div className="maint-success" role="status">
                        <BadgeCheck size={17} />
                        {release.newer ? (
                          <>
                            发现新版 v{release.version}
                            <a
                              href={
                                releases +
                                '/download/v' +
                                release.version +
                                '/Codex-Orbit-' +
                                release.version +
                                '-windows-x64.zip'
                              }
                              target="_blank"
                              rel="noreferrer"
                            >
                              下载 Windows x64 完整版
                              <Download size={14} />
                            </a>
                          </>
                        ) : (
                          '无需更新 · 最新正式版 v' + release.version
                        )}
                      </div>
                    )}
                    <div className="maint-guide">
                      <details>
                        <summary>如何安装更新</summary>
                        <ol>
                          <li>先创建私有备份并下载到安全位置。</li>
                          <li>在发布页下载 Windows x64 完整版，完整解压到新文件夹。</li>
                          <li>回到「升级前检查」重新核对。若仍有活动或无法确认，请先保留旧服务。</li>
                          <li>
                            从托盘退出旧版，运行新包里的 OrbitSetup.exe，选择旧 Orbit.exe
                            所在目录，确认升级。保留新包以便回滚。
                          </li>
                        </ol>
                      </details>
                      <a href={releases + '/latest'} target="_blank" rel="noreferrer">
                        GitHub 发布页
                        <ArrowUpRight size={14} />
                      </a>
                    </div>
                  </section>
                </>
              )}
              {tab === 'backup' && (
                <>
                  {!backup ? (
                    <>
                      <Inventory info={info} />
                      <div className="maint-copy">
                        <h3>
                          <FileArchive size={18} />
                          备份当前账号与工作区
                        </h3>
                        <p>
                          保存本机可见的快照、项目资料、里程碑、问题记录、已结束的星轨对话、选版标记和协作待办。
                        </p>
                        <p>不含登录凭据、设备授权、监控路径或 Codex 原始对话。</p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="maint-ready" role="status">
                        <FileArchive size={32} />
                        <div>
                          <h3>私有备份已生成</h3>
                          <p>ZIP · {size(backup.size)} · 下载链接 15 分钟内有效</p>
                        </div>
                      </div>
                      <dl className="maint-totals">
                        {keys.map((key) => (
                          <div key={key}>
                            <dt>{labels[key]}</dt>
                            <dd>{backup.counts[key]}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  )}
                  <p className="maint-alert">
                    <LockKeyhole size={16} />
                    ZIP 未加密，内含私人图片与文字。请妥善保管，勿分享或上传到公共仓库。
                  </p>
                  {backup ? (
                    <>
                      <a
                        className="primary"
                        href={feed.url(
                          'maintenance/file/' +
                            encodeURIComponent(backup.ticket) +
                            '?view=' +
                            encodeURIComponent(feed.view),
                        )}
                        download
                      >
                        <Download size={16} />
                        下载私有备份
                      </a>
                      <button className="text-link" disabled={pending} onClick={() => discard(backup)}>
                        <Trash2 size={14} />
                        清除临时文件
                      </button>
                    </>
                  ) : (
                    <button className="primary" disabled={pending} onClick={create}>
                      {busy === 'backup' ? (
                        <>
                          <RotateCw className="spin" size={16} />
                          正在打包，请稍候
                        </>
                      ) : (
                        <>
                          <DatabaseBackup size={16} />
                          创建私有备份
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
              {tab === 'restore' && (
                <>
                  {!plan && !result && (
                    <>
                      <div className="maint-copy">
                        <h3>从备份恢复</h3>
                        <p>仅选择同一账号与工作区的可信 ZIP。星轨会先在本机校验文件，确认后再合并。</p>
                      </div>
                      <button
                        className="maint-picker"
                        disabled={pending}
                        onClick={() => file.current?.click()}
                      >
                        {busy === 'preview' ? (
                          <>
                            <RotateCw className="spin" size={26} />
                            正在预检，请稍候
                          </>
                        ) : (
                          <>
                            <Upload size={26} />
                            选择备份并预检<small>ZIP · 最大 {size(info.limit)}</small>
                          </>
                        )}
                      </button>
                      <input
                        type="file"
                        accept=".zip,application/zip"
                        aria-label="选择私有备份"
                        ref={file}
                        hidden
                        onChange={(e) => {
                          const selection = e.currentTarget.files?.[0]
                          e.currentTarget.value = ''
                          if (selection) preview(selection)
                        }}
                      />
                      <p className="maint-note">
                        <LockKeyhole size={16} />
                        保留本机已有记录和手机授权。恢复的星轨对话仅在电脑上显示。
                      </p>
                    </>
                  )}
                  {plan && (
                    <>
                      <div className="maint-copy">
                        <h3>
                          <BadgeCheck size={18} />
                          预检通过 · 合并计划
                        </h3>
                        <p>
                          {newRecords
                            ? '保留本机已有记录，只补充缺失内容。恢复的星轨对话仅在电脑上显示。'
                            : '所有记录已在本机，无需合并。'}
                        </p>
                      </div>
                      <Plan counts={plan.counts} result={plan} />
                      {newRecords && (
                        <label className="maint-consent">
                          <input
                            type="checkbox"
                            checked={confirmed}
                            disabled={pending}
                            onChange={(e) => confirm(e.target.checked)}
                          />
                          我信任此备份，确认将以上内容合并到当前账号。
                        </label>
                      )}
                      <div className="button-row">
                        <button className="secondary" disabled={pending} onClick={() => discard(plan)}>
                          {newRecords ? '取消预检' : '返回'}
                        </button>
                        {newRecords && (
                          <button className="primary" disabled={pending || !confirmed} onClick={restore}>
                            {busy === 'restore' ? (
                              <>
                                <RotateCw className="spin" size={15} />
                                正在合并
                              </>
                            ) : (
                              '确认恢复'
                            )}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {result && (
                    <>
                      <div className="maint-success" role="status">
                        <CircleCheck size={17} />
                        恢复完成，已保留本机已有记录。
                      </div>
                      <Plan result={result} />
                      <div className="button-row">
                        <button
                          className="secondary"
                          disabled={pending}
                          onClick={() => {
                            setResult(undefined)
                            setError('')
                          }}
                        >
                          继续恢复
                        </button>
                        <button className="primary" onClick={leave} disabled={pending}>
                          返回看板
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {error && (
            <p className="maint-alert" role="alert">
              <CircleAlert size={16} />
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
