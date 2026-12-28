import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clipboard,
  Fingerprint,
  HardDrive,
  KeyRound,
  Link2,
  LockKeyhole,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Unlink,
  UserRoundCheck,
  UsersRound,
} from 'lucide-react'
import { api, copyText, pad, type Account, type Board, type Challenge, type LoginMode } from './model'
import { useFeed } from './feed'
import { Brand, Close, Modal, Spinner } from './ui'

const notice: Record<string, string> = {
  loginFailed: '登录未完成。请重新打开官方登录页再试。',
  loginExpired: '上次登录已超时，请重新发起。',
  loginCancelled: '已取消登录。',
  preferences: '设备设置未能保存。请检查当前用户的文件权限。',
}
const failures: Record<string, [string, string]> = {
  missing: [
    '未找到 Codex',
    '下载 Windows 完整版并全部解压，确保 Orbit.exe 和 runtime 文件夹放在一起。使用轻量版时，请先安装 Codex，再重新检测。',
  ],
  invalidRuntime: [
    '登录组件校验失败',
    '组件缺失或与这个版本不匹配。请退出星轨，把完整版重新下载并解压到新文件夹，然后打开其中的 Orbit.exe。',
  ],
  upgrade: ['需要更新 Codex', '当前版本缺少账号或历史记录接口。请更新本机 Codex，或使用星轨完整版。'],
  timeout: ['连接时间过长', '暂时没有收到 Codex 回复，请稍后重试。'],
  wrongHome: ['数据目录不一致', '请检查星轨和 Codex 是否使用了同一个 CODEX_HOME 目录。'],
  unavailable: ['暂时无法读取账号', '请确认电脑上可以正常打开 Codex，稍后再试。'],
  unlinked: ['关联 Codex 账号', '已解除与星轨的关联。重新关联会使用本机 Codex 的登录状态。'],
  otherAuth: ['改用 ChatGPT 登录', '本机 Codex 正在使用其他认证方式。继续登录会更改本机 Codex 的认证方式。'],
}

export function GateLayout({ children, remote = false }: { children: ReactNode; remote?: boolean }) {
  return (
    <main className="gate-page">
      <div className="gate-panel">
        <section className="gate-art" aria-label="星轨">
          <Brand />
          <div className="gate-caption">
            <span>
              {remote ? '02' : '01'} <i /> {remote ? 'REMOTE ACCESS' : 'CODEX LINK'}
            </span>
            <strong>{remote ? '随时查看电脑上的任务' : '项目、进展与成果'}</strong>
            <p>{remote ? '在手机上跟进每一轮的进展和结果。' : '按项目整理 Codex 的每一轮任务。'}</p>
          </div>
        </section>
        <div className="gate-form">{children}</div>
      </div>
    </main>
  )
}

export function ChallengeStep({
  step,
  cancel,
  busy,
}: {
  step?: Challenge
  cancel: () => void
  busy: boolean
}) {
  const [now, tick] = useState(Date.now())
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const remain = Math.max(0, Math.ceil(((step?.expires || now) - now) / 1000))
  return (
    <>
      <span className="gate-icon">
        <KeyRound size={22} />
      </span>
      <h1>{step?.code ? '验证 ChatGPT 账号' : '等待官方登录'}</h1>
      {step ? (
        <>
          <p>
            {step.code
              ? '复制下方一次性代码，在 OpenAI 官方页面输入。只使用自己发起的代码，切勿转发。'
              : '在新打开的 OpenAI 页面完成登录，再回到这里。看板会自动同步。'}
          </p>
          {step.code && (
            <button
              className="verification-code"
              aria-label="复制一次性代码"
              onClick={async () => {
                setCopied(await copyText(step.code!))
                setTimeout(() => setCopied(false), 1800)
              }}
            >
              <b>{step.code}</b>
              {copied ? <Check size={18} /> : <Clipboard size={18} />}
            </button>
          )}
          <a href={step.url} target="_blank" rel="noreferrer noopener" className="primary">
            {step.code ? '前往 OpenAI 验证' : '打开官方登录页'} <ArrowUpRight size={16} />
          </a>
          <div className="gate-timer">
            <RefreshCw size={13} className="spin" /> 等待确认 · {pad(Math.floor(remain / 60))}:
            {pad(remain % 60)}
          </div>
        </>
      ) : (
        <p>此设备上已有登录请求。请在发起登录的页面继续，也可以取消后重试。</p>
      )}
      <button className="text-link gate-minor" disabled={busy} onClick={cancel}>
        取消登录
      </button>
    </>
  )
}

