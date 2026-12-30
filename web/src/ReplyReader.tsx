import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, ChevronDown, ChevronUp, ListTree, Search, X } from 'lucide-react'
import { CommandContext } from './CommandLinks'
import { useFeed } from './feed'
import { pad, type Detail } from './model'
import { Close, Modal } from './ui'
import './ReplyReader.css'

type Props = { detail: Detail; revision?: string; children: ReactNode }

// The request revision matters even for older detail responses without a rev.
// Never rebind an open reader to the next task while its details are loading.
export function ReplyReader({ detail, revision, children }: Props) {
  const board = useContext(CommandContext)?.board
  const { view, computer } = useFeed()
  if (!board || board.warning || (board.view || '') !== view || !revision || !detail.result.trim())
    return null
  const rows = board.tasks.filter((t) => t.id === detail.id)
  const t = rows[0]
  if (
    rows.length !== 1 ||
    !t.hasResult ||
    t.rev !== revision ||
    (detail.rev !== undefined && detail.rev !== revision) ||
    t.project !== detail.project ||
    t.thread !== detail.thread ||
    t.number !== detail.number ||
    t.started !== detail.started ||
    board.projects.filter((p) => p.id === t.project).length !== 1
  )
    return null
  const identity = JSON.stringify([
    view,
    computer,
    t.id,
    t.project,
    t.thread,
    t.started,
    t.number,
    t.rev,
    t.archived,
  ])
  return (
    <Entry key={identity} detail={detail}>
      {children}
    </Entry>
  )
}

function Entry({ detail, children }: Props) {
  const [opened, show] = useState<{ text: string; body: ReactNode }>()
  const trigger = useRef<HTMLButtonElement>(null)
  const restore = useRef<{ parent: HTMLElement | null; top: number }>(null)
  const changed = opened && opened.text !== detail.result
  useLayoutEffect(() => {
    if (changed) show(undefined)
    if (!opened && restore.current) {
      const { parent, top } = restore.current
      trigger.current?.focus({ preventScroll: true })
      // Native dialog focus restoration can also scroll the parent after rotation.
      if (parent) parent.scrollTop = top
      else if (window.scrollY !== top) window.scrollTo({ top, behavior: 'instant' })
      restore.current = null
    }
  }, [changed, opened])
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="text-link rr-open"
        aria-haspopup="dialog"
        onClick={(event) => {
          const parent = event.currentTarget.closest<HTMLElement>('.detail-scroll')
          restore.current = { parent, top: parent?.scrollTop ?? window.scrollY }
          show({ text: detail.result, body: children })
        }}
      >
        <BookOpen size={15} aria-hidden />
        阅读回复
      </button>
      {opened &&
        !changed &&
        createPortal(
          <Reader detail={detail} close={() => show(undefined)}>
            {opened.body}
          </Reader>,
          document.body,
        )}
    </>
  )
}

type Block = { text: string; nodes: { start: number; node: Text }[] }
type Hit = { first: Text; from: number; last: Text; to: number }

// Read the Rich output, never Markdown syntax, URLs or HTML attributes. Join
// inline text across emphasis and links, but never across paragraphs or cells.
function indexReply(root: HTMLElement) {
  const sections = [...root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].filter((el) =>
    el.innerText.trim(),
  )
  const blocks: Block[] = []
  let group: Element | null = null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) group = null
    if (!(node instanceof Text) || !node.data || !node.parentElement) continue
    const parent = node.parentElement
    if (parent.closest('[hidden],[aria-hidden="true"],svg,script,style,template')) continue
    const owner = parent.closest('p,h1,h2,h3,h4,h5,h6,pre,li,th,td,blockquote') || parent
    if (owner !== group) {
      blocks.push({ text: '', nodes: [] })
      group = owner
    }
    const block = blocks[blocks.length - 1]
    block.nodes.push({ start: block.text.length, node })
    block.text += owner.tagName === 'PRE' ? node.data : node.data.replace(/[\n\t\r]/g, ' ')
  }
  return { sections, titles: sections.map((el) => el.innerText.trim()), blocks }
}

function find(blocks: Block[], query: string) {
  const hits: Hit[] = []
  if (!query) return hits
  const pattern = new RegExp(query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'giu')
  for (const { text, nodes } of blocks) {
    let i = 0
    for (const hit of text.matchAll(pattern)) {
      const start = hit.index
      const end = start + hit[0].length
      while (nodes[i + 1]?.start <= start) i++
      const a = nodes[i]
      while (nodes[i + 1]?.start < end) i++
      const b = nodes[i]
      hits.push({ first: a.node, from: start - a.start, last: b.node, to: end - b.start })
    }
  }
  return hits
}

function range({ first, from, last, to }: Hit) {
  const r = document.createRange()
  r.setStart(first, from)
  r.setEnd(last, to)
  return r
}

// Keep scrolling local, including wide code blocks and tables on phones.
function reveal(pane: HTMLElement, hit: Hit, mark: Range) {
  const box = hit.first.parentElement?.closest<HTMLElement>('pre,.table-wrap')
  const where = () => mark.getClientRects()[0] || mark.getBoundingClientRect()
  if (box) {
    const rect = box.getBoundingClientRect()
    const point = where()
    if (point.left < rect.left || point.right > rect.right) box.scrollLeft += point.left - rect.left - 16
    if (point.top < rect.top || point.bottom > rect.bottom) box.scrollTop += point.top - rect.top - 16
  }
  pane.scrollTop += where().top - pane.getBoundingClientRect().top - pane.clientHeight * 0.33
}

