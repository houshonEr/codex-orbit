import { lazy, Suspense, type ComponentProps } from 'react'
import { Empty, Spinner } from './ui'

const Timeline = lazy(() =>
  import('./ProjectTimeline').catch(() => ({
    default: () => <Empty title="暂时无法加载时间轴" text="请检查连接并刷新页面，或切换列表查看任务。" />,
  })),
)

export function ProjectEvolution(props: ComponentProps<typeof Timeline>) {
  return (
    <Suspense fallback={<Spinner label="正在载入时间轴" />}>
      <Timeline {...props} />
    </Suspense>
  )
}
