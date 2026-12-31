import { useEffect, useRef, useState } from 'react'
import {
  CircleAlert,
  Clock3,
  ListChecks,
  ListTodo,
  MessageSquare,
  MonitorSmartphone,
  RefreshCw,
  ScanLine,
  SquareTerminal,
} from 'lucide-react'
import { fullDate, when } from './model'
import './UpgradeReview.css'

const counts = ['running', 'queued', 'waiting', 'paused', 'grants', 'messages'] as const
export type Upgrade = Record<(typeof counts)[number], number> & {
  desktop: boolean
  terminal: boolean
  unknown: boolean
  terminalReview?: string
}
type Sample =
  | { state: 'reading' | 'failed' | 'unavailable' }
  | { state: 'stale'; at?: number }
  | { state: 'done'; at: number; tick: number; upgrade?: Upgrade; warning: boolean }
const lifetime = 30000
const visible = () => !document.hidden && document.visibilityState === 'visible'
const elapsed = (at: number, tick: number) => Math.max(Date.now() - at, performance.now() - tick)

// The initial read, integrity check and manual refresh all use the existing
// local status request. A backgrounded or delayed response must not rearm it.
export function useUpgradeReview(unavailable: boolean) {
  const [sample, set] = useState<Sample>({ state: 'reading' })
  const generation = useRef(0)
  useEffect(() => {
    if (unavailable) {
      generation.current++
      set({ state: 'stale' })
    }
  }, [unavailable])
  useEffect(() => {
    const leave = () => {
      generation.current++
      set((prev) => ({ state: 'stale', at: 'at' in prev ? prev.at : undefined }))
    }
    const show = (e: PageTransitionEvent) => {
      if (e.persisted) leave()
    }
    document.addEventListener('visibilitychange', leave)
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', show)
    window.addEventListener('offline', leave)
    window.addEventListener('blur', leave)
    return () => {
      document.removeEventListener('visibilitychange', leave)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', show)
      window.removeEventListener('offline', leave)
      window.removeEventListener('blur', leave)
    }
  }, [])
  useEffect(() => {
    if (sample.state !== 'done') return
    const timer = window.setTimeout(
      () => set((prev) => (prev === sample ? { state: 'stale', at: sample.at } : prev)),
      Math.max(0, Math.ceil(lifetime - elapsed(sample.at, sample.tick))),
    )
    return () => window.clearTimeout(timer)
  }, [sample])
  function start() {
    const id = ++generation.current,
      at = Date.now(),
      tick = performance.now(),
      foreground = visible() && !unavailable
    set({ state: 'reading' })
    return (result?: { upgrade?: Upgrade; warning: boolean }) => {
      if (generation.current !== id) return
      if (!result) set({ state: 'failed' })
      else if (!foreground || !visible() || elapsed(at, tick) >= lifetime) set({ state: 'stale', at })
      else set({ state: 'done', at, tick, upgrade: result.upgrade, warning: result.warning })
    }
  }
  return { sample: unavailable ? { state: 'unavailable' as const } : sample, start }
}

const valid = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0
function assess(sample: Sample) {
  if (sample.state !== 'done') return sample.state
  const u = sample.upgrade
  if (u === undefined) return 'legacy'
  if (
    !u ||
    sample.warning !== false ||
    u.unknown !== false ||
    u.terminalReview !== undefined ||
    typeof u.desktop !== 'boolean' ||
    typeof u.terminal !== 'boolean' ||
    !counts.every((key) => valid(u[key])) ||
    u.waiting > u.running
  )
    return 'unknown'
  return u.terminal || u.desktop || counts.some((key) => u[key] > 0) ? 'active' : 'clear'
}
const notices = {
  unavailable: ['暂时无法核对，先保留旧服务', '任务看板同步异常。请等同步恢复后再点「重新核对」。'],
  active: ['星轨仍在使用，先保留旧服务', '重启可能打断以下活动。各项可能重叠，请逐项核对。'],
  clear: [
    '本次未发现占用',
    '只反映采样时的星轨活动。请另行确认电脑上的 Codex 任务，备份后在退出前再查一次。',
  ],
  unknown: ['核对不完整，先保留旧服务', '仅列出已知活动。请回到原端确认并重新核对。'],
  failed: ['读取失败，先保留旧服务', '无法确认当前活动。请检查本机服务后重新核对。'],
  legacy: ['当前服务未提供活动清单', '先保留旧服务，手动核对执行队列、控制连接、临时授权和留言。'],
  stale: ['结果已失效，请重新核对', '离开前台、断网或超过 30 秒后，需要重新读取当前活动。'],
  reading: ['正在核对本机活动', '仅读取当前状态，不会退出服务或更改授权。'],
}