function Reader({ detail, children, close }: Props & { close: () => void }) {
  const pane = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [index, load] = useState<ReturnType<typeof indexReply>>({ sections: [], titles: [], blocks: [] })
  const [query, change] = useState('')
  const [cursor, go] = useState(0)
  const [returnToMatch, relocate] = useState(0)
  const [section, select] = useState(-1)
  const anchored = useRef<number | undefined>(undefined)
  const term = query.trim()
  const hits = useMemo(() => find(index.blocks, term), [index, term])
  const count = hits.length
  const current = hits[cursor]
  useLayoutEffect(() => {
    load(indexReply(pane.current!))
  }, [])
  // Keep DOM nodes intact for Markdown links, code, native selection and copy.
  // For dense matches only the current hit needs a live browser Range.
  useLayoutEffect(() => {
    if (!hits.length || hits.length > 300 || !CSS.highlights || typeof Highlight === 'undefined') return
    CSS.highlights.set('orbit-reply-match', new Highlight(...hits.map(range)))
    return () => {
      CSS.highlights.delete('orbit-reply-match')
    }
  }, [hits])
  useLayoutEffect(() => {
    if (!current) return
    const mark = range(current)
    reveal(pane.current!, current, mark)
    anchored.current = pane.current!.scrollTop
    let i = -1
    while (
      i + 1 < index.sections.length &&
      index.sections[i + 1].compareDocumentPosition(current.first) & Node.DOCUMENT_POSITION_FOLLOWING
    )
      i++
    select(i)
    if (!CSS.highlights || typeof Highlight === 'undefined') {
      const element = current.first.parentElement!
      element.classList.add('rr-location')
      return () => element.classList.remove('rr-location')
    }
    const active = new Highlight(mark)
    active.priority = 1
    CSS.highlights.set('orbit-reply-current', active)
    return () => {
      CSS.highlights.delete('orbit-reply-current')
    }
  }, [current, index, returnToMatch])
  function jump(i: number) {
    const el = pane.current!
    const heading = index.sections[i]
    el.scrollTop = heading
      ? el.scrollTop + heading.getBoundingClientRect().top - el.getBoundingClientRect().top - 14
      : 0
    anchored.current = el.scrollTop
    select(i)
  }
  function search(text: string) {
    change(text)
    go(0)
  }
  function step(amount: number) {
    if (count === 1) relocate((n) => n + 1)
    else if (count) go((cursor + amount + count) % count)
  }
  const { titles } = index
  return (
    <Modal backOnEscape className="rr-reader" label="阅读回复" close={close}>
      <div className="rr-frame">
        <div className="rr-top">
          <span>
            <BookOpen size={21} aria-hidden />
          </span>
          <div>
            <b>最终回复 · 第 {detail.number} 轮</b>
            <h2 title={detail.title}>{detail.title}</h2>
          </div>
          <Close action={close} label="关闭阅读回复" />
        </div>
        <div className="rr-tools">
          <div className="rr-query">
            <Search size={16} aria-hidden />
            <input
              ref={input}
              type="text"
              autoComplete="off"
              maxLength={512}
              enterKeyHint="next"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="查找回复内容"
              placeholder="在本轮回复中查找"
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  step(e.shiftKey ? -1 : 1)
                }
              }}
            />
            {query && (
              <button
                aria-label="清空查找"
                onClick={() => {
                  search('')
                  input.current?.focus({ preventScroll: true })
                }}
              >
                <X size={15} />
              </button>
            )}
            <span role="status" aria-label="匹配计数">
              {term ? (count ? cursor + 1 + ' / ' + count : '未找到') : ''}
            </span>
          </div>
          <button aria-label="上一个匹配" title="上一个匹配" disabled={!count} onClick={() => step(-1)}>
            <ChevronUp size={18} />
          </button>
          <button aria-label="下一个匹配" title="下一个匹配" disabled={!count} onClick={() => step(1)}>
            <ChevronDown size={18} />
          </button>
        </div>
        <div className="rr-layout">
          {!!titles.length && (
            <>
              <nav className="rr-outline" aria-label="回复目录">
                <b>
                  <ListTree size={16} />
                  小标题 · {titles.length}
                </b>
                <button onClick={() => jump(-1)} aria-current={section === -1 ? 'location' : undefined}>
                  回到开头
                </button>
                {titles.map((title, i) => (
                  <button
                    key={i}
                    aria-current={section === i ? 'location' : undefined}
                    onClick={() => jump(i)}
                    title={title}
                  >
                    <span>{pad(i + 1)}</span>
                    <b>{title}</b>
                  </button>
                ))}
              </nav>
              <label className="rr-jump">
                <ListTree size={16} aria-hidden />
                <span>
                  {section < 0
                    ? '跳至小标题 · ' + titles.length + ' 节'
                    : pad(section + 1) + ' · ' + titles[section]}
                </span>
                <ChevronDown size={16} aria-hidden />
                <select aria-label="跳至小标题" value="" onChange={(e) => jump(Number(e.target.value))}>
                  <option value="" disabled>
                    跳至小标题
                  </option>
                  <option value="-1">回到开头</option>
                  {titles.map((title, i) => (
                    <option key={i} value={i}>
                      {pad(i + 1)} · {title}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <div
            className="rr-pane"
            tabIndex={0}
            aria-label="回复正文"
            role="region"
            ref={pane}
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.scrollTop === anchored.current) return
              anchored.current = undefined
              const top = el.getBoundingClientRect().top + 24
              let i = -1
              while (index.sections[i + 1]?.getBoundingClientRect().top <= top) i++
              select(i)
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </Modal>
  )
}
