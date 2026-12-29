# 星轨 v1.4.0 · 手机接管桌面任务

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.4.0/Codex-Orbit-1.4.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.4.0/Codex-Orbit-1.4.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.4.0/Codex-Orbit-1.4.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.4.0/SHA256SUMS.txt)

星轨现在可以操作兼容 Windows 桌面应用中已在执行的 Codex 对话，无需另开共享终端。这项实验功能通过可见窗口控件工作，兼容性取决于桌面版本、显示语言和当前界面。

## 带着任务离开电脑

1. 在电脑「远程控制」中选择本地项目，按需给已获准外出访问的设备限时开启执行、中断、审批权限。
2. 只控制一条对话时，在电脑点「连接桌面任务」。想让手机在授权期间自行选择同一项目里正在执行的任务，可在电脑额外开启「允许手机选任务」。
3. 手机在「控制」里进入同一项目，核对正在执行的轮次。如果电脑显示另一条对话，可以确认切回所选对话。连接后可追加单行指令、暂停本轮、检查中断结果、在原对话开启下一轮，并允许或拒绝可核验的单次审批。
4. 电脑可随时断开接管，手机也能断开自己建立的连接。断开不会停止原任务或撤销已提交的操作。

## 重要限制

- 需要可核对的唯一对话名、展开的侧栏、一个可见的应用主窗口及解锁的 Windows 会话。只在可信环境使用。遇到不受支持的控件、复杂审批或需要锁屏时，请优先使用原客户端或[官方远程连接](https://learn.chatgpt.com/docs/remote-connections)。
- 桌面操作沿用原应用权限和额度，包括可能存在的完全访问权限。请确认跟进方式设置为引导。收到不确定的回执时先检查对话、输入框和原生队列。暂停会中断本轮，不能撤销先前的文件操作。审批卡消失也不能证明命令执行成功。
- 旧版共享终端、下一轮留言、成果画廊与快照对比继续可用。升级前核对队列并退出星轨，从新版目录运行 OrbitSetup.exe，选择原程序目录。保持系统用户、数据目录和关联账号不变，可沿用原查看授权与历史快照。临时权限在重启后需重新开启。
- 程序未签名。请从项目发布页下载并核对校验值。演示截图均为合成数据。

[图文教程](https://github.com/houshonEr/codex-orbit/blob/v1.4.0/docs/guide.md#桌面接管) · [数据与授权说明](https://github.com/houshonEr/codex-orbit/blob/v1.4.0/docs/privacy.md)
