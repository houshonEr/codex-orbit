import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  Fingerprint,
  Laptop,
  LockKeyhole,
  Network,
  ShieldCheck,
  Smartphone,
  SmartphoneNfc,
  Unplug,
} from 'lucide-react'
import { api, type Challenge, type PowerStatus, type RemoteInfo, type Verification } from './model'
import { ChallengeStep, GateLayout } from './Account'
import { Spinner } from './ui'
import { PowerControl } from './Power'
import { OutsideEntry } from './OutsideEntry'
import { useDeviceList, type ListedDevice } from './DeviceList'

type Reply =
  { state: 'ready' | 'starting' | 'failed' | 'expired' | 'mismatch' } | ({ state: 'waiting' } & Challenge)
const proofErrors = {
  expired: '登录已超时，请重新发起验证。',
  mismatch: '账号或工作区与电脑不一致，请使用电脑上正在登录的 ChatGPT 账号重试。',
  failed: '验证未完成。请检查网络和 ChatGPT 安全设置中的设备码登录权限，再重新验证。',
}

export function MobileSignIn({
  verification,
  resume,
  connected,
}: {
  verification?: Verification
  resume?: boolean
  connected: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<Reply | undefined>(() => (resume ? { state: 'starting' } : undefined))
  const [error, setError] = useState('')
  const running = useRef(false)
  const requiresProof = verification !== 'device'
  useEffect(() => {
    if (step?.state !== 'starting' && step?.state !== 'waiting') return
    let active = true
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      if (!active) return
      if (document.hidden) {
        timer = setTimeout(poll, 1200)
        return
      }
      try {
        const data = await api<Reply>('remote/poll', {}, controller.signal)
        if (!active) return
        if (data.state === 'ready') {
          await connected()
          return
        }
        if (data.state === 'starting' || data.state === 'waiting') {
          setStep(data)
          timer = setTimeout(poll, 1600)
        } else {
          setStep(undefined)
          setError(proofErrors[data.state])
        }
      } catch {
        if (active) {
          setError('暂时无法确认登录，请检查 Tailscale 连接后重试。')
          setStep(undefined)
          void connected()
        }
      }
    }
    timer = setTimeout(poll, step.state === 'starting' ? 600 : 1600)
    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [step?.state, connected])

  const enter = async (method: Verification | 'cancel') => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      if (method === 'cancel') {
        setStep(undefined)
        await api('remote/cancel', {})
        return
      }
      const data = await api<Reply>('remote/connect', { method })
      if (data.state === 'ready') await connected()
      else setStep(data)
    } catch (e) {
      setError((e as Error).message || '连接失败，请检查手机和电脑的网络。')
      void connected()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <GateLayout remote>
      {step?.state === 'waiting' ? (
        <ChallengeStep step={step} busy={busy} cancel={() => void enter('cancel')} />
      ) : step?.state === 'starting' ? (
        <>
          <Spinner label="正在获取一次性设备码" />
          <button className="text-link" onClick={() => void enter('cancel')}>
            取消登录
          </button>
        </>
      ) : (
        <>
          <span className="gate-icon">
            <ShieldCheck size={24} />
          </span>
          <h1>{requiresProof ? '验证后查看任务' : '已识别这台设备'}</h1>
          <p>
            {requiresProof
              ? '请用与电脑相同的 ChatGPT 账号和工作区验证。验证期间电脑保持原账号登录。'
              : '你已通过 Tailscale 连接到电脑。进入后即可查看当前 Codex 账号的任务、进展和结果。'}
          </p>
          <div className="gate-actions">
            {!requiresProof && (
              <button className="primary" disabled={busy} onClick={() => void enter('device')}>
                <SmartphoneNfc size={18} />
                {busy ? '正在连接…' : '进入任务看板'}
                <ArrowRight size={16} />
              </button>
            )}
            <button
              className={requiresProof ? 'primary' : 'text-link'}
              disabled={busy}
              onClick={() => void enter('chatgpt')}
            >
              <Fingerprint size={17} />
              {requiresProof ? '使用 ChatGPT 验证' : '额外使用 ChatGPT 验证'}
            </button>
          </div>
          <small className="gate-privacy">
            <LockKeyhole size={13} />
            默认只读 · 每次登录最长 8 小时
          </small>
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </GateLayout>
  )
}

const networkError: Record<string, string> = {
  missing: '请在电脑和手机上安装 Tailscale，再用同一账号登录。',
  adapter: '未找到 Tailscale 私网地址。请在电脑上重新连接 Tailscale。',
  offline: '请在电脑上启动 Tailscale 并连接到自己的网络。',
  identity: '暂时无法核实这台电脑的身份，请检查 Tailscale 登录和密钥有效期。',
  disabled: '当前启动模式未启用外出访问。',
}
const policy: Record<Verification, [string, string]> = {
  device: ['信任此设备', '每次连接时核对设备身份，点一下即可查看。仅适用于你独自使用的设备。'],
  chatgpt: ['同时验证 ChatGPT', '登录看板时还需要通过 OpenAI 设备码验证，账号和工作区必须与电脑相同。'],
}
function DevicePolicy({
  device,
  cancel,
  save,
  busy,
}: {
  device: ListedDevice
  cancel: () => void
  save: (mode: Verification) => void
  busy: boolean
}) {
  const [mode, choose] = useState<Verification>(device.mode || 'device')
  return (
    <div className="device-policy">
      <button className="text-link" onClick={cancel} autoFocus disabled={busy}>
        <ChevronLeft size={16} />
        返回设备列表
      </button>
      <h3>
        {device.phone ? <Smartphone size={18} /> : <Laptop size={18} />}
        <bdi>{device.label}</bdi>
      </h3>
      {device.duplicate && (
        <p className="dv-change">
          {device.os} · {device.online ? '在线' : '离线'}。同名序号只用于区分列表项。无法确认时，请先在
          Tailscale 中为设备设置不同名称。
        </p>
      )}
      <p>
        此设备可以查看当前账号在本机的任务、结果和图片。查看授权在重启后保留，可随时撤销。手机对话需在项目中单独开启。
      </p>
      <div className="scope-list">
        {(['device', 'chatgpt'] as const).map((id) => (
          <button
            key={id}
            className={mode === id ? 'selected' : ''}
            aria-pressed={mode === id}
            onClick={() => choose(id)}
          >
            {id === 'device' ? <ShieldCheck size={18} /> : <Fingerprint size={18} />}
            <span>
              <strong>{policy[id][0]}</strong>
              <small>{policy[id][1]}</small>
            </span>
            {mode === id && <Check size={17} />}
          </button>
        ))}
      </div>
      {device.approved && <p className="muted">更改验证方式后，此设备需重新登录。</p>}
      <button
        className="primary"
        disabled={busy || device.mode === mode || device.unavailable}
        onClick={() => save(mode)}
      >
        {device.approved ? '保存验证方式' : '确认授权'}
      </button>
    </div>
  )
}

export function RemoteDevices({ refresh, awake }: { refresh: () => void; awake?: PowerStatus }) {
  const [info, setInfo] = useState<RemoteInfo>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [entryFresh, verifyEntry] = useState(false)
  const devices = useDeviceList(info, busy, policy)
  const [retry, retryNow] = useState(0)
  useEffect(() => {
    if (busy) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      if (!document.hidden) {
        try {
          const data = await api<RemoteInfo>('remote/info')
          if (active) {
            setInfo(data)
            verifyEntry(true)
          }
        } catch {
          if (active) {
            verifyEntry(false)
            setError('无法连接星轨服务。请在电脑上检查运行状态。')
          }
        }
      }
      if (active) timer = setTimeout(check, 6000)
    }
    void check()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [busy, retry])
  const update = async (action: string, device?: string, mode?: Verification) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const data = await api<RemoteInfo>('remote/' + action, { device, mode, account: info?.account })
      setInfo(data)
      verifyEntry(true)
      devices.end()
      refresh()
    } catch (e) {
      verifyEntry(false)
      setError((e as Error).message || '操作未完成，请重试。')
    } finally {
      setBusy(false)
    }
  }
  if (!info && !error) return <Spinner label="正在检测 Tailscale 设备" />
  const { device, revoking } = devices
  return (
    <div className="outside">
      {error && (
        <div role="alert" className="form-error">
          {error}{' '}
          <button
            className="text-link"
            onClick={() => {
              setError('')
              retryNow((i) => i + 1)
            }}
          >
            重试
          </button>
        </div>
      )}
      {device ? (
        <DevicePolicy
          key={device.id}
          device={device}
          cancel={() => {
            devices.end()
            setError('')
          }}
          busy={busy}
          save={(mode) => void update('approve', device.id, mode)}
        />
      ) : (
        info && (
          <>
            {info.url && info.qr ? (
              <OutsideEntry
                info={info}
                fresh={entryFresh}
                blocked={!!(error || busy || devices.all || revoking)}
              />
            ) : info.state === 'ready' ? (
              <div className="remote-intro">
                <Network size={23} />
                <div>
                  <strong>通过 Tailscale 私网访问</strong>
                  <p>在手机和电脑上登录同一 Tailscale 账号。授权手机后，使用移动网络也能查看。</p>
                </div>
              </div>
            ) : (
              <div className="remote-intro">
                <Network size={23} />
                <div>
                  <strong>等待连接 Tailscale</strong>
                  <p>{networkError[info.state] || networkError.offline}</p>
                  <a
                    href="https://tailscale.com/download"
                    className="text-link"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    获取 Tailscale <ArrowUpRight size={13} />
                  </a>
                </div>
              </div>
            )}
            {info.error && <p className="form-error">无法打开私网地址，请重新连接 Tailscale。</p>}
            {devices.list}
            {devices.all || revoking ? (
              <div className="confirm dv-confirm" key={revoking?.id ?? 'all'}>
                <p>
                  将立即断开{revoking ? <bdi>「{revoking.label}」</bdi> : '所有外出设备'}
                  的会话。再次访问需要重新授权。
                </p>
                {revoking?.duplicate && (
                  <p>
                    {revoking.unavailable
                      ? '暂不可用'
                      : revoking.os + ' · ' + (revoking.online ? '在线' : '离线')}
                    。请核对同名设备，无法确认时请取消。
                  </p>
                )}
                <div className="button-row">
                  <button className="secondary" autoFocus disabled={busy} onClick={devices.end}>
                    取消
                  </button>
                  <button
                    className="primary danger"
                    disabled={busy}
                    onClick={() => void update(revoking ? 'revoke' : 'disable', revoking?.id)}
                  >
                    确认撤销
                  </button>
                </div>
              </div>
            ) : (
              <>
                {info.enabled && <PowerControl status={awake} />}
                <small className="notice">
                  <LockKeyhole size={14} />
                  仅限已授权的设备。请保持电脑开机、联网、未休眠，并持续运行星轨和 Tailscale。
                </small>
                <details className="help">
                  <summary>地址打不开或提示连接不安全</summary>
                  <p>
                    确认手机 Tailscale 已连接，并且当前设备和账号仍获授权。网址使用 HTTP，传输由 Tailscale
                    隧道加密。请直接打开上方地址，勿映射到公网。若登录失效，请在电脑上检查 Codex
                    账号或重新授权。
                  </p>
                </details>
                {info.enabled && (
                  <button className="stop-service" disabled={busy} onClick={devices.disable}>
                    <Unplug size={15} />
                    关闭全部外出访问
                  </button>
                )}
              </>
            )}
          </>
        )
      )}
    </div>
  )
}
