import { useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  Clipboard,
  HardDrive,
  Info as InfoIcon,
  Laptop,
  LockKeyhole,
  MonitorSmartphone,
  Network,
  Power,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unplug,
  Wrench,
  Wifi,
} from 'lucide-react'
import { api, copyText, getPref, pref, type Board, type Info, type Share, pad, when } from './model'
import { Brand, Close, Modal } from './ui'
import { RemoteDevices } from './Remote'
import { PowerControl } from './Power'
import { useFeed } from './feed'
import { ThemePreference } from './Theme'

export function Pair({ pairKey, connected }: { pairKey: string; connected: () => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (code: string) => {
    if (busy || !code) return
    setError('')
    setBusy(true)
    try {
      await api('pair', { code })
      connected()
    } catch {
      setError('配对码有误或已过期，请在电脑上重新生成。')
      setBusy(false)
    }
  }
  useEffect(() => {
    if (pairKey) void submit(pairKey)
  }, [pairKey])
  return (
    <main className="pair-page">
      <div className="pair-panel">
        <Brand />
        <div className="pair-art" />
        <h1>连接到电脑</h1>
        <p>在电脑看板打开「手机访问」，输入页面上的六位配对码。</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit(value)
          }}
        >
          <input
            autoComplete="one-time-code"
            type="text"
            inputMode="numeric"
            aria-label="六位配对码"
            placeholder="000000"
            maxLength={6}
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
          />
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          <button disabled={value.length !== 6 || busy} type="submit" className="primary">
            {busy ? '正在配对…' : '配对并查看任务'}
          </button>
        </form>
        <small>
          <LockKeyhole size={13} />
          仅对可信设备开放，只读访问 8 小时。
        </small>
      </div>
    </main>
  )
}

