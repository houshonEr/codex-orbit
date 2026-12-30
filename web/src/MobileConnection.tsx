import { useState, type ReactNode } from 'react'
import { ChevronUp, Clock3, Fingerprint, Hourglass, ShieldCheck, ShieldQuestion, Wifi } from 'lucide-react'
import type { Info } from './model'
import { pageVersion } from './VersionNotice'
import './MobileConnection.css'

const scope = '电脑上当前账号与工作区的任务、回复和图片。'
const unknown = {
  icon: ShieldQuestion,
  title: '连接状态未核实',
  badge: '',
  read: '查看范围待确认。请核对电脑上的「手机访问」后重新连接。',
  control: '请在电脑「远程控制」核对项目授权。',
  exit: '退出后若仍需撤销授权，请到电脑「手机访问」处理。',
}

function describe(info: Info) {
  if (info.role !== 'mobile' || !('app' in info) || info.app !== 'codex-orbit' || info.account) return unknown
  const scoped = typeof info.view === 'string' && /^[0-9a-f]{24}$/.test(info.view)
  if (info.transport === 'lan' && info.verification === undefined && (scoped || info.view === undefined))
    return {
      icon: Wifi,
      title: '局域网配对',
      badge: '仅限可信网络',
      read: (scoped ? scope : '这台电脑的全部任务、回复和图片，可能包含其他账号的记录。') + 'HTTP 未加密。',
      control: '局域网仅供查看。控制需通过 Tailscale 外出访问，并取得项目授权。',
      exit: '退出后需重新配对。在电脑「手机访问」点「关闭访问」可撤销所有局域网配对。',
    }
  // verification is the configured requirement. Optional extra proof at
  // sign-in does not change it or grant control of a project.
  if (
    info.transport !== 'tailnet' ||
    !scoped ||
    (info.verification !== 'device' && info.verification !== 'chatgpt')
  )
    return unknown
  const proof = info.verification === 'chatgpt'
  return {
    icon: proof ? Fingerprint : ShieldCheck,
    title: 'Tailscale',
    badge: proof ? '需 ChatGPT 验证' : '需设备验证',
    read: scope,
    control: '需项目授权，请在电脑「远程控制」核对。',
    exit: '仅结束本次会话。撤销设备授权请到电脑「手机访问」→「外出访问」。',
  }
}

// Only the latest verified foreground info sample describes this session.
// Never estimate an expiry from the phone clock or request a renewal.
function remaining(info: Info) {
  const n = info.sessionMinutes
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 480) return
  if (
    info.transport !== 'tailnet' ||
    describe(info) === unknown ||
    document.hidden ||
    navigator.onLine === false
  )
    return
  const h = Math.floor(n / 60)
  const m = n % 60
  const duration = [h && h + ' 小时', m && m + ' 分钟'].filter(Boolean).join(' ')
  return { text: n === 1 ? '还剩不到 1 分钟' : '还剩约 ' + duration, level: n === 1 ? 2 : n <= 10 ? 1 : 0 }
}

export function SessionNotice({ info }: { info: Info }) {
  // App is keyed by account scope, transport and verification. Dismissals
  // survive navigation and polling on this page only.
  const [dismissed, dismiss] = useState(0)
  const time = remaining(info)
  if (!time || time.level <= dismissed) return null
  const last = time.level === 2
  return (
    <section className="mc-notice" aria-label="外出访问到期提醒" data-last={last}>
      <Hourglass size={18} aria-hidden />
      <div>
        <strong>本次外出访问{time.text}</strong>
        <p role="status">{last ? '会话即将结束，请先保存未发送的内容。' : '请检查并保存未发送的内容。'}</p>
      </div>
      <button aria-label="收起外出访问提醒" onClick={() => dismiss(time.level)}>
        收起 <ChevronUp size={15} aria-hidden />
      </button>
    </section>
  )
}

export function MobileConnection({ info, children }: { info: Info; children: ReactNode }) {
  const data = describe(info)
  const time = remaining(info)
  const Icon = data.icon
  const version = pageVersion(info)
  return (
    <section className="mobile-connection" aria-label="当前连接" data-unverified={data === unknown}>
      <div className="mc-top">
        <span className="mc-symbol">
          <Icon size={21} aria-hidden />
        </span>
        <h3>当前连接</h3>
        {version && <span className="mono">v{version}</span>}
        <div className="mc-kind">
          <strong>{data.title}</strong>
          {data.badge && <span>{data.badge}</span>}
        </div>
      </div>
      {time && (
        <div className="mc-time" data-soon={time.level > 0}>
          <strong>
            <Clock3 size={15} aria-hidden /> 本次外出访问{time.text}
          </strong>
          <p>设备验证、项目信任与本次接管时限需单独核对。</p>
        </div>
      )}
      <dl>
        <dt>查看</dt>
        <dd>{data.read}</dd>
        <dt>控制</dt>
        <dd>{data.control}</dd>
        <dt>退出</dt>
        <dd>{data.exit}</dd>
      </dl>
      <footer>{children}</footer>
    </section>
  )
}
