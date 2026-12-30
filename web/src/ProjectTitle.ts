import { useLayoutEffect, useState } from 'react'
import type { Board, Project } from './model'

const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')

// Use the same project set on both sides of a navigation, never the filtered
// list or its order. Reserve literal names before assigning any display labels.
export function homeProjectLabels({ projects }: Pick<Board, 'projects'>) {
  const groups = new Map<string, Project[]>()
  for (const p of projects) {
    const key = normalize(p.name)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  const used = new Set(groups.keys())
  const labels = new Map<string, { key: string; title: string }>()
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!
    if (group.length < 2 || !key) continue
    let n = 1
    for (const p of group.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const raw = p.name.trim()
      let title: string
      do {
        title = /^同名 \d+ · /u.test(key) ? raw + '（' + n + '）' : '同名 ' + n + ' · ' + raw
        n++
      } while (used.has(normalize(title)))
      used.add(normalize(title))
      labels.set(p.id, { key, title })
    }
  }
  return (id: string, name: string) => {
    const entry = labels.get(id)
    return entry && entry.key === normalize(name) ? entry.title : name
  }
}

// Project titles are derived from the full board before filtering. Raw names remain for searches,
// eligibility and identity checks. This key cannot appear in JSON requests.
const display = Symbol('project title')
type Titled = Project & { [display]?: string }
export const projectTitle = (project?: Titled) => project?.[display] ?? project?.name ?? ''
export function withProjectTitles(board: Board): Board {
  const label = homeProjectLabels(board)
  let changed = false
  const projects = board.projects.map((p) => {
    const title = label(p.id, p.name)
    if (title === p.name) return p
    changed = true
    return { ...p, [display]: title }
  })
  return changed ? { ...board, projects } : board
}

// A raw rename can imitate the previous label, and a new namesake can
// change a number without a rename. Neither should retarget an open review.
export const projectStamp = (...projects: (Project | undefined)[]) =>
  JSON.stringify(projects.map((p) => p && [p.id, p.name, projectTitle(p)]))

export function useProjectReview(expected: string | undefined, ...projects: (Project | undefined)[]) {
  const [expired, expire] = useState(false)
  const changed = !!expected && expected !== projectStamp(...projects)
  useLayoutEffect(() => {
    if (!expected) expire(false)
    else if (changed) expire(true)
  }, [expected, changed])
  return !changed && !expired
}

export function useOpenedProject(project?: Project) {
  const [initial] = useState(() => projectStamp(project))
  return useProjectReview(initial, project)
}
