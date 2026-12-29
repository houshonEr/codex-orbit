"""Extract short, local summaries from already public turn data. No command or patch bodies."""

import re
from collections.abc import Iterator

from .text import FENCE, LINK, flat, shorten

CHANGE = re.compile(
    r"新增|增加|添加|修复|解决了|支持|改为|改成|改进|更新|优化|调整|实现|重构|替换|提升|降低|"
    r"移除|删除|恢复|生成|补齐|补充|修订|导出|整理了|交付|部署了|完成了|已完成|"
    r"\b(?:added|fixed|updated|changed|removed|implemented|created|generated|refactored|improved|"
    r"replaced|resolved|exported|deployed|completed|now supports?)\b",
    re.I,
)
VERIFY = re.compile(
    r"已(?:验证|检查|测试|复核)|(?:测试|验证|检查|构建|编译|验收|回归|用例|审查).{0,18}(?:通过|成功|完成|正常|无误)|"
    r"通过了?(?:全部|所有)?(?:测试|验证|检查|验收)(?=[，,:：、\s]|$)|"
    r"已通过.{0,10}(?:测试|验证|检查|验收)|\d+\s*(?:项|个|条)?\s*(?:全部)?通过|"
    r"\b(?:passed|verified|validated|tested|succeeded|checks? (?:ok|green)|build successful)\b",
    re.I,
)
PENDING = re.compile(
    r"尚未|仍未|未能|暂未|还未|未(?:通过|验证|完成|运行|解决|测试|执行|覆盖|检查|部署)|"
    r"待(?:办|确认|处理|验证|测试|解决)|还需|仍需|需要你|无法|阻塞|受阻|失败|待你|请确认|"
    r"\b(?:failed|blocked|unable to|could not|couldn't|cannot|pending|unverified|todo|"
    r"still need|needs? (?:a |your )?(?:review|approval|confirmation)|not (?:yet )?(?:run|verified|tested|done|passed))\b",
    re.I,
)
INTENT = re.compile(
    r"^(?:如果|可以考虑|建议|是否|接下来|我会|我将|计划|准备|下一步|请|将会|正在|你可以|"
    r"(?:if|when|try|please|should|would|we will|i will|i'll|we'll|you can|going to|plan to)\b)",
    re.I,
)
GENERIC = re.compile(r"^(?:(?:任务|操作|工作|本轮)?已完成|完成了?|搞定了?|[Dd]one|[Cc]ompleted)[！!]*$")
HEADINGS = {
    "pending": re.compile(
        r"待办|遗留|待确认|未完成|限制|已知问题|下一步|\b(?:todo|pending|remaining|limitations|next steps|blockers)\b",
        re.I,
    ),
    "verification": re.compile(
        r"验证|测试|检查|验收|\b(?:tests?|testing|verification|validation|checks?)\b", re.I
    ),
    "changes": re.compile(
        r"改动|变化|更新|改进|修改|修复|交付|结果|发现|\b(?:changes|results|findings|updates|fixes)\b", re.I
    ),
}
CONTACT = re.compile(
    r"(?i)(?:[a-z0-9_.+%-]{1,90}@[a-z0-9.-]+\.[a-z]{2,}|(?:[a-z]:[/\\]|~[/\\]|\\\\|(?<!\w)/)"
    r"[^，。；！？、\s`“”’‘]+)"
)


def excerpt(text: str) -> str:
    """Keep link labels but avoid promoting addresses and absolute paths onto cards."""
    text = LINK.sub(r"\1", text)
    text = re.sub(r"(?i)(?:https?|file)://[^\s，。；！？、`]+", "", text)
    return flat(CONTACT.sub("[已隐藏]", text))


def sentences(text: str) -> Iterator[tuple[str, str]]:
    """Short excerpts in source order. Leave code, tables and quoted examples to the full reply."""
    section = ""
    body = FENCE.sub("\n", text[:24000])
    body = re.sub(r"~~~.*?(?:~~~|$)", "\n", body, flags=re.S)
    for raw in body.splitlines():
        line = raw.strip()
        if not line:
            continue
        if len(line) > 2400 or line.startswith(("!", "|", ">", "<", "---")) or LINK.fullmatch(line):
            section = ""
            continue
        plain = excerpt(line)
        if not plain or not re.search(r"\w", plain):
            continue
        heading = line.startswith("#") or line.rstrip("*").endswith((":", "："))
        bold = (
            line.startswith("**")
            and line.endswith("**")
            and re.fullmatch(
                r"(?:核心|本次|主要)?(?:改动|变化|验证|结果|更新|测试|待办|下一步|已知问题)(?:内容|结果)?|"
                r"(?:changes|results|findings|tests|verification|next steps|limitations)",
                plain,
                re.I,
            )
        )
        if (heading or bold) and not VERIFY.search(plain):
            section = next((k for k, pattern in HEADINGS.items() if pattern.search(plain)), "")
            continue
        for part in re.split(r"(?<=[。！？；;])|(?<=[.!?])\s+", plain):
            part = part.strip(" 。.；;")
            if part and part != "[已隐藏]":
                yield section, part


