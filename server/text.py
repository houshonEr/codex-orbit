"""Extract display text solely from user-facing messages, without a model or network."""

import json
import re
from pathlib import PureWindowsPath
from urllib.parse import unquote

PRIVATE = re.compile(
    r"(?i)(?:\b(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA)[\w-]{12,}"
    r"|(?<!\w)eyJ[\w-]{8,}\.[\w-]{6,}\.[\w-]{6,}"
    r"|(?:bearer\s+)[\w=./+~-]{8,}"
    r"|(?:[\w_.-]{0,48}(?:api[ _-]?key|access[ _-]?token|secret|password|passwd|token)|密码|密钥|口令)"
    r"[\"']?\s*[:：=]\s*[\"']?[^\s\"',，。;；&<>`]{4,})"
)
LOC = re.compile(r"(?i)(?:[a-z]:[/\\](?:users|documents and settings)[/\\]|/(?:home|users)/)[^/\\\s\]\)]+")
ATTACHMENT = re.compile(r':{1,2}codex-file-[\w-]+\{[^}\r\n]*?\bpath="([^"]+)"[^}\r\n]*\}')
LINK = re.compile(r"!?\[([^\]\r\n]{0,2048})\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)")
FILE = re.compile(r"(?i)\.(?:png|jpe?g|webp|gif|avif|bmp)$")
UI_EVENT = re.compile(
    r"(?m)^\s*::(?:browser-complete|archive|code-comment|automation-update|app-\w+)\{.*\}\s*$"
)
USER_HEADER = re.compile(
    r"(?is)^# Files mentioned by the user:.*?\n#{1,3}\s*(?:My request(?: for Codex)?|Request|Task)\s*:?\s*"
)
FENCE = re.compile(r"```.*?(?:```|$)", re.S)


def clean(text: str) -> str:
    """Discard UI control markup, private-looking values, and non-user-facing injected blocks."""
    if not isinstance(text, str):
        return ""
    text = text.replace("\x00", "").replace("\r\n", "\n").strip()
    text = re.sub(
        r"(?is)<(?:environment_context|permissions instructions|app-context|user_instructions)>.*?</(?:environment_context|permissions instructions|app-context|user_instructions)>",
        "",
        text,
    )
    text = re.sub(
        r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)",
        "[密钥已隐藏]",
        text,
    )
    text = UI_EVENT.sub("", text)
    text = re.sub(r"(?:cite|filecite|navlist|entity|image_group).*?", "", text)
    text = ATTACHMENT.sub(lambda m: "`" + PureWindowsPath(unquote(m[1])).name + "`", text)
    text = LOC.sub("~/用户", text)
    text = re.sub(r"(?i)(https?://)[^/ \n:@]+:[^/ \n@]+@", r"\1[已隐藏]@", text)
    return PRIVATE.sub("[已隐藏]", text).strip()


def _question_reply(match: re.Match) -> str:
    """Preserve human-visible choices, never the serialized interaction ids."""
    try:
        choices = json.loads(match[1])
        if not isinstance(choices, list):
            return ""
        return "\n\n".join(
            f"「{row.get('question', '补充问题')}」\n{row['answer']}"
            for row in choices
            if isinstance(row, dict) and isinstance(row.get("answer"), str)
        )
    except (ValueError, TypeError):
        return ""


def public_prompt(text: str) -> str:
    text = USER_HEADER.sub("", text.strip())
    text = re.sub(
        r"(?s)<send_user_message_question_reply>\s*(.*?)\s*</send_user_message_question_reply>",
        _question_reply,
        text,
    )
    if text.startswith(
        (
            "# AGENTS.md instructions",
            "<environment_context>",
            "<permissions instructions>",
            "<subagent_notification>",
            "<turn_aborted>",
            "<instructions>",
        )
    ):
        return ""
    text = re.sub(
        r"(?im)^# (?:Context from my IDE setup|Active file|Open tabs):.*?(?=# My request for Codex:)",
        "",
        text,
        flags=re.S,
    )
    return clean(re.sub(r"^# My request for Codex:\s*", "", text.strip()))


def flat(text: str) -> str:
    text = LINK.sub(r"\1", FENCE.sub(" ", text))
    text = re.sub(r"(?:https?://|file:/{2,})[^\s\u3000-\u9fff]+", "", text)
    text = re.sub(r"(?im)^[\s>|#*➜•·-]*(?:\d+[.)、]\s*)?", "", text)
    text = re.sub(r"(?i)</?\w+[^>]*>|[\*`~#|]|!\[.*?\]", "", text)
    return re.sub(r"\s+", " ", text).strip(" ：:，,。.、")


def shorten(s: str, n: int) -> str:
    if len(s) <= n:
        return s
    end = s[:n]
    idx = max(end.rfind(i) for i in " 。；，、,:：")
    if idx >= max(n - 12, 10):
        end = end[:idx]
    return end.strip(" ，,。") + "…"


