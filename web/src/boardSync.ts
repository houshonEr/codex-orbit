import { HttpError, type ArchiveItem, type ArchiveState, type Board, type Task } from './model'

export type BoardVersion = { data: Board; tag: string }

type RowDelta<T> = { size: number; pieces: (T | [number, number])[] }
type Transition = RowDelta<Task> & {
  base: string
  fields: Omit<Board, 'tasks'>
  keepArchive?: boolean
  archiveDelta?: RowDelta<ArchiveItem> & { fields: Omit<ArchiveState, 'items'> }
}

const archiveHeader = 'X-Orbit-Archive-Delta'

// The target size and order belong to this response. Retain only rows the
// server explicitly selected from the matching, in-memory baseline.
function rows<T extends { id: string }>(
  before: T[],
  { size, pieces }: RowDelta<T>,
  valid: (item: T) => boolean,
) {
  if (
    !Array.isArray(pieces) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > before.length + pieces.length
  )
    throw new Error('无法匹配历史版本')
  const items: T[] = []
  for (const piece of pieces) {
    if (!Array.isArray(piece)) {
      if (!piece?.id || !valid(piece) || items.length >= size) throw new Error('数据不完整')
      items.push(piece)
      continue
    }
    const [start, count] = piece
    if (
      piece.length !== 2 ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(count) ||
      start < 0 ||
      count < 1 ||
      start + count > before.length ||
      items.length + count > size
    )
      throw new Error('历史位置已更改')
    for (let i = start; i < start + count; i++) items.push(before[i])
  }
  if (items.length !== size || new Set(items.map((t) => t.id)).size !== items.length)
    throw new Error('记录数量不匹配')
  return items
}

const token = (value: string) => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value)
const positive = (value: number) => Number.isSafeInteger(value) && value > 0
function validPhoto(p: ArchiveItem) {
  const s = p.snapshot
  return (
    token(p.id) &&
    token(p.task) &&
    (p.project === 'unassigned' || token(p.project)) &&
    typeof p.name === 'string' &&
    Number.isFinite(p.time) &&
    ['result', 'review', 'input'].includes(p.role) &&
    !!s &&
    token(s.series) &&
    token(s.digest) &&
    ['auto', 'manual', 'baseline', 'watch'].includes(s.origin) &&
    [s.version, s.captured, s.width, s.height].every(positive)
  )
}

function expand(patch: Transition, previous: BoardVersion, archived: boolean): Board {
  const before = previous.data
  if (
    patch.base !== previous.tag ||
    patch.fields.view !== before.view ||
    !Array.isArray(patch.fields.projects) ||
    archived !== Object.hasOwn(patch, 'archiveDelta')
  )
    throw new Error('无法匹配历史版本')
  const tasks = rows(before.tasks, patch, (task) => typeof task.rev === 'string')
  if (archived) {
    const delta = patch.archiveDelta
    const fields = delta?.fields
    if (
      !fields ||
      !before.archive ||
      patch.fields.warning ||
      patch.fields.profileWarning ||
      fields.warning ||
      'archive' in patch.fields ||
      'keepArchive' in patch ||
      'items' in fields ||
      typeof fields.enabled !== 'boolean' ||
      typeof fields.review !== 'boolean' ||
      !Number.isSafeInteger(fields.bytes) ||
      fields.bytes < 0 ||
      !Number.isSafeInteger(fields.files) ||
      fields.files < 0 ||
      fields.files > delta.size
    )
      throw new Error('缺少对应图片档案')
    const items = rows(before.archive.items, delta, validPhoto)
    const owners = new Map(tasks.map((t) => [t.id, t.project]))
    const projects = new Set(patch.fields.projects.map((p) => p.id))
    if (
      items.some(
        (p) =>
          !p.project ||
          owners.get(p.task) !== p.project ||
          (p.project !== 'unassigned' && !projects.has(p.project)),
      )
    )
      throw new Error('快照归属已变化')
    return { ...patch.fields, tasks, archive: { ...fields, items } }
  }
  if (patch.keepArchive && !before.archive) throw new Error('缺少对应图片档案')
  return { ...patch.fields, ...(patch.keepArchive && { archive: before.archive }), tasks }
}

export async function readBoard(
  url: string,
  view: string,
  previous: BoardVersion | null,
  signal: AbortSignal,
  dialogue?: (status: string) => void,
): Promise<BoardVersion | null> {
  const baseline = previous?.tag && (previous.data.view || '') === view ? previous : null
  const catalog = baseline?.data.archive
  const acceptArchive =
    !!view &&
    !!catalog &&
    Array.isArray(catalog.items) &&
    !catalog.warning &&
    !baseline?.data.warning &&
    !baseline?.data.profileWarning
  const response = await fetch(url, {
    headers: {
      ...(baseline ? { 'If-None-Match': baseline.tag, 'X-Orbit-Delta': '1' } : {}),
      ...(acceptArchive ? { [archiveHeader]: '1' } : {}),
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
  const tag = response.headers.get('ETag') || ''
  const archiveFlag = response.headers.get(archiveHeader)
  let data: Board
  if (response.headers.get('X-Orbit-Delta') === '1' || archiveFlag !== null) {
    if (!baseline) throw new Error('缺少完整历史')
    try {
      if (
        archiveFlag !== null &&
        (!acceptArchive || archiveFlag !== '1' || !tag || response.headers.get('X-Orbit-Delta') !== '1')
      )
        throw new Error('无法匹配图片档案')
      data = expand(await response.json(), baseline, archiveFlag === '1')
    } catch {
      // Never combine half an update with the previous gallery. Retry once
      // without either delta header, and keep the original account scope.
      if (signal.aborted) throw signal.reason
      return readBoard(url, view, null, signal, dialogue)
    }
  } else {
    data = await response.json()
    if ((data.view || '') !== view) throw new HttpError('账号已更改', 409)
    if (!Array.isArray(data.projects) || !Array.isArray(data.tasks)) throw new Error('任务数据不完整')
  }
  dialogue?.(response.headers.get('X-Orbit-Dialogue') || '')
  return { data, tag }
}
