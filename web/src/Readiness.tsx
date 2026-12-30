import { projectTitle } from './ProjectTitle'
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  CircleAlert,
  Monitor,
  ShieldCheck,
  Layers3,
  Wifi,
  WifiOff,
  RotateCw,
  ScanLine,
  Hourglass,
  LockKeyhole,
} from 'lucide-react'
import type { Hub } from './ControlHub'
import { desktopRights, rights } from './controlState'
import { temporaryMember } from './TemporaryControl'
import { fullDate, when, type Project, type Task } from './model'
import { Choice, OrbitPlate } from './ControlParts'
import { ProjectMark } from './ui'
import { ReadinessMatrix, type Inspection } from './ReadinessMatrix'
import './Readiness.css'

type Member = Hub['projects'][number]
type Snapshot = {
  state: 'checking' | 'ready' | 'blocked' | 'sending' | 'paused' | 'ended'
  condition: string
  mobile: boolean
  lockReady: boolean
  capabilities: string[]
}
export type ReadinessReport = {
  installed: boolean
  listener: boolean
  selectable: boolean
  lockAccess: boolean
  desktop: Snapshot | null
}
type Props = {
  data: Hub
  sampled: number
  report: ReadinessReport
  projects: Map<string, Project>
  tasks: Map<string, Task>
  selected: string
  fresh: boolean
  offline: boolean
  read: () => Promise<void>
  back: (project?: string) => void
}

const results = {
  setup: ['未设置', ShieldCheck],
  fix: ['需处理', CircleAlert],
  wait: ['等待核对', Hourglass],
  idle: ['已配置待连接', ScanLine],
  live: ['正在接管', CircleCheck],
} as const
type Outcome = [keyof typeof results, string]
const corrections: Record<string, string> = {
  window: '请在电脑保留一个可见的 Codex 主窗口，并取消最小化。',
  target: '在电脑打开原对话，并让标题显示在侧栏，再重新检查。',
  changed: '桌面窗口或对话已变化，请在电脑核对原对话并重新连接。',
  draft: '电脑输入框有草稿或附件。请先在电脑保存并处理，检查不会覆盖草稿。',
  approval: '审批卡信息不完整，请在电脑上的 Codex 原对话核对并处理。',
  controls: '未找到本轮对应的桌面控件，请检查原窗口和当前轮次。',
  unavailable: '无法核对桌面对话，请检查窗口遮挡、重名对话和应用版本。',
  stale: '原轮次已变化，请回任务台查看最新轮次。',
  minimized: '窗口已最小化，请在电脑还原 Codex 主窗口。',
}
const reasons: Record<string, string> = {
  '另一设备正在使用手机控制。': '另一设备正在使用手机控制。请在电脑核对当前授权。',
  '请先在电脑结束原项目的临时控制。': '请先在电脑结束原项目的临时控制，再选择此项目。',
  '请在电脑开启执行、手机选任务与锁屏接管。': '请在电脑核对执行、手机选任务与锁屏接管权限。',
  '电脑指定的对话不能由手机替换。': '请在电脑核对已指定的对话，手机不能替换它。',
  '此项目仍有控制任务或队列。': '此项目仍有控制任务或队列，请在项目控制页核对进度。',
  '正在核对上一次操作。': '正在核对上一次操作，请稍后再检查。不要重复提交。',
  '无法核验项目目录。': '请在电脑检查项目目录与当前 Codex 工作区是否一致。',
}
export function switchReason(reason: string) {
  if (reason === '电脑未安装桌面接管组件。') return reason
  return Object.hasOwn(reasons, reason)
    ? reasons[reason]
    : '此轮暂不可选。请在全项目任务台打开「接管检查」，核对项目和最新轮次。'
}
const grantSteps =
  '请在电脑打开「全项目任务台」，选择「批量信任项目」并勾选目标项目，或在项目控制页开启临时控制。'
