"""Local project exports, limited to an already authorized view and its saved stills."""

from __future__ import annotations

import base64
import json
import re
from collections import defaultdict
from datetime import datetime
from html import escape
from typing import TYPE_CHECKING

from .archive import StoredPhoto
from .assistant import RANGES, Phase

if TYPE_CHECKING:
    from .board import Snapshot

STATES = {
    "done": "已完成",
    "running": "进行中",
    "failed": "失败",
    "interrupted": "已中断",
    "unknown": "待确认",
}
SOURCES = {
    "question": "任务提问",
    "failed": "运行失败",
    "interrupted": "运行中断",
    "manual": "手动记录",
    "pending": "回复摘录",
}
ORIGINS = {"baseline": "初始快照", "auto": "自动保存", "manual": "手动保存", "watch": "目录监控"}
MIME = {
    "html": "text/html; charset=utf-8",
    "md": "text/markdown; charset=utf-8",
    "pdf": "application/pdf",
    "zip": "application/zip",
}


def date(ms):
    return datetime.fromtimestamp(ms / 1000).strftime("%Y-%m-%d %H:%M")


def md(text):
    # Never create Markdown images, links or HTML from text supplied by tasks.
    return re.sub(r"([\\\[\]\x60*_{}()#+.!|~$>-])", r"\\\1", escape(" ".join(text.split()), quote=False))


class Report:
    def __init__(
        self, view: Snapshot, project: str, period: str, *, images: bool, files: bool, issues: bool = True
    ):
        self.view = view
        self.phase = Phase(view, project, period)
        self.created = self.phase.created
        self.date = date(self.created)
        self.name = self.phase.info["name"]
        self.period = RANGES[period]
        self.intro = self.phase.profile.get("description", "")
        self.files = files
        self.issues = issues
        self.tasks = self.phase.tasks
        if not self.tasks:
            raise ValueError("这个范围还没有任务。")
        self.marks = self.phase.marks
        self.photos = []
        groups = defaultdict(list)
        if images:
            for item in view.manifest.get("archive", {}).get("items", []):
                if item["task"] in self.tasks and item["project"] == project and item["role"] == "result":
                    self.photos.append(item)
                    groups[item["snapshot"]["series"]].append(item)
        self.preview = []
        for group in list(groups.values())[:6]:
            self.preview.append(group[-1])
            if len(group) > 1:
                self.preview.append(group[0])
        self.stats = f"{len(self.marks)} 个里程碑"
        if images:
            self.stats += f"    /    {len(self.photos)} 版成果"

    def rows(self):
        yield "section", "阶段概览"
        if self.intro:
            yield "text", self.intro
        yield "text", self.phase.summary()
        yield "text", self.stats
        tasks = self.tasks.values()
        if self.files:
            count = self.phase.stats["files"]
            yield (
                "text",
                f"涉及 {count} 个文件，新增 {sum(t['added'] for t in tasks)} 行，删除 {sum(t['removed'] for t in tasks)} 行。仅累计已记录的补丁。",
            )
        for bucket, title, limit in [("changes", "核心进展", 4), ("verification", "验证摘录", 3)]:
            points = self.phase.points(bucket, limit)
            if points:
                yield "section", title
                for point in points:
                    yield "text", point["text"]
                    source = self.tasks[point["task"]]
                    yield "muted", date(source["updated"]) + "    " + source["title"]
        if self.issues:
            steps = self.phase.next_steps()
            if steps:
                yield "section", "下一步"
                for step in steps:
                    yield "text", step["text"]
            entries = self.phase.selected_issues
            if entries:
                yield "section", "问题追踪"
                closed = sum(i["resolved"] for i in entries)
                yield (
                    "muted",
                    f"{len(entries) - closed} 项待处理    /    {closed} 项已解决。自动摘录需回到任务核对。",
                )
                for item in entries:
                    state = "已解决" if item["resolved"] else "待处理"
                    yield "text", state + "    ·    " + item["text"]
                    source = self.tasks[item["task"]]["title"] if item["task"] else "独立问题"
                    yield "muted", f"{date(item['updated'])}    /    {SOURCES[item['kind']]}    /    {source}"
        if self.marks:
            yield "section", "里程碑"
            for tid, note in self.marks.items():
                t = self.tasks[tid]
                yield "sub", date(t["updated"]) + "    " + t["title"]
                if note:
                    yield "text", note
        if self.photos:
            yield "section", "成果演进"
            yield (
                "text",
                "按版本组展示范围内的首版与末版，最多六组。初始快照为首次采集时的现存文件，监控图片按项目活动关联。",
            )
            for item in self.preview:
                yield "image", item
        yield "section", "任务记录"
        for t in tasks:
            yield "sub", f"{STATES.get(t['state'], '待确认')}   /   {date(t['updated'])}   /   {t['title']}"
            digest = t.get("digest") or {}
            if t.get("summary"):
                yield "text", t["summary"]
            for key, label in [("changes", "改动"), ("verification", "验证"), ("pending", "待办")]:
                for point in digest.get(key, []):
                    if point not in t.get("summary", ""):
                        yield "text", f"{label}　{point}"
            if self.files and t["changes"]:
                yield "muted", "文件　" + "、".join(f["name"] for f in t["changes"])
        yield "muted", "由星轨根据本机任务生成。时间以电脑为准，验证与待办摘自当时的回复，请回到任务核对。"

    @staticmethod
    def caption(im):
        snap = im["snapshot"]
        return f"{im['name']}   ·   V{snap['version']:02d}   ·   {ORIGINS.get(snap['origin'], '快照')}   ·   {date(snap['captured'])}"

    def photo(self, im, full=False):
        photo = self.view.photos.get(im["id"])
        if not isinstance(photo, StoredPhoto):
            raise ValueError("部分图片已移除，请刷新后重试。")
        data = photo.full() if full else photo.read(False, "cover")
        if not data:
            raise ValueError("无法读取快照，请检查成果存储。")
        return data

    def markdown(self, bundled=False):
        lines = ["# " + md(self.name), self.period + "　·　" + self.date]
        for kind, content in self.rows():
            if kind == "image":
                text = md(self.caption(content))
                lines.append(f"![{text}]({self.filename(content)})" if bundled else "- " + text)
            else:
                lines.append({"section": "## ", "sub": "### "}.get(kind, "") + md(content))
        return "\n\n".join(lines) + "\n"

    def html(self):
        items = [
            '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
            '<meta name="viewport" content="width=device-width,initial-scale=1">',
            """<meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline';base-uri 'none'">""",
            "<title>星轨 · 项目报告</title><style>" + CSS + "</style><main>",
            "<header><small>ORBIT　/　PROJECT REPORT</small><h1>" + escape(self.name) + "</h1>",
            "<p>" + self.period + "　·　" + self.date + "</p></header>",
        ]
        grid = False
        for kind, value in self.rows():
            if kind == "image":
                if not grid:
                    items.append('<div class="grid">')
                    grid = True
                src = base64.b64encode(self.photo(value)).decode("ascii")
                items.append(
                    '<figure><img alt="成果图" src="data:image/webp;base64,'
                    + src
                    + '"><figcaption>'
                    + escape(self.caption(value))
                    + "</figcaption></figure>"
                )
            else:
                if grid:
                    items.append("</div>")
                    grid = False
                tag = {"section": "h2", "sub": "h3", "text": "p", "muted": "small"}[kind]
                items.append(f"<{tag}>{escape(value)}</{tag}>")
        return "\n".join(items) + "</main></html>"

    @staticmethod
    def filename(im):
        return "images/" + im["snapshot"]["digest"] + ".png"

    def bundle(self, archive, current):
        index, seen = [], set()
        for im in self.photos:
            if not current():
                raise ValueError("当前访问范围已更改。")
            path = self.filename(im)
            if path not in seen:
                data = self.photo(im, True)
                if not current():
                    raise ValueError("当前访问范围已更改。")
                archive.writestr(path, data)
                seen.add(path)
            index.append(
                {
                    "name": im["name"],
                    "file": path,
                    "turn": self.tasks[im["task"]]["title"],
                    "version": im["snapshot"]["version"],
                    "captured": im["snapshot"]["captured"],
                    "origin": im["snapshot"]["origin"],
                }
            )
        html = self.html()
        if not current():
            raise ValueError("当前访问范围已更改。")
        archive.writestr("report.html", html)
        archive.writestr("report.md", self.markdown(True))
        archive.writestr("index.json", json.dumps(index, ensure_ascii=False, indent=2))