def classify(section: str, part: str) -> str:
    if re.match(r"^(?:如果|假如|假设|若|(?:if|suppose|assuming)\b)", part, re.I):
        return ""
    # Ignore references to a past defect or a zero failure count when bucketing.
    evidence = re.sub(r"(?<!\d)0\s*(?:项|个)?\s*(?:失败|failed\b)", "", part, flags=re.I)
    evidence = re.sub(
        r"(?:修复|解决了|\b(?:fixed|resolved)\b)[^,，;；]{0,32}?(?:失败|无法|\bfailed\b)",
        "",
        evidence,
        flags=re.I,
    )
    if (
        PENDING.search(evidence)
        or section == "pending"
        or re.match(r"^(?:下一步|Next steps?)[,，：: ]", part, re.I)
    ):
        return "pending"
    if INTENT.match(part) or part.endswith(("?", "？")) or GENERIC.fullmatch(part):
        return ""
    if VERIFY.search(part) or (
        section == "verification" and re.search(r"通过|成功|无误|正常|\bok\b", part, re.I)
    ):
        return "verification"
    if section == "changes" or CHANGE.search(part):
        return "changes"
    return ""


def summarize(
    *, state: str, requests: list, notes: list, result: str, files: int, steps: list, step: str | None
) -> tuple[dict, dict]:
    """Use one plan snapshot. Never estimate completion from elapsed time or command counts."""
    running = state == "running"
    stage = shorten(excerpt(step), 110) if running and step else ""
    completed = [row for row in steps if row["status"] == "completed"]
    latest = notes[-1] if notes else {}
    replied = bool(latest and requests and requests[-1]["time"] > latest["time"])
    if replied:
        latest = {}
    question = running and latest.get("kind") == "question" and not result
    prompt = requests[0]["text"] if requests else ""
    if prompt.startswith("「") and "」\n" in prompt:
        prompt = prompt.split("」\n", 1)[1]
    goal = next((part for _, part in sentences(prompt)), "")
    digest = {"goal": shorten(goal, 118), "changes": [], "verification": [], "pending": []}
    first = ""
    main_changes, findings = [], []
    for section, part in sentences(result or latest.get("text", "")):
        first = first or part
        group = "pending" if question else classify(section, part)
        if not group:
            if (
                not section
                and len(result) > 260
                and not files
                and len(findings) < 2
                and 12 <= len(part) <= 136
                and not INTENT.match(part)
                and not part.endswith(("?", "？"))
                and part not in findings
            ):
                findings.append(part)
            continue
        items = digest[group]
        point = shorten(part, 136)
        if (
            group == "changes"
            and section == "changes"
            and len(main_changes) < 3
            and point not in main_changes
        ):
            main_changes.append(point)
        if len(items) < (3 if group == "changes" else 2) and point not in items:
            items.append(point)
    if main_changes:
        digest["changes"] = main_changes
    elif not (digest["changes"] or digest["verification"] or digest["pending"]):
        digest["changes"] = findings
    changes, pending = digest["changes"], digest["pending"]
    primary = changes[0] if changes else ""
    if not changes:
        if files:
            changes.append(f"补丁记录涉及 {files} 个文件")
        elif completed and not result:
            changes.append("计划已完成项 · " + shorten(excerpt(completed[-1]["text"]), 96))
    if running and not result and not pending:
        next_item = next((row["text"] for row in steps if row["status"] == "pending"), "")
        if next_item:
            pending.append("计划待办 · " + shorten(excerpt(next_item), 96))
    if running and not result:
        focus = first or stage or ("已收到补充请求，等待 Codex 更新进展" if replied else "")
    elif state in ("failed", "interrupted") and pending:
        focus = pending[0]
    else:
        focus = primary or (pending[0] if pending and GENERIC.fullmatch(first) else first)
        if GENERIC.fullmatch(focus) and changes:
            focus = changes[0]
    return {
        "focus": shorten(focus or (changes[0] if changes else ""), 126),
        "completed": len(completed),
        "total": len(steps),
        "stage": stage,
    }, digest
