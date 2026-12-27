"""Disposable two-project Codex database for browser and integration tests."""

import json
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

from server.httpd import App

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "web" / "dist"


def uid():
    return str(uuid.uuid4())


class Fixture:
    def __init__(self, folder, count=24):
        self.home = Path(folder) / "codex"
        self.work = Path(folder) / "星图"
        self.extra = Path(folder) / "星图-副本"
        self.home.mkdir()
        self.work.mkdir()
        self.extra.mkdir()
        self.db = self.home / "state_5.sqlite"
        self.history = self.home / "thread_history_1.sqlite"
        self.main, self.aux = uid(), uid()
        self.segment, self.running = uid(), uid()
        self.recent = uid()
        self.clock = int(time.time())
        self.first = self.clock - 1800
        self.last = self.clock - 1200
        self.rollout = (
            self.home
            / "sessions"
            / "2099"
            / "01"
            / "06"
            / f"rollout-example-{self.main}_{self.segment}.jsonl"
        )
        self.rollout.parent.mkdir(parents=True)
        self.rollout.write_text("", encoding="utf-8")
        for asset in ("terminal", "report", "research", "network", "draft"):
            shutil.copyfile(ROOT / "web" / "public" / f"{asset}.webp", self.work / (asset + ".webp"))
        shutil.copyfile(self.work / "terminal.webp", self.extra / "external.webp")
        (self.work / "验收清单.md").write_text("# 结果", encoding="utf8")
        (self.home / "auth.json").write_text("DO_NOT_EXPORT_AUTH_VALUE", encoding="utf8")
        self._init(count)

    def _init(self, count):
        s = sqlite3.connect(self.db)
        s.executescript("""
        CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT, position INTEGER);
        CREATE TABLE project_roots(project_id TEXT, path TEXT);
        CREATE TABLE threads(id TEXT PRIMARY KEY, name TEXT, title TEXT, cwd TEXT, source TEXT,
          thread_source TEXT, archived INTEGER, model TEXT, project_id TEXT, rollout_path TEXT,
          attached_thread_parent_id TEXT, agent_role TEXT, agent_path TEXT, updated_at INTEGER);
        """)
        s.executemany("INSERT INTO projects VALUES(?,?,?)", [("a", "星图工作室", 0), ("b", "图像实验室", 1)])
        s.executemany(
            "INSERT INTO project_roots VALUES(?,?)", [("a", str(self.work)), ("b", str(self.extra))]
        )

        def thread(tid, name, wd, source="vscode", parent=None, project=None):
            s.execute(
                "INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    tid,
                    name,
                    "",
                    str(wd),
                    source,
                    "user",
                    0,
                    "sample-1",
                    project,
                    str(self.rollout) if tid == self.main else "",
                    parent,
                    None,
                    None,
                    self.clock,
                ),
            )

        thread(self.main, "制作观测网页", self.work)
        thread(self.aux, "测试图像识别", self.extra)
        private, nested = uid(), uid()
        thread(private, "private", self.work, '{"subagent":{"other":"guardian"}}')
        thread(nested, "nested", self.work, parent=self.main)
        s.commit()
        s.close()
        h = sqlite3.connect(self.history)
        h.executescript("""
        CREATE TABLE thread_turns(thread_id TEXT, turn_id TEXT, status TEXT, started_at INTEGER,
          completed_at INTEGER, rollout_ordinal INTEGER, duration_ms INTEGER, final_agent_item_id TEXT,
          PRIMARY KEY(thread_id,turn_id));
        CREATE TABLE thread_items(thread_id TEXT, turn_id TEXT, item_id TEXT, created_at_ms INTEGER,
          item_type TEXT, item_json TEXT, rollout_ordinal INTEGER);
        CREATE INDEX thread_items_idx ON thread_items(thread_id,turn_id);
        CREATE TABLE thread_history_projection_state(thread_id TEXT PRIMARY KEY,items_revision TEXT);
        """)
        for tid in [self.main, self.aux, self.segment, private, nested]:
            h.execute("INSERT INTO thread_history_projection_state VALUES(?,?)", (tid, uid()))
        for tid in [private, nested]:
            self._turn(h, tid, uid(), 1, self.first - 500, "DO_NOT_EXPORT_PRIVATE", "hidden")
        for i in range(count):
            self._turn(
                h,
                self.aux,
                uid(),
                i + 1,
                self.first - 4200 - i * 900,
                "处理第 " + str(i + 1) + " 组实验图像",
                "已完成实验记录。第 " + str(i + 1) + " 组来自本机测试样本。",
            )
        self._turn(
            h,
            self.main,
            self.recent,
            1,
            self.first,
            "制作观测网页",
            (
                "已完成界面优化。\n\n### 核心改动\n- **时间轴**：增加可拖动的活动轨迹，支持定位记录。\n"
                "- **实验阵列**：修复实验图像在不同尺寸上的裁切问题。\n\n"
                "![实际预览]("
                + str(self.work / "terminal.webp")
                + ")\n[验收清单]("
                + str(self.work / "验收清单.md")
                + ")\n"
                "![远端图片](https://invalid.invalid/forbidden.png)\n"
                "[无效](javascript:alert(1))\n<script>window.invalid=true</script>"
                "\n\n|项目|结果|\n|--|--|\n|接口|通过|\n\n"
                "```text\n<test>\n```\n结果中含有独有词 雪松坐标。\n"
            ),
        )
        for asset in ("network", "draft", "research", "report"):
            self._item(
                h,
                self.main,
                self.recent,
                int(self.first + 7),
                "imageView",
                path=str(self.work / (asset + ".webp")),
            )
        self._item(
            h, self.main, self.recent, self.first + 4, "imageView", path=str(self.extra / "external.webp")
        )
        self._item(
            h,
            self.main,
            self.recent,
            self.first + 3,
            "imageView",
            path=str(self.work / ".." / "星图-副本" / "external.webp"),
        )
        self._item(
            h,
            self.main,
            self.recent,
            self.first + 7,
            "fileChange",
            status="completed",
            changes=[
                {
                    "path": str(self.work / "chart.ts"),
                    "kind": {"type": "add"},
                    "diff": "alpha\nbeta\ngamma\n",
                },
                {
                    "path": str(self.work / "chart.ts"),
                    "kind": {"type": "update"},
                    "diff": "@@ -1 +1 @@\n-beta\n+bravo\n",
                },
            ],
        )
        self._item(
            h,
            self.main,
            self.recent,
            self.first + 8,
            "fileChange",
            status="failed",
            changes=[{"path": "DO_NOT_EXPORT_FAILED.ts", "kind": {"type": "add"}, "diff": "failed\n"}],
        )
        self._turn(h, self.segment, self.running, 1, self.last, "核对移动端访问和配对", "")
        self._item(
            h,
            self.segment,
            self.running,
            self.last + 1,
            "agentMessage",
            phase="final_answer",
            delivery="async",
            questions=[{"title": "选择"}],
            text="是否检查所有尺寸？",
        )
        self._item(
            h,
            self.segment,
            self.running,
            self.last + 5,
            "agentMessage",
            phase="commentary",
            text="已开始检查手机预览。",
        )
        self._item(h, self.segment, self.running, self.last + 10, "reasoning", text="DO_NOT_EXPORT_REASONING")
        self._item(
            h,
            self.segment,
            self.running,
            self.last + 16,
            "commandExecution",
            command="DO_NOT_EXPORT_COMMAND",
            aggregatedOutput="DO_NOT_EXPORT_OUTPUT",
        )
        self._item(
            h,
            self.segment,
            self.running,
            self.last + 20,
            "mcpToolCall",
            arguments={"key": "DO_NOT_EXPORT_TOOLS"},
        )
        self._item(
            h,
            self.segment,
            self.running,
            self.last + 25,
            "fileChange",
            status="completed",
            changes=[
                {
                    "path": str(self.work / "新页面.css"),
                    "kind": {"type": "update"},
                    "diff": "@@ -1 +1 @@\n-DO_NOT_EXPORT_PATCH\n+green\n",
                },
                *[
                    {
                        "path": str(self.work / directory / "更新说明.md"),
                        "kind": {"type": "add"},
                        "diff": "一行\n" * i,
                    }
                    for i, directory in enumerate(
                        [
                            "src/controls",
                            "src/pages",
                            "docs",
                            "tests",
                            "测试目录/较长的目录名称会在窄屏下自动省略/观测图介绍",
                        ],
                        start=2,
                    )
                ],
            ],
        )
        h.commit()
        h.close()

    def _item(self, h, sid, turn, timestamp, kind, **data):
        item = uid()
        h.execute(
            "INSERT INTO thread_items VALUES(?,?,?,?,?,?,(SELECT count(*)+1 FROM thread_items))",
            (
                sid,
                turn,
                item,
                int(timestamp * 1000),
                kind,
                json.dumps(dict(type=kind, id=item, **data), ensure_ascii=False),
            ),
        )
        return item

    def _turn(self, h, sid, tid, number, start, text, result):
        self._item(h, sid, tid, start, "userMessage", content=[{"type": "text", "text": text}])
        self._item(
            h, sid, tid, start + 1, "agentMessage", phase="commentary", text="正在核对输入和项目记录。"
        )
        mid = (
            self._item(h, sid, tid, start + 60, "agentMessage", phase="final_answer", text=result)
            if result
            else None
        )
        h.execute(
            "INSERT INTO thread_turns VALUES(?,?,?,?,?,?,?,?)",
            (
                sid,
                tid,
                "completed" if result else "inProgress",
                start,
                start + 62 if result else None,
                number,
                62000 if result else None,
                mid,
            ),
        )

    def update(self, finish=False, *, message=""):
        h = sqlite3.connect(self.history)
        sid = self.segment
        stamp = int(time.time())
        msg = self._item(
            h,
            sid,
            self.running,
            stamp,
            "agentMessage",
            phase="final_answer" if finish else "commentary",
            text="验证完成，桌面和手机均可查看结果。"
            if finish
            else message or "新进展已到达，开始最后一轮复核。",
        )
        if finish:
            h.execute(
                "UPDATE thread_turns SET status='completed',final_agent_item_id=?,completed_at=? WHERE turn_id=?",
                (msg, stamp, self.running),
            )
        h.execute(
            "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?", (uid(), sid)
        )
        h.commit()
        h.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="orbit-check-") as root:
        db = Fixture(root)
        app = App(db.home, STATIC, 0)
        runner = threading.Thread(target=app.run, daemon=True)
        runner.start()
        print(f"http://127.0.0.1:{app.local.server_port}/", flush=True)
        try:
            for line in sys.stdin:
                cmd = line.strip()
                if cmd == "stop":
                    break
                if cmd in ("update", "finish"):
                    db.update(cmd == "finish")
                print("ok", flush=True)
        finally:
            app.stop()
            runner.join(timeout=4)