# Intent patterns are used only for untitled or very long requests. The full request
# and final response stay accessible in the detail view.
def topic_title(text: str) -> str:
    """Compact recurring request types without depending on a particular folder or id."""
    if re.search("登录|登陆|关联账号|绑定账号", text) and re.search("同步|历史任务|历史记录", text):
        product = re.search(r"codex|github|notion|gitlab|jira|linear", text, re.I)
        name = ""
        if product:
            name = {"codex": "Codex", "github": "GitHub", "gitlab": "GitLab"}.get(
                product[0].lower(), product[0]
            ) + " "
        if re.search("手机|远程|外出|异地", text):
            return name + "账号同步与远程访问"
        return name + "账号登录与历史同步"
    view = re.search(r"任务|进度|数据|监控|日志|项目|成本|资源", text)
    if (
        view
        and re.search(r"看板|仪表盘|网页|大屏", text)
        and re.search(r"图像说明|展示|可视化|看板|仪表盘", text)
    ):
        product = re.search(
            r"\b(?:codex|github|jira|notion|gitlab|linear|jenkins|vscode)\b|codex", text, re.I
        )
        name = (
            {"codex": "Codex", "github": "GitHub", "gitlab": "GitLab"}.get(product[0].lower(), product[0])
            if product
            else ""
        )
        subject = "任务" if "任务" in text else view[0]
        verb = "优化" if re.search("优化|调整|改版", text[:25]) else "搭建"
        return f"{verb} {name} {subject}可视化看板" if name else f"{verb}{subject}可视化看板"
    if re.search("ppt|演示文稿|幻灯片", text, re.I):
        subjects = [s for s in ("演讲稿", "提纲", "论文", "答辩", "汇报") if s in text]
        if subjects:
            return "演示文稿与" + "、".join(subjects[:2])
    if "矢量" in text:
        if re.search("模糊|清晰度|失真|锯齿", text):
            return "改善矢量化后的图像清晰度"
        if re.search("位图|像素图|栅格图", text):
            return "位图转矢量图"
    elements = [s for s in ("文字", "箭头", "图片", "图标", "图层", "画布", "形状", "标注") if s in text]
    actions = [s for s in ("旋转", "缩放", "伸缩", "移动", "裁剪", "对齐", "导出", "粘贴") if s in text]
    if elements and actions and re.search("问题|无法|不能|修复|错误", text):
        return "修复" + "与".join(elements[:2]) + "的" + "和".join(actions[:2]) + "问题"
    return ""


def title_for(prompt: str, reply: str, thread_name: str, first: bool) -> str:
    request = flat(prompt)
    name = flat(thread_name)
    if prompt.startswith("「") and "」\n" in prompt:
        return shorten(flat(prompt.split("」\n", 1)[1].splitlines()[0]) or "补充选择", 28)
    version = re.search(
        r"\b[vV]?\d+\.\d+(?:\.\d+)?\s*(?:\*\*)?\s*(?:更新至|升级至|升级到|→|->)\s*(?:\*\*)?\s*([vV]?\d+\.\d+(?:\.\d+)?)",
        reply[:420],
    )
    if version and len(request) > 30:
        return f"{version[1]} 版本更新" + ("与验收" if re.search("验收|测试通过", reply) else "")
    if (
        first
        and name
        and len(name) <= 29
        and "…" not in name
        and not name.startswith(("#", "##", "Files mentioned"))
    ):
        return name
    if re.fullmatch(
        r"(?:好[的吧]?|可以|继续(?:任务|工作|吧|执行)?|开始(?:工作|执行)?|确认|同意|ok)[.。！! ]*",
        request,
        re.I,
    ):
        strong = re.search(r"\*\*([^*\n]{6,28})\*\*", reply[:140])
        return strong[1] if strong else shorten(flat(reply).split("。")[0] or name or request, 26)
    if len(request) <= 15 and request:
        return request
    topic = topic_title(request[:550])
    if topic:
        return topic
    heading = re.search(r"(?m)^#{1,2}\s+(.{4,32})\s*$", reply[:220])
    if heading:
        candidate = flat(heading[1])
        if 6 <= len(candidate) <= 29 and not re.match(
            r"^(?:一、|[0-9]\.|主要|本次|核心|完成|当前|最终|验证|交付)", candidate
        ):
            return candidate
    if not request or len(request) < 5:
        return shorten(name or flat(reply) or "未命名任务", 28)
    request = (
        re.sub(
            r"^(?:好的?|那么?|继续吧|现在|下一步|首先|然后|麻烦|请你?|再|帮我|我希望|我想要?|我需要|我的(?:诉求|要求|需求)(?:就)?是|你可以|能否|能不能|给我|来|，|,| )+",
            "",
            request,
        )
        or request
    )
    parts = re.split(r"[。；！\n？!?]", request)
    first_sentence = next((p for p in parts if len(p) > 3), request)
    if len(first_sentence) > 28:
        options = [p for p in re.split(r"[，,：:]", first_sentence) if 5 <= len(p) <= 28]
        verbs = r"^(?:编写|绘制|设计|更新|同步|修改|更改|删除|修复|打开|制作|查找|检查|分析|增加|添加|生成|编译|优化|比较|对比|确认|补充|重做|重新|完成|搭建|导出|安装|创建|部署|绘图|复查|整理|解决|排查|测试|调整)"
        candidate = next((p for p in options if re.match(verbs, p)), "")
        if candidate:
            return candidate
    return shorten(first_sentence, 28)