function advice(
  data: Hub,
  report: ReadinessReport,
  m: Member | undefined,
  bound: Snapshot | null,
  active: boolean,
): Outcome {
  if (!report.installed) return ['fix', '电脑暂不支持桌面接管。请在电脑检查桌面接管组件和运行环境。']
  if (!report.listener) return ['fix', '电脑未开启外出服务。请在「手机访问」检查外出访问设置。']
  if (!m) return ['setup', data.local ? '请先用 Codex 打开项目，并核对账号及工作区。' : grantSteps]
  if (data.local && m.mode === 'blocked' && !data.devices.length)
    return ['setup', '请在电脑进入「手机访问」批准目标手机，再在任务台为它设置信任。']
  if (m.mode === 'available')
    return ['setup', '回到任务台，选择「批量信任项目」并核对手机、项目与期限。也可在项目控制页开启临时控制。']
  if (m.until && m.until <= (data.serverTime ?? Date.now()))
    return ['wait', '当前授权已到期。请刷新检查，核对是否仍有可用的项目信任。']
  if (
    data.temporaryProject === undefined &&
    data.local &&
    !active &&
    m.mode === 'trusted' &&
    data.projects.some(
      (p) =>
        p.project === data.activeProject &&
        p.mode === 'temporary' &&
        p.until > (data.serverTime ?? Date.now()),
    )
  )
    return [
      'fix',
      '另一项目正在使用临时控制。请在电脑核对原项目，等授权到期或在工作结束后关闭临时控制，再切换到此项目。',
    ]
  if (active && data.activeTask && !bound) return ['wait', '尚未核对当前轮次的窗口状态。请稍后重新检查。']
  if (bound) {
    const has = (key: string) => bound.capabilities.includes(key)
    if (bound.state === 'checking' || bound.state === 'sending')
      return ['wait', '正在核对原对话或上次操作。请等待结果，避免重复提交。']
    if (bound.state === 'ended' || bound.condition === 'stale') return ['fix', corrections.stale]
    if (bound.condition === 'locked' && !report.lockAccess)
      return ['fix', '电脑已锁定或桌面不可用。本次未允许锁屏接管，请在电脑核对授权。']
    if (bound.condition === 'locked' && !bound.lockReady) {
      if (has('reveal'))
        return ['fix', '窗口已最小化。请在项目控制页核对「唤起并核对」，电脑仍锁定，解锁后可能看到窗口内容。']
      if (has('locate'))
        return ['fix', '桌面未选中原对话。请在项目控制页核对标题并确认定位，解锁后可能看到窗口内容。']
      return ['fix', '锁屏下尚未核实原对话。请在电脑检查登录状态、窗口、草稿与审批卡。']
    }
    if (bound.state === 'blocked' || corrections[bound.condition]) {
      if (has('restore'))
        return ['fix', '窗口已最小化。请在项目控制页核对并确认还原窗口，或在电脑打开 Codex。']
      if (has('locate'))
        return ['fix', '桌面未选中原对话。可在项目控制页核对标题并确认定位，或在电脑手动切换。']
      return ['fix', corrections[bound.condition] ?? corrections.unavailable]
    }
    if (!['locked', '', 'ok'].includes(bound.condition)) return ['fix', corrections.unavailable]
    if (!(bound.state === 'paused' ? has('recover') : ['steer', 'suspend', 'approve'].some(has)))
      return ['fix', '已连接原对话，当前无可用操作。请在电脑核对本轮状态与手机权限。']
    if (bound.state === 'paused')
      return ['live', '已连接，本轮已中断。需要继续时，请到项目控制页确认恢复，在原对话开启下一轮。']
    if (has('approve')) return ['live', '原对话正在等待审批。请前往「审批与待办」核对操作内容，逐项确认。']
    return ['live', '桌面对话已连接。请到项目控制页逐项核对并确认操作。']
  }
  if (m.reason === '正在核对上一次操作。') return ['wait', '正在核对上次操作，请稍候再检查。']
  if (m.mode === 'blocked' || m.reason)
    return ['fix', reasons[m.reason] ?? '请在电脑核对项目目录、当前授权和任务状态。']
  if (data.local && report.desktop && !report.desktop.mobile)
    return ['fix', reasons['电脑指定的对话不能由手机替换。']]
  if (report.desktop?.state === 'checking' || report.desktop?.state === 'sending')
    return ['wait', '正在核对原对话或上次操作，请稍后检查。']
  const temporary = temporaryMember(data)
  if (temporary?.project === m.project && !active) {
    if (!m.rights.includes('execute'))
      return ['fix', '原临时授权不含执行权限。仍可按原权限查看和处理任务，无法切回桌面。']
    if (data.local)
      return ['idle', '原临时授权仍有效。请在同一台获授权手机上核对可选轮次，电脑不会自动切回。']
    if (!m.tasks.length) return ['idle', '原临时授权仍有效。暂无可切回的桌面轮次，可继续处理普通控制。']
    if (!m.ticket || !m.tasks.some((t) => t.selectable))
      return ['fix', '本项目暂不可切回桌面。请核对执行、手机选任务、锁屏接管权限和任务占用情况。']
    return ['idle', '可在任务台选取轮次并确认切回，沿用原临时授权和有效期。']
  }
  if (active && (!report.selectable || !report.lockAccess || !m.rights.includes('execute')))
    return ['fix', '本次不能由手机自由选取并锁屏接管。请在电脑检查选取、锁屏与执行权限，或由电脑指定原对话。']
  if (!m.tasks.length) return ['idle', '暂未找到最新进行中或已中断的轮次。请在电脑核对 Codex 原对话。']
  if (!m.rights.includes('execute')) return ['fix', '请在电脑检查当前手机的项目执行权限。']
  if (!data.local && (!m.ticket || !m.tasks.some((t) => t.selectable)))
    return ['wait', '暂时无法选取任务，请回任务台核对。']
  return [
    'idle',
    data.local
      ? '请在获授权的手机打开任务台，选择目标轮次并核对。'
      : '回到任务台，选择目标轮次并核对。若本轮已中断，连接后还需明确确认恢复。',
  ]
}