export function SignIn({
  account,
  refresh,
  replacing,
  choose,
}: {
  account: Account
  refresh: () => Promise<void>
  replacing: boolean
  choose: (all: boolean) => void
}) {
  const [step, setStep] = useState<Challenge>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { state } = account
  const change = replacing || state === 'otherAuth'
  const waiting = state === 'login'
  const canLogin = state === 'signedOut' || change
  const [title, description] = replacing
    ? ['切换 Codex 账号', '继续将撤销所有手机授权，并更改这台电脑上 Codex 的登录账号。切换后需重新授权手机。']
    : failures[state] ||
      (canLogin
        ? [
            '关联 Codex 账号',
            '使用 ChatGPT 登录本机 Codex，自动同步当前账号和工作区在这台电脑上的项目与历史任务。',
          ]
        : failures.unavailable)
  const request = async (action: string, mode?: LoginMode) => {
    if (busy) return
    setBusy(true)
    setError('')
    const next = mode === 'browser' ? window.open('about:blank', '_blank') : null
    if (next) next.opener = null
    try {
      const value = await api<Challenge>('account/' + action, mode ? { mode, replace: change } : {})
      if (mode) {
        setStep(value)
        if (next && !next.closed) next.location.replace(value.url)
      } else setStep(undefined)
      await refresh()
    } catch (e) {
      next?.close()
      setError((e as Error).message || '无法联系本机 Codex。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <GateLayout>
      {waiting ? (
        <ChallengeStep step={step} cancel={() => void request('cancel')} busy={busy} />
      ) : state === 'checking' ? (
        <Spinner label="正在核对本机 Codex 账号" />
      ) : (
        <>
          <span className="gate-icon">{change ? <UsersRound size={23} /> : <Fingerprint size={25} />}</span>
          <h1>{title}</h1>
          <p>{description}</p>
          {canLogin ? (
            <div className="gate-actions">
              <button className="primary" disabled={busy} onClick={() => void request('login', 'browser')}>
                <LogIn size={17} /> {busy ? '正在连接…' : change ? '确认切换并登录' : '使用 ChatGPT 登录'}{' '}
                <ArrowRight size={16} />
              </button>
              <button className="secondary" disabled={busy} onClick={() => void request('login', 'device')}>
                <KeyRound size={16} />
                {change ? '确认切换并使用设备码' : '使用设备码登录'}
              </button>
            </div>
          ) : (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void request(state === 'unlinked' ? 'attach' : 'recheck')}
            >
              {state === 'unlinked' ? <Link2 size={17} /> : <RefreshCw size={16} />}
              {state === 'unlinked' ? '关联本机 Codex' : '重新检测'}
            </button>
          )}
          {['missing', 'upgrade', 'invalidRuntime'].includes(state) && (
            <a
              href="https://github.com/houshonEr/codex-orbit/releases/latest"
              className="text-link"
              rel="noreferrer noopener"
              target="_blank"
            >
              查看 Windows 完整版 <ArrowUpRight size={15} />
            </a>
          )}
          {canLogin && (
            <small className="gate-privacy">
              <LockKeyhole size={13} />
              密码和验证信息只在 OpenAI 官方页面输入。
            </small>
          )}
          {!error && !replacing && notice[account.notice] && <p role="status">{notice[account.notice]}</p>}
          {replacing ? (
            <button className="text-link gate-minor" disabled={busy} onClick={() => choose(false)}>
              <ArrowLeft size={14} /> 取消切换
            </button>
          ) : (
            <button className="text-link gate-minor" disabled={busy} onClick={() => choose(true)}>
              <HardDrive size={15} /> 仅在电脑查看本机全部记录
            </button>
          )}
        </>
      )}
      {error && (
        <div role="alert" className="form-error">
          {error}
        </div>
      )}
    </GateLayout>
  )
}

export function AccountDialog({
  account,
  board,
  close,
  choose,
  change,
  refresh,
}: {
  account: Account
  board: Board
  close: () => void
  choose: (all: boolean) => void
  change: () => void
  refresh: () => Promise<void>
}) {
  const { computer } = useFeed()
  const [confirm, ask] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = account.state === 'ready'
  const act = async (action: string) => {
    setBusy(true)
    setError('')
    try {
      await api('account/' + action, { confirm: true })
      await refresh()
      if (action === 'detach') choose(false)
    } catch (e) {
      setError((e as Error).message || '操作未完成，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal label="账号与同步范围" className="popup" close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <UserRoundCheck size={21} />
            账号与同步范围
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body account-body">
          <section className="account-summary">
            <span className="gate-icon">
              <Fingerprint size={24} />
            </span>
            <div>
              <strong>{ready ? account.label || 'ChatGPT' : '尚未关联账号'}</strong>
              <p>
                {ready
                  ? [account.workspace, account.plan && 'ChatGPT ' + account.plan]
                      .filter(Boolean)
                      .join(' · ') || '已关联本机 Codex'
                  : '仅限这台电脑查看'}
              </p>
            </div>
            {ready && <ShieldCheck size={19} />}
          </section>
          <div className="scope-list">
            <button
              className={!computer ? 'selected' : ''}
              onClick={() => {
                choose(false)
                close()
              }}
            >
              <UserRoundCheck size={19} />
              <span>
                <strong>{ready ? '当前账号' : '返回账号关联'}</strong>
                <small>只包含这台电脑上与当前账号、工作区相符的项目和任务。手机始终使用此范围。</small>
              </span>
              {!computer ? <Check size={17} /> : <ArrowRight size={17} />}
            </button>
            <button
              className={computer ? 'selected' : ''}
              onClick={() => {
                choose(true)
                close()
              }}
            >
              <HardDrive size={19} />
              <span>
                <strong>本机全部</strong>
                <small>仅在此页面查看，包括其他账号和归属不明的旧记录。刷新后恢复默认范围。</small>
              </span>
              {computer ? <Check size={17} /> : <ArrowRight size={17} />}
            </button>
          </div>
          <p className="muted">
            当前显示 {board.projects.filter((p) => p.id !== 'unassigned').length} 个项目 · {board.threads}{' '}
            个主对话 · {board.tasks.length} 轮任务
          </p>
          {ready && (
            <details className="help">
              <summary>其他电脑和云端的记录</summary>
              <p>
                星轨会跟随本机 Codex
                更新。仅保存在其他电脑或云端、尚未写入这台电脑的会话无法在这里读取。账号或工作区变更时需要重新授权手机。
              </p>
            </details>
          )}
          {account.notice && notice[account.notice] && (
            <p role="status" className="muted">
              {notice[account.notice]}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {ready &&
            (confirm ? (
              <div className="confirm">
                <p>将断开星轨与账号的关联，撤销手机访问。电脑上的 Codex 保持登录，原始记录会保留。</p>
                <div className="button-row">
                  <button className="secondary" onClick={() => ask(false)}>
                    取消
                  </button>
                  <button className="primary danger" disabled={busy} onClick={() => void act('detach')}>
                    确认解除
                  </button>
                </div>
              </div>
            ) : (
              <div className="button-row">
                <button className="secondary" disabled={busy} onClick={() => ask(true)}>
                  <Unlink size={15} /> 解除关联
                </button>
                <button className="secondary" onClick={change}>
                  <UsersRound size={16} /> 切换账号
                </button>
              </div>
            ))}
        </div>
      </div>
    </Modal>
  )
}