function terminalAdvice(data: Upgrade) {
  if (data.terminal !== true || data.unknown !== true) return
  switch (data.terminalReview) {
    case 'offline':
      return ['共享终端已离线', '任务可能仍在执行。请在电脑原终端核对进度和待办，确认空闲后再关闭终端共享。']
    case 'opening':
      return ['共享终端正在启动', '请等启动完成，再查看电脑原终端。已有任务时，先等任务结束。']
    case 'closing':
      return ['正在关闭终端共享', '请等待电脑确认关闭，稍后再点「重新核对」。无需重复关闭。']
    case 'stale':
      return [
        '共享终端状态未更新',
        '请先保留终端窗口。稍后点「重新核对」，仍无法确认时请在电脑原终端查看进度。',
      ]
    case 'unverified':
      return ['无法核实共享终端', '请回到原终端与「远程控制」核对连接和任务。确认前请保留旧服务。']
  }
}

function Groups({ data }: { data: Upgrade }) {
  const count = (n: number) => valid(n) && n > 0
  const work = count(data.running) || count(data.waiting) || count(data.queued) || count(data.paused)
  const access = data.terminal === true || data.desktop === true || count(data.grants)
  const messages = count(data.messages)
  const terminal = terminalAdvice(data)
  if (!work && !access && !messages) return null
  return (
    <div className="ur-groups">
      {work && (
        <div>
          <h4>
            <ListTodo size={16} />
            任务与队列
          </h4>
          <div className="ur-metrics">
            {count(data.running) && <span>执行中 {data.running} 项</span>}
            {count(data.waiting) && (
              <span>
                {valid(data.running) && data.waiting <= data.running ? '其中' : ''}待审批或答复 {data.waiting}{' '}
                项
              </span>
            )}
            {count(data.queued) && <span>排队 {data.queued} 项</span>}
            {count(data.paused) && <span>暂停队列 {data.paused} 个项目</span>}
          </div>
          <p>请核对「执行与队列」「审批与待办」。重启会清空星轨队列及暂停状态。</p>
        </div>
      )}
      {access && (
        <div>
          <h4>
            <MonitorSmartphone size={16} />
            连接与临时授权
          </h4>
          <div className="ur-metrics">
            {data.terminal === true && <span>共享终端</span>}
            {data.desktop === true && <span>桌面接管</span>}
            {count(data.grants) && <span>临时授权 {data.grants} 项</span>}
          </div>
          <p>请先约定退出时间。重启会中断接管，临时授权失效。不计长期信任与设备验证。</p>
          {terminal && (
            <div className="ur-terminal">
              <SquareTerminal size={17} aria-hidden />
              <div>
                <strong>{terminal[0]}</strong>
                <p>{terminal[1]}</p>
              </div>
            </div>
          )}
        </div>
      )}
      {messages && (
        <div>
          <h4>
            <MessageSquare size={16} />
            下一轮留言
          </h4>
          <div className="ur-metrics">
            <span>待核对 {data.messages} 条</span>
          </div>
          <p>重启会中断跟踪，原对话中仍可能有排队留言。请先核对是否送达，避免重复发送。</p>
        </div>
      )}
    </div>
  )
}

export function UpgradeReview({
  sample,
  busy,
  refresh,
}: {
  sample: Sample
  busy: boolean
  refresh: () => void
}) {
  const state = assess(sample)
  const [title, hint] = notices[state]
  const Icon = state === 'clear' ? ScanLine : state === 'reading' || state === 'stale' ? Clock3 : CircleAlert
  const at = 'at' in sample ? sample.at : undefined
  return (
    <section className="ur-panel" data-state={state} aria-label="升级前检查">
      <div className="ur-top">
        <div>
          <h3>
            <ListChecks size={18} />
            升级前检查
          </h3>
          {at ? (
            <time title={fullDate(at)}>
              本机采样 {when(at, true)}
              {state === 'stale' ? ' · 已过期' : ''}
            </time>
          ) : (
            <small>本机只读检查</small>
          )}
        </div>
        <button className="secondary" disabled={busy || state === 'unavailable'} onClick={refresh}>
          <RefreshCw size={15} className={state === 'reading' ? 'spin' : undefined} />
          重新核对
        </button>
      </div>
      <div className="ur-summary" role="status">
        <Icon size={17} />
        <div>
          <strong>{title}</strong>
          <p>{hint}</p>
        </div>
      </div>
      {sample.state === 'done' && !!sample.upgrade && <Groups data={sample.upgrade} />}
    </section>
  )
}