function windowState(d: Snapshot | null) {
  if (!d) return '窗口和锁屏状态均未核实'
  if (d.state === 'checking' || d.state === 'sending') return '正在核对桌面状态'
  if (d.state === 'ended') return '原轮次已结束'
  if (d.condition === 'locked')
    return d.lockReady
      ? '电脑已锁定 · 原对话已核实'
      : d.capabilities.includes('reveal')
        ? '电脑已锁定 · 窗口最小化'
        : '锁屏或桌面不可用 · 原对话未核实'
  if (d.condition === 'minimized') return '窗口已最小化'
  if (d.condition === 'draft') return '输入框已有草稿或附件'
  if (d.state === 'blocked' || !['', 'ok'].includes(d.condition)) return '原对话尚未核实'
  return '原对话已核实'
}
const operations = [
  ['steer', '追加'],
  ['suspend', '暂停'],
  ['recover', '恢复'],
  ['approve', '审批'],
]
function granted(m: Member) {
  return m.mode === 'active' || m.mode === 'temporary' || m.mode === 'trusted'
}

// Use the very same snapshot and guidance in the overview and the detail.
// The PC never gets a phone ticket and cannot promise a switch is available.
function inspectProject(data: Hub, report: ReadinessReport, m: Member, tasks: Map<string, Task>) {
  const active = data.activeProject === m.project && (m.mode === 'active' || m.mode === 'temporary')
  const latest = m.tasks.flatMap((turn) => {
    const task = tasks.get(turn.task)
    return task && task.project === m.project && !task.archived && task.state === turn.state
      ? [{ turn, task }]
      : []
  })
  const current =
    active && data.activeTask && latest.some(({ turn }) => turn.current && turn.task === data.activeTask)
  const desk = current && report.installed && report.listener ? report.desktop : null
  const outcome = advice(data, report, m, desk, active)
  const count = latest.filter(
    ({ turn }) => !data.local && m.ticket && turn.selectable && m.rights.includes('execute'),
  ).length
  if (outcome[0] === 'idle' && m.tasks.length && (!latest.length || (!data.local && !count))) {
    outcome[0] = 'wait'
    outcome[1] = '轮次记录有变化，请重新检查。'
  }
  const [state, message] = outcome
  const interrupted = latest.filter(({ turn }) => turn.state === 'interrupted').length
  const assessment = (): Inspection => {
    if (!granted(m)) return ['setup', m.mode === 'available' ? '可在电脑设置信任或开启临时控制' : message]
    if (state === 'live' && desk)
      return [
        'live',
        desk.state === 'paused'
          ? '已定位原对话，恢复需单独确认'
          : desk.capabilities.includes('approve')
            ? '原对话正在等待审批'
            : windowState(desk),
      ]
    if (m.reason === '此项目仍有控制任务或队列。') return ['busy', '本项目有控制任务或队列，请先核对进度']
    if (state !== 'idle') return ['blocked', message]
    if (!m.tasks.length) return ['empty', '未发现进行中或已中断的轮次']
    if (data.local)
      return [
        'choose',
        interrupted === latest.length ? '可在手机核对原对话，恢复需单独确认' : '请在获授权手机上核对可选轮次',
      ]
    return [
      'choose',
      count + ' 轮可选，' + (interrupted === latest.length ? '定位后需另行确认恢复' : '选定后再核实原窗口'),
    ]
  }
  return { active, latest, desk, outcome, count, interrupted, assessment: assessment() }
}

