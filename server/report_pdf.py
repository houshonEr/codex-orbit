"""Render a paginated, fixed-layout A4 facsimile with the computer's own CJK fonts."""

from __future__ import annotations

import os
import threading
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .reports import Report

LIMIT = threading.BoundedSemaphore(1)
INK = "#21443e"
MUTED = "#526960"
RUST = "#ad512d"
W, H, PAD = 1240, 1754, 92


def font(size, bold=False):
    folder = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "Fonts"
    for filename in (
        folder / ("msyhbd.ttc" if bold else "msyh.ttc"),
        folder / "simsun.ttc",
        Path("/System/Library/Fonts/PingFang.ttc"),
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
    ):
        if filename.is_file():
            return ImageFont.truetype(str(filename), size=size)
    raise ValueError("未找到本机中文字体，请下载 HTML 报告后在浏览器打印。")


def lines(text, face, width):
    # Measure runs rather than individual glyphs so wide punctuation and Latin names fit.
    text = " ".join(text.split())
    while text:
        lo, hi = 1, min(len(text), 160)
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if face.getlength(text[:mid]) <= width:
                lo = mid
            else:
                hi = mid - 1
        yield text[:lo]
        text = text[lo:].lstrip()


def render(report: Report, current):
    if not LIMIT.acquire(blocking=False):
        raise ValueError("另一份 PDF 正在生成，请稍后重试。")
    try:
        return Pages(report, current).build()
    finally:
        LIMIT.release()


class Pages:
    def __init__(self, report, current):
        self.report = report
        self.current = current
        self.fonts = {
            k: font(s, b)
            for k, s, b in (
                ("title", 52, True),
                ("section", 34, True),
                ("sub", 27, True),
                ("text", 25, False),
                ("muted", 21, False),
            )
        }
        self.page = 0
        self.output = BytesIO()
        self.new()

    def new(self):
        self.page += 1
        if self.page > 80:
            raise ValueError("报告超过 80 页，请缩小范围或导出 HTML。")
        self.image = Image.new("RGB", (W, H), "#fffcf4")
        self.draw = ImageDraw.Draw(self.image)
        self.y = 133
        self.draw.text((PAD, 55), "ORBIT     /     PROJECT REPORT", RUST, font=self.fonts["muted"])
        self.draw.text(
            (W - PAD, 55),
            self.report.period + "    ·    " + self.report.date,
            MUTED,
            font=self.fonts["muted"],
            anchor="ra",
        )
        self.draw.line((PAD, 104, W - PAD, 104), INK, 3)
        self.draw.line((PAD, H - 107, W - PAD, H - 107), "#cec8b4", 2)
        self.draw.text((PAD, H - 82), "星轨    /    项目报告", MUTED, font=self.fonts["muted"])
        self.draw.text((W - PAD, H - 82), f"{self.page:02d}", INK, font=self.fonts["muted"], anchor="ra")

    def flush(self):
        if not self.current():
            raise ValueError("查看范围已更改。")
        self.image.save(self.output, "PDF", append=self.page > 1, resolution=150, quality=90, title="Orbit")
        self.image.close()

    def need(self, height):
        if self.y + height > H - 136:
            self.flush()
            self.new()

    def row(self, kind, text):
        face = self.fonts[kind]
        step = int(face.size * 1.6)
        offset = 0
        if kind in ("section", "sub"):
            self.need(step + 92)
            self.y += 24
            if kind == "section":
                offset = 24
                self.draw.rectangle((PAD, self.y + 9, PAD + 7, self.y + 41), fill=RUST)
        for line in lines(text, face, W - 2 * PAD - offset):
            self.need(step)
            self.draw.text((PAD + offset, self.y), line, fill=MUTED if kind == "muted" else INK, font=face)
            self.y += step
        self.y += 8

    def pair(self, items):
        self.need(407)
        for pos, im in enumerate(items):
            x = PAD + pos * 542
            self.draw.rounded_rectangle((x, self.y, x + 514, self.y + 308), radius=12, fill="#f1edde")
            with Image.open(BytesIO(self.report.photo(im))) as pic:
                pic.thumbnail((514, 308), Image.Resampling.LANCZOS)
                self.image.paste(pic, (x + (514 - pic.width) // 2, self.y + (308 - pic.height) // 2))
            label = next(lines(im["name"], self.fonts["muted"], 507), "")
            if len(label) < len(im["name"]):
                label = label[:-1] + "…"
            caption = self.report.caption(im)[len(im["name"]) :].lstrip(" ·")
            self.draw.text((x, self.y + 319), label, INK, font=self.fonts["muted"])
            self.draw.text((x, self.y + 351), caption, MUTED, font=self.fonts["muted"])
        self.y += 401

    def build(self):
        self.row("title", self.report.name)
        items = []
        for kind, value in self.report.rows():
            if kind == "image":
                items.append(value)
                if len(items) == 2:
                    self.pair(items)
                    items = []
                continue
            if items:
                self.pair(items)
                items = []
            self.row(kind, value)
        self.flush()
        return self.output.getvalue()
