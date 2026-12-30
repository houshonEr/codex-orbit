import type { Project, Task } from './model'

export const turnHint = '用空格分隔项目、任务和轮次，顺序不限。如「海报 星图 第3轮」。'
const fold = (value: string) => value.normalize('NFKC').toLowerCase()

// Keep an explicit round together before splitting words. Pasted switch
// captions also contain middle dots. Bare numbers remain ordinary text.
export function turnSearch(query: string, scope: 'hub' | 'switch') {
  const words = fold(query)
    .replace(/第[\d\s]+轮/g, (round) => round.replace(/\s+/g, ''))
    .split(/[\s·]+/)
    .filter(Boolean)
  const terms = [...new Set(words)].map((word) => ({
    word,
    round: /^第(\d+)轮$/.exec(word)?.[1].replace(/^0+(?=\d)/, ''),
  }))
  return ({ project, task }: { project: Project; task: Task }) => {
    if (!terms.length) return true
    const turn = '第' + task.number + '轮'
    // The quick switcher only searches the visible caption, including for
    // pinned, blocked and completed rows. Do not add task details here.
    const text =
      scope === 'hub'
        ? [project.name, task.title, task.step, task.brief?.focus, turn].join('·')
        : [project.name, turn, task.title].join('·')
    const line = fold(text).replace(/\s+/g, '')
    return terms.every(({ word, round }) => (round ? round === String(task.number) : line.includes(word)))
  }
}
