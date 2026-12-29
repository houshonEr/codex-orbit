# 星轨 · Codex Orbit

**在电脑上运行 Codex，在手机上看它做到哪一步。** 星轨把本机对话按项目整理成图文任务。查看正在执行的计划，读完一轮的核心改动，再把两次成果放在一起对照。

**[下载 Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v0.3.0/Codex-Orbit-0.3.0-windows-x64.zip)**　·　[图文教程](docs/guide.md)　·　[所有版本](https://github.com/houshonEr/codex-orbit/releases)　·　[数据与权限](docs/privacy.md)

![电脑任务总览，按项目查看正在进行和最近完成的任务](docs/overview.webp)

*截图使用示例账号与模拟任务。星轨是独立开发的本地查看工具，与 OpenAI 无隶属关系。*

## v0.3.0 有什么新功能

| 想了解什么 | 从哪里看 |
| --- | --- |
| 现在需要我处理什么？ | 「任务总览」优先显示等待答复的进行中任务。点计划进度条，查看当前步骤和已完成项。 |
| 最近在忙哪些项目？ | 点「任务活动」里的柱子查看当天或该时段新建的任务。从「项目动态」进入项目时间轴。 |
| 这轮做了什么，还有哪些问题？ | 点开任务，在「任务摘要」里看改动、验证记录和待办。摘要在本机提取，可向下查看原文。 |
| 两版成果差在哪？ | 进入「项目一览 → 具体项目 → 时间轴 → 跨轮对比」。选两轮，查看共同修改的文件，拖动分隔线对照图片。 |

![跨轮对比示例。左边是日间星图，右边是夜间星图，下方列出两轮改动文件](docs/compare.webp)

没有公开计划时，星轨只显示实际进展。图片读取项目内的当前文件。想保留前后两版，请让 Codex 用不同的文件名分别保存。[查看进度与摘要](docs/guide.md#查看进度与摘要) · [时间轴与跨轮对比](docs/guide.md#时间轴与跨轮对比)

## 第一次使用

1. **在运行 Codex 的 Windows 电脑上解压。** 选择「全部解压」，进入 `Codex-Orbit` 文件夹，双击 `Orbit.exe`。浏览器会自动打开[本机看板](http://127.0.0.1:43127/)。不用安装 Python 或 Node.js。
2. **关联你自己的账号。** 已用 ChatGPT 登录本机 Codex 时会自动关联。否则点「使用 ChatGPT 登录」，在 OpenAI 官方页面确认后返回。无需 GitHub 账号、API Key 或开发者提供的配置。
3. **确认同步。** 点右上角「当前账号」，核对工作区。在本机 Codex 发起一轮对话，回到看板看它从「进行中」变为「已完成」，再点开最终回复。页面打开时默认每 4 秒检查一次。

> **能看到哪些任务？** 星轨显示当前账号和工作区在这台电脑上可核实归属的历史与新任务。登录不会从云端或其他电脑下载全部记录。新电脑首次登录后可能显示空看板。要创建任务，请使用 [Windows 桌面应用](https://learn.chatgpt.com/docs/app/windows) 或 [Codex CLI](https://developers.openai.com/codex/cli/)。

### 选择下载包

| 下载 | 适用情况 |
| --- | --- |
| **[完整版 · Windows x64](https://github.com/houshonEr/codex-orbit/releases/download/v0.3.0/Codex-Orbit-0.3.0-windows-x64.zip)** | 首次使用推荐。含 [OpenAI Codex App Server 0.180.0](https://github.com/openai/codex/releases/tag/rust-v0.180.0)，无需另装 CLI 即可发起登录。请保留 `runtime` 文件夹。 |
| [轻量版 · Windows x64](https://github.com/houshonEr/codex-orbit/releases/download/v0.3.0/Codex-Orbit-0.3.0-windows-x64-lite.zip) | 已有兼容的桌面版或原生命令行工具，希望使用本机 Codex 组件。 |
| [源码包](https://github.com/houshonEr/codex-orbit/releases/download/v0.3.0/Codex-Orbit-0.3.0-source.zip) | 用于开发和自行构建，见[开发说明](docs/development.md)。GitHub 的 Code → Download ZIP 也是源码。 |

两个 Windows 包都附带可离线阅读的 `图文教程.html` 和 `使用说明.txt`。可用 [SHA256SUMS.txt](https://github.com/houshonEr/codex-orbit/releases/download/v0.3.0/SHA256SUMS.txt) 核对文件。升级时先从系统托盘退出旧版，再解压到新文件夹。

## 在手机上接着看

| 看正在做什么 | 找到新进展 | 阅读任务摘要 |
| --- | --- | --- |
| ![手机任务总览](docs/phone.webp) | ![最近更新和未读进展](docs/updates.webp) | ![任务详情、验证记录和待办](docs/reply.webp) |

**外出或使用移动网络**　电脑和手机安装 [Tailscale](https://tailscale.com/download) 并连接同一账号。在电脑看板点「手机访问 → 外出访问」，找到自己的手机，确认授权后用手机扫码。出门前关闭手机 Wi-Fi 试一次。

**只在家里临时查看**　两端连接同一可信局域网，在「手机访问 → 同一局域网」生成一次性配对码。此模式使用明文 HTTP，请勿在公共网络使用。

电脑要开机、联网且未休眠，星轨要保持运行。外出访问还要保持两端 Tailscale 在线。手机可查看任务，不能远程执行命令。请勿将看板端口开放到公网。

[设置手机访问、验证连接与撤销设备](docs/guide.md#手机访问)

点铃铛可查看未读进展。按 `Ctrl+K` 搜索请求、计划、回复和文件名。外出访问开启后，点电脑任务详情里的手机图标，已授权的手机扫码就能打开同一轮。

## 遇到问题

| 现象 | 先检查这里 |
| --- | --- |
| 解压后找不到 `Orbit.exe` | 可能下载了源码。使用上方 Windows 完整版链接。 |
| 未找到 Codex 或组件校验失败 | 把完整版全部解压到新目录，保留 `runtime`，不要混用旧文件。 |
| 登录后没有任务 | 核对「当前账号」、工作区和本机数据目录，再在这台电脑的 Codex 中开始一轮对话。 |
| 手机打不开 | 请使用电脑生成的手机地址。手机里的 `127.0.0.1` 指向手机自己。检查电脑休眠和两端网络。 |

[更多排查步骤](docs/guide.md#常见问题)　·　[隐私与退出](docs/privacy.md)　·　[开发和验证](docs/development.md)　·　[本版更新](docs/changes-0.3.0.md)

在 [Issues](https://github.com/houshonEr/codex-orbit/issues) 反馈时请只附版本号、现象和脱敏后的复现步骤。请勿公开真实任务、账号、设备地址、二维码、登录链接或配置文件。
