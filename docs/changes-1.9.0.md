# 星轨 v1.9.0 · 手机选择并接管任务

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.9.0/Codex-Orbit-1.9.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.9.0/Codex-Orbit-1.9.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.9.0/Codex-Orbit-1.9.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.9.0/SHA256SUMS.txt)

电脑锁屏、Codex 桌面应用最小化时，可以在手机上直接选定一条正在执行的任务。核对后点「确认接管」，星轨会按需展开窗口、定位对话并核对当前轮次。原任务继续运行，无需先断开或打开终端。

## 使用方法

1. **首次设置**　在电脑的「远程控制」选择项目，为自己的外出设备开启执行任务、允许手机选任务和允许锁屏接管。可按项目选择信任 30 天或 90 天。已有相应权限可直接使用，无需另开自动接管。
2. **选择任务**　手机进入「控制」，选择项目，按标题、轮次或当前步骤查找任务。已有连接时点「切换任务」。核对选择，点「确认接管」。
3. **核对结果**　看到「接管就绪」后，可以按原权限追加指令、暂停或处理单次审批。若已开启自动接管，下次优先接回新选的轮次。

## 切换范围和限制

- 从信任恢复的桌面接管可切至同一手机已信任的其他项目。目标权限独立。另一项目的完整临时控制和电脑指定的其他对话不会被替换。
- 仅锁屏时自动展开和切换。Windows 保持锁定，解锁后窗口内容可能可见。草稿、附件、未处理的审批、窗口变化或识别失败可能需要人工核对。不会自动发送指令、恢复执行或批准操作。
- 本功能为 Windows x64 实验功能。电脑需保持唤醒、联网，星轨、Tailscale 和 Codex 桌面应用保持运行。请保留一个主窗口和可见侧栏。设备验证、信任期限及各项目权限继续生效。
- 升级前请检查执行中和排队的手机任务，备份历史数据并退出旧版。使用包内安装助手升级。不会自动扩大旧版的设备权限。

[选择并接管图文教程](https://github.com/houshonEr/codex-orbit/blob/v1.9.0/docs/guide.md#选择并接管) · [数据与权限](https://github.com/houshonEr/codex-orbit/blob/v1.9.0/docs/privacy.md)