CSS = """
*{box-sizing:border-box}body{margin:0;background:#f2eedf;color:#243c36;font:16px/1.78 "Microsoft YaHei",system-ui,sans-serif}
main{width:min(960px,96%);margin:24px auto;padding:clamp(18px,5vw,54px);background:#fffcf3;border:1px solid #dad4bc;border-radius:16px;overflow-wrap:anywhere}
header{border-bottom:3px double #a6a383;padding-bottom:16px}header small{color:#a54b24;font:bold 13px monospace;letter-spacing:2px}
h1,h2,h3{line-height:1.45;break-after:avoid;color:#174740}h1{margin:12px 0;font-size:clamp(26px,5vw,42px)}
h2{font-size:23px;margin:34px 0 20px;padding-left:12px;border-left:4px solid #b65a32}
h3{font-size:17px;padding-top:16px;border-top:1px solid #dcd6c4;margin:20px 0 8px}
p{margin:7px 0;white-space:pre-wrap}small,figcaption{display:block;color:#52655e;font-size:13px;margin-top:10px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}
figure{margin:0;break-inside:avoid}img{display:block;width:100%;object-fit:contain;aspect-ratio:1.55;background:#eee9dc;border-radius:9px}
@media(max-width:620px){.grid{grid-template-columns:1fr}}@media print{main{margin:0;width:100%;border:0;padding:0}body,main{background:white}}
"""
