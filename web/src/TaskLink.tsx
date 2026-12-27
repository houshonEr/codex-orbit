import { useEffect, useState } from 'react'
import { Check, Copy, Smartphone } from 'lucide-react'
import { useFeed } from './feed'
import { copyText, type Task } from './model'
import { Close, Modal, Spinner } from './ui'

type Link = { url: string; qr: string }

export default function TaskLink({ task, close }: { task: Task; close: () => void }) {
  const { api } = useFeed()
  const [link, setLink] = useState<Link>()
  const [error, fail] = useState('')
  const [retry, again] = useState(0)
  const [copy, setCopy] = useState<'idle' | 'done' | 'error'>('idle')
  useEffect(() => {
    const controller = new AbortController()
    fail('')
    setLink(undefined)
    api<Link>('mobile-link/' + task.id, undefined, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setLink(value)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message || '暂时无法获取外出地址')
      })
    return () => controller.abort()
  }, [task.id, api, retry])
  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), 2200)
    return () => clearTimeout(timer)
  }, [copy])

  return (
    <Modal label="在手机上查看" className="popup task-link-popup" close={close}>
      <div className="popup-inside">
        <header>
          <h2>
            <Smartphone size={19} /> 在手机上查看
          </h2>
          <Close action={close} label="关闭任务二维码" />
        </header>
        <p className="link-subject">
          <span>第 {task.number} 轮</span>
          {task.title}
        </p>
        {link ? (
          <>
            <img className="link-qr" alt="当前任务的外出访问二维码" src={link.qr} width="198" height="198" />
            <p>已授权的手机连接 Tailscale 后扫码，即可打开这轮任务。</p>
            <button
              className="primary"
              onClick={async () => setCopy((await copyText(link.url)) ? 'done' : 'error')}
            >
              {copy === 'done' ? <Check size={15} /> : <Copy size={15} />}
              {copy === 'done' ? '已复制链接' : copy === 'error' ? '复制失败，请重试' : '复制任务链接'}
            </button>
            <small>链接不包含登录凭据，不会授权新设备。</small>
          </>
        ) : error ? (
          <>
            <p className="form-error" role="alert">
              {error}
            </p>
            <button className="secondary" onClick={() => again((n) => n + 1)}>
              重试
            </button>
          </>
        ) : (
          <Spinner label="正在检查外出访问" />
        )}
      </div>
    </Modal>
  )
}
