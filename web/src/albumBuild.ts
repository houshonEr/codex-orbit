import { albumFile, maxPages, maxPngBytes, type AlbumPage } from './albumPage'
import type { ArchiveItem, Board } from './model'

const token = (id: string) => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id)
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const invalid = '图片无法核实，请重新选择。'
const changed = '所选快照或访问权限已变化，请重新核对。'
const over = '图片合计超过 24 MiB，请减少选择。'
const stopped = '已取消生成图册。'
class AlbumError extends Error {}

export function isAlbumChanged(error: unknown): boolean {
  return error instanceof AlbumError && error.message === changed
}

function unique<T extends { id: string }>(list: T[]) {
  const items = new Map<string, T | undefined>()
  for (const p of list) items.set(p.id, items.has(p.id) ? undefined : p)
  return items
}

export function albumStamp(p: ArchiveItem) {
  const s = p.snapshot
  return JSON.stringify([
    p.id,
    p.project,
    p.task,
    p.role,
    s.series,
    s.digest,
    s.captured,
    s.origin,
    s.version,
    s.width,
    s.height,
  ])
}

// Export is scoped to the same visible archive as the gallery, never a source
// file or a preview. A second row with the same ID makes that ID ambiguous.
export function albumItems(board: Board, view: string): ArchiveItem[] {
  if (!token(view) || board.view !== view || board.warning || !board.archive || board.archive.warning)
    return []
  const projects = unique(board.projects)
  const tasks = unique(board.tasks)
  const items = unique(board.archive.items)
  return board.archive.items.filter((p) => {
    const t = tasks.get(p.task)
    const s = p.snapshot
    return (
      p.role === 'result' &&
      token(p.id) &&
      token(p.task) &&
      (token(p.project) || p.project === 'unassigned') &&
      items.get(p.id) === p &&
      !!projects.get(p.project) &&
      !!t &&
      t.project === p.project &&
      positive(t.number) &&
      !!s &&
      token(s.series) &&
      token(s.digest) &&
      ['auto', 'baseline', 'watch', 'manual'].includes(s.origin) &&
      [s.width, s.height, s.version, s.captured].every(positive) &&
      s.width * s.height <= 28_000_000
    )
  })
}

function selection(images: ArchiveItem[], board: Board, view: string) {
  const available = unique(albumItems(board, view))
  const tasks = unique(board.tasks)
  return Array.from(images, (p) => {
    const item = available.get(p.id)
    if (!item || albumStamp(item) !== albumStamp(p)) throw new AlbumError(changed)
    available.delete(p.id)
    const { width, height, version } = item.snapshot
    return {
      id: item.id,
      stamp: albumStamp(item),
      turn: tasks.get(item.task)!.number,
      width,
      height,
      version,
    }
  })
}

async function readBytes(response: Response, left: number, signal: AbortSignal) {
  const body = response.body
  const length = response.headers.get('content-length')
  const size = length === null ? undefined : Number(length)
  const error =
    response.status !== 200 || response.redirected
      ? changed
      : !body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png'
        ? invalid
        : size !== undefined && size > left
          ? over
          : size !== undefined && !positive(size)
            ? invalid
            : ''
  if (error || !body || signal.aborted) {
    void body?.cancel().catch(() => {})
    throw new AlbumError(error || stopped)
  }
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  let bytes = new Uint8Array(size ?? Math.min(65536, left))
  let used = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (signal.aborted) throw new AlbumError(stopped)
      if (done) break
      const next = used + value.byteLength
      if (next > left) throw new AlbumError(over)
      if (size !== undefined && next > size) throw new AlbumError(invalid)
      if (next > bytes.length) {
        const bigger = new Uint8Array(Math.min(left, Math.max(next, bytes.length * 2)))
        bigger.set(bytes)
        bytes = bigger
      }
      bytes.set(value, used)
      used = next
    }
    if (size !== undefined && size !== used) throw new AlbumError(invalid)
    return bytes.subarray(0, used)
  } catch (error) {
    cancel()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

// The archive encoder emits a single 8-bit RGBA frame, without ancillary
// chunks. Reject other image types, embedded metadata and trailing data.
function verify(bytes: Uint8Array, width: number, height: number) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (i: number) => d.getUint32(i)
  if (
    bytes.length < 57 ||
    word(0) !== 0x89504e47 ||
    word(4) !== 0x0d0a1a0a ||
    word(8) !== 13 ||
    word(12) !== 0x49484452 ||
    word(16) !== width ||
    word(20) !== height ||
    word(24) !== 0x08060000 ||
    bytes[28] !== 0
  )
    throw new AlbumError(invalid)
  let offset = 33,
    data = false
  while (offset + 12 <= bytes.length) {
    const length = word(offset),
      type = word(offset + 4)
    offset += 12 + length
    if (
      type === 0x49454e44 &&
      data &&
      length === 0 &&
      offset === bytes.length &&
      word(offset - 4) === 0xae426082
    )
      return
    if (type !== 0x49444154) break
    if (length) data = true
  }
  throw new AlbumError(invalid)
}

