import { HttpError, type Board, type Task } from './model'

export type BoardVersion = { data: Board; tag: string }

type Transition = {
  base: string
  size: number
  fields: Omit<Board, 'tasks'>
  keepArchive?: boolean
  pieces: (Task | [number, number])[]
}

// Only reuse rows from this component's in-memory, account-scoped baseline.
// The server always supplies the new order, so additions and removals need no local sorting.
function expand(patch: Transition, previous: BoardVersion): Board {
  const before = previous.data
  if (
    patch.base !== previous.tag ||
    patch.fields.view !== before.view ||
    !Array.isArray(patch.fields.projects) ||
    !Array.isArray(patch.pieces) ||
    !Number.isSafeInteger(patch.size) ||
    patch.size < 0 ||
    patch.size > before.tasks.length + patch.pieces.length
  )
    throw new Error('无法匹配历史版本')

  const tasks: Task[] = []
  for (const piece of patch.pieces) {
    if (!Array.isArray(piece)) {
      if (!piece?.id || typeof piece.rev !== 'string') throw new Error('任务数据不完整')
      tasks.push(piece)
      continue
    }
    const [start, count] = piece
    if (
      piece.length !== 2 ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(count) ||
      start < 0 ||
      count < 1 ||
      start + count > before.tasks.length ||
      tasks.length + count > patch.size
    )
      throw new Error('任务位置已更改')
    for (let i = start; i < start + count; i++) tasks.push(before.tasks[i])
  }
  if (tasks.length !== patch.size || new Set(tasks.map((t) => t.id)).size !== tasks.length)
    throw new Error('任务数量不匹配')
  if (patch.keepArchive && !previous.data.archive) throw new Error('缺少对应图片档案')
  return { ...patch.fields, ...(patch.keepArchive && { archive: previous.data.archive }), tasks }
}

export async function readBoard(
  url: string,
  view: string,
  previous: BoardVersion | null,
  signal: AbortSignal,
  dialogue?: (status: string) => void,
): Promise<BoardVersion | null> {
  const baseline = previous?.tag && (previous.data.view || '') === view ? previous : null
  const response = await fetch(url, {
    headers: {
      ...(baseline ? { 'If-None-Match': baseline.tag, 'X-Orbit-Delta': '1' } : {}),
      ...(view ? { 'X-Orbit-View': view } : {}),
    },
    cache: 'no-store',
    signal,
  })
  if (response.status === 304 && baseline) {
    dialogue?.(response.headers.get('X-Orbit-Dialogue') || '')
    return null
  }
  if (!response.ok) throw new HttpError('无法同步任务', response.status)
  dialogue?.(response.headers.get('X-Orbit-Dialogue') || '')
  const tag = response.headers.get('ETag') || ''
  if (response.headers.get('X-Orbit-Delta') === '1') {
    if (!baseline) throw new Error('缺少完整历史')
    try {
      return { data: expand(await response.json(), baseline), tag }
    } catch {
      // A stale or incomplete transition is recovered once, with a fresh authorized snapshot.
      if (signal.aborted) throw signal.reason
      return readBoard(url, view, null, signal, dialogue)
    }
  }
  const data: Board = await response.json()
  if ((data.view || '') !== view) throw new HttpError('账号已更改', 409)
  if (!Array.isArray(data.projects) || !Array.isArray(data.tasks)) throw new Error('任务数据不完整')
  return { data, tag }
}
