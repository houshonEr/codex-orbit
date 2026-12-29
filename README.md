# 星轨 · Codex Orbit

**离开电脑后，用手机看 Codex 的项目进展。** 星轨将本机对话整理成图文任务，汇总离开期间的更新。打开一个项目，就能沿时间轴回看每轮请求、回复、改动和成果图。

**[下载 Windows x64 完整版](https://github.com/houshonEr/codex-orbit/releases/download/v0.7.0/Codex-Orbit-0.7.0-windows-x64.zip)**　·　[图文教程](docs/guide.md)　·　[所有版本](https://github.com/houshonEr/codex-orbit/releases)　·　[数据与权限](docs/privacy.md)

![项目一览中的封面、计划、最近成果与未读进展](docs/projects.webp)

*截图使用示例账号与模拟任务。星轨是独立开发的本地项目看板，与 OpenAI 无隶属关系。*

## v0.7.0 · 在手机上继续对话

在电脑的 **项目一览 → 选择项目 → 对话** 中选择一台已经获准查看的 Tailscale 设备，给它临时开启手机对话。打开手机看板，选择同一个项目，输入问题或引用某轮任务，核对将发送的文字，再点「确认发送」。

![项目中的独立文字对话与设备授权](docs/relay.webp)

| 先核对引用 | 回答澄清问题 | 查看结果并追问 |
| --- | --- | --- |
| ![发送前预览](docs/mobile-preview.webp) | ![回复问题](docs/mobile-answer.webp) | ![结果与追问](docs/mobile-result.webp) |

**手机默认只读。** 每次只对一个项目和一台外出设备开放，最多发送 10 次。关闭或到期后原查看授权仍保留。局域网配对只能查看。

**适合分析和写作。** 可以对照原回复问「哪些改动还没验证？请给我一份手机验收清单」。确认后，文字会发送给 Codex，使用当前账号的额度。星轨在独立会话里处理文字，不向模型开放项目文件、命令或原会话控制权。回复保存在本机星轨中。需要修改代码或处理桌面应用中的审批时，请回原客户端操作。

[按步骤开启、提问和撤销](docs/guide.md#项目对话与手机回复) · [查看本版变化](docs/changes-0.7.0.md)

## 项目助理

打开 **项目一览 → 选一个项目 → 助理**。先看最近 24 小时或一周完成了什么，再点开每条摘要核对原始任务。用问题清单跟踪未解决的事项，导出阶段报告时可选择是否附上问题。

![项目助理的阶段摘要、进展与来源](docs/assistant.webp)

| 浏览阶段进展 | 跟进问题 |
| --- | --- |
| ![手机查看阶段摘要](docs/mobile-assistant.webp) | ![手机查看问题](docs/mobile-issues.webp) |

摘要直接从本机记录提取，不需要额外的模型调用。看板列出的待办和验证结论来自任务文本，可能有遗漏。电脑上可以补记问题、标为解决或重新打开，已授权的手机同步查看。

[项目助理使用教程](docs/guide.md#项目助理和问题跟踪) · [导出阶段报告](docs/guide.md#里程碑和项目报告)

## 项目工作台

| 想了解什么 | 从哪里看 |
| --- | --- |
| 哪个项目最需要关注？ | 「项目一览」显示当前计划、未读动态和最近成果。可置顶、排序、自选封面和颜色、归档不常看的项目。 |
| 这个项目改到了哪里？ | 在工作台的「任务」「助理」「成果」「文件」「里程碑」「对话」间切换。展开文件能找到涉及它的任务。 |
| 我离开时发生了什么？ | 回到看板点「查看汇总」，按项目读新增进展、完成结果和待答复的问题。 |
| 回复中没附图怎么办？ | 在电脑「成果画廊 → 成果存储」指定项目内的输出子目录，捕捉新增或覆盖的图片，并查看归档健康状态。此功能默认关闭。 |
| 晚上如何在手机上查看？ | 点顶栏的月亮切换夜间模式。在项目页可直接切换项目、放大或对比历史图片。 |
| 怎么整理阶段成果？ | 在时间轴标记里程碑，点「项目报告」导出 HTML、PDF 或 Markdown。电脑还可打包报告和成果 PNG。 |

![星图工作室项目工作台和任务时间轴](docs/timeline.webp)

### 从初稿到定稿

点「成果」选择一组图片，在缩略图上切换版本。用「对比上一版」或指定基准，拖动分隔线、左右并排或高亮差异。点击大图还可以连续播放。

![同一张环月海报，滑动对照第三版和第四版的山脊、月面与配色](docs/slider.webp)

**从第一张快照开始保留。** 星轨按当前账号和工作区保存项目内可读取的图片。首次补录只保留当时可读的现有版本，标为「初始快照」。在采集前就被覆盖的内容无法还原。程序关闭、未提供可识别的路径或连续改写过快时，可能漏掉中间版本。已授权的手机可查看并下载快照。

[项目工作台](docs/guide.md#项目一览和工作台) · [监控成果目录](docs/guide.md#监控成果目录) · [历史版本对比](docs/guide.md#浏览和对比历史版本) · [里程碑和报告](docs/guide.md#里程碑和项目报告)

## 第一次使用

1. **在运行 Codex 的 Windows 电脑上解压。** 选择「全部解压」，进入 `Codex-Orbit` 文件夹，双击 `Orbit.exe`。浏览器会自动打开[本机看板](http://127.0.0.1:43127/)。不用安装 Python 或 Node.js。
2. **关联你自己的账号。** 已用 ChatGPT 登录本机 Codex 时会自动关联。否则点「使用 ChatGPT 登录」，在 OpenAI 官方页面确认后返回。无需 GitHub 账号、API Key 或开发者提供的配置。
3. **确认同步。** 点右上角「当前账号」，核对工作区。在本机 Codex 发起一轮对话，回到看板看它从「进行中」变为「已完成」，再点开最终回复。页面打开时默认每 4 秒检查一次。

> **能看到哪些任务？** 星轨显示当前账号和工作区在这台电脑上可核实归属的历史与新任务。登录不会从云端或其他电脑下载全部记录。新电脑首次登录后可能显示空看板。要创建首个项目任务，请使用 [Windows 桌面应用](https://learn.chatgpt.com/docs/app/windows) 或 [Codex CLI](https://developers.openai.com/codex/cli/)。

### 选择下载包

| 下载 | 适用情况 |
| --- | --- |
| **[完整版 · Windows x64](https://github.com/houshonEr/codex-orbit/releases/download/v0.7.0/Codex-Orbit-0.7.0-windows-x64.zip)** | 首次使用推荐。含 [OpenAI Codex App Server 0.180.0](https://github.com/openai/codex/releases/tag/rust-v0.180.0)，无需另装 CLI 即可发起登录。请保留 `runtime` 文件夹。 |
| [轻量版 · Windows x64](https://github.com/houshonEr/codex-orbit/releases/download/v0.7.0/Codex-Orbit-0.7.0-windows-x64-lite.zip) | 已有兼容的桌面版或原生命令行工具，希望使用本机 Codex 组件。 |
| [源码包](https://github.com/houshonEr/codex-orbit/releases/download/v0.7.0/Codex-Orbit-0.7.0-source.zip) | 用于开发和自行构建，见[开发说明](docs/development.md)。GitHub 的 Code → Download ZIP 也是源码。 |

两个 Windows 包都附带可离线阅读的 `图文教程.html` 和 `使用说明.txt`。可用 [SHA256SUMS.txt](https://github.com/houshonEr/codex-orbit/releases/download/v0.7.0/SHA256SUMS.txt) 核对文件。升级时先从系统托盘退出旧版，再解压到新文件夹。

## 在手机上接着看

| 查看项目 | 夜间浏览 | 回看成果 |
| --- | --- | --- |
| ![手机项目卡片](docs/mobile-projects.webp) | ![夜间模式](docs/mobile-night.webp) | ![成果版本演进](docs/mobile-evolution.webp) |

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

[更多排查步骤](docs/guide.md#常见问题)　·　[隐私与退出](docs/privacy.md)　·　[开发和验证](docs/development.md)　·　[本版更新](docs/changes-0.7.0.md)

在 [Issues](https://github.com/houshonEr/codex-orbit/issues) 反馈时请只附版本号、现象和脱敏后的复现步骤。请勿公开真实任务、账号、设备地址、二维码、登录链接或配置文件。
