import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Bell,
  BookOpen,
  Images,
  NotebookPen,
  ChevronRight,
  CircleHelp,
  Eye,
  FileCheck2,
  Info,
  ListOrdered,
  LockKeyhole,
  MessagesSquare,
  Radio,
  Search,
  SearchX,
  Send,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react'
import { Close, Modal } from './ui'
import './ControlGuide.css'

// Static help only. No project data, command dispatchers or navigation to control pages.
const guide = {
  view: {
    label: '只看进度和成果图',
    title: '怎样查看任务，又不接管电脑？',
    icon: Eye,
    tags: '只读 查看进度 查看成果图 查看任务 手机访问 扫码 连接 手机看图 历史快照 结果 外网 远程',
    steps: [
      [
        '在外查看',
        '电脑和手机保持 Tailscale 在线。在电脑「手机访问 → 外出访问」中批准自己的手机，再用手机打开生成的地址。',
      ],
      [
        '看这一轮',
        '电脑进「任务总览」，手机进「总览」。打开任务可看进度和回复。在任务台点「速览」也能看图文。',
      ],
      ['对比历史', '在「成果画廊」选择同一张图的不同快照，核对每轮的变化。'],
    ],
    tip: '查看无需开启手机控制。同一局域网临时配对只能查看。',
    see: ['send', 'access', 'review'],
  },
  send: {
    label: '新建任务或继续对话',
    title: '怎样从手机给电脑发任务？',
    icon: Send,
    tags: '发起任务 发任务 发新任务 发送任务 新任务 创建任务 续聊 原对话 创建分支 执行 要求',
    steps: [
      [
        '先看权限',
        '电脑打开目标项目的「手机授权」，为自己的设备开启「执行任务」。只有桌面信任时，手机不能另开普通任务。',
      ],
      ['选择对话', '在项目控制页点「新建任务」，选「新对话」或「继续对话」。续聊前先核对原对话的最新进度。'],
      [
        '预览后提交',
        '写清要求，首次可选「只读分析」。点「预览执行」，核对项目和执行范围后再确认。电脑本机可以直接新建任务。',
      ],
    ],
    tip: '同项目已连接桌面对话时，要先断开接管才能发起普通任务。只想补充要求时，可在原轮次追加。',
    see: ['access', 'pause'],
  },
  access: {
    label: '给手机临时授权',
    title: '临时控制要勾选哪些权限？',
    icon: Smartphone,
    tags: '限时 设备 授权 手机控制 临时项目 手机授权 另开临时控制',
    steps: [
      ['选定自己的手机', '在电脑「远程控制」选择项目，点「手机授权」。选择已批准外出访问的手机和所需时长。'],
      [
        '只开需要的权限',
        '新建、续聊或答复选「执行任务」。暂停或管理队列选「中断与排队」。允许或拒绝请求选「操作审批」。',
      ],
      ['核对再授权', '点「核对权限」，复查项目、设备和时长后确认。手机回到同一项目查看可用操作。'],
    ],
    tip: '若同一台手机已通过长期信任接管另一项目，可在电脑选择尚未设置信任或临时控制的项目，点「另开临时控制」。原桌面连接保留。',
    see: ['trust', 'switch'],
  },
  trust: {
    label: '长期信任与权限管理',
    title: '怎样多次接管自己的桌面对话？',
    icon: ShieldCheck,
    tags: '长期授权 批量项目 授权到期 续期 撤销 取消 设备 信任期限',
    steps: [
      ['选手机和项目', '在电脑「全项目任务台」点「批量信任项目」。选已批准的手机，只勾选希望交给它的项目。'],
      [
        '核对范围',
        '执行权限包含选任务、追加和恢复。按需勾选「暂停本轮」「单次审批」。选择 30 或 90 天，核对后确认。',
      ],
      [
        '到期前检查',
        '手机可「查看信任详情」。电脑在「管理信任」续期、收窄权限或撤销。每次接管另有截止时间。',
      ],
    ],
    tip: '批量信任同时允许手机选任务和锁屏接管，沿用桌面任务的实际权限。只授权自己保管的设备。',
    see: ['lock', 'auto'],
  },
  switch: {
    label: '跨项目切换任务',
    title: '换到另一个项目，原任务会停吗？',
    icon: ArrowRightLeft,
    tags: '项目切换 切换项目 选择并接管 固定 快速切换 最近接管 切回 保留临时授权',
    steps: [
      [
        '先选目标',
        '手机在「全项目任务台」找获准的轮次，或在当前控制页点「跨项目切换」。先用「速览」看进展。',
      ],
      [
        '再确认接管',
        '核对项目、标题和轮次后确认。切换不会暂停原任务。临时授权仍按原时间到期，可点「查看临时控制」。',
      ],
      [
        '回看离开后的变化',
        '跨项目切换里的「最近接管」显示离开后新增的进展和已结束的结果。只保留本次控制页最近四轮，刷新清空。',
      ],
    ],
    tip: '常看的轮次可以在任务台固定，最多四个。固定不会接管任务。已中断的轮次仍需单独确认恢复。',
    see: ['wait', 'draft', 'review'],
  },
  lock: {
    label: '锁屏后接管原对话',
    title: '电脑已锁屏，还能接管这一轮吗？',
    icon: LockKeyhole,
    tags: '锁定 Windows 最小化 手机接管 唤起 窗口 锁屏检查 锁屏接管 电脑锁屏 锁屏条件 无法连接 桌面',
    steps: [
      [
        '提前授权',
        '批量信任已包含锁屏许可。用临时控制时，在电脑允许锁屏接管。锁屏后要选任务，还需执行权限和「允许手机选任务」。',
      ],
      [
        '保持电脑唤醒',
        '电脑保持联网，运行星轨、Tailscale 和已登录的 Codex。只留一个主窗口，展开侧栏，清空输入框前先保存草稿。',
      ],
      [
        '在手机核对',
        '打开「接管检查」确认项目和权限。选定轮次并确认接管，再核实原窗口及可用操作。若窗口最小化，按提示「唤起并核对」。',
      ],
    ],
    tip: '无需提前暂停、转到后台或新建分支。未连接对话时无法核实窗口。电脑仍会锁定，解锁后窗口可能在前台。',
    see: ['trust', 'pause'],
  },
  pause: {
    label: '追加、暂停与恢复',
    title: '怎样调整正在运行的桌面任务？',
    icon: MessagesSquare,
    tags: '中断本轮 暂停任务 恢复任务 暂停和恢复 停止 追加指令 补充要求 继续工作 引导',
    steps: [
      ['补充要求', '确认是目标轮次。若正在等待答复或审批，先处理请求。点「追加指令」，预览后确认追加。'],
      [
        '暂停当前轮次',
        '点「暂停任务」并确认，等状态变为已中断。暂停会中断本轮，保留已执行的操作和文件改动。',
      ],
      [
        '从原对话继续',
        '核对已完成的步骤，点「恢复任务」，编辑后续要求并确认。在原对话开始下一轮，已停止的进程不会原地恢复。',
      ],
    ],
    tip: '需要追加时，在电脑 Codex 把后续消息方式设为「引导」。若提示草稿、附件或窗口异常，请先在电脑核对。',
    see: ['approval', 'lock'],
  },
  approval: {
    label: '处理审批和答复',
    title: '收到待办，该确认什么？',
    icon: FileCheck2,
    tags: '批准 授权 确认 拒绝 待审批 文字对话 回复问题 答复问题 等待确认',
    steps: [
      [
        '找到原请求',
        '打开「审批与待办」，按项目和类型查找。若提示先接入，请先核对任务。接入不会替你批准或答复。',
      ],
      [
        '操作审批',
        '逐项核对命令、目录、文件变化或网络目的地。确认无误才选「仅允许这一次」。无法判断时拒绝或回电脑核实。',
      ],
      ['答复问题', '选择选项或填写说明，预览后再确认。文字对话有独立授权和倒计时，过期后回到原对话核对。'],
    ],
    tip: '卡片已变更或对方已处理时，原确认失效。卡片消失后仍需查看实际执行结果。',
    see: ['receipt', 'access'],
  },
  receipt: {
    label: '断线后核对回执',
    title: '刚提交就断网，需要再发一次吗？',
    icon: WifiOff,
    tags: '网络重连 离线 断开 丢包 失败 断网 结果未知 未收到 断线核对 未核实 重新核对',
    steps: [
      ['先保留原页面', '不要重复提交。记下项目和回执短编号。恢复连接后，点「重新核对」只查询记录。'],
      [
        '普通操作',
        '在原项目或待办详情打开「操作回执」。核对操作、时间和编号。「已收到」表示电脑接收了请求，任务可能仍在排队。',
      ],
      [
        '切换任务',
        '原确认弹窗可核对此次选择。电脑收到后，还需看窗口是否就绪。点「查看控制」只进入项目页，不会重发切换。',
      ],
    ],
    tip: '若页面已关闭或始终未核实，先查任务台的当前轮次和原对话。查不到回执，操作也可能已经生效。',
    see: ['switch', 'queue'],
  },
  queue: {
    label: '查看和调整队列',
    title: '怎样查看排队顺序，暂缓后续任务？',
    icon: ListOrdered,
    tags: '暂停队列 执行队列 取消排队 排序 恢复队列 等待执行 普通任务',
    steps: [
      [
        '看执行状态',
        '有执行、排队或暂停信息时，任务台会出现「执行与队列」。选择项目，核对当前状态与等待顺序。',
      ],
      ['处理等待项', '点「查看待办」处理请求。按「查看控制」进入项目，按权限暂停队列、调整顺序或取消排队。'],
      ['决定何时继续', '确认顺序和剩余授权时间，再恢复队列。项目空闲且队列未暂停时，队首任务会自动启动。'],
    ],
    tip: '暂停队列只拦住后续任务，正在执行的轮次会继续。手机管理队列需要临时授权中的「中断与排队」。',
    see: ['pause', 'approval'],
  },
  wait: {
    label: '暂不可接管与可用提醒',
    title: '项目已授权，为什么还不能切换？',
    icon: Bell,
    tags: '切不了 切换不了 换不了 不能接管 不可选 占用 可用时提醒我 暂不可接管 不能切换 不能选任务 队列占用 电脑指定',
    steps: [
      [
        '先看原因',
        '在「跨项目切换」展开「暂不可接管」。目标项目有任务或队列、电脑指定了窗口、正在核对操作时，先看对应提示。',
      ],
      [
        '想等这一轮',
        '看到「可用时提醒我」时可关注一轮。留在这个面板，等到「已可选择」再点「核对任务」。不会自动切换。',
      ],
      [
        '确认前看权限',
        '核对项目、轮次和「本次可用权限」。已有临时控制时沿用临时权限，不会和同项目的长期信任叠加。',
      ],
    ],
    tip: '关闭面板或切到手机后台会停止提醒。若缺少权限，请在电脑核对授权。其他项目保留的临时授权不必先关闭。',
    see: ['switch', 'trust'],
  },
  draft: {
    label: '切换前暂存追加指令',
    title: '指令写到一半，如何先去看另一个项目？',
    icon: NotebookPen,
    tags: '暂存 草稿 保存草稿 找回指令 恢复草稿 取回 暂存追加指令 未发送',
    steps: [
      [
        '手动暂存',
        '手机在当前桌面任务的「追加指令」中输入文字。看到「暂存并关闭」时点它，再进入「跨项目切换」。',
      ],
      ['回到原轮次', '在同一控制页切回原任务，再次打开「追加指令」。输入框留空，点「取回」。'],
      ['核对后发送', '重新检查项目、轮次和内容，再预览、确认。暂存不会发送给电脑。'],
    ],
    tip: '只在本页内存中暂存，最多 4 轮，每份最长 10 分钟。切后台、刷新或授权失效都会清除，请勿用来保管重要内容。',
    see: ['switch', 'pause'],
  },
  review: {
    label: '速览与成果图对比',
    title: '接管前能查看计划、改动和历史图片吗？',
    icon: Images,
    tags: '对照上一版 更换基准 原图 成果图对比 保存对比 已存对比 核对来源 历史版本 查看改动 自由对比 改了哪些文件',
    steps: [
      ['先看本轮', '在任务台或「跨项目切换」点「速览」。有详情时点「查看计划与改动」，按目录核对文件。'],
      ['对照旧图', '归档有可对照的旧版时点「对照上一版」。有多张可用的旧图时点「更换基准」，按轮次挑选。'],
      [
        '跨项目对比',
        '去「成果画廊 → 自由对比」选择 A 和 B。点「核对来源」区分同名图片。下次还要看，可先点「保存对比」。',
      ],
    ],
    tip: '已存对比只在同一浏览器保留两图标识和顺序。移除组合不删除原图。切换任务仍需单独确认。',
    see: ['view', 'switch'],
  },
  auto: {
    label: '开启或停止自动接管',
    title: '打开控制页时会自动接管吗？',
    icon: Radio,
    tags: '自动连接 自动恢复 接回 接管开关 禁用 断开接管',
    steps: [
      ['在电脑单独开启', '为手机设置信任后，进入项目控制页，核对自动接管的范围并确认开启。'],
      [
        '在手机进入项目',
        '仅在项目控制页处于前台时尝试接回原轮次。首次没有记录时，只会尝试唯一在跑的任务。多项需手选。',
      ],
      [
        '需要停用时',
        '手动断开接管或结束本次接管后，自动接管会暂停。也可在电脑关闭自动接管，已连接的任务不受影响。',
      ],
    ],
    tip: '锁屏且最小化时可能唤起原窗口。自动接管不会替你发指令、恢复执行或批准操作。',
    see: ['lock', 'switch'],
  },
} as const