function dataURL(bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const stop = () => reader.abort()
    signal.addEventListener('abort', stop, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', stop)
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new AlbumError(invalid))
    }
    reader.readAsDataURL(new Blob([bytes], { type: 'image/png' }))
  })
}

async function readPage(
  item: ReturnType<typeof selection>[number],
  left: number,
  view: string,
  url: (p: string) => string,
  signal: AbortSignal,
) {
  const response = await fetch(url('archive/file/' + item.id), {
    headers: { 'X-Orbit-View': view },
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    signal,
  })
  const bytes = await readBytes(response, left, signal)
  const { width, height, version, turn } = item
  verify(bytes, width, height)
  const data = await dataURL(bytes, signal)
  if (signal.aborted) throw new AlbumError(stopped)
  const image = new Image()
  const stop = () => image.removeAttribute('src')
  signal.addEventListener('abort', stop, { once: true })
  try {
    image.src = data
    await image.decode()
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw new AlbumError(invalid)
    return { page: { data, width, height, version, turn }, bytes: bytes.length }
  } catch {
    throw new AlbumError(invalid)
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

export async function buildAlbum(
  images: ArchiveItem[],
  board: Board,
  view: string,
  url: (p: string) => string,
  labels: boolean,
  signal: AbortSignal,
  progress: (done: number) => void,
  render: typeof albumFile = albumFile,
): Promise<Blob> {
  try {
    if (signal.aborted) throw new AlbumError(stopped)
    if (!Array.isArray(images) || !images.length || images.length > maxPages)
      throw new AlbumError('请选择 1 至 12 张成果快照。')
    const selected = selection(images, board, view)
    const initial = JSON.stringify(selected)
    const pages: AlbumPage[] = []
    let left = maxPngBytes
    for (const item of selected) {
      if (!left) throw new AlbumError(over)
      const controller = new AbortController()
      const stop = () => controller.abort()
      const canceled = new Promise<never>((_, reject) =>
        controller.signal.addEventListener(
          'abort',
          () => reject(new AlbumError(signal.aborted ? stopped : '读取快照超时，请检查连接后重试。')),
          { once: true },
        ),
      )
      signal.addEventListener('abort', stop, { once: true })
      const timeout = setTimeout(stop, 30000)
      try {
        const result = await Promise.race([readPage(item, left, view, url, controller.signal), canceled])
        if (signal.aborted) throw new AlbumError(stopped)
        left -= result.bytes
        pages.push(result.page)
      } finally {
        clearTimeout(timeout)
        signal.removeEventListener('abort', stop)
      }
      progress(pages.length)
      if (signal.aborted) throw new AlbumError(stopped)
      if (initial !== JSON.stringify(selection(images, board, view))) throw new AlbumError(changed)
    }
    return render(pages, labels)
  } catch (error) {
    if (signal.aborted) throw new AlbumError(stopped)
    if (error instanceof AlbumError) throw error
    throw new AlbumError('读取快照失败，请检查连接并重试。')
  }
}
