# 星轨 v1.6.0 · 锁屏接管原对话

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.6.0/Codex-Orbit-1.6.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.6.0/Codex-Orbit-1.6.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.6.0/Codex-Orbit-1.6.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.6.0/SHA256SUMS.txt)

电脑锁屏后，可以在获准的手机上选择 Codex 桌面应用中正在执行的任务。核验通过后，可以直接追加要求、暂停、在原对话恢复和处理可完整识别的单次审批。接管本身无需提前暂停、转后台或创建分支。

## 第一次使用

1. 电脑打开「远程控制」，选择本地项目，为已通过外出访问验证的手机限时授予所需的执行、中断与审批权限。
2. 在「手机控制」分别打开「允许手机选任务」与「允许锁屏接管」。也可以只在电脑绑定单条任务，保留选任务开关为关闭。
3. 锁屏后，在手机「控制」选择同一项目，点「连接桌面任务」。需要定位时，先确认「在电脑打开原对话」。看到「锁屏接管中」或已核对的审批卡后再操作。
4. 本轮追加以原轮次收到相同文字为准。暂停会中断当前轮次，恢复在原对话另起一轮。切换锁态、撤权或审批卡变化后需重新确认。没有回执时请先核对，避免重复发送。

## 使用条件

这是 Windows 实验功能，依赖本机当前用户、唯一的兼容 Codex 窗口、可辨认的标题、侧栏和控件。请保持电脑唤醒、联网，确保星轨、Tailscale 和桌面应用正在运行。锁屏不影响授权期限。若电脑已经锁屏且此前没有授权，手机无法自行开启。可尝试已配对的官方移动应用。

星轨不会解锁 Windows。最小化、远程桌面、用户切换、不可识别的审批、桌面应用版本差异等可能限制操作。系统前台任务仍可能需要解锁。自动化测试使用模拟锁屏和隔离的示例交互，实际可用性请以当前窗口核验和送达回执为准。

升级前先保存工作，备份数据并核对排队任务。退出旧版，解压新版，用 OrbitSetup.exe 选择原目录升级。外出访问设备、本机账号和历史快照保留。项目控制与锁屏许可随本次进程结束而清空。下载包未签名，请核对校验值。

[锁屏接管图文教程](https://github.com/houshonEr/codex-orbit/blob/v1.6.0/docs/guide.md#锁屏接管) · [安装与升级](https://github.com/houshonEr/codex-orbit/blob/v1.6.0/docs/guide.md#退出与升级) · [隐私说明](https://github.com/houshonEr/codex-orbit/blob/v1.6.0/docs/privacy.md)
