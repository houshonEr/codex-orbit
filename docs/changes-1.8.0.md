# 星轨 v1.8.0 · 手机自动接管

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.8.0/Codex-Orbit-1.8.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.8.0/Codex-Orbit-1.8.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.8.0/Codex-Orbit-1.8.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.8.0/SHA256SUMS.txt)

电脑已锁屏且 Codex 最小化时，获准的手机打开对应项目控制页，可以自动恢复桌面接管并展开原窗口。Windows 保持锁定，无须另外打开终端。解锁后电脑上可能显示窗口内容。

## 一次设置

1. 在电脑的「远程控制」选择项目，为自己的外出设备开启执行权限，按需增加中断与审批权限。
2. 依次开启「允许手机选任务」「允许锁屏接管」，在「信任此手机」选择 30 天或 90 天。原本已信任的设备可直接进行下一步。
3. 点「开启自动接管 → 确认开启」。这项权限单独设置，升级不会自动开启。

## 在外使用

- 手机完成原有设备验证，进入目标项目的控制页。页面显示桌面授权、连接原轮次和窗口核验进度。每次自动恢复最长 8 小时，不延长信任期限。
- 首次只有一条运行任务时自动连接，多条时手动选。以后仅接回记住的轮次。手动结束或断开会暂停自动接管，手动恢复或连接后方可继续。
- 只自动展开已核实的锁屏最小化窗口。若显示其他对话，需要另行确认切换。手机不会自动发指令、恢复已暂停的任务或处理审批。唤起结果不明时不自动重试。
- 电脑上可单独关闭自动接管。如需一并撤销本项目的控制与信任，请点「移除信任」。

Windows x64 实验功能。要求电脑保持唤醒、联网，星轨、Tailscale 与桌面应用保持运行。切换用户、远程桌面、多个主窗口或无法识别控件时，自动接管可能无法完成。旧版手机信任、账号关联和历史快照沿用本机数据。升级前请先检查仍在执行或排队的任务。

[自动接管教程](https://github.com/houshonEr/codex-orbit/blob/v1.8.0/docs/guide.md#自动接管) · [数据与权限](https://github.com/houshonEr/codex-orbit/blob/v1.8.0/docs/privacy.md)
