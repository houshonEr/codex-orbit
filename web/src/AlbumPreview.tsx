import { useLayoutEffect, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { useFeed } from './feed'
import { Close, Modal, Spinner } from './ui'
import { fullDate, type ArchiveItem } from './model'

type Props = {
  photo: ArchiveItem
  source: string
  title: string
  close: () => void
  denied: () => void
  pair?: boolean
}

// Only request the ordinary preview selected by the user. It can be smaller
// than the PNG, especially on a phone in data-saving mode.
export function AlbumPreview({ photo, source, title, close, denied, pair }: Props) {
  const { view, imageUrl } = useFeed()
  const path = imageUrl(photo.id, 'large')
  const [url, display] = useState('')
  const [failed, fail] = useState(false)
  const [large, zoom] = useState(false)
  useLayoutEffect(() => {
    const request = new AbortController()
    const reader = new FileReader()
    const timer = window.setTimeout(() => {
      request.abort()
      reader.abort()
      fail(true)
    }, 12000)
    const live = () => !request.signal.aborted && !document.hidden
    reader.onload = () => {
      if (live() && typeof reader.result === 'string') display(reader.result)
    }
    reader.onerror = () => {
      if (live()) fail(true)
    }
    reader.onloadend = () => clearTimeout(timer)
    void fetch(path, {
      headers: { 'X-Orbit-View': view },
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: request.signal,
    })
      .then(async (response) => {
        if (!live()) return
        if ([401, 403, 404, 409].includes(response.status)) {
          clearTimeout(timer)
          request.abort()
          denied()
          return
        }
        if (!response.ok || !/^image\/(jpeg|webp|png)\b/i.test(response.headers.get('content-type') || ''))
          throw new Error()
        const blob = await response.blob()
        if (live()) reader.readAsDataURL(blob)
      })
      .catch(() => {
        clearTimeout(timer)
        if (live()) fail(true)
      })
    return () => {
      clearTimeout(timer)
      request.abort()
      reader.abort()
    }
  }, [path, view])
  return (
    <Modal label="核对图片" className="ae-editor ae-preview" close={close}>
      <section>
        <header>
          <div>
            <small>{source}</small>
            <h2>{photo.name}</h2>
          </div>
          <Close label="关闭预览" action={close} />
        </header>
        <div
          className="ae-canvas"
          data-zoom={large}
          style={{ aspectRatio: large ? undefined : photo.snapshot.width + ' / ' + photo.snapshot.height }}
          tabIndex={0}
          role="region"
          aria-label="图片预览"
        >
          {failed ? (
            <p role="alert">暂时看不到预览，请返回后重试。</p>
          ) : url ? (
            <img alt={photo.name} src={url} draggable={false} onError={() => fail(true)} />
          ) : (
            <Spinner label="正在读取预览" />
          )}
        </div>
        <div className="ae-preview-meta">
          <b>{title}</b>
          <span>{fullDate(photo.snapshot.captured)}</span>
          <span>
            {large ? '可滚动查看细节，' : '当前显示预览图，'}
            {pair ? '离线对比' : '图册'}使用归档原图。
          </span>
        </div>
        <footer>
          <button
            className="secondary"
            onClick={() => zoom(!large)}
            disabled={failed || !url}
            aria-pressed={large}
          >
            {large ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            {large ? '适应窗口' : '放大预览'}
          </button>
          <button className="primary" onClick={close}>
            {pair ? '返回核对' : '返回排序'}
          </button>
        </footer>
      </section>
    </Modal>
  )
}
