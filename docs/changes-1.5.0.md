# 星轨 v1.5.0 · 锁屏后台与窗口还原

[Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v1.5.0/Codex-Orbit-1.5.0-windows-x64.zip) · [轻量版](https://github.com/houshonEr/codex-orbit/releases/download/v1.5.0/Codex-Orbit-1.5.0-windows-x64-lite.zip) · [源码](https://github.com/houshonEr/codex-orbit/releases/download/v1.5.0/Codex-Orbit-1.5.0-source.zip) · [SHA256 校验值](https://github.com/houshonEr/codex-orbit/releases/download/v1.5.0/SHA256SUMS.txt)

想在锁屏后继续控制任务，建议从星轨发起任务，或者在离开电脑前把正在执行的桌面对话转到星轨后台。无需另开共享终端。电脑需保持唤醒、联网，星轨与外出访问连接需持续运行。

## 这次可以做什么

- **接入正在运行的原轮次**　如果兼容的官方本机后台服务已托管本轮，点「接入后台」，核对权限后即可追加、答复、处理受支持的审批或暂停，无需显示原窗口。
- **还原最小化窗口**　Windows 仍解锁时，手机可确认还原唯一的 Codex 主窗口。电脑会显示窗口内容，还原后需再核对原对话。
- **从暂停点转到后台**　独立桌面窗口无法直接接入时，在锁屏前暂停，等确认中断后点「转到后台继续」。默认新建对话分支并只读分析。分支复制上下文，共用项目文件。原客户端已释放对话时，也能选择「原对话」。两种方式都可单独允许写入项目。
- **明确锁屏下能做的事**　桌面已锁且后台未托管本轮时，星轨无法操作原窗口。单独获准的手机可提交「下一轮留言」，在原生队列里核对或撤回。它不会修改正在执行的这一轮。
- **重连和撤权**　接入前再次核对账号、项目、原轮次和实际权限。接入失败后可重新检查。未确认的指令不会自动补发。控制权过期或撤销后，旧操作失效。

## 使用和升级

电脑打开「远程控制」，给已获外出访问的设备按需开启当前项目的执行、中断和审批权限。选择一条桌面任务，或额外允许手机在本项目选取。手机打开原外出地址进入「控制」。电脑接电时可在「同步设置」临时保持唤醒。锁屏不会自动迁移独立任务，操作 Windows 窗口仍需解锁。

升级前请核对队列与进行中的任务，保存工作并备份。退出旧版，解压新版后使用 OrbitSetup.exe 选择原安装目录升级。保留本机账号、外出设备与历史快照，临时控制授权和恢复点会随程序退出而清空。下载包未签名，请核对校验值。

[后台接管图文教程](https://github.com/houshonEr/codex-orbit/blob/v1.5.0/docs/guide.md#后台接管) · [安装与升级](https://github.com/houshonEr/codex-orbit/blob/v1.5.0/docs/guide.md#退出与升级) · [权限说明](https://github.com/houshonEr/codex-orbit/blob/v1.5.0/docs/privacy.md)