type Topic = keyof typeof guide
const topics = Object.keys(guide) as Topic[]
const words = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[「」『』“”‘’]/g, '')
    .replace(/^(?:请问|我要|我想|怎样|怎么|如何|为什么|为啥)+/, '')
    .replace(/[?!。]+$/, '')
    .replace(/(?:怎么办|吗|呢)$/, '')
    .split(/[\s，、。？?,]+/u)
    .filter(Boolean)
function hits(query: string) {
  const keys = words(query)
  if (!keys.length) return topics
  const weight = (id: Topic) => {
    const entry = guide[id]
    const fields = [entry.label, entry.title, entry.tags, entry.steps.flat().join(' '), entry.tip].map((s) =>
      s.toLowerCase(),
    )
    let score = 0
    for (const key of keys) {
      const position = fields.findIndex((s) => s.includes(key))
      if (position < 0) return 0
      score += fields.length - position
    }
    return score
  }
  return topics
    .map((id) => ({ id, score: weight(id) }))
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.id)
}

export function ControlGuide() {
  const [open, show] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    show(false)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  return (
    <>
      <button
        ref={trigger}
        className="cg-open"
        type="button"
        title="控制指南"
        aria-label="控制指南"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => show(true)}
      >
        <CircleHelp size={21} aria-hidden="true" />
      </button>
      {open && createPortal(<GuideDialog close={close} />, document.body)}
    </>
  )
}