export function Phone({
  initial,
  close,
  refresh,
}: {
  initial: Info
  close: () => void
  refresh: () => void
}) {
  const [outside, setOutside] = useState(!!initial.account && !initial.share?.ip)
  const [share, setShare] = useState<Share | undefined>(initial.share)
  const [addresses, setAddresses] = useState(initial.addresses || [])
  const [ip, choose] = useState(initial.share?.ip || addresses[0] || '')
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    let active = true
    const poll = async () => {
      try {
        const info = await api<Info>('info')
        if (!active) return
        setShare(info.share)
        setAddresses(info.addresses || [])
        choose((current) => current || info.addresses?.[0] || '')
      } catch {
        if (active) setError('无法连接本地服务。')
      }
    }
    if (busy || outside) return
    void poll()
    const check = setInterval(poll, 2400)
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => {
      active = false
      clearInterval(check)
      clearInterval(clock)
    }
  }, [busy, outside])
  async function toggle(enable: boolean) {
    setError('')
    setBusy(true)
    try {
      const next = await api<Share>(enable ? 'share' : 'share/end', { ip })
      setShare(enable ? next : undefined)
      setNow(Date.now())
      refresh()
    } catch (e) {
      setError((e as Error).message || '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  const expires = Math.max(0, Math.ceil(((share?.expires || 0) - now) / 1000))
  const active = !!share?.ip
  const qr = share?.qr && expires && share.ip === ip
  const url = share?.ip ? `http://${share.ip}:${share.port}/` : ''
  return (
    <Modal label="手机访问" className={'popup phone-popup' + (outside ? ' outside-popup' : '')} close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <Smartphone size={21} />
            手机访问
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body">
          {initial.account && (
            <nav className="transport-tabs" aria-label="连接方式">
              <button aria-pressed={outside} onClick={() => setOutside(true)}>
                <Network size={16} />
                外出访问
              </button>
              <button aria-pressed={!outside} onClick={() => setOutside(false)}>
                <Wifi size={16} />
                同一局域网
              </button>
            </nav>
          )}
          {initial.account && initial.account.state !== 'ready' ? (
            <p className="muted">请先在「账号与同步范围」中关联 Codex，再启用手机访问。</p>
          ) : outside ? (
            <RemoteDevices refresh={refresh} awake={initial.awake} />
          ) : (
            <>
              {!active && (
                <div className="connect-sketch">
                  <Laptop size={40} />
                  <span />
                  <Wifi size={21} />
                  <span />
                  <Smartphone size={32} />
                </div>
              )}
              <p className="muted">
                {qr
                  ? '用手机相机扫描二维码，也可以在手机浏览器输入下方地址和配对码。'
                  : '手机与电脑需连接同一可信网络。保持电脑和星轨服务运行，即可查看实时进展与历史记录。'}
              </p>
              {addresses.length > 0 ? (
                <label className="address">
                  <span>电脑网络地址</span>
                  <span className="select-input">
                    {ip}
                    <ChevronDown size={14} />
                    <select
                      value={ip}
                      disabled={busy}
                      onChange={(e) => choose(e.target.value)}
                      aria-label="电脑网络地址"
                    >
                      {addresses.map((address) => (
                        <option key={address}>{address}</option>
                      ))}
                    </select>
                  </span>
                </label>
              ) : (
                <div className="form-error">没有检测到可用的局域网地址，请先连接 Wi-Fi 或网线。</div>
              )}
              {qr && share && (
                <div className="qr-panel">
                  <img src={share.qr} alt="一次性手机配对二维码" width="176" height="176" />
                  <div className="qr-fields">
                    <small>一次性配对码</small>
                    <strong>
                      {share.pin.slice(0, 3)} {share.pin.slice(3)}
                    </strong>
                    <span>
                      {pad(Math.floor(expires / 60))}:{pad(expires % 60)} 后过期
                    </span>
                  </div>
                  <button
                    className="copy-url"
                    onClick={async () => {
                      const ok = await copyText(url)
                      setCopied(ok)
                      setTimeout(() => setCopied(false), 1800)
                    }}
                  >
                    {url}
                    {copied ? <Check size={15} /> : <Clipboard size={15} />}
                  </button>
                </div>
              )}
              {!!share?.paired && (
                <p className="paired">
                  <ShieldCheck size={17} />
                  已授权 {share.paired} 台设备 · 最长 8 小时
                </p>
              )}
              {active && !qr && !share?.paired && <p className="muted">请生成新的配对码。</p>}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="button-row">
                {active && (
                  <button disabled={busy} className="secondary" onClick={() => toggle(false)}>
                    <Unplug size={16} />
                    关闭访问
                  </button>
                )}
                <button disabled={!ip || busy} className="primary" onClick={() => toggle(true)}>
                  {qr ? <RefreshCw size={15} /> : <QrCode size={16} />}
                  {!active
                    ? '开启访问并生成二维码'
                    : ip !== share?.ip
                      ? '切换地址并重新配对'
                      : qr
                        ? '刷新配对码'
                        : '配对新设备'}
                </button>
              </div>
              <small className="notice">
                <LockKeyhole size={14} />
                配对设备可查看{initial.account ? '当前账号的' : '本机全部'}任务与图片。局域网 HTTP
                未加密，仅限可信网络。关闭访问会撤销所有局域网配对。
              </small>
              <details className="help">
                <summary>手机无法打开地址</summary>
                <p>
                  优先选择与手机同一网段的地址，检查两台设备是否在同一 Wi-Fi
                  或局域网，路由器是否启用了访客隔离。若系统防火墙弹出提示，请只对可信的专用网络允许访问。二维码
                  5 分钟内有效，使用一次即失效。
                </p>
              </details>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function Preferences({
  maintenance,
  storage,
  info,
  last,
  board,
  close,
  stop,
  phone,
  refresh,
  auto,
  setAuto,
}: {
  maintenance?: () => void
  storage?: () => void
  info: Info
  last: number
  board: Board
  close: () => void
  stop: () => void
  phone: () => void
  refresh: () => void
  auto: boolean
  setAuto: (v: boolean) => void
}) {
  const { computer, lite, toggleLite } = useFeed()
  const [compact, setCompact] = useState(() => !!getPref('compact', false))
  const [confirm, ask] = useState(false)
  const [error, setError] = useState('')
  const local = info.role === 'local'
  async function off() {
    try {
      await api(local ? 'stop' : 'logout', {})
      stop()
    } catch {
      setError('操作未完成，请检查本机服务。')
    }
  }
  return (
    <Modal className="popup" label="同步设置" close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <HardDrive size={20} />
            同步设置
          </h2>
          <Close action={close} />
        </header>
        <div className="popup-body preferences">
          <div className="data-info">
            <div>
              <b>
                {local
                  ? computer
                    ? '本机全部'
                    : info.account
                      ? '当前 Codex 账号'
                      : '本机 Codex'
                  : info.transport === 'tailnet'
                    ? 'Tailscale 外出访问'
                    : '已配对的电脑'}
              </b>
              <span className="mono">v{info.version}</span>
            </div>
            <p>
              {board.threads} 个主对话 · {board.tasks.length} 轮任务
            </p>
            <p>
              {board.mode === 'missing'
                ? '未找到本地记录'
                : board.warning
                  ? '读取异常，正在重试'
                  : '数据源 ' + (board.mode === 'empty' ? '暂无记录' : board.mode.toUpperCase())}{' '}
              · {last ? '最近检查于 ' + when(last, true) : '等待连接'}
            </p>
          </div>
          <div className="preference">
            <div>
              <strong>自动同步</strong>
              <p>页面可见时每 4 秒检查一次</p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-label="自动同步"
              aria-checked={auto}
              onClick={() => setAuto(!auto)}
            >
              <i />
            </button>
          </div>
          <ThemePreference />
          {!local && (
            <div className="preference">
              <div>
                <strong>省流量模式</strong>
                <p>用小图浏览和对照，手动下载仍为原尺寸。</p>
              </div>
              <button
                className="switch"
                role="switch"
                aria-label="省流量模式"
                aria-checked={lite}
                onClick={toggleLite}
              >
                <i />
              </button>
            </div>
          )}
          <div className="preference">
            <div>
              <strong>紧凑布局</strong>
              <p>收紧卡片与列表间距，保留触控区域。</p>
            </div>
            <button
              className="switch"
              role="switch"
              aria-label="紧凑布局"
              aria-checked={compact}
              onClick={() => {
                document.documentElement.dataset.density = compact ? 'comfortable' : 'compact'
                pref('compact', !compact)
                setCompact(!compact)
              }}
            >
              <i />
            </button>
          </div>
          {storage && (
            <button className="storage-setting" onClick={storage}>
              <HardDrive size={17} />
              <strong>成果存储</strong>
              <span>{board.archive?.items.length} 个版本</span>
              <ChevronDown size={16} />
            </button>
          )}
          {maintenance && (
            <button className="storage-setting" onClick={maintenance}>
              <Wrench size={17} />
              <strong>维护中心</strong>
              <span>备份与升级</span>
              <ChevronDown size={16} />
            </button>
          )}
          {local && <PowerControl status={info.awake} />}
          <div className="button-row">
            <button
              className="secondary"
              onClick={() => {
                refresh()
                close()
              }}
            >
              <RefreshCw size={15} />
              立即同步
            </button>
            {local && (
              <button className="secondary" onClick={phone}>
                <MonitorSmartphone size={17} />
                手机访问
              </button>
            )}
          </div>
          <div className="about-note">
            <InfoIcon size={16} />
            <p>
              {info.view || (info.account && !computer)
                ? '仅显示当前账号和工作区在这台电脑上的记录。'
                : '查看本机全部记录，可能含有之前登录的其他账号。'}
              每轮请求计为一项任务。收藏只保存在当前浏览器中。
            </p>
          </div>
          <details className="help">
            <summary>如何判断进展和改动</summary>
            <p>
              进展来自 Codex
              公开的过程说明。长时间没有新活动或后续已开启新一轮的运行记录会标为“待确认”。已完成表示这一轮已返回，不代表所有目标都达成。文件增减统计限于
              Codex 记录的补丁，逐次累计，不代表 Git 净变化。有快照时优先显示对应版本，其余图片取自当前文件。
            </p>
          </details>
          {error && <p className="form-error">{error}</p>}
          {confirm ? (
            <div className="confirm">
              <p>
                {local
                  ? '停止后，电脑和已配对手机均无法继续查看。再次启动程序即可恢复。'
                  : info.transport === 'tailnet'
                    ? '退出后本次会话失效。请在电脑上管理或撤销设备授权。'
                    : '退出后需要在电脑上重新配对。'}
              </p>
              <div className="button-row">
                <button className="secondary" onClick={() => ask(false)}>
                  取消
                </button>
                <button className="primary danger" onClick={off}>
                  {local ? '确认停止' : '确认退出'}
                </button>
              </div>
            </div>
          ) : (
            <button className="stop-service" onClick={() => ask(true)}>
              <Power size={14} />
              {local ? '停止本地服务' : '退出当前设备'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
