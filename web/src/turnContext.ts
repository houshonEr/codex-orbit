import { createContext } from 'react'
import type { Project, ArchiveItem } from './model'

export type TurnSelection = { id: string; pane: 'result' | 'facts'; photo?: string }
type Context = {
  project: Project
  images: ArchiveItem[]
  selection: TurnSelection
  focus: (next: TurnSelection) => void
  select: (tab: 'issues' | 'milestones' | 'collab') => void
}

// The parent keeps only the selection while changing tabs, never the task body.
export const DeskContext = createContext<Context | null>(null)
