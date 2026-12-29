# 星轨 v1.7.0 · 锁屏唤起与设备信任

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.7.0/Codex-Orbit-1.7.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.7.0/Codex-Orbit-1.7.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.7.0/Codex-Orbit-1.7.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.7.0/SHA256SUMS.txt)

电脑已经锁屏、Codex 也最小化时，获准的手机可以请求展开原窗口。星轨会检查原对话和当前轮次。核对完成后，可按授权追加指令、暂停、在原对话恢复，或处理可识别的单次审批。

## 第一次设置

1. 电脑端在「远程控制」选择项目和已获准外出访问的设备。开启「执行任务」，按需选中断和审批。
2. 打开「允许手机选任务」和「允许锁屏接管」。点「信任此手机」，确认 30 天或 90 天的期限和操作范围。每个项目限一台手机。
3. 临时控制结束或星轨重启后，在手机完成原设备验证，进入同一项目，点「恢复桌面接管」。每次最多 8 小时，不超过信任期限。
4. 点「连接桌面任务」。锁屏且最小化时点「唤起并核对」。若显示其他对话，另行确认定位。窗口展开本身不会发指令。电脑解锁时可能看到窗口内容。

## 结束与撤销

- 「结束本次接管」保留信任。电脑端「移除信任」或关闭手机控制会撤销该项目的信任。
- 续接只恢复原有桌面操作，不能新建星轨任务、操作队列、留言或发起后台接入。手机不能自行增加权限。每一次审批仍需核对。
- 升级不会自动信任原来获准查看的手机。账号、查看授权和快照沿用本机数据。更新前请核对仍在运行的任务，退出星轨会结束临时控制和浏览器会话。

## 适用条件

Windows x64 实验功能。电脑须保持唤醒、联网，星轨、Tailscale 和桌面应用须保持运行。仅支持同用户、本机控制台、单一且可核验的 Codex 主窗口。不会解锁 Windows。窗口、会话、轮次或授权不符时停止相关操作，结果不明时不会自动重发。

[手机信任图文教程](https://github.com/houshonEr/codex-orbit/blob/v1.7.0/docs/guide.md#手机信任) · [数据与权限](https://github.com/houshonEr/codex-orbit/blob/v1.7.0/docs/privacy.md)
