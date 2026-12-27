import { useEffect, useState } from 'react'
import { ChevronDown, PlugZap } from 'lucide-react'
import { api, date, when, type PowerStatus } from './model'

export function PowerControl({ status }: { status?: PowerStatus }) {
  const [current, setCurrent] = useState(status)
  const [hours, setHours] = useState(4)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => setCurrent(status), [status])
  if (!current?.supported) return null
  const set = async (amount: number) => {
    setBusy(true)
    setError('')
    try {
      setCurrent(await api<PowerStatus>('awake', { hours: amount }))
    } catch {
      setError('暂时无法修改，请重新打开设置。')
    } finally {
      setBusy(false)
    }
  }
  const active = !!current.until
  const until = active ? (date(current.until) === date(Date.now()) ? '' : '明天 ') + when(current.until) : ''
  return (
    <details className={'power-control' + (active ? ' on' : '')}>
      <summary>
        <PlugZap size={16} />
        <strong>临时保持唤醒</strong>
        <span>{active ? '开启至 ' + until : current.power ? '未开启' : '等待接电'}</span>
        <ChevronDown size={15} />
      </summary>
      <div>
        <p>
          仅接通电源时防止电脑自动休眠。屏幕仍可熄灭。断电、到时或退出星轨会自动结束，手动睡眠和合盖可能中断访问。
        </p>
        {active ? (
          <button className="secondary" disabled={busy} onClick={() => void set(0)}>
            结束保持唤醒
          </button>
        ) : (
          <div className="button-row">
            <label className="select-input">
              {hours} 小时 <ChevronDown size={14} />
              <select
                aria-label="保持唤醒时长"
                value={hours}
                disabled={busy}
                onChange={(e) => setHours(Number(e.target.value))}
              >
                {[1, 4, 8, 12].map((value) => (
                  <option key={value} value={value}>
                    {value} 小时
                  </option>
                ))}
              </select>
            </label>
            <button className="secondary" disabled={busy || !current.power} onClick={() => void set(hours)}>
              开启保持唤醒
            </button>
          </div>
        )}
        {(error || current.error === 'failed') && (
          <span className="form-error" role="alert">
            {error || '系统无法保持唤醒，请稍后重试。'}
          </span>
        )}
        {!current.power && <span>请连接电源，接电后可重新开启。</span>}
      </div>
    </details>
  )
}
