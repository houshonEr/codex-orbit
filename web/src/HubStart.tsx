import { useState } from 'react'
import {
  ArrowRight,
  Eye,
  FolderOpen,
  MonitorSmartphone,
  RotateCw,
  Send,
  ShieldCheck,
  WifiOff,
} from 'lucide-react'
import type { Hub } from './ControlHub'
import './HubStart.css'

type Props = {
  local: boolean
  data?: Hub
  members: Hub['projects']
  busy: boolean
  offline: boolean
  read: () => Promise<void>
  control: (project: string) => void
  configure: () => void
}

function guidance(data: Hub, empty: boolean, approved: boolean) {
  if (empty && data.projects.length) return ['正在同步项目', '请等待看板同步完成，再重新核对。']
  if (empty && data.local)
    return ['还没有可用项目', '在电脑 Codex 中打开项目，发起一次任务，再回到星轨核对。']
  if (approved)
    return ['暂无进行中或已中断的轮次', '这里显示每条对话的最新轮次。已完成的内容可在「任务记录」回看。']
  if (!data.local) return ['这台手机尚未获得项目控制权限', '查看进度和结果无需另开控制权限。']
  return [
    '尚未为手机设置信任项目',
    data.devices.length
      ? '选择适合你的操作，按需为自己的手机授权。'
      : '先在「手机访问 → 外出访问」批准自己的设备。',
  ]
}

// Deliberately no command dispatcher. These links can refresh, open the
// ordinary controls in manual mode, or open an untouched PC review form.
export function HubStart({ local, data, members, busy, offline, read, control, configure }: Props) {
  const [reading, mark] = useState(false)
  const [verified, checked] = useState(false)
  async function retry() {
    mark(true)
    try {
      await read()
      checked(true)
    } finally {
      mark(false)
    }
  }
  const refresh = (
    <button className={local ? 'secondary' : 'primary'} disabled={busy || reading} onClick={retry}>
      <RotateCw size={16} />
      {reading ? '正在核对' : '重新核对'}
    </button>
  )
  if (offline || !data)
    return (
      <section className="ct-panel hs-start" aria-label="任务台离线">
        <h2>
          <WifiOff size={19} />
          暂时无法同步任务台
        </h2>
        <p className="ct-note" role="alert">
          请检查电脑端星轨和网络连接。重新核对后再选择任务。
        </p>
        {refresh}
      </section>
    )
  const empty = !members.length
  const waiting = empty && data.projects.length > 0
  const approved = members.some((m) => ['trusted', 'temporary', 'active'].includes(m.mode))
  const [title, hint] = guidance(data, empty, approved)
  const temporaryOnly = approved && !members.some((m) => m.mode === 'active' || m.mode === 'trusted')
  const execute = members.find((m) => m.mode === 'temporary' && m.rights.includes('execute'))
  const target = local ? (members.length === 1 ? members[0] : undefined) : execute
  const setup =
    local &&
    !approved &&
    !!data.setup &&
    data.devices.length > 0 &&
    data.free > 0 &&
    members.some((m) => m.mode === 'available')
  const Icon = empty && local ? FolderOpen : ShieldCheck
  return (
    <section className="ct-panel hs-start" aria-label="任务台使用指引">
      <div className="hs-head">
        <span>
          <Icon size={21} />
        </span>
        <div>
          <h2>{title}</h2>
          <p className="ct-note">{hint}</p>
        </div>
      </div>
      {!waiting && !(local && empty) && (
        <div className="hs-paths">
          <div>
            <Eye size={18} />
            <div>
              <h3>只看进度</h3>
              <p>打开「{local ? '任务总览' : '总览'}」，查看任务、回复和成果图。</p>
            </div>
          </div>
          <div>
            <Send size={17} />
            <div>
              <h3>发起新任务</h3>
              <p>
                {local
                  ? '选择项目进入控制页，点「新建任务」。手机执行需另开「手机授权」。'
                  : execute
                    ? '进入临时授权项目的控制页，点「新建任务」。'
                    : '在电脑「远程控制」选项目，点「手机授权」，勾选「执行任务」并确认。'}
              </p>
              {target && (
                <button className="secondary" disabled={busy} onClick={() => control(target.project)}>
                  进入控制页
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          </div>
          <div>
            <MonitorSmartphone size={18} />
            <div>
              <h3>接管桌面对话</h3>
              <p>
                {!approved
                  ? '在电脑「全项目任务台」点「批量信任项目」，核对手机与项目后确认。'
                  : temporaryOnly
                    ? '请先在电脑核对执行权限、手机选任务和锁屏接管许可。再选择运行中或已中断的轮次。'
                    : '在电脑 Codex 中打开正在运行的对话。回到任务台重新核对，选择轮次后再确认。'}
              </p>
              {setup && (
                <button className="secondary" disabled={busy} onClick={configure}>
                  查看信任设置
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="hs-foot">
        <span className="ct-note" role="status">
          {verified && !reading
            ? '已重新核对'
            : !approved && !local
              ? '电脑授权后在此刷新'
              : '核对不会接管任务'}
        </span>
        {refresh}
      </div>
    </section>
  )
}