function GuideDialog({ close }: { close: () => void }) {
  const [query, search] = useState('')
  const [trail, go] = useState<Topic[]>([])
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLElement>(null)
  const jump = useRef<Topic | 'heading' | 'search' | null>(null)
  const results = hits(query)
  const active = trail.at(-1) ?? results[0]
  const item = active && guide[active]
  const article = !!trail.length
  // Keep keyboard focus inside the native dialog when one pane replaces the other.
  useLayoutEffect(() => {
    const target = jump.current
    jump.current = null
    if (!target) return
    if (target === 'heading') {
      if (panel.current) panel.current.scrollTop = 0
      heading.current?.focus({ preventScroll: true })
      return
    }
    const entry =
      target !== 'search' && list.current?.querySelector<HTMLButtonElement>('[data-id="' + target + '"]')
    if (entry) entry.focus()
    else field.current?.focus()
  }, [trail])
  function choose(id: Topic, related = false) {
    const path = trail.length ? trail : [active]
    jump.current = 'heading'
    go(related ? [path[0], ...path.slice(1).slice(-7), id] : [id])
  }
  function index() {
    jump.current = trail[0] ?? active
    go([])
  }
  function back() {
    if (trail.length < 2) return index()
    jump.current = 'heading'
    go(trail.slice(0, -1))
  }
  function find(value: string) {
    search(value)
    go([])
    if (list.current) list.current.scrollTop = 0
    if (panel.current) panel.current.scrollTop = 0
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
    const fromField = e.target === field.current
    if (e.key === 'Escape') {
      if (!article && !query) return
      e.preventDefault()
      if (article) back()
      else {
        find('')
        field.current?.focus()
      }
    } else if (e.key === '/' && !fromField) {
      e.preventDefault()
      jump.current = 'search'
      go([])
    } else if (fromField && e.key === 'Enter' && results.length) {
      e.preventDefault()
      choose(results[0])
    } else if (
      (fromField || list.current?.contains(e.target as Node)) &&
      ['ArrowDown', 'ArrowUp'].includes(e.key)
    ) {
      e.preventDefault()
      const options = Array.from(list.current?.querySelectorAll('button') ?? [])
      const i = options.indexOf(e.target as HTMLButtonElement)
      if (e.key === 'ArrowUp' && i <= 0) field.current?.focus()
      else options[Math.min(options.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1))]?.focus()
    }
  }
  return (
    <Modal label="控制指南" className="popup cg-dialog" close={close}>
      <div className="cg-shell" data-detail={article} onKeyDown={keys}>
        <header className="cg-banner">
          <h2>
            <BookOpen size={20} aria-hidden="true" />
            控制指南
          </h2>
          <span>阅读指南不会接管任务</span>
          <Close action={close} label="关闭控制指南" />
        </header>
        <div className="cg-columns">
          <section className="cg-index" aria-label="指南目录">
            <div className="cg-search">
              <Search size={17} aria-hidden="true" />
              <input
                ref={field}
                value={query}
                type="text"
                inputMode="search"
                autoComplete="off"
                spellCheck={false}
                aria-label="搜索控制指南"
                placeholder="搜索切换、审批、草稿…"
                maxLength={100}
                onChange={(e) => find(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空指南搜索"
                  onClick={() => {
                    find('')
                    field.current?.focus()
                  }}
                >
                  <X size={17} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="cg-catalog" role="status">
              <span>{query ? '匹配的问题' : '你想做什么？'}</span>
              <span>{results.length} 项</span>
            </div>
            <div className="cg-list" ref={list}>
              {results.map((id) => {
                const { icon: Icon, label } = guide[id]
                return (
                  <button
                    type="button"
                    className="cg-link"
                    key={id}
                    data-id={id}
                    aria-label={label}
                    aria-current={active === id ? 'true' : undefined}
                    onClick={() => choose(id)}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>
                      {label}
                      {query && <small>{guide[id].title}</small>}
                    </span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                )
              })}
              {!results.length && (
                <div className="cg-empty">
                  <SearchX aria-hidden="true" size={28} />
                  <strong>未找到相关问题</strong>
                  <p>换个短词试试，如「暂停」「授权」。</p>
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => {
                      find('')
                      field.current?.focus()
                    }}
                  >
                    查看全部问题
                  </button>
                </div>
              )}
            </div>
          </section>
          {item ? (
            <article key={active} ref={panel} className="cg-article" aria-label={item.label}>
              <div className="cg-nav">
                {!article ? (
                  <span className="cg-keys">
                    <kbd>/</kbd>搜索 <kbd>↑ ↓</kbd>选择 <kbd>Enter</kbd>打开
                  </span>
                ) : (
                  <button type="button" className="cg-back" onClick={back}>
                    <ArrowLeft size={16} aria-hidden="true" />
                    {trail.length > 1 ? '返回上一题' : '返回目录'}
                  </button>
                )}
                {trail.length > 1 && (
                  <button type="button" onClick={index}>
                    返回目录
                  </button>
                )}
              </div>
              <div className="cg-topic">
                <item.icon aria-hidden="true" size={17} />
                {item.label}
              </div>
              <h3 ref={heading} tabIndex={-1}>
                {item.title}
              </h3>
              <ol>
                {item.steps.map(([caption, detail]) => (
                  <li key={caption}>
                    <strong>{caption}</strong>
                    <p>{detail}</p>
                  </li>
                ))}
              </ol>
              <div className="cg-tip">
                <Info size={16} aria-hidden="true" />
                <p>{item.tip}</p>
              </div>
              <footer className="cg-related">
                <strong>相关问题</strong>
                <div>
                  {item.see.map((id) => (
                    <button type="button" key={id} onClick={() => choose(id, true)}>
                      {guide[id].label}
                      <ArrowRight aria-hidden="true" size={14} />
                    </button>
                  ))}
                </div>
              </footer>
            </article>
          ) : (
            <div className="cg-placeholder">
              <BookOpen size={36} aria-hidden="true" />
              <p>可用空格组合关键词</p>
              <button type="button" onClick={() => find('锁屏 接管')}>
                锁屏 接管
              </button>
              <button type="button" onClick={() => find('断线 核对')}>
                断线 核对
              </button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
