import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
  type ReactNode,
} from 'react'
import { ScanLine } from 'lucide-react'
import { useFeed } from './feed'
import type { ArchiveItem, Board, Task, Project, TaskActions } from './model'
import { Close, Empty, Modal, Spinner } from './ui'

const Review = lazy(() =>
  import('./Collaboration')
    .then((m) => ({ default: m.Review }))
    .catch(() => ({
      default: ({ close }: { close: () => void; image: ArchiveItem }) => (
        <Modal label="标注暂时不可用" className="popup" close={close}>
          <div className="popup-body">
            <Close action={close} />
            <p>暂时无法加载标注，请检查电脑连接并刷新看板。</p>
          </div>
        </Modal>
      ),
    })),
)
const ProjectActivity = lazy(() =>
  import('./Collaboration')
    .then((m) => ({ default: m.ProjectActivity }))
    .catch(() => ({
      default: () => <Empty title="暂时无法加载协作" text="请检查电脑连接并刷新看板。" />,
    })),
)
export type Mark = { image: string; liked: boolean; chosen: boolean }
export type Summary = {
  project: string
  enabled: boolean
  open: number
  until: number
  remaining: number
  marks: Mark[]
  rev: string
}
export type Workspace = { project: Project; tasks: Task[]; images: ArchiveItem[]; actions: TaskActions }
const empty: Summary[] = []
const Context = createContext({
  projects: empty,
  local: false,
  available: false,
  refresh: async () => {},
  update: () => {},
  reviews: {} as Record<string, { adopted: boolean; liked: boolean }>,
})
export function useReviews() {
  return useContext(Context).reviews
}
export function useCollaboration() {
  return useContext(Context)
}
export function CollaborationProvider({
  available,
  local,
  board,
  auto,
  refresh,
  children,
}: {
  available: boolean
  local: boolean
  board: Board
  auto: boolean
  refresh: () => Promise<void>
  children: ReactNode
}) {
  const { api } = useFeed()
  const [projects, setProjects] = useState(empty)
  const serial = useRef(0)
  const update = useCallback(() => {
    if (!available) return
    const version = ++serial.current
    api<{ projects: Summary[] }>('collab/summary', {}, AbortSignal.timeout(10000))
      .then((data) => {
        if (version === serial.current)
          setProjects((current) =>
            JSON.stringify(current) === JSON.stringify(data.projects) ? current : data.projects,
          )
      })
      .catch(() => {
        if (version === serial.current) setProjects(empty)
      })
  }, [api, available])
  const projectKey = board.projects.map((p) => p.id).join()
  useEffect(() => {
    if (!available) {
      setProjects(empty)
      return
    }
    update()
    const poll = () => {
      if (!document.hidden && auto) update()
    }
    const timer = window.setInterval(poll, 8000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      serial.current++
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [update, available, projectKey, auto])
  const reviews = useMemo(() => {
    const map: Record<string, { adopted: boolean; liked: boolean }> = {}
    for (const p of projects) for (const m of p.marks) map[m.image] = { liked: m.liked, adopted: m.chosen }
    return map
  }, [projects])
  return (
    <Context.Provider value={{ projects, local, available, update, refresh, reviews }}>
      {children}
    </Context.Provider>
  )
}

export function ReviewButton({ image }: { image: ArchiveItem }) {
  const { projects, available, local, reviews } = useCollaboration()
  const [show, toggle] = useState(false)
  const permit = projects.find((p) => p.project === image.project)
  if (!available || (!local && !permit?.enabled)) return null
  return (
    <>
      <button className="secondary review-entry" onClick={() => toggle(true)} aria-label="标注与选版">
        <ScanLine size={16} />
        {reviews[image.id]?.adopted ? '已选用 · 标注' : '标注与选版'}
      </button>
      {show && (
        <Suspense fallback={<Spinner label="正在打开标注" />}>
          <Review key={image.id} image={image} close={() => toggle(false)} />
        </Suspense>
      )}
    </>
  )
}
export function Collaboration(props: Workspace) {
  return (
    <Suspense fallback={<Spinner label="正在打开协作" />}>
      <ProjectActivity key={props.project.id} {...props} />
    </Suspense>
  )
}
