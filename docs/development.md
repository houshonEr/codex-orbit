# 开发与构建

只想查看自己的 Codex 任务时，直接使用 [Windows 便携包](https://github.com/houshonEr/codex-orbit/releases/latest)，按[图文教程](guide.md)操作即可。

## 从源码运行

以下命令适用于项目根目录的 PowerShell。已在 Windows 11 x64、Python 3.12、Node.js 26 上验证。源码运行和轻量版需要电脑上的兼容 Codex。完整版随附账号组件。外出访问另需 Tailscale。源码包含前端、服务端和合成用例。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
.\.venv\Scripts\python.exe -m scripts.desktop
npm run build
.\.venv\Scripts\python.exe orbit.py
```

默认使用 `CODEX_HOME` 或 `~/.codex`，可用 `--home` 指定目录，`--port` 指定端口，`--no-browser` 禁用自动打开网页。Windows 便携版支持 `--no-tray` 隐藏通知区域图标。可通过 `ORBIT_CODEX_PATH` 指定可信的官方原生可执行文件。该设置会覆盖完整版内置组件。可按需通过 `ORBIT_TAILSCALE_PATH` 指定可信的 Tailscale CLI。

`--local-only` 是兼容旧数据的手动启动参数，略过账号关联和外出访问，读取整个数据目录。**此模式下若再启用局域网配对，配对设备可看到全部本机记录。** 正常使用建议保持默认启动方式。

前端开发时先在默认端口运行 `orbit.py --no-browser`，另开终端执行 `npm run dev`。开发服务绑定 `127.0.0.1:5173`。生产构建由本机服务提供静态文件，无需外部 CDN。

## 验证与打包

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-build.txt
.\.venv\Scripts\python.exe -m unittest discover -v
npm run build
npm run test:ui
npm run test:soak -- 15 30 1500
$env:ORBIT_STAGE = '1'
.\.venv\Scripts\python.exe scripts\package.py --with-codex
.\.venv\Scripts\python.exe -m tests.portable
```

- `test:ui` 使用合成账号和任务，默认通过 Playwright 运行本机 Edge。覆盖跨尺寸布局、浏览器登录、账号隔离、双图对照、配对、重连与撤销。局域网用例在存在私有 IPv4 地址时临时绑定该地址。
- `npm run test:control` 验证独立控制授权、续聊与分支、上传和框选、审批与答复、中断与继续、排序、撤权、重复回执和首页跳转。两组界面用例都包含在 `test:ui` 中，使用临时目录和模拟执行器，不调用真实账号。
- `npm run test:mission` 可单独验证活动图、计划、摘要、项目时间轴和跨轮对比。这个用例已包含在 `test:ui` 里。
- `npm run test:assistant` 验证助理、问题清单、跨端访问和阶段报告。提取逻辑在 `server/assistant.py`，电脑记录通过 `server/profiles.py` 按当前账号与工作区保存。问题全文不会加入普通任务列表。
- `npm run test:home110` 验证首页模块调整、窄屏、提醒和免打扰。用 `npm run test:desk110` 检查轮次联动、切页与短时重连。`npm run test:gallery110` 覆盖四种布局、跨项目对照、叠加与触控缩放。`npm run test:collab110` 覆盖授权、选版、框选、提交、问题、里程碑、处理与撤权。这四组均包含在 `npm run test:ui` 中。
- `server/collab.py` 复用当前项目数据库，按账号、项目和设备校验临时授权。由电脑决定是否允许协作。客户端写入使用一次操作编号，服务端在同一事务中核对重复请求、记录结果并保存日志。协作不启动模型。用 `python -m unittest tests.test_collab tests.test_collab_http tests.test_backup` 检查授权、重复操作、项目边界与旧备份兼容性。
- 合成环境的浏览器验收请使用固定的 `web/dist` 构建。运行中重新打包可能替换延迟加载的文件。不要在运行测试时切换构建。
- `npm run test:projects` 验证项目资料、里程碑、版本演进、改动检索、报告下载、夜间小屏和目录监控。`node tests/recap.mjs` 验证离开期间的更新、暂停与恢复、授权手机和已读状态。两者都包含在 `test:ui`。
- `tests/test_projects.py` 验证项目隔离、资料持久化、导出内容和格式。`tests/test_watch.py` 使用临时目录验证旧库升级、授权范围、图片覆盖、磁盘余量和重新检查。Windows PDF 导出使用 Pillow 和本机中文字体，A4 图像分页。没有中文字体时可用 HTML 从浏览器打印。
- `npm run test:archive` 在临时环境中验证同名覆盖、版本回放、三种对比方式、手机省流量模式、补图、删除和导出，已包含在 `test:ui` 中。运行 `.\.venv\Scripts\python.exe -m tests.archive_fixture` 可手动查看模拟画廊，输入 `stop` 退出。后台采集与跨账号隔离的回归用例在 `tests/test_archive.py`。
- 要查看示例项目，先运行 `npm run build`，再运行 `.\.venv\Scripts\python.exe -m tests.showcase`。打开终端打印的回环地址，选择「星图工作室 → 跨轮对比」即可查看两版星图。输入 `stop` 并回车后释放临时目录。演示进程使用合成账号、临时数据库和生成的图片，不读取本机任务。
- WebKit 测试可先运行 `node node_modules/playwright-core/cli.js install webkit`，设 `$env:ORBIT_BROWSER = 'webkit'` 后再运行 `npm run test:ui`。WebKit 模拟不能代替真机和移动运营商网络实测。
- `test:soak` 使用 Edge 和模拟私网。依次传入时长（分钟）、更新间隔（秒）和可选的额外历史轮数。测试在有限带宽、断网、拒绝访问、会话过期和重新进入的条件下检查手机能否收到正确进展与最终结果，同时记录完整和增量响应次数。
- `ORBIT_TRAY_TEST=1` 额外测试 Windows 托盘。`ORBIT_NATIVE_LOGIN_TEST=1` 让便携版测试在空的独立目录请求官方登录网址，核对回调后取消，不会提交凭据。`ORBIT_PORTABLE_LAN_TEST=1` 可额外测试便携版的临时局域网配对。
- 暂存构建写入 `build/orbit/candidate`。正式打包前退出同一输出路径中运行的程序，移除 `ORBIT_STAGE` 环境变量再运行打包命令。`release` 中包含完整与轻量便携包、源码包和 `SHA256SUMS.txt`。可用 `Get-FileHash -Algorithm SHA256 -LiteralPath <下载文件>` 核对文件。

## 安装助手与数据维护

- 打包时还需 Windows 系统的 .NET Framework 4.x x64 编译器。scripts/installer.py 根据实际文件计算 SHA-256，把清单和版本编译进独立的 OrbitSetup.exe，源码在 scripts/OrbitSetup.cs。安装助手不需要 Python 环境。安装、升级、回滚和占用测试使用临时目录。
- 仅本机已关联的看板可访问维护接口。server/maintenance.py 管理版本检查、只读自检和限时临时文件。server/backup.py 在当前授权范围内导出并事务合并，server/backup_bundle.py 校验 ZIP 条目、格式、数据规模及每张 PNG。不要将私有备份写入源码或发布目录。
- 单独验证可运行 `python -m unittest tests.test_maintenance tests.test_backup tests.test_installer` 和 `npm run test:maintenance`。浏览器用例使用模拟项目、真实的本机备份和恢复接口，更新查询由测试拦截。

## 远程控制与原生验证

- `server/httpd.py` 提供固定的 `POST /api/control/` 操作，要求有效的本机账号或已批准的外出访问会话。局域网配对、未关联和本机全部模式不能控制。浏览器只传项目及任务标识，不能指定工作目录、进程或 RPC 方法。
- `server/control_target.py` 解析账号、项目根目录及文件身份、可见快照与最新轮次。预览、确认、出队时核对，目标变化时需要重新确认。图片按字节、格式和像素限制解码并重编码。任务历史由 Codex 维护。
- `server/control.py` 持有临时授权、两分钟预览、一次性回执和按项目串行的内存队列。每个项目最多等候 12 项，全部项目最多等候 36 项、同时执行 4 项。控制页只显示近期记录。重启后没有队列重放。批准卡片绑定当前执行和请求，先处理的一端生效。
- `server/control_engine.py` 为任务启动独立官方组件，复核账号、项目、原对话和实际沙箱。对外部进程的轮次同时核对官方列表与本机只读历史，无法确认空闲时拒绝继续。未经过共享服务核实的外部活动轮次不能通过本执行器接管。审批限单次，拒绝需要保存规则或授予整轮权限的请求。单次等待上限 15 分钟，单轮上限 8 小时。手机发起的执行还受到授权到期时间约束。
- 运行 `python -m unittest tests.test_control tests.test_control_http tests.test_control_engine`。在 Windows 上可设置 `ORBIT_CONTROL_TEST=1` 并用 `ORBIT_CODEX_PATH` 指向可信的 0.180.0 原生组件，额外验证真实协议。测试使用临时目录与回环模拟模型服务，覆盖冷启动续聊、分支、双进程活动状态、命令拒绝、澄清、追加与中断。不会替代真实设备、实际模型及不同项目策略的验收。
- 只读分析仍可能读取项目外文件，本机插件、钩子和 MCP 可能生效。请使用隔离的测试项目，不要把私有工作区、登录文件、真实参考图或任务回执加入测试夹具。

## Windows 桌面接管

- 运行 `python -m scripts.desktop` 使用系统 .NET Framework 4.x x64 编译 `scripts/DesktopLink.cs` 到 `build/orbit/DesktopLink.exe`。源码版按固定位置寻找助手。正式打包自动编译并内嵌，不需要额外安装服务。未编译时其他功能仍可使用。
- `server/desktop.py` 在项目控制授权上增加本机选择与可选的手机自选许可。仍使用既有设备、账号、项目、工作目录身份、三项权限、过期时间和幂等回执。监听线程与控制锁分离。独立桌面连接不创建星轨执行任务，不接入私有 IPC，也不会修改 Codex 的数据库。
- `server/desktop_adapter.py` 在只读投影中核对归属、对话所在项目、标题唯一性以及最新轮次。窗口助手仅使用匿名标准流，固定操作集。定位只打开由本机核验的 [Codex 桌面链接](https://learn.chatgpt.com/docs/app/commands#deep-links)。可执行文件位置、句柄、选择器和消息路由不由网页提供。
- 辅助进程要求可核验的 Windows 会话和唯一的官方应用主窗口，校验包标识、文档、标题栏、当前侧栏项和目标控件。通过 UI Automation 的 ValuePattern 与 InvokePattern 操作，填写和提交前做额外往返校验。拒绝模糊、隐藏、排队或需长期授权的控件。不支持的表单交给原窗口。辅助功能和应用处理不是原子事务，确认操作时请勿并发操作桌面。
- 追加回执依赖同轮用户消息，暂停需要中断状态，恢复要在相邻新轮次核对消息。审批只能确认点击及原卡片消失，无法由此判断命令是否成功。投影更新延迟、设置变化或窗口切换时保持结果不明且不自动重发。
- 使用 `python -m unittest tests.test_desktop_adapter tests.test_desktop_http` 测试合成投影、双端权限、失效、撤销与回执。运行 `npm run test:desktop` 检查电脑、手机和窄屏布局，已纳入 `test:ui`。浏览器测试用合成窗口响应，不点击本机应用。实机兼容性需用专用测试项目单独验证。不要把真实账号、对话或敏感审批放入测试截图。

### 手机信任和续接

- 电脑端 `trust/save` 要求当前授权与设备、项目、期限一致，并已开启执行、选取和锁屏。普通限时控制不会自动升级。每个项目最多一条规则，由 `Settings` 与原设备策略一起写入。撤销、重授设备或改变工作区时同步清理。设备策略与浏览器会话的校验仍由 `Remote` 负责。
- 手机端 `trust/resume` 需要已验证的会话、项目、当前规则标识、请求编号及确认。重新核对项目目录和设备后轮换标识，生成新的限时控制。不复用旧操作编号、连接、审批或队列。服务端用操作白名单和原权限逐项检查。续接期间只识别桌面窗口，不发起后台探测。
- `trust/end` 结束本次接管并保留规则。电脑端 `trust/forget` 撤销信任和该项目的活动控制。关闭控制、锁屏或选取也会清除规则。普通查看权限不变。
- 用 `python -m unittest tests.test_trust_http` 检查重启、到期、跨设备、跨项目、权限缩减、撤权和重复提交。手工检查时，先结束临时授权，再用同一测试设备两次续接。确认手动续接不会抢占当前控制，来自信任的接管不能提交新任务或接入后台。

### 全项目任务台

- `control/hub` 按当前账号和设备投影项目，在一次任务扫描中选取每条对话最新且未归档的运行或中断轮次。只读取当前绑定中已确认的审批标识。使用 `control/trust/switch` 时重新核对账号、设备、目录、来源任务、目标状态和一次性凭据。与旧版 `trust/pick` 分开核验。
- 电脑的 `control/trust/batch` 只接受已批准设备、明确的项目列表、权限和期限。核对当前设备版本、目录和已有规则后，统一写入用户设置，禁止逐项覆盖。信任配置不包括未来项目。
- `tests.test_hub_http`、`tests.test_desktop_adapter`、`npm run test:desktop` 覆盖批量失败、过期、跨项目切换、暂停回切、恢复确认、重复请求和审批权限。测试使用隔离数据与模拟桌面，真实锁屏行为与客户端版本仍需实机验证。

### 审批与待办中心

`server/inbox.py` 在控制锁内生成只读条目。`control/summary` 返回按 approve、answer、join 汇总的数字。`control/hub` 仅列出当前范围允许的条目，`control/status` 用同一投影随详情返回原请求引用，并把它纳入 rev。列表标识绑定项目、来源、问题及当前授权，只用于核对列表与详情。提交仍使用原来的 respond、desktop/decide 或接入操作。

活动任务优先于同一项目的后台等待提示。桌面检查有时效限制，窗口或延迟探测结果变化时重新取样。接入前没有实际问题内容，禁止把等待提示当成真实审批卡。详情关闭自动接管，手机与电脑并发操作由原控制通道核实。可运行 `python -m unittest tests.test_inbox tests.test_inbox_http tests.test_desktop_http` 验证投影、路由及迟到的后台结果。

### 操作回执与断线核对

`server/receipts.py` 为已接收的控制操作维护最多 256 条短期记录。控制锁内先核对通道、原始 nonce 或预览票据与请求签名，再登记观察对象。可选 track 为独立随机的 32 位小写十六进制字符串。重复使用同一回执编号提交其他操作会被拒绝。回执过期不清除原来的去重检查。

`control/status` 在 rev 中包含本项目、本通道的 receipts。前端仅在服务端支持时增加 track，断线后只读查询，核对项目、通道、操作与完整编号。桌面由窗口观察结果更新，控制任务由 running、steered、resolved 和结束事件更新。共享端撤回或解决请求不能证明由本端批准。可运行 `python -m unittest tests.test_receipts tests.test_receipts_http tests.test_control_engine.EngineTests`。

### 项目信任管理

本机 `control/hub` 返回 management，包含当前可见规则的简要信息和短时确认票据。手机只有 projects 中与当前授权匹配的 trustedUntil、trustedRights 和服务端时间。修改使用本机独占的 `control/trust/manage`。续期、收窄和撤销按同一设备分组，在控制锁内重新核对项目和租约，设备锁内核对授权版本，最后由 Settings.edit_trust 比较完整快照后一次写入。

自动接管的暂停状态和原有任务引用在续期或收窄时保留。不能对临时控制中的项目执行批量变更。撤销活动的长期信任只结束接管，不向原桌面任务发中断命令。测试命令为 `python -m unittest tests.test_policy tests.test_policy_http tests.test_hub_http`。

### 文字派发的限时待办

HTTP 层在离开 Control.lock 后调用 Relay.attention，为 control/hub 和 control/summary 补充独立的 dialogue 提醒。该提醒不计入控制任务的 inbox.answer。relay/status 的 attention 与 active 使用同一快照，避免同文换题时指向错误请求。展示编号不能用于 relay/answer。服务端使用原文字授权、项目、作业与问题编号以及实际截止时间核验。

建议运行 `python -m unittest tests.test_attention tests.test_reminder_http tests.test_relay`，验证过期、换题、设备隔离、两端争答和原有文字对话流程。

### 接管检查和发布前复核

`control/hub.readiness` 来自已认证的请求和现有桌面连接。电脑上的 listener 表示外出服务已启动，手机端验证的是本次请求。绑定一致时才附带经过筛选的状态、锁屏确认和操作种类。检查页不得自动发起接管、切换对话或提交操作。可用 `python -m unittest tests.test_readiness tests.test_hub_http` 验证。

可选的 `python scripts/check_release.py` 用于从 Git 工作区发布前复核。将准备公开的代码、合成教程图和文档逐项检查后加入暂存区，再运行。它对照源码包清单和 Git 暂存内容，检查额外的前端公开文件、链接和教程 WebP 格式。发布前仍需人工核实截图可见内容、代码、提交身份与打包后程序。不向网络上传任何文件。

### 快速切换

在控制页维护至多四个轮次的标识。子页返回时从最新面板重建卡片，不缓存切换票据。手机打开可切换项时复用任务台的确认流程。测试使用合成账号和项目，覆盖撤权、失去连接、跨项目审批隔离及切换前轮次被替换。运行 `npm run test:desktop`。

### 任务图文速览

任务台打开速览时仅记住筛选顺序和当前轮次标识，每次渲染从当前有效数据重新匹配。图片需要同时符合任务和项目。桌面与手机浏览器测试覆盖图像和任务分别翻页、权限变化、离线、键盘和定位后焦点。可用 `npm run test:desktop` 验证。

### 跨项目切换与临时控制

`Control.temporary` 是原项目的临时授权，`Control.focus` 仅用于来自信任的桌面接管。`Control.lease` 指向当前桌面可用的授权，`_access` 按项目和手机身份核对两者。普通任务、回执、待办、草稿、原生留言和桌面操作分别核对原有范围。只有 `trust/switch` 可以显式切出或切回临时授权，旧选择器和自动续接不能抢占它。

运行 `python -m unittest tests.test_preserved_http tests.test_switch_failures tests.test_parallel_grants` 核对切换、恢复、权限隔离、写入失败、撤销和到期。浏览器测试使用模拟手机和桌面状态，见 `npm run test:desktop`。

### 执行与队列

`control/hub` 的可选字段 `work` 是只读汇总。`server/work.py` 在控制锁内复用当前账号、设备范围和已分组的最新轮次。手机仅获取有效临时项目，电脑可获取当前账号可见项目。按项目内原顺序返回队列。关联轮次前核对项目、对话、任务及运行状态。队列与待办分别判定可见范围。

运行 `python -m unittest tests.test_work_hub tests.test_preserved_http` 检查隔离、次序、授权到期和跨项目切换。浏览器测试使用 `npm run test:desktop`。

### 项目内的跨项目切换

`QuickSwitch` 和全项目任务台复用 `useHub`、`hubRows` 和 `Switch`，请求仍通过 `control/trust/switch`。只有收到有效回执后，`recentTurns.ts` 才会记录刚离开的轮次。当前控制页最多保存四组项目、对话、任务、轮次标识及计数。可见性变化、离线、轮次变化和权限变化使旧确认失效。测试见 `tests/quick_switch.mjs`，随 `npm run test:desktop` 运行。

### 当前任务卡与首次使用

手机先显示当前任务与操作，桌面核对步骤和任务计划单独呈现。临时项目摘要仅在同一项目、截止时间和新鲜状态匹配时显示。控制页按控制权限、可选轮次、筛选条件和连接状态选择提示。浏览器测试包括 `tests/hub_start.mjs`、`tests/quick_switch.mjs` 与 `tests/desktop_ui.mjs`。

### 在保留桌面授权时增开临时控制

`server/alongside.py` 在控制锁内管理电脑专用短时确认。电脑读取目标项目的 `status.alongside`，仅在最后明确确认时提交 `control/enable/alongside`。电脑确认与设备、两项目、原控制批次和期限绑定，最长两分钟。不接受换设备、改动原授权或复用过期确认。原 `enable` 保留独占检查。

运行 `python -m unittest tests.test_alongside` 和 `npm run test:desktop` 复核并发、撤销、旧确认失效、独立关闭与手动选择权限。

### 切换前速览

`QuickSwitch` 复用 `HubPreview`。按打开时已加载的列表冻结预览次序，返回时保留筛选、焦点和滚动位置。预览期间重新核对项目、对话、轮次、状态、授权和接管来源。轮次或权限变化时中止预览。见 `tests/quick_switch.mjs` 的横屏、快照、撤销和离线测试。

### 核对切换回执

`Picker` 给跨项目选择提供与提交凭据分离的核对标识。`SwitchReceipt` 只在实际接管目标匹配后记入对应连接，读取时验证访问者、有效授权、当前对话和目标，按服务器时间与单调时钟过期。前端只认用户点击时的标识，未收到回执时只读任务台并分别呈现送达和窗口状态。`tests/test_switch_receipt.py` 和 `tests/switch_receipt.mjs` 覆盖错序响应、过期、访问范围变化和断线。

### 离开后的进展

`Away` 对比 `recentTurns` 保存的计数和当前看板，只显示可靠的正差值。结束卡片要求看板确认结束且任务台不再列出该轮次。状态错序、归档、撤权和两种完成顺序见 `tests/quick_switch.mjs`。

### 控制指南

`ControlGuide` 内置常见问题和关联阅读路径。组件不接收项目内容或控制回调。`tests/control_guide.mjs` 检查搜索、返回、键盘操作、离线阅读和无控制请求。`scripts/guide.mjs` 生成内嵌图片的离线单页，快捷目录使用普通锚点，保留无脚本阅读。

### 从任务核对接管

`ContinueTask` 使用 `exactTurn` 核对同一对话的最新轮次。`ControlSeed.target` 只在本次导航消费一次，`ControlHub` 对照当前看板和最新项目授权，复用 `Switch`。`tests/task_takeover.mjs` 覆盖占用、过期、已中断、误选保护、回执丢失和多种屏宽。

### 核对下一项待办

`InboxNext` 和待办列表共用 `inboxRows` 的顺序及筛选。在明确的提交回执之后读取任务台，排除本次已处理、需接入、过期及不可操作的请求。候选标识固定，跳转时按新请求重建详情并复查。`tests/inbox_next.mjs` 覆盖筛选、同项目换题、文字对话、断线和过期。

### 项目接管概览

`Readiness` 为列表及明细共用同一组项目和判断条件，`ReadinessMatrix` 只负责分组、筛选和定位。手机按可选任务和当次授权判断，电脑对待查项目单独标注。`tests/readiness_matrix.mjs` 覆盖项目计数、筛选、切换明细、授权变化、断线和无写入。

### 速览对照上一版

`previousVersion` 用项目和系列匹配成果快照，验证当前快照与归档一致，选取更早的最高版本号。`PreviewCompare` 固定两张图和轮次的身份，按加载状态显示，避免读取失败时错用旧图。`tests/preview_compare.mjs` 覆盖同名图、轮次替换、横屏、键盘、触摸、撤权与图片缺失。

### 紧凑任务列表

`HubList` 和原卡片共用任务数据、操作资格、速览与确认流程，无需复制整套任务节点。列表支持同列键盘定位和三种排序。`tests/hub_list.mjs` 检查多项目筛选、按键、权限变化、存储不可用和窄屏布局。

### 回到任务台重新核对

`HubSync` 与 `useHub` 结合读取起点、电脑时间和单调时钟核对截止时间。可见性变化和网络恢复只中断过时的任务台读取。`tests/hub_reconnect.mjs` 覆盖老响应晚到、传输期间到期、页面恢复、回执和无重复提交。

### 速览计划和改动

`PreviewProgress` 按需加载原任务详情，对照项目、任务、会话、轮次、状态和数据版本。过时请求不能覆盖当前视图。`tests/preview_progress.mjs` 包含无版本字段的详情、乱序回复、筛选、旧轮次撤下和滚动恢复。

### 跨项目固定任务

`QuickSwitch` 与任务台使用相同的 `usePinned` 和控制页状态，按项目、对话、任务、轮次核对身份。仅看固定和项目筛选在面板内独立生效。`tests/switch_pins.mjs` 覆盖去重、组合筛选、撤销和只提交用户确认的切换。

### 暂存追加指令

`SteerDraft` 把用户明确暂存的文字绑定到原项目、对话和轮次。手机状态的 `draftScope` 只核对当前访问及控制授权，由服务端核实正常的信任轮换，撤销、换设备和重新授权不能继承。该字段不接受为请求凭据。`tests/test_steer_draft.py` 与 `tests/steer_draft.mjs` 检查切回、断线、到期、授权变化、旧版和不覆盖输入。

### 按轮次查找原对话

`ThreadFinder` 与原下拉列表共用最新轮次。新表单在续聊或创建分支时随预览传递 `expectedThread`，服务端在生成预览前校验原对话及其最新轮次。未传该字段的旧版调用保留原语义。`tests/thread_finder.mjs` 和 `tests/test_control_http.py` 分别覆盖选择后变化和请求到达前已有更新的情况。

### 临时控制到期提醒

`ExpiryNotice` 在原控制页和切换确认中显示相对时间，沿用电脑时间及任务台读取起点。到期处理仍由 `Control._disable` 负责。`tests/grant_deadline.mjs` 覆盖手机时钟偏移、期限更换、过期、触摸和键盘，不向电脑发起控制操作。

### 速览选择历史基准

`PreviewCompare` 从同项目同系列的已归档成果构造候选。先检查图像、版本与任务引用唯一，再按版本倒序展示。对照固定两侧的轮次、内容摘要、版本与归档时间，刷新不能默默替换其中一侧。`tests/preview_baseline.mjs` 覆盖跨轮选择、同图提示、键盘与横屏、图片请求以及撤权。

### 双图来源核对

`CompareOrigin` 校验当前看板与归档记录的唯一对应，固定查看范围、两侧快照和所属轮次。状态、进展和统计随看板刷新，不把同名或相同内容当作同一轮。`tests/compare_origin.mjs` 覆盖跨项目同名、轮次与摘要、键盘、视口与分界保留、来源变化。

### 画廊已存对比

`SavedPairs` 仅在本机已关联或已验证外出设备的当前查看范围内启用，按查看标识与角色、验证方式分隔存储。每次保存和恢复均通过现有缩略图接口重新核对两图，检查选择、浏览器存储和当前归档是否变化。`tests/saved_pairs.mjs` 覆盖重新打开、顺序、上限、缺图、浏览器存储异常与变更中的选择。

### 切换时核对权限差异

`SwitchRights` 以任务台返回的有效授权为准，单独展示已有临时控制、现有接管与新开接管。权限顺序不影响比较，授权内容变化后原确认失效。确认界面和提交入口均校验。`tests/switch_rights.mjs` 覆盖双向变化、同项目、重叠授权、保留票据时变更权限与失效后恢复。

### 暂不可用轮次的前台提醒

`SwitchWatch` 将单个目标绑定到当前授权、任务身份与同步周期。就绪提示由新鲜的可选行计算，用户仍通过原有切换确认提交。切后台、断线、换权或身份改变后清除。`tests/switch_watch.mjs` 覆盖筛选、替换目标、授权到期、同名新轮、网络变化与手动确认。

### 从保留的临时项目返回接管页

`ReturnControl` 仅由同一手机从现有接管页显式前往临时控制时准备返回信息。结合现有状态检查来源，在用户点返回时核对任务台与控制状态，再以手动浏览方式导航。`tests/return_control.mjs` 覆盖原轮次消失、授权变化、断线、临时项目队列和自动接管不触发。

### 控制指南检索

`ControlGuide` 新增暂时占用、暂存指令和画廊对照的使用说明。搜索支持常见问句和中文引号。以 `tests/control_guide.mjs` 验证首项匹配、相关问题、窄屏、断线与不提交操作。

### 首页同时显示接管与临时控制

`HomeControls` 读取现有的控制摘要，要求两项授权、绑定的桌面对话与保留项目可一一识别。每行以项目本身的计数为准，使用读取开始时间限制展示时长，到期依据设备时间估算。打开任务台走只读入口。`tests/home_controls.mjs` 覆盖失效摘要、乱序读取、项目授权、待办计数和键盘。

### 总览的进行中筛选

`HomeRunning` 根据看板中的项目标识与未读集合计算范围，保留原有问题优先顺序。项目消失时保留空选择，防止跳到同名项目。每次显示六项，键盘加载时将焦点转到新一批任务。`tests/home_running.mjs` 覆盖 75 个选项、未读更新、实时移除、分栏和手机。

### 最近完成按项目回看

`CompletedRecap` 按项目标识分组，按完成时间保留前三轮，缺少完成时间时使用更新时间。每组相对首轮比较对话标识，不根据项目名称或轮次编号合并。复用原结果和改动入口。`tests/home_completed.mjs` 校验同名项目、长文本、更多项目、同一和不同对话、两侧详情、手机与键盘。

### 搜索访问与命中详情

`RecordSearch` 保留原搜索接口，区别相同关键词的不同查询。查询更换时撤下旧结果，将轮询期间的刷新合并，详情片段要求项目与原任务仍一致。`tests/record_search.mjs` 覆盖交错响应、重试、只读按需访问、任务更新及窄屏键盘操作。

### 记录筛选

`RecordFilters` 区分编辑中的条件与已生效的条件，按浏览器本地日历计算包含首尾的时间区间。归档不可用时不把未验证任务归入无图。测试 `tests/record_filters.mjs` 覆盖日期边界、无效输入、回复与归档类型、搜索和收藏交集及移除条件。

### 任务记录的对话视图

`RecordThreads` 对已排序、已筛选的条目按项目和对话标识稳定分组，缺少标识的轮次单独处理。组和组内轮次分别分页。`Detail` 核对同一项目。`tests/record_threads.mjs` 覆盖过滤、分页、顺序、缺失标识、跨项目同标识与原任务详情。

### 项目成果版本检索

`VersionFinder` 按项目和系列归组，按完整归档信息核对选中的版本。筛选只改变可见结果，对照时仍在完整系列中查找较早且内容不同的版本。`tests/project_versions.mjs` 覆盖组合检索、早期版本、同名文件、选图失效和跨项目隔离。

### 对比两侧的轮次选择

`TurnPicker` 为 A、B 两侧分别提供概览检索，固定对侧任务，按同一对话和图片数量筛选。`ProjectTimeline` 在轮次失效时退出详情，交换时保留选图。`tests/compare_turns.mjs` 复查同名任务、失效、键盘和移动布局。

### 按轮次核对文件

`ProjectFileTurns` 按任务记录区分同标题、同轮次的改动。文件按最近补丁或增删累计排序，点击后进入确切任务的改动页。`tests/project_file_turns.mjs` 覆盖选项清理、请求乱序、重试、累计行数、连续打开详情、只读和窄屏。

### 在画廊选图并核对

`AlbumExport` 按已验证的账号和设备范围按需加载，复用归档索引，支持跨项目选择、预览、排序和移除。窗口关闭、页面隐藏、范围改变或读取被拒绝时释放临时链接。`tests/album_export.mjs` 检查两端选图、核对预览、权限变化、原始 PNG 字节和离线文件。

### 单文件离线图册

`albumPage.ts` 只接收已核对的 PNG 数据、尺寸、版本和轮次数字，生成没有脚本的 HTML。单列、双列、明暗和打印布局由 CSS 实现。`tests/album_page.mjs` 在断网状态核对图片字节、标注范围、导航、打印和移动端布局。

### 生成时的范围与容量

`albumBuild.ts` 按当前视图匹配唯一项目、任务和成果。逐张限时读取归档文件，按实际字节数限制总量，并核对无附加元数据的 PNG 结构和解码尺寸。`tests/album_build.mjs` 在 Node.js 26 下覆盖恰好达到 24 MiB、超出一字节、取消、超时、撤权和损坏图片。

### 速览返回位置

`PreviewLocate` 通过速览冻结的轮次、授权与当前读取批次匹配目标按钮，无需依赖 DOM 序号。`tests/preview_locate.mjs` 覆盖翻页、同名、固定、移动筛选、刷新重排与撤权。

### 速览大图

`PreviewZoom` 在打开前核对项目、轮次及唯一快照。大图按视窗尺寸适配，缩放基于整图。`tests/preview_zoom.mjs` 覆盖缩放、拖动、触摸、返回、前进、连续 Escape、重复标识、记录替换与访问失效。

### 核对同名轮次

`SwitchIdentity` 在有效的确认页核对当前任务和本次目标。只查找项目范围内可见且可选的同名候选。`tests/switch_identity.mjs` 覆盖同名任务、时间重合、已中断、权限变化、精确提交和两种入口。

### 短时重连

`PhoneReturn` 只在已验证的 Tailscale 手机页面内临时记忆栏目，两种时钟共同限定返回期限。控制页只回到任务台。离开的看板会取消读取，丢弃迟到的返回。`tests/phone_return.mjs` 检查主动放弃、重复断开、过期、验证变化、拒绝访问、返回任务台与零控制写入。

### 升级前检查界面

`UpgradeReview` 使用维护页原有请求。前台有效期从发起请求起计算，离开窗口、断网及页面缓存恢复时作废旧读数。`tests/upgrade_review.mjs` 覆盖旧服务、忙碌、不完整、过期、前台恢复、迟到请求和只读行为。

### 本机活动统计

`server/upgrade.py` 分别尝试读取各控制器的内存状态，锁忙或归属不明时设置 `unknown`。检查不等待外部终端，不启动任务，也不调用控制状态刷新。`tests/test_upgrade.py` 核对范围变化、并发、待确认送达和只读约束。

### 网页版本变更

`VersionNotice` 只接受星轨的数字版本。当前版本变化、退到后台或断网时关闭待确认窗口。确认刷新前移除控制深链。`tests/version_notice.mjs` 检查版本比较、无效响应、回退、稍后查看、断网和不重放控制操作。

### 安装目录选择

Windows 升级助手接受拖入单个原 `Orbit.exe`，仅预选目录。安装前复核文件标识、版本信息和占用情况，错误选择不会回落到默认目录。`tests/test_installer.py` 用合成安装验证拖放参数、窗口拖放、失效目标和回滚。

### 设备列表和确认

`DeviceList` 在筛选前处理同名标签，按设备记录关联确认项。账号、目标设备、授权方式或整组撤销的对象变化时，旧确认失效。`tests/device_list.mjs` 覆盖多台同名设备、状态变化、组合筛选、不可用记录、焦点归位和窄屏。

### 访问入口显示

`OutsideEntry` 使用当前设备清单和验证范围。自动轮询不会延长用户本次展开的期限。状态失效时移除二维码和复制控件。`tests/entry_privacy.mjs` 与 `tests/linked_browser.mjs` 核对手动展开、模拟扫码、退到后台、超时、撤销和异常重试。

### 手机连接说明

`MobileConnection` 只用已有的连接信息区分外出访问、局域网配对和未知状态。手机设置中的查看与退出说明分开呈现。`tests/mobile_connection.mjs` 覆盖两种外出验证、局域网范围、未知字段、窄屏和退出流程。

### HTTP 连接中断时的输出

`Server.handle_error` 处理请求分发范围外的连接异常，避免标准回退输出包含客户端地址、异常原文或本机路径。`tests/test_http_output.py` 用模拟连接覆盖三个监听入口和已关闭的诊断流。

### 从首页查看项目待办

`HomeControls` 按项目生成只读导航参数，`ControlHub` 消费后重新核对目标，沿用 `InboxList` 和 `HubWork` 的查看范围。新入口不会发起恢复、切换或审批操作。`tests/home_routes.mjs` 覆盖同名项目、过期、撤销、后台、网络变化和重挂载，`tests/home_controls.mjs` 继续验证总览与过期行为。

### 从自由对比生成离线文件

`AlbumExport` 只接收当前可见且不同的两张归档成果，保留 A/B 顺序，复用图册的校验和撤销流程。`tests/pair_export.mjs` 检查下载内容、更换图片和账号、失效快照、拒绝访问、前后台切换及原有对比组合。

### 离线对比的布局与打印

`pairPage.ts` 接收经图册流程校验的两张 PNG，核对尺寸和大小后各嵌入一次。单选按钮配合 CSS 切换显示方式，宽高比相同才启用分界。`tests/pair_page.mjs` 在禁用脚本和断网时检查图像字节、各档分界、键盘与触控、窄屏、深色及打印布局。

### 补查原始回执与进度

`recentTurns.ts` 在提交前保存原任务身份与计数。回执丢失时由 `SwitchReceipt.tsx` 核对原选择与当前目标，只有用户点「查看控制」且两侧授权仍然匹配才补记一次。`tests/switch_receipt.mjs` 验证重复核对、跨项目临时控制、原轮次结束、开始时间改变、清除和权限失效。

### 暂存指令与临时项目

`SteerDraft.tsx` 在临时项目离开桌面时核对原通道、期限、权限与桌面设置，仅保留内存中的草稿。回切时要求原始 `draftScope`、轮次和授权同时匹配。`tests/steer_draft.mjs` 覆盖中途只读查看、权限和通道变化、丢弃和手动取回。

### 任务台和切换面板的搜索

`turnSearch.ts` 统一处理全半角、空格、分隔符和显式轮次。两个入口各自保留原来的查找字段。`tests/turn_search.mjs` 覆盖多词、精确轮次、固定和已结束任务、状态筛选以及只读行为。

### 暂不可接管时的只读进度

`HeldProgress.tsx` 检查当前任务台与看板的视图、授权、轮次唯一性和状态，只在核实后显示时间与统计值。列表在固定区和普通区之间移动时仍核对轮次身份。`tests/held_progress.mjs` 覆盖受限原因、固定与提醒、失权、断网和窄屏。

### 批量信任的完整选择范围

`BatchPick.tsx` 用项目与设备标识保留用户选择，批量增减只作用于筛选结果。核对时比对实际选择、显示名称、可用范围、剩余名额和本次操作凭据。`tests/batch_pick.mjs` 覆盖跨筛选、同名、名额限制、失效和丢失回执。

### 手机上的信任清单

`PhoneTrust.tsx` 按长期信任的期限和权限分组筛选，独立显示有效的本次接管或临时控制。列表只读取任务台数据，授权变化时关闭旧详情。`tests/phone_trust.mjs` 用 22 个模拟项目核对筛选、分段显示、权限变化和无写入行为。

### 跨项目切换中的项目概览

`SwitchScope.tsx` 接收当前可用项目及按状态、固定、搜索过滤的候选行。先按项目计算可切换和受限数量，再应用项目选择与分页。`tests/switch_scope.mjs` 覆盖同名项目、临时控制保留、授权范围变化、分页及键盘焦点。

### 全项目任务台的时长和进度

`HubAttention.tsx` 与 `HubList.tsx` 共用步骤和时长校验。时长筛选跳过待审批、中断和时间不可核对的轮次。列表、键盘选择与速览共用同一排序。`tests/hub_attention.mjs` 覆盖 129 个任务、阈值边界、无效时间、分页、离线、权限变化和不同屏幕。

### 断线回执的唯一性

`controlState.ts` 先在本次授权的原始记录中检查完整编号唯一，再核对操作、格式及可用的任务信息。断线核对和审批后的下一项共用该判断。回执列表在筛选前排除编号冲突，回到前台后等待新状态。`tests/receipt_locate.mjs`、`tests/desktop_ui.mjs` 和 `tests/inbox_next.mjs` 覆盖相同尾号、重复编号、切换设备授权、键盘、断线重连及待办推进。

### 单项目指南的生命周期

`Control.tsx` 将指南入口保留在当前项目标题区，按当前授权重新挂载操作按钮。`tests/project_guide.mjs` 在电脑、手机、断线核对和重新连接场景下检查焦点、当前项目、搜索内容与原操作编号。

### 内置帮助检索

`ControlGuide.tsx` 优先匹配问题、标题、标签与步骤。没有直接结果时再用内置词表解析短句。`tests/help_topics.mjs` 覆盖组合用词、常见问法、全角数字、键盘、窄屏和断网阅读。

### 三个项目的集成回归

`tests/switch_journey.mjs` 与 `tests/journey_fixture.py` 让浏览器走实际的手机界面和星轨 HTTP 服务，使用临时目录及两个回环端口。账号、设备、Codex 和锁屏桌面适配器均由测试提供。覆盖原临时项目、两个不同权限的信任项目、切回原轮、临时队列中仍有任务及窗口互斥。测试验证控制流程，不代表真实设备兼容性。

### 项目名称、展示编号与原始标识

`ProjectTitle.ts` 在当前项目集合内按标识稳定排序，先保留字面名称，再为重复名称分配展示编号。展示文字通过 Symbol 传递，不改变请求里的原始项目标识。确认期间还会比对原名和展示名。`tests/project_identity.mjs` 覆盖重新排序、字面名称冲突、同轮同名、重选及真实请求字段。

### 画廊本次新增

`ArchiveArrivals.tsx` 对比当前可见快照与本次进入页面时的图片标识集合。筛选只缩小结果列表，版本检查器仍使用完整系列。`tests/archive_arrivals.mjs` 验证重排、删除、同名、范围变化、切换筛选、原选图和手动对比基准。

### 快照清单增量

保留现有 `X-Orbit-Delta: 1`，已获得正常归档清单的客户端另发 `X-Orbit-Archive-Delta: 1`。仅在 ETag 与已授权范围一致且原始、gzip 两种响应均能减少至少 10% 时返回清单增量。任务行和图片行用相同的连续区间表示法，出现不一致时整个响应作废，按原账号只重试一次完整读取。

`tests/test_archive_delta.py` 的合成样本含 1,500 条快照、一个项目和一个任务。只改第 751 条名称时，一次本机测量的 JSON 响应由 502,103 字节降至 604 字节，gzip 由 70,567 字节降至 412 字节。数据不含 HTTP 头及图片文件，实际结果取决于改动和清单构成。`tests/archive_sync.mjs` 覆盖手机回环连接、与完整清单逐项核对、旧协议及无效增量恢复。

### 工作台的同名项目

`App.tsx` 为可见看板生成展示副本，原同步数据保留在增量读取逻辑中。使用 `projectTitle` 渲染，搜索与排序使用原名，跳转继续使用项目标识。`tests/project_labels.mjs` 覆盖手机和电脑上的筛选、排序、工作台、项目设置、归档、报告、任务记录、长名称和改名。

### 画廊的同名项目

`Archive` 的项目筛选和图片来源、`AlbumExport` 的选图与排序以及快照管理使用相同的展示名称。搜索继续匹配原始字段。`tests/album_labels.mjs` 以同项目名、同文件名的不同版本检查项目筛选、核对来源、图册重排、导出结果和目录管理。

### 待办搜索和来源

`inboxRows` 同时供列表和「核对下一项」使用。在同一个字段内匹配每个词，完整轮次只按数值匹配。来源数量按当前项目、类型和搜索结果计算，原筛选项变为零时保留选择。`tests/inbox_find.mjs` 验证同名项目、全角轮次、键盘和触屏、返回原筛选、跨来源隔离和零结果。

### 任务变更期间的待办核对

`useInboxTurn` 保留打开时的任务标识、项目、会话、轮次、开始时间和标题。已核实的关联失效后不恢复旧表单。项目级请求或尚未编入看板的独立问题不临时绑定后来出现的任务。`tests/inbox_identity.mjs` 覆盖审批、任务答复、文字对话、重复标识、已归档记录、在途结果与断线核对。

### 同名设备的展示和核对

`label_devices` 在过滤前按归一化名称分组，按设备标识排序并预留已有名称。附加的 `label` 仅供展示。批量信任与并存控制的核对包含设备名称及编号。选择仍使用原设备标识，设备名称不写入持久授权。`tests/peer_control.mjs` 验证列表重排、名称变化、临时控制、桌面授权和信任变更。

### 协作与对话的确认

`usePeerReview` 将选中的项目、设备、展示名称和本次授权信息一起核对，避免设备重新出现时复用旧确认。新版关闭请求同时提交 `expectedDevice` 和 `expectedUntil`，在对应锁内核对设备和截止时间。旧客户端可以省略两项，单独提交一项会被拒绝。`tests/peer_review.mjs` 和回环 HTTP 测试覆盖同名设备、项目变更、过期确认、关闭前授权变化与手机端不返回设备列表。

### 外出访问剩余时间

已验证的外出浏览器通过既有 `GET /api/info` 取得 `sessionMinutes`。使用单调时钟计算剩余时间并向上取整，不延长原期限。手机在核对连接类型、信息范围及值域后提示。旧版服务没有该字段时隐藏提示。`tests/test_linked_http.py` 验证两份合成浏览器会话独立计时及登出，`tests/session_notice.mjs` 还检查前后台切换、离线、两级收起和既有请求频率。

### 最终回复阅读

`ReplyReader` 使用当前任务版本和已加载的 `Rich` 内容，按可见文本建立段落索引。允许跨强调和链接匹配，不跨段落或表格单元格。超过 300 个匹配时仅高亮当前项，仍可逐项定位。`tests/reply_reader.mjs` 覆盖手机与工作台、代码块和表格、单项返回、横竖屏切换、焦点与滚动恢复、任务变更、旧详情响应和请求计数。

### 单轮任务二维码

`TaskLink` 从当前看板核对唯一的项目和任务，使用既有的 `mobile-link` 接口。显示时限从点击时算起，网络等待计入 60 秒。收起时取消请求，迟到的结果不再更新界面。`tests/task_share.mjs` 覆盖延迟响应、焦点切换、同名项目、复制和到期。

### 打开任务链接

`TaskRecovery` 复用看板同步，区分链接格式、网络、读取异常和任务暂时不可见。验证、设备和账号范围仍由原连接流程核对。`tests/task_link_recovery.mjs` 覆盖首次扫码、手动重试、返回、无效链接和账号变化。

### 追加指令草稿的剩余时间

`useSteerDraft` 比较本页时钟、保存时的截止时间和当前可用期限，按最早的期限显示，复用控制页时钟。丢弃需再次确认，离开可取回状态后取消旧确认。`tests/steer_draft.mjs` 覆盖跨项目返回、短授权、到期、保留与确认丢弃。

### 切换确认页返回位置

`QuickSwitch` 在确认页返回时沿用 `Switch` 的有效性判定和 `previewKey`，绑定轮次、项目显示名、标题与本次连接。原行不可见、已失效或正在核对回执时不恢复操作焦点。仅在列表重新挂载时定位一次。`tests/quick_switch.mjs` 覆盖进行中和已中断的轮次、滚动位置、Esc、授权变化、断线以及零额外提交。

### 升级前核对共享终端

在本机 `maintenance/info` 的既有只读检查中，只有当前范围内的共享终端状态无法确认时，才增加 `terminalReview`。保留 `terminal` 和 `unknown` 供旧网页判断。状态值仅来自固定集合，不转发内部错误。网页不显示未知字段值，状态矛盾时保留核对不完整提示。`tests/test_upgrade.py` 和 `tests/upgrade_review.mjs` 覆盖范围变化、启动、关闭、超时和旧版数据。

### 手机选定运行任务

- `server/desktop_pick.py` 按设备授权、来源连接、项目与最新运行轮次提供 90 秒内有效的单次选择凭据。手机只可提交 `trust/pick` 和四个字段 `project`、`task`、`ticket`、`confirm`。读取项目或搜索列表没有窗口副作用。电脑观察进度，不获得手机操作凭据。
- 确认时重新读取账号视图，在控制锁下检查来源、授权、目录与目标轮次。已连接手机可以换选，不会中断原任务。单项目选择器只在已恢复桌面接管的同一台手机上切至另一可信项目。涉及临时项目时需走全项目任务台的显式切换。
- 每次选择只创建一个限时的 `Route`。窗口助手检查锁态、进程及原窗口身份、活动对话、输入区和可见阻碍，确认可切换时才给出仅供本机比对的页面标记。唤起和定位各最多一次。切换后再次核验活动对话和运行轮次。遇到撤权、窗口变化或未知结果时停止。不得从任务选择提交指令、审批或 URL。
- 使用 `python -m unittest tests.test_pick_http tests.test_desktop_adapter` 以及 `npm run test:desktop` 检查过期、跨项目、重复点击、撤权、手动核对和窄屏操作。自动化测试不操作真实桌面任务。实际 Windows 锁屏、最小化、手机外网访问和桌面应用版本兼容性需要实机验证。

### 手机自动接管

- `trust/auto` 由电脑对已有手机信任显式开关，轮换规则标识。旧配置默认关闭。仅开启时额外保存开关、暂停、轮次摘要和未确认的唤起标志。关闭后回到原来的手动记录格式。
- `server/auto_desktop.py` 按当前账号、设备、项目、信任、控制授权、轮次和窗口状态决定下一步。状态查询只提供短时凭据。可信手机在选中项目的控制页可见时提交 `trust/return`，仅带项目、规则标识和 15 秒内有效的单步凭据。服务器在控制锁下复核并消耗，手机不能指定任意动作、窗口或文字。
- 唤起前写入未确认标志。核实同一窗口展开后，下一次最小化才能再次自动唤起。结果不明时保留人工处理。手动结束和断开持久暂停，手动续接或指定任务后恢复。授权或窗口切换时旧请求失效。
- 运行 `python -m unittest tests.test_auto_http` 和 `npm run test:desktop` 检查权限、过期、重启、多个任务、手动断开和重复请求。所有自动接管测试使用隔离账号与模拟窗口。实际 Windows 锁屏测试须另行检查主机、桌面应用和手机组合。

### 锁屏接管验证

- 仅电脑可通过 `desktop/locked` 为当前控制授权临时开启锁屏接管。它独立于 `desktop/allow`。手机只提交任务标识与操作确认，不能传入锁屏状态、窗口句柄、授权开关或 UI 选择器。锁屏切换、撤销再授权和审批更换会使旧确认失效。
- 助手依据 [WTS 会话标志](https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w) 判断锁屏，校验物理控制台、同用户、同会话、普通用户桌面和官方应用窗口。操作请求携带独立的允许标志与预期锁态。可使用的 [UI Automation 控件模式](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/ui-automation) 取决于应用版本。禁止全局输入、切换系统桌面或自动解除锁定。锁屏且最小化时使用单独确认的 `desktop/reveal`，或由电脑预先允许的自动接管流程调用同一窗口核验。复核会话和唯一原窗口后请求 [SW_SHOWNOACTIVATE](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindow)，再扫描窗口和原轮次。分步操作时另行确认 `desktop/locate`。手机已确认 `trust/pick` 时，在窗口与来源均可核验的情况下按需执行定位。任何窗口操作均不隐含发送或审批。
- `python -m unittest tests.test_locked_http tests.test_desktop_adapter` 模拟手机和锁屏窗口，覆盖锁后选择、同轮操作、原对话恢复、换卡、授权范围、重复提交、预期状态变化与撤销。测试不锁定电脑。实机验收只用无敏感内容的测试项目，先确认原轮次，再锁屏。在获准的手机上选择目标并检查追加进入同一轮，批准或拒绝单次测试请求，暂停后核对中断记录与相邻恢复轮次。撤销权限后验证旧确认不可用。

## 后台接管

- `server/background.py` 仅对已绑定且有执行权限的任务，调用官方 CLI 的 `app-server daemon version` 与 `app-server proxy`。代理子进程通过标准流承载 WebSocket，不配置新监听器。检查阶段只读，要求服务已加载指定对话，核对归属、当前轮次和活动状态。实际接入通过 `LiveEngine` 再次核对沙箱和审批策略，不向原任务写入新配置。
- `server/desktop.py` 将窗口、后台服务和授权状态分别核对。旧操作 `desktop/restore` 只允许已解锁的唯一最小化主窗口，操作前后核对进程与窗口身份。接入期间暂停窗口操作，若在确认接入前失败则恢复原授权范围内的观察。无自动重试提交。中断后转入星轨后台时，再次检查最新轮次与已中断状态。由用户选择通过 `thread/fork` 创建分支，或通过 `thread/resume` 续接原对话。原窗口仍持有写入权时保留绑定，不自动改选分支。
- 运行 `python -m unittest tests.test_background tests.test_background_http` 检查身份、过期、撤权、原生留言和失效操作。设置 `ORBIT_CONTROL_TEST=1` 并安装兼容的官方 CLI 后可运行隔离的双客户端验证。测试使用临时目录和本地模型响应，覆盖先前已有的提问、审批、实时追加、中断和恢复，不需要真实账号。真实锁屏、设备休眠和特定桌面版本的行为需分别验证。

## 共享终端与原生队列

- `server/live_host.py` 使用原生 CLI 的 `--remote` 模式。只有电脑用户确认后才为单项目打开独立服务，依赖 `websockets` 同步客户端。App Server 自行绑定回环动态端口，启动时设置本次认证摘要，交互式 CLI 通过进程环境取得临时凭据。应用不会搜索其他服务端点。完整包内置组件只提供 App Server，终端另需安装兼容的 Codex CLI。
- `server/live.py` 在后台核对当前服务上活跃的任务和原生留言回执。手机只有在控制授权内才能接入。允许留言额外绑定当次授权的设备和到期时间。控制授权的可选 `until` 只允许电脑端缩短本次上限，重启不会自动重建。
- `server/live_engine.py` 基于[官方 App Server 协议](https://learn.chatgpt.com/docs/app-server)订阅已加载的同一线程，核对账号、目录、真实轮次和实际策略。过期的指令、答复和中断请求不可改投其他轮次。观察者断开不取消原任务，不能完整呈现的请求仍可在终端处理。恢复点只在本次运行内保存，恢复时重新核验最新已中断轮次。
- `server/native_queue.py` 在兼容的 0.180.0 组件上使用 `thread/queue/add`、`list` 和 `delete`。不调用 resume，不改写会话数据库。仅能核对和撤回本次应用提交并能匹配内容的待执行留言。组件不兼容时停止提交。确认结果不明的写操作禁止自动重发。
- `npm run test:live` 覆盖申请授权、共享接入、追加、暂停和恢复、审批、留言核对与撤回，已包含在 `test:ui`。运行 `python -m unittest tests.test_live_host tests.test_live_http tests.test_native_queue`。设置上节的 `ORBIT_CONTROL_TEST=1` 及原生路径可验证真实多端订阅和跨进程队列，测试用本地合成响应和临时配置，绝不向真实项目提交测试指令。

## 隔离文字对话

- 仅电脑端在明确确认、重新核对账号、设备和项目后，可向原有 `relay/enable` 传入可选 `caps`，使用 `until`（毫秒时间戳）和 `remaining`（0 至 10）缩短本次许可。上限不得超过所选时长。可用于受控升级中重新授予原有剩余额度，不恢复会话令牌，不保存临时权限。正常重启需重新授权。

- `server/relay.py` 管理单设备单项目限时授权、预览和本机对话库。手机操作需要外出访问、有效会话、额外授权和匹配的账号视图。普通局域网配对、全机历史和未归类项目不提供对话接口。对话预览和发送分开，客户端只确认一次性票据。重连时通过回执核对发送结果，未送达的过期预览不能重用。短期草稿保存在当前标签页内存中，切换授权时清除。
- `server/dispatch.py` 使用独立的标准输入输出连接，核对账号后创建临时隔离线程。参见 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 和 [隔离动态工具说明](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md#isolated-dynamic-tools-experimental)。该功能依赖实验性协议，随包组件为 0.180.0。组件不支持时不降级到普通线程。固定工具 `orbit_question` 仅收发文字，不转交权限审批。
- `tests/test_dispatch.py` 覆盖隔离条件、事件、澄清、停止与超时。`tests/test_relay.py` 验证授权、账号隔离、提交、分页、断线和撤销。`npm run test:relay` 在回环地址使用模拟设备与响应，包含于 `test:ui`。使用 `ORBIT_ISOLATION_TEST=1` 可额外用兼容的官方组件在临时目录核验隔离启动，不发送提问。没有凭据时也能运行这个检查。
- 文字对话每次最多运行 15 分钟，澄清等待 5 分钟，最多 8 个问题。引用文字最多 4000 字，请求 2000 字，澄清回复 1000 字，结果保存约 8000 字。对话记录位于独立数据库。不要将其纳入示例、源码包或诊断附件。

## 完整版中的官方组件

- 使用 --with-codex 时，构建脚本从 [OpenAI 官方发行页](https://github.com/openai/codex/releases/tag/rust-v0.180.0) 获取 Windows x64 Codex App Server 0.180.0。脚本验证上游压缩包、程序和许可文件的固定 SHA-256。程序按原样放在 runtime 目录，保留原数字签名，并附上 Codex 的 LICENSE、NOTICE 与 Ratatui 许可。星轨程序本身未签名。
- 构建时缓存放在 build/orbit/rust-v0.180.0，已核实摘要的文件可重复使用。省略 --with-codex 只生成轻量版和源码包，不会获取账号组件。只需要重建文档和压缩包时可加 --archives-only，但需先有对应版本的 Orbit.exe。
- 同一份 [guide.md](guide.md) 会通过 scripts/guide.mjs 生成便携包内的离线 HTML，文档图片来自合成用例。请勿将真实账号截图放入 docs。
- 完整版的独立账号组件使用本地标准输入输出通信。轻量版优先寻找原生 Codex 可执行文件。二者都只开放本项目所需的固定接口，网页版不提供通用 RPC 转发。
- 修改组件版本时，请同时更新 server/native.py 与 scripts/runtime.py 中的版本和摘要，核对上游许可证，重新执行独立目录的官方登录测试、账号切换和历史归属测试。

## 代码目录

- `server/accounts.py`、`server/codex.py` 处理账号状态、官方登录和本机对话列表。
- `server/source.py`、`server/board.py`、`server/tasks.py` 从本机记录生成图文任务、检索索引与更新摘要。
- `server/archive.py` 对当前账号可见的图片建立独立版本和去重存储。通过 `web/src/Archive.tsx` 查看版本，`Gallery.tsx` 负责对比，`Storage.tsx` 提供本机管理。归档位于用户设置目录，严禁纳入发布包。
- `server/watch.py` 轮询明确添加的项目目录，`server/profiles.py` 保存项目资料与里程碑，`server/reports.py` 和 `server/report_pdf.py` 从当前可见的任务和成果快照生成报告。工作台界面在 `web/src/Projects.tsx`、`ProjectProfile.tsx` 和 `ProjectPanels.tsx`。
- `server/brief.py` 提取摘要和计划进度。`web/src/Mission.tsx` 按本地日期统计任务，`web/src/Evolution.tsx` 显示项目时间轴并按需读取两轮详情。
- `server/httpd.py`、`server/remote.py`、`server/tailnet.py`、`server/proof.py` 处理本机、局域网和外出访问。
- `web/src` 是 React 与 TypeScript 页面。`web/public` 包含图标和[原创插画](artwork.md)。
- `tests` 包含合成数据、单元测试、浏览器和便携版验证。`scripts` 提供 Windows 打包工具。
