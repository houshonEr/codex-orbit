export type Kind = 'terminal' | 'research' | 'network' | 'draft' | 'report'
export type State = 'running' | 'done' | 'interrupted' | 'failed' | 'unknown'
export type View = 'home' | 'projects' | 'history' | 'saved' | 'project' | 'archive' | 'control'
export type Filter = State | 'all'
export type Layout = 'grid' | 'list'
export type Tab = 'result' | 'progress' | 'changes' | 'thread'
export const reportRanges = [
  ['1', '最近 24 小时'],
  ['7', '最近 7 天'],
  ['30', '最近 30 天'],
  ['all', '全部记录'],
  ['milestones', '仅里程碑'],
]
export interface Project {
  id: string
  name: string
  issueRev?: string
  profile?: ProjectProfile
}
export interface ProjectProfile {
  pinned: boolean
  archived: boolean
  color: string
  cover: string
  description: string
  milestones: { task: string; note: string; created: number }[]
}
export type ProjectPatch =
  Partial<Omit<ProjectProfile, 'milestones'>> | { milestone: { task: string; note: string | null } }
export interface Photo {
  id: string
  name: string
  role: 'result' | 'review' | 'input'
  time: number
  snapshot?: SnapshotInfo
  source?: string
}
export interface SnapshotInfo {
  series: string
  captured: number
  width: number
  height: number
  origin: 'auto' | 'baseline' | 'manual' | 'watch'
  version: number
  digest: string
}
export interface ArchiveItem extends Photo {
  task: string
  project: string
  snapshot: SnapshotInfo
}
export interface ArchiveState {
  items: ArchiveItem[]
  enabled: boolean
  review: boolean
  bytes: number
  files: number
  warning?: string
}
export interface News {
  kind: 'started' | 'progress' | 'question' | 'done' | 'interrupted' | 'failed' | 'unknown'
  rev: string
  time: number
}
export interface Task {
  brief?: { focus: string; completed: number; total: number; stage: string }
  news: News
  id: string
  thread: string
  number: number
  project: string
  title: string
  state: State
  summary: string
  hasResult: boolean
  started: number
  updated: number
  end: number | null
  duration: number
  files: number
  added: number
  removed: number
  cover: Photo | null
  imageCount: number
  messages: number
  commands: number
  step: string | null
  category: Kind
  archived: boolean
  rev: string
  activity: number[]
}
export interface Note {
  text: string
  time: number
  kind?: 'message' | 'question'
}
export interface Change {
  name: string
  kind: 'add' | 'delete' | 'update' | 'move'
  time: number
  edits: number
  add: number
  del: number
}
export interface Detail extends Task {
  digest?: { goal: string; changes: string[]; verification: string[]; pending: string[] }
  tracks: Record<'notes' | 'commands' | 'patches', number[]>
  requests: Note[]
  result: string
  notes: Note[]
  highlights: string[]
  images: Photo[]
  conversation: string
  model: string
  changes: Change[]
  plan: { text: string; status: string }[]
  artifacts: { id: string; name: string; relative: string }[]
}
export interface Board {
  profileWarning?: boolean
  archive?: ArchiveState
  view?: string
  projects: Project[]
  tasks: Task[]
  mode: string
  threads: number
  warning?: string
}
export interface Share {
  ip: string
  port: number
  paired: number
  expires: number
  pin: string
  qr: string
}
export type LoginMode = 'browser' | 'device'
export type Verification = 'device' | 'chatgpt'
export interface Challenge {
  url: string
  expires: number
  code?: string
}
export interface Account {
  state: string
  notice: string
  workspace?: string
  label?: string
  plan?: string
  stamp?: string
  login?: { mode: LoginMode; expires: number }
}
export interface AccessDevice {
  id: string
  label?: string
  name: string
  os: string
  phone: boolean
  online: boolean
  approved: boolean
  mode?: Verification
  unavailable?: boolean
  lastUsed?: number
  sessions: number
}
export interface RemoteInfo {
  state: string
  devices: AccessDevice[]
  enabled: boolean
  approved: number
  account?: string
  url?: string
  qr?: string
  error?: string
}
export interface PowerStatus {
  supported: boolean
  power: boolean
  until: number
  error: string
}
export interface Info {
  awake?: PowerStatus
  transport: 'local' | 'lan' | 'tailnet'
  account?: Account
  remoteEnabled?: boolean
  verification?: Verification
  resumeVerification?: boolean
  sessionMinutes?: number
  view?: string
  role: 'local' | 'mobile' | 'guest'
  version: string
  addresses?: string[]
  share?: Share
}
export interface TaskActions {
  control?: (seed: import('./Control').ControlSeed) => void
  relay?: (task: Task) => void
  relayStart?: string
  deskSession?: object
  collabStart?: boolean
  collaborate?: (project: string) => void
  manage?: (project: string, patch: ProjectPatch) => Promise<void>
  report?: (project: string, range?: string) => void
  inspect?: (photo: string) => void
  unread: Set<string>
  read: (task: Task) => void
  open: (task: Task, tab?: Tab, image?: boolean) => void
  save: (id: string) => void
  saved: Set<string>
  projects: Project[]
}
export const states: Record<State, string> = {
  running: '进行中',
  done: '已完成',
  interrupted: '已中断',
  failed: '失败',
  unknown: '待确认',
}
export const roles = { result: '成果图', review: '过程图', input: '输入图' }
export const kinds = { terminal: '开发', research: '研究', network: '网络', draft: '设计', report: '文稿' }
export const empty: Board = { projects: [], tasks: [], threads: 0, mode: 'loading' }
export const pad = (n: number) => String(n).padStart(2, '0')
export function when(ms: number, seconds = false) {
  const t = new Date(ms)
  return `${pad(t.getHours())}:${pad(t.getMinutes())}${seconds ? ':' + pad(t.getSeconds()) : ''}`
}
export function date(ms: number, year = false) {
  const t = new Date(ms)
  return `${year ? t.getFullYear() + ' 年 ' : ''}${t.getMonth() + 1} 月 ${t.getDate()} 日`
}
export function fullDate(ms: number) {
  return `${date(ms, true)} ${when(ms, true)}`
}
export function elapsed(ms: number, tick = false) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h >= 24) return Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时'
  if (h) return h + ' 小时 ' + (m % 60) + ' 分'
  if (m) return m + ' 分' + (tick ? ' ' + (s % 60) + ' 秒' : '钟')
  return s + ' 秒'
}
export function relative(ms: number, now: number) {
  const d = Math.floor((now - ms) / 1000)
  if (d < 60) return '刚刚'
  if (d < 3600) return Math.floor(d / 60) + ' 分钟前'
  if (d < 86400 && new Date(ms).getDate() === new Date(now).getDate()) return Math.floor(d / 3600) + ' 小时前'
  const start = new Date(now).setHours(0, 0, 0, 0)
  if (ms >= start - 86400000 && ms < start) return '昨天 ' + when(ms)
  const t = new Date(ms)
  return (
    (t.getFullYear() === new Date(now).getFullYear() ? '' : t.getFullYear() + '/') +
    pad(t.getMonth() + 1) +
    '/' +
    pad(t.getDate()) +
    ' ' +
    when(ms)
  )
}
export function getPref<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('orbit.' + name) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
export function pref(name: string, value: unknown) {
  try {
    localStorage.setItem('orbit.' + name, JSON.stringify(value))
  } catch {
    /* private browsing */
  }
}
export function projectFor(projects: Project[], id: string): Project {
  return projects.find((p) => p.id === id) ?? { id: 'unassigned', name: '未归类' }
}
export class HttpError extends Error {
  status: number
  constructor(msg: string, status: number) {
    super(msg)
    this.status = status
  }
}
export async function api<T>(url: string, body?: object, signal?: AbortSignal, view = ''): Promise<T> {
  const res = await fetch('/api/' + url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json', 'X-Orbit': '1' }),
      ...(view && { 'X-Orbit-View': view }),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ?? AbortSignal.timeout(30000),
    cache: 'no-store',
  })
  const json = await res.json()
  if (!res.ok) throw new HttpError(json.error || '读取失败', res.status)
  return json
}
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const el = document.createElement('textarea')
    el.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    el.value = text
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body
    host.appendChild(el)
    el.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      el.remove()
    }
  }
}