export function Readiness({
  data,
  sampled,
  report,
  projects,
  tasks,
  selected,
  fresh,
  offline,
  read,
  back,
}: Props) {
  const local = data.local
  // The active grant can determine switchability for *other* projects too.
  // Hide the entire snapshot at the first deadline until the next hub read.
  const [, refresh] = useState(0)
  const now = data.serverTime ?? Date.now()
  const members = data.projects.filter((m) => projects.has(m.project) && (granted(m) ? m.until > now : local))
  const deadline = members.reduce(
    (first, m) =>
      granted(m) && data.serverTime ? Math.min(first, sampled + (m.until - data.serverTime)) : first,
    Infinity,
  )
  const expired = performance.now() >= deadline
  useEffect(() => {
    if (!fresh || expired || deadline - performance.now() > 60000) return
    const timer = window.setTimeout(
      () => refresh((n) => n + 1),
      Math.max(1, Math.ceil(deadline - performance.now())),
    )
    return () => clearTimeout(timer)
  }, [deadline, fresh, expired])
  const first =
    members.find((m) => m.project === data.activeProject) ??
    members.find((m) => m.mode === 'trusted') ??
    members[0]
  const [choice, pick] = useState(() =>
    members.some((m) => m.project === selected) ? selected : first?.project,
  )
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    if (busy) return
    setBusy(true)
    try {
      await read()
    } finally {
      setBusy(false)
    }
  }
  // A grant can disappear during a refresh. Don't silently substitute the
  // active project while the user is checking a different one.
  const member = choice ? members.find((m) => m.project === choice) : first
  const removed = !member && members.length > 0
  const project = member && projects.get(member.project)
  const checks = members.map((m) => ({
    member: m,
    project: projects.get(m.project)!,
    ...inspectProject(data, report, m, tasks),
  }))
  const check = checks.find((item) => item.member === member)
  const active = !!check?.active
  const desk = check?.desk ?? null
  const [status, message]: Outcome = removed
    ? ['wait', '原项目已不在当前授权范围。请选择其他项目重新核对。']
    : (check?.outcome ?? advice(data, report, undefined, null, false))
  const [label, Icon] = results[status]
  const latest = (check?.latest ?? []).sort(
    (a, b) =>
      Number(b.turn.current) - Number(a.turn.current) || (b.task?.updated ?? 0) - (a.task?.updated ?? 0),
  )
  const interrupted = check?.interrupted ?? 0
  const trusted = member?.trustedUntil ?? 0
  const temp = temporaryMember(data)
  const checkingTemp = !!temp && temp.project === member?.project
  const enabled = member?.mode === 'trusted' || active || checkingTemp
  const ready = desk?.state === 'ready' || desk?.state === 'paused'
  const actions =
    ready && desk && status === 'live'
      ? operations
          .filter(([key]) => desk.capabilities.includes(key))
          .map(([, name]) => name)
          .join(' · ')
      : ''
  return (
    <div className="content subpage ct-page rd-page">
      <header className="ct-hero">
        <div>
          <span className="eyebrow">
            <span className="strokes" />
            DESKTOP LINK
          </span>
          <h1>接管检查</h1>
          <span className="ct-note">只读 · 不唤起窗口或执行任务</span>
        </div>
        <OrbitPlate />
        <div className="ct-line">
          <button className="secondary" onClick={() => back()}>
            <ArrowLeft size={15} />
            返回任务台
          </button>
          <button className="secondary" disabled={busy} onClick={sync}>
            <RotateCw size={16} className={busy ? 'spin' : ''} />
            重新检查
          </button>
        </div>
      </header>
      {offline || !fresh || expired ? (
        <section className="ct-panel rd-offline" role="status">
          <WifiOff size={29} />
          <h2>{offline ? '连接中断' : '等待核对'}</h2>
          <p>
            {offline
              ? '暂时无法同步，已隐藏之前的检查结果。请确认电脑在线、星轨服务运行，并检查手机网络。'
              : '正在重新核对项目与授权。'}
          </p>
          <span className="ct-note">连接恢复后自动重新读取，不会发送操作。</span>
        </section>
      ) : (
        <>
          {checks.length > 0 && (
            <ReadinessMatrix checks={checks} local={local} pick={pick} selected={member?.project} />
          )}
          <section className="ct-panel rd-summary" data-state={status} aria-live="polite">
            <div className="rd-lead">
              <Icon size={24} />
              <div>
                <h2>{label}</h2>
                <p>{message}</p>
              </div>
            </div>
            {members.length > 0 && (
              <div className="rd-project">
                <Choice
                  title="切换检查项目"
                  selected={member?.project ?? ''}
                  select={pick}
                  before={project && <ProjectMark project={project} />}
                >
                  {removed && <option value="">选择其他项目</option>}
                  {members.map((m) => (
                    <option key={m.project} value={m.project}>
                      {projectTitle(projects.get(m.project))}
                    </option>
                  ))}
                </Choice>
                <button
                  className="secondary"
                  disabled={!member}
                  onClick={() => member && back(member.project)}
                >
                  定位到任务台
                  <ArrowRight size={15} />
                </button>
              </div>
            )}
          </section>
          <div className="rd-grid" data-bound={!!desk}>
            <section className="ct-panel rd-device">
              <h2>
                <Wifi size={18} />
                设备连接
              </h2>
              <div className="rd-line">
                <span>桌面接管组件</span>
                <b>{report.installed ? '支持' : '暂不支持'}</b>
              </div>
              <div className="rd-line">
                <span>{local ? '外出服务' : '手机访问'}</span>
                <b>{report.listener ? (local ? '正在监听' : '本次已连接') : '未开启'}</b>
              </div>
              <p className="ct-note">
                {local
                  ? '电脑只能核实本机服务。外出前请用手机移动网络实际访问一次。'
                  : '本次连接仅代表当前网络。更换网络后，请重新检查。'}
              </p>
            </section>
            <section className="ct-panel rd-window">
              <h2>
                <Monitor size={18} />
                桌面窗口
              </h2>
              <strong>{windowState(desk)}</strong>
              {desk ? (
                <>
                  <div className="rd-line">
                    <span>已选对话</span>
                    <b>{desk.mobile ? '手机选择' : '电脑指定'}</b>
                  </div>
                  <p className="ct-note">
                    {actions ? '当前可用 · ' + actions : '操作前请在控制页核对原轮次。'}
                  </p>
                </>
              ) : (
                <p className="ct-note">
                  {member && !active ? '本项目尚未连接原对话。' : ''}
                  连接后才可核对原窗口，检查不会切换对话。
                </p>
              )}
            </section>
            <section className="ct-panel rd-access">
              <h2>
                <ShieldCheck size={18} />
                项目授权
              </h2>
              {member && enabled ? (
                <>
                  <div className="rd-line">
                    <span>{checkingTemp ? '临时授权至' : active ? '本次授权至' : '信任至'}</span>
                    <b>{fullDate(member.until)}</b>
                  </div>
                  {active && !!trusted && (
                    <div className="rd-line">
                      <span>信任至</span>
                      <b>{fullDate(trusted)}</b>
                    </div>
                  )}
                  <div className="rd-grants">
                    {member.rights.map((r) => (
                      <span key={r}>
                        {checkingTemp
                          ? rights[r]
                          : active && r === 'execute' && !report.selectable
                            ? '追加 · 恢复'
                            : desktopRights[r]}
                      </span>
                    ))}
                  </div>
                  {active ? (
                    <div className="ct-note ct-line">
                      <LockKeyhole size={14} />
                      手机选取{report.selectable ? '已开' : '未开'} · 锁屏接管
                      {report.lockAccess ? '已开' : '未开'}
                    </div>
                  ) : checkingTemp ? (
                    <p className="ct-note">
                      临时控制已保留。原任务、队列与审批仍按原权限处理，不会自动切换桌面。
                    </p>
                  ) : (
                    <p className="ct-note">已设置信任。连接后核对本次授权与锁屏许可。</p>
                  )}
                  {temp && !checkingTemp && (
                    <p className="ct-note">
                      「{projectTitle(projects.get(temp.project)) || '原项目'}」的临时控制保留至{' '}
                      {fullDate(temp.until)}。切换不会延长授权。
                    </p>
                  )}
                </>
              ) : (
                <p className="ct-note">
                  {removed
                    ? '请选择授权范围内的项目。'
                    : local
                      ? '尚未核实此项目的手机控制授权。请先在电脑核对已批准设备和项目范围。'
                      : '当前手机没有可检查的项目。此处只显示已获授权的项目，文字对话授权不包含桌面接管。'}
                </p>
              )}
            </section>
            <section className="ct-panel rd-tasks">
              <div className="ct-between">
                <h2>
                  <Layers3 size={18} />
                  最新轮次
                </h2>
                <span className="ct-note">
                  进行中 {latest.length - interrupted} · 已中断 {interrupted}
                </span>
              </div>
              {latest.slice(0, 3).map(({ turn, task }) => (
                <div className="rd-line" key={turn.task}>
                  <span title={task?.title}>{task?.title}</span>
                  <b>
                    {turn.current ? '当前 · ' : ''}
                    {turn.state === 'interrupted' ? '已中断' : '进行中'}
                  </b>
                </div>
              ))}
              {!latest.length ? (
                <p className="ct-note">
                  {member ? '本项目暂无可核对的进行中或已中断轮次。' : '授权后可在此核对本项目的最新轮次。'}
                </p>
              ) : (
                <p className="ct-note">
                  {local ? '请在授权手机上核对可选任务。' : '可选 ' + (check?.count ?? 0) + ' 项。'}
                  {latest.length > 3
                    ? '完整列表请回任务台查看。'
                    : interrupted > 0 && '选择已中断的轮次不会自动恢复执行。'}
                </p>
              )}
            </section>
          </div>
          {data.serverTime && (
            <p className="ct-note rd-time">
              上次核对 · {when(data.serverTime, true)} · 权限与窗口状态可能变化，请以操作前的核对结果为准。
            </p>
          )}
        </>
      )}
    </div>
  )
}
