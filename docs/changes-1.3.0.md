# 星轨 v1.3.0 · 实时接管与下一轮留言

[下载 Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.3.0/Codex-Orbit-1.3.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.3.0/Codex-Orbit-1.3.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.3.0/Codex-Orbit-1.3.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.3.0/SHA256SUMS.txt)

现在可以在 Windows 的共享 Codex 终端里开工，离开电脑后用手机接入同一轮。原终端继续显示进展，两边都能操作。

## 如何使用

1. **在电脑打开共享终端。** 进入「远程控制」，选项目并检查授权设备。点「打开共享终端 → 确认打开」，在弹出的 Codex CLI 窗口里输入任务。保持星轨和终端运行。
2. **在手机接入本轮。** 用已获准的外出设备进入「控制 → 电脑上的任务」，核对标题和轮次，点「接入本轮 → 确认接入」。星轨发起的任务可以直接操作。
3. **随时追加和答复。** 追加指令送到当前轮次。需要你确认时，可核对命令、文件修改或网络请求，单次允许或拒绝。任一端处理后旧请求失效。无法在手机完整呈现的请求请回终端处理。
4. **暂停和恢复。** 选择「暂停任务」后，星轨暂停该项目的执行队列，并请求中断本轮。电脑确认后保留恢复点。「恢复任务」会重新核对最新轮次和权限，在原对话开启下一轮，队列可单独恢复。已有改动保留，进程不会原地冻结。
5. **给独立客户端留言。** 对其他桌面应用或 CLI 已经启动的任务，点「处理方式」。电脑可以在兼容对话中提交下一轮留言。手机除项目执行权限外，还需电脑另外开启「允许手机留言」。提交后可核对状态、尝试撤回。
6. **分清两种队列。** 原生留言进入 Codex 自己的队列，可能按原客户端权限自动执行。星轨的队列暂停、退出、授权到期或撤销都不会自动撤回它。请在执行前主动撤回并核对状态。

## 边界与升级

- 完整版包含官方 App Server 0.180.0。共享终端还需要本机兼容的官方交互式 Codex CLI。执行权限以电脑实际沙箱和工作区策略为准，首次使用 Windows 沙箱可能需要设置。
- 星轨不会自动接入其他桌面窗口的当前轮次。即时操作独立桌面任务时，可使用已配对的 [ChatGPT 手机应用](https://learn.chatgpt.com/docs/remote-connections) 或原客户端。
- 退出星轨或切换账号可能中断共享会话。升级前先完成工作，确认原生队列，再从托盘退出。解压新包，在新目录运行 OrbitSetup.exe 并选择旧程序目录。沿用系统用户、数据目录、账号和工作区时保留历史快照及外出设备查看授权。正常重启需重新开启临时控制权限。
- 只授权可信设备。程序未签名，请从项目发布页下载并核对校验值。教程截图均为演示数据。

[实时接管教程](https://github.com/houshonEr/codex-orbit/blob/v1.3.0/docs/guide.md#实时接管) · [数据和权限](https://github.com/houshonEr/codex-orbit/blob/v1.3.0/docs/privacy.md)