def highlights(answer: str, count: int = 4) -> list[str]:
    """Rank changes and verification statements above download links and instructions."""
    ranked = {}
    context = 0
    for pos, line in enumerate(FENCE.sub("", answer).splitlines()):
        line = line.strip()
        if line.startswith("#"):
            context = (
                3
                if re.search("核心|改动|功能|优化|完成|结果|变化|改进|更新|调整|发现|修复|重点", line)
                else 0
            )
            if re.search("步骤|操作说明|使用方式|下载|交付|下一步|建议", line):
                context = -3
            continue
        if not line or line.startswith(("!", "---")) or len(line) > 6000:
            continue
        table = line.startswith("|")
        if table and (LINK.search(line) or line.count("|") > 4):
            continue
        if len(re.sub(r"[-*|\s`]", "", LINK.sub("", line))) < 6:
            continue
        plain = flat(line)
        if len(plain) < 8 or re.match(
            r"^(?:[a-zA-Z]:[/\\]|[./\\]|下载|查看|打开|运行 |启动.+后|点击|访问|如果|你可以|下一步|建议|请|需要你|待确认)",
            plain,
        ):
            continue
        if re.search(r"[-: ]{5,}|\.(?:exe|docx|pptx|pdf|xlsx|png|zip|md|txt|html)$", plain, re.I):
            continue
        for n, part in enumerate(re.split(r"(?<=[。！？])", plain)[:4]):
            part = part.strip().rstrip("。")
            if (
                len(part) < 8
                or part in ranked
                or re.match(
                    r"^(?:你(?:先|要|想|觉得|看|可以|愿意|确认)|如果|请|我(?:可以|会继续|接下来)|下一步|要不要|是否需要)",
                    part,
                )
                or part.endswith(("？", "?"))
                or re.search(r"(?:如下|以下功能|如下所示|包括以下|以下几点|下面几项)[：:]?$", part)
            ):
                continue
            score = context - (2 if table else 0)
            if pos == 0 and n == 0:
                score += 4
                if (
                    len(part) >= 17
                    and "**" in line
                    and re.search("完成|新增|修复|更新|构建|生成|实现|优化|修订|交付", part)
                ):
                    score += 6
            if n > 0 or re.match("^(该|它|这些|这部分|其中|因此|此外|另外|上述)", part):
                score -= 3
            if line.startswith("**") and re.search(r"\d+\s*(页|处|项|个|条|张|份|版)", part):
                score += 5
            if n == 0 and re.match(r"^[-*+]\s", line):
                score += 2
            if n == 0 and re.match(r"^(?:[-*+]\s*)?\*\*[^*]{2,20}\*\*\s*[：: ]", line):
                score += 5
            if re.search(
                r"新增|增加|修复|解决|支持|改为|改成|改进|更新至|优化|调整|实现|重构|替换|减少|提升|降低|从.+到|保留|重绘|移除|恢复|构建|生成|补齐|提高",
                part,
            ):
                score += 4
            if re.search(
                r"测试.{0,6}通过|通过.{0,5}测试|验证通过|已验证|未通过|仍未|无法|尚未|失败|未完成|未解决",
                part,
            ):
                score += 6
            if 15 <= len(part) <= 88:
                score += 1
            if re.search(r"稍后|将会|接下来|可以继续|你确认|保持原样|待你|再决定|需确认|我的建议", part):
                score -= 4
            ranked[part] = (score, pos, n)
    best = sorted(ranked, key=lambda k: -ranked[k][0])[:count]
    return [shorten(text, 145) for text in sorted(best, key=lambda k: ranked[k][1:])]


def category(text: str, fallback: str = "") -> str:
    for kind, pattern in (
        ("report", r"ppt|讲稿|幻灯|汇报|报告|演示文稿|word|论文|文档|提纲|latex|docx|pdf"),
        (
            "network",
            r"github|git\b|同步仓库|远程|网络连接|登录|部署|网络请求|安装|服务端|服务器|域名|rustdesk",
        ),
        ("terminal", r"网站|网页|看板|页面|html|浏览器|大屏|codex|前端|组件|界面"),
        (
            "research",
            r"粒子|颗粒|显微|实验|衬底|图像采集|相机|分子|轨迹|筛选|图像识别|光斑|动态|测量|分析|理论|公式|模型|回转|物理|matlab|样本|输运|晶体|球棍|微观|attraction",
        ),
        (
            "draft",
            r"绘图|绘制|示意图|图片|旋转|矢量|排版|画图|图标|像素|四联图|视频|配色|布局|素材|图表|作图|设计|封面",
        ),
    ):
        if re.search(pattern, text, re.I):
            return kind
    return category(fallback) if fallback else "terminal"
