import { ArrowLeft, Clock3, Database, FileSearch, Link2Off, RefreshCw, WifiOff } from 'lucide-react'
import { when } from './model'
import { Close, Modal } from './ui'
import './TaskRecovery.css'

type Props = {
  invalid: boolean
  offline: boolean
  warning: boolean
  missing: boolean
  auto: boolean
  last: number
  busy: boolean
  checking: boolean
  retry: () => void
  close: () => void
}

// Keep this dialog independent of the address, task and account details.
function message({ invalid, offline, warning, missing }: Props) {
  if (invalid)
    return {
      Icon: Link2Off,
      title: '任务链接格式有误',
      text: '请在电脑上打开原任务详情，重新扫描二维码，或复制完整的任务链接。',
    }
  if (offline)
    return {
      Icon: WifiOff,
      title: '暂时无法同步看板',
      text: '请检查网络，并确认电脑上的星轨仍在运行。恢复连接后再核对这轮任务。',
    }
  if (warning || missing)
    return {
      Icon: Database,
      title: warning ? '暂时无法读取任务记录' : '暂未找到 Codex 数据',
      text: '请先在电脑上确认 Codex 记录可以正常打开，再重新同步看板。',
    }
  return {
    Icon: FileSearch,
    title: '暂未找到这轮任务',
    text: '任务可能还没同步，或当前账号无法查看。请确认电脑上使用的是原来的账号和工作区。',
  }
}

export function TaskRecovery(props: Props) {
  const { invalid, offline, warning, missing, auto, last, busy, checking, retry, close } = props
  const { Icon, title, text } = message(props)
  return (
    <Modal label="任务链接" className="popup task-recovery" close={close}>
      <header>
        <span className="eyebrow">
          <i className="strokes" />
          任务链接
        </span>
        <Close action={close} label="关闭任务链接提示" />
      </header>
      <section role="status" aria-atomic="true">
        <div className="tr-symbol" aria-hidden>
          <Icon size={27} />
        </div>
        <h2>{title}</h2>
        <p>{text}</p>
      </section>
      {!invalid && (
        <div className="tr-sync">
          <Clock3 size={15} />
          <span>{auto ? '自动同步已开启' : '自动同步已暂停'}</span>
          {!offline && !warning && !missing && !!last && <span>上次核对 {when(last, true)}</span>}
        </div>
      )}
      <footer>
        <button type="button" className={invalid ? 'primary' : 'secondary'} onClick={close}>
          <ArrowLeft size={16} />
          返回看板
        </button>
        {!invalid && (
          <button type="button" className="primary" onClick={retry} disabled={checking || busy}>
            <RefreshCw size={16} className={busy ? 'spin' : undefined} />
            {busy ? '正在同步' : '重新同步'}
          </button>
        )}
      </footer>
    </Modal>
  )
}
