import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Bell,
  BookOpen,
  CalendarClock,
  ChevronRight,
  CircleHelp,
  Download,
  Eye,
  FileCheck2,
  Images,
  Info,
  ListOrdered,
  LockKeyhole,
  MessagesSquare,
  MonitorCheck,
  NotebookPen,
  PanelsTopLeft,
  QrCode,
  Radio,
  Search,
  SearchCheck,
  SearchX,
  Send,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
  ZoomIn,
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
    see: ['device', 'review', 'export'],
  },
  send: {
    label: '新建任务或继续对话',
    title: '怎样从手机给电脑发任务？',
    icon: Send,
    tags: '发起任务 发任务 发新任务 发送任务 新任务 创建任务 续聊 继续对话 原对话 创建分支 执行 要求',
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
    see: ['trust', 'expiry', 'overview'],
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
    see: ['expiry', 'lock', 'auto'],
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
    see: ['find', 'wait', 'draft'],
  },
  lock: {
    label: '锁屏后接管原对话',
    title: '电脑已锁屏，还能接管这一轮吗？',
    icon: LockKeyhole,
    tags: '锁定 Windows 最小化 手机接管 唤起 窗口 锁屏 锁屏检查 锁屏接管 电脑锁屏 锁屏条件 无法连接 桌面',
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
    tags: '批准 授权 审批 确认 拒绝 待审批 文字对话 回复问题 答复问题 等待确认',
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
    tags: '网络重连 离线 断开 丢包 失败 断网 断线 结果未知 未收到 断线核对 未核实 重新核对 回执 补查 切换回执 重发 重复提交',
    steps: [
      ['先保留原页面', '不要重复提交。记下项目和回执短编号。恢复连接后，点「重新核对」只查询记录。'],
      [
        '普通操作',
        '在原项目或待办详情打开「操作回执」。核对操作、时间和编号。「已收到」表示电脑接收了请求，任务可能仍在排队。',
      ],
      [
        '切换任务',
        '保留确认页。看到「电脑已收到本次选择」后核对轮次和窗口状态，再点「查看控制」。原授权和轮次仍匹配时，可在「跨项目切换 → 最近接管」找回刚离开的任务。',
      ],
    ],
    tip: '若页面已关闭或始终未核实，先查任务台的当前轮次和原对话。查不到回执，操作也可能已经生效。',
    see: ['switch', 'queue'],
  },
  queue: {
    label: '查看和调整队列',
    title: '怎样查看排队顺序，暂缓后续任务？',
    icon: ListOrdered,
    tags: '暂停队列 执行队列 取消排队 排序 恢复队列 等待执行 普通任务 队列 排队',
    steps: [
      [
        '看执行状态',
        '有执行、排队或暂停信息时，任务台会出现「执行与队列」。选择项目，核对当前状态与等待顺序。',
      ],
      ['处理等待项', '点「查看待办」处理请求。按「查看控制」进入项目，按权限暂停队列、调整顺序或取消排队。'],
      ['决定何时继续', '确认顺序和剩余授权时间，再恢复队列。项目空闲且队列未暂停时，队首任务会自动启动。'],
    ],
    tip: '暂停队列只拦住后续任务，正在执行的轮次会继续。手机管理队列需要临时授权中的「中断与排队」。',
    see: ['overview', 'pause', 'approval'],
  },
  wait: {
    label: '暂不可接管与可用提醒',
    title: '项目已授权，为什么还不能切换？',
    icon: Bell,
    tags: '切不了 切换不了 换不了 无法切换 不能接管 不可选 占用 可用时提醒我 暂不可接管 不能切换 不能选任务 队列占用 电脑指定',
    steps: [
      [
        '先看原因',
        '在「跨项目切换」展开「暂不可接管」。先看队列占用、电脑指定窗口等原因。下方有记录时，仍可核对计划进度和文件增删统计。',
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
    tags: '暂存 草稿 保存草稿 找回指令 恢复草稿 取回 暂存追加指令 未发送 原稿 草稿丢了 草稿没了 暂存的指令 草稿倒计时 丢弃草稿 保留草稿',
    steps: [
      [
        '手动暂存',
        '手机在当前桌面任务的「追加指令」中输入文字。看到「暂存并关闭」时点它，再进入「跨项目切换」。',
      ],
      ['中途查看临时项目', '点「查看临时控制」可核对原项目的队列。暂存指令在这里保持隐藏，不会发送给电脑。'],
      [
        '回到原轮次',
        '在同一控制页切回原任务。授权和轮次仍匹配时，先看草稿倒计时，再打开「追加指令」。输入框留空，点「取回」。发送前仍需预览和确认。',
      ],
      ['清理本轮草稿', '点「丢弃」后再点「确认丢弃」。如果点错了，请点「保留草稿」。原来的倒计时会继续。'],
    ],
    tip: '只在本页内存中暂存，最多 4 轮，每份最长 10 分钟。切后台、断网、刷新或授权失效都会清除，重要内容请另存。',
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
    see: ['locate', 'export', 'switch'],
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
  find: {
    label: '按项目、标题和轮次搜索',
    title: '任务很多，怎样只找第 3 轮？',
    icon: SearchCheck,
    tags: '组合搜索 组合查找 多条件 多关键词 多个关键词 多词 关键词 筛选 轮次 精确轮次 第几轮 空格 同名 重名 搜索 查找',
    steps: [
      [
        '组合关键词',
        '打开「全项目任务台」或手机「跨项目切换」。输入「海报 星图」，同一任务要符合两个词，顺序不限。',
      ],
      [
        '限定轮次',
        '输入「海报 星图 第 3 轮」。全角数字也可以。第 13 轮即使标题提到第 3 轮，也不会混进来。单独输入数字仍按文字查找。',
      ],
      [
        '检查筛选条件',
        '任务台还会匹配当前步骤和重点。跨项目切换只查项目名、标题和轮次。找不到时检查项目、状态和「仅看固定」。',
      ],
    ],
    tip: '搜索不会接管任务。同名时先看「速览」，再核对确认页的项目、开始时间和进度。无法区分时先返回。',
    see: ['locate', 'switch', 'wait'],
  },
  locate: {
    label: '速览放大与定位当前行',
    title: '怎样放大成果图，回到刚看过的任务？',
    icon: ZoomIn,
    tags: '速览 放大 大图 图片 成果图 拖动 缩放 看细节 定位 定位当前行 定位卡片 卡片 返回列表 回到原位 刚看过的任务',
    steps: [
      [
        '放大细节',
        '打开「速览」，在本轮已归档的成果图上点「查看大图」。用加号放大到最高 400%，手机滑动或电脑拖动查看边缘。',
      ],
      [
        '回看全图',
        '点「适应窗口」恢复整张图。点「返回速览」回到刚才的浏览位置。省流模式下看到的是省流预览。',
      ],
      [
        '找到刚才那一轮',
        '翻到其他任务后，点「定位当前行」或「定位卡片」会高亮这轮。点「返回列表」则回到最初打开速览的位置。',
      ],
    ],
    tip: '定位只在列表中找任务。它不会切换电脑窗口。快照、轮次或权限失效时，请回到任务台重新核对。',
    see: ['find', 'review', 'export'],
  },
  overview: {
    label: '双项目总览和队列',
    title: '接管另一个项目后，怎么看原项目的待办？',
    icon: PanelsTopLeft,
    tags: '两个项目 双项目 总览 首页 同时查看 待确认 原项目 队列 排队 数字 徽章 返回接管页 保留临时控制',
    steps: [
      [
        '看清项目名',
        '总览同时出现「桌面接管」和「临时控制已保留」时，两行各自显示本项目的排队和待确认数量。',
      ],
      [
        '按项目打开',
        '点带箭头的「待确认」看该项目的审批与待办。点临时项目的「排队」看执行与队列。进入列表不会替你审批或切换任务。',
      ],
      [
        '回到接管页',
        '在接管项目点「查看临时控制」检查原项目。看到「返回接管页」时，核对项目名再点，只返回页面，不续期。',
      ],
    ],
    tip: '两个项目都能核实时才会显示两行。导航徽章只统计可处理的请求和答复，可能与两行数字之和不同。',
    see: ['queue', 'approval', 'expiry'],
  },
  expiry: {
    label: '查看信任与到期时间',
    title: '为什么同一项目有两个到期时间？',
    icon: CalendarClock,
    tags: '查看信任详情 查看信任 查信任 7天内到期 到期时间 到期日 信任期限 信任到期 临时控制到期 还剩几天 几天到期 信任还有多久 权限筛选 临时控制 临时授权 临时权限 临时授权和信任 长期信任和临时控制 授权期限 两个时间 两种期限 到期影响 权限叠加',
    steps: [
      [
        '查长期信任',
        '手机打开「全项目任务台 → 查看信任详情」。输入项目名，点「7 天内到期」或按权限筛选。只开临时控制的项目请到项目控制页查看。',
      ],
      [
        '分开看两组权限',
        '「信任至」是长期信任的期限。下方另列本次接管或临时控制的期限与权限。临时控制优先，两组权限不会合并。',
      ],
      [
        '临近到期',
        '临时控制还剩约 10 分钟时点「到期影响」。到期后，该授权下排队的任务会取消，执行中的星轨任务会请求中断。桌面原对话不会暂停。',
      ],
    ],
    tip: '筛选只看长期信任。依据信任接管，每次最长 8 小时，不超过信任期限。续期请在电脑打开「全项目任务台 → 管理信任」。',
    see: ['trust', 'access', 'queue'],
  },
  export: {
    label: '离线图册与离线对比',
    title: '电脑关机后，还能看图和对比两版吗？',
    icon: Download,
    tags: '离线图册 制作图册 离线对比 断网看图 下载图片 导出 下载 HTML 打印 两张图 关机 没网 看图 图册 对比图',
    steps: [
      [
        '先选归档成果',
        '联网时用已关联账号的电脑或已验证的 Tailscale 手机打开画廊。点「制作图册」选 1 到 12 张，再点「核对与排序」。',
      ],
      [
        '只对比两张',
        '也可在「自由对比」选好 A 和 B，点「离线对比」。先放大核对隐私。两种导出都限归档 PNG 合计 24 MiB。',
      ],
      [
        '下载到设备',
        '保持页面在前台，生成后点「下载图册」或「下载 HTML」。用浏览器打开保存的文件即可离线查看或打印。',
      ],
    ],
    tip: '「保存对比」只记住图片组合。离线文件包含图片本身，撤销手机访问也无法收回，分享前请检查画面。',
    see: ['review', 'locate', 'device'],
  },
  upgrade: {
    label: '升级前检查与网页刷新',
    title: '怎样确认现在可以退出星轨升级？',
    icon: MonitorCheck,
    tags: '升级前核对 升级前检查 更新版本 维护中心 备份 退出星轨 版本变更 刷新网页 版本 刷新 升级 更新 中断',
    steps: [
      [
        '先查活动',
        '在电脑「维护中心 → 状态与更新」打开「升级前检查」。核对执行中、排队、待办、临时授权、接管连接和未确认的留言。',
      ],
      [
        '准备退出',
        '仍有活动或核对不完整时，先保留旧服务。做好私有备份，退出前点「重新核对」。离开窗口、断网或超过 30 秒后需重查。',
      ],
      [
        '升级后刷新',
        '网页提示「版本变更」时，先核对刚提交的操作回执，另存未发送的文字，再点「刷新网页」。需要控制时重新选任务。',
      ],
    ],
    tip: '检查不会关闭服务。重启可能丢失未执行的队列和暂停状态。若维护中心提示版本已变化，请关闭后重新打开。',
    see: ['receipt', 'queue', 'draft'],
  },
  device: {
    label: '核对手机与隐藏访问地址',
    title: '在哪里显示或收起手机访问二维码？',
    icon: QrCode,
    tags: '外出访问 隐藏地址 显示地址 访问地址 地址 二维码 扫码 收起 隐藏 我的设备 验证 退出设备 当前连接',
    steps: [
      [
        '先核对手机',
        '电脑打开「手机访问 → 外出访问 → 我的设备」。按名称核对设备和授权状态。Tailscale 在线不代表已获准访问。',
      ],
      [
        '用完就收起',
        '批准自己的手机后，点「显示地址和二维码」。扫码后点「隐藏地址和二维码」，或在该区域按 Esc。展开 60 秒、切走窗口或断网也会收起。',
      ],
      [
        '检查当前连接',
        '在手机「同步设置 → 当前连接」查看验证要求。退出当前设备只结束会话。要撤销访问，请在电脑「外出访问」中操作。',
      ],
    ],
    tip: '隐藏地址不会断开已连接的手机，也不会清空剪贴板。分享屏幕前，请检查设备名和其他可见信息。',
    see: ['view', 'access', 'trust'],
  },
} as const

type Topic = keyof typeof guide
const topics = Object.keys(guide) as Topic[]
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[「」『』“”‘’]/g, '')
    .replace(/第[\d\s一二三四五六七八九十]+轮/g, '第几轮')
    .replace(/七天/g, '7天')
    .replace(/(\d)\s+(?=天|分钟|秒)/g, '$1')
const words = (s: string) =>
  normalize(s)
    .replace(/^(?:请问|我要|我想|怎样|怎么|如何|为什么|为啥)+/, '')
    .replace(/[?!。]+$/, '')
    .replace(/(?:怎么办|吗|呢)$/, '')
    .split(/[\s，、。？?,!·]+/u)
    .filter(Boolean)
const topicIndex = topics.map((id) => {
  const entry = guide[id]
  const fields = [entry.label, entry.title, entry.tags, entry.steps.flat().join(' '), entry.tip].map(
    normalize,
  )
  return { id, fields }
})
const vocabulary = [...new Set(topicIndex.flatMap(({ fields }) => fields[2].split(' ')))]
  .filter((word) => word.length > 1)
  .sort((a, b) => b.length - a.length)

function rank(keys: string[]) {
  const weight = (fields: string[]) => {
    let score = 0
    for (const key of keys) {
      const position = fields.findIndex((s) => s.includes(key))
      if (position < 0) return 0
      score += fields.length - position
    }
    return score
  }
  return topicIndex
    .map(({ id, fields }) => ({ id, score: weight(fields) }))
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.id)
}

// Keep direct matches ahead of any interpretation. For conversational
// questions, recognize the longest guide terms without a remote search.
function hits(query: string) {
  const keys = words(query)
  if (!keys.length) return topics
  const direct = rank(keys)
  if (direct.length) return direct
  const terms = new Set<string>()
  for (const part of keys) {
    const key = part.replace(/能不能|可不可以|能否/g, '')
    if (!key) continue
    let found = false
    for (let i = 0; i < key.length;) {
      const word = vocabulary.find((term) => key.startsWith(term, i))
      if (word) {
        terms.add(word)
        found = true
      }
      i += word?.length ?? 1
    }
    if (!found) return []
  }
  return terms.size ? rank([...terms]) : []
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
                placeholder="搜问题，如「草稿怎么取回」"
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
