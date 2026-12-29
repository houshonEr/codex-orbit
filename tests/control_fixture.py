"""A local-only demonstration of the control flow with a synthetic Codex engine."""

import queue
import sqlite3
import sys
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server.codex import CodexError
from server.media import key
from tests.archive_fixture import SKY, ArchiveDemo
from tests.fixture import uid


class DemoEngine:
    def __init__(self):
        self.inbox = queue.Queue()
        self.stop = threading.Event()
        self.question = ""

    def interrupt(self):
        self.stop.set()

    def steer(self, text):
        self.inbox.put(("progress", text))

    def respond(self, request, decision, answer):
        if not self.question or request != self.question:
            raise CodexError("stale")
        self.question = ""
        self.inbox.put(("resolved", (request, decision, answer)))

    def run(self, spec, emit, valid):
        assert spec["home"].parent.name.startswith("orbit-")
        emit("thread", {"thread": spec["thread"] or key("mock-thread")})
        emit("running", {"task": spec.get("latest", "")})
        emit("progress", {"text": "已核对海报源文件，正在检查导出尺寸与构图。"})
        if "立即结束" in spec["prompt"]:
            emit("finished", {"state": "done", "text": "已完成海报的尺寸检查，预览图与目标比例一致。"})
            return
        if "持续" not in spec["prompt"]:
            self.question = "trial-run"
            emit(
                "question",
                dict(
                    id=self.question,
                    kind="command",
                    title="运行海报导出检查",
                    detail="npm run check:poster\n核对导出尺寸和安全边距，检查后继续生成预览。",
                    options=[],
                ),
            )
        while not self.stop.is_set() and valid():
            try:
                kind, value = self.inbox.get(timeout=0.1)
            except queue.Empty:
                continue
            if kind == "progress":
                emit("progress", {"text": "已收到追加指令 · " + value})
                continue
            request, decision, answer = value
            emit("resolved", {"id": request})
            if decision == "accept":
                self.question = "trial-input"
                emit(
                    "question",
                    dict(
                        id=self.question,
                        kind="input",
                        title="选择发布尺寸",
                        detail="本次预览优先适配哪一种画幅？",
                        options=["竖版海报", "横版展示"],
                    ),
                )
            else:
                emit(
                    "finished",
                    {
                        "state": "done",
                        "text": "已根据选择完成预览 · " + answer if answer else "已跳过本次检查。",
                    },
                )
                return
        emit("finished", {"state": "interrupted", "text": "已停止本轮工作。"})


class DemoHost:
    def __init__(self, env):
        self.env = env
        self.project = ""

    def start(self, spec):
        self.project = spec["project"]

    def scan(self):
        return {
            r["id"]: "running"
            for r in self.env.refresh()["tasks"]
            if r["state"] == "running" and r["project"] == self.project
        }

    def close(self, force=False):
        self.project = ""


class DemoLive(DemoEngine):
    def __init__(self, host):
        super().__init__()
        self.host = host
        self.detached = False

    def detach(self):
        self.detached = True
        self.stop.set()

    def run(self, spec, emit, valid):
        def send(kind, data):
            if kind == "finished" and spec["mode"] == "attach" and not self.detached:
                f = self.host.env.fixture
                with closing(sqlite3.connect(f.history)) as db:
                    for thread, turn in db.execute("SELECT thread_id,turn_id FROM thread_turns"):
                        if key(thread, turn) == spec["task"]:
                            db.execute(
                                "UPDATE thread_turns SET status='interrupted',completed_at=? WHERE turn_id=?",
                                (int(time.time()), turn),
                            )
                            db.execute(
                                "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?",
                                (uid(), thread),
                            )
                            db.commit()
                            break
                self.host.env.refresh()
            if kind == "thread":
                data["write"] = True
            emit(kind, data)

        if spec["mode"] == "attach":
            spec = dict(spec, prompt="持续")
        super().run(spec, send, valid)


class DemoQueue:
    def add(self, spec, text, valid):
        assert valid()
        return uid()

    def pending(self, spec, handle, valid):
        assert valid()
        return True

    def cancel(self, spec, handle, valid):
        assert valid()


def main():
    with (
        tempfile.TemporaryDirectory(prefix="orbit-control-") as home,
        patch("server.control.ControlEngine", DemoEngine),
        patch("server.httpd.addresses", return_value=[]),
        patch("server.live._host", lambda: DemoHost(env)),
        patch("server.live._engine", DemoLive),
        patch("server.live._queue", DemoQueue),
    ):
        env = ArchiveDemo(Path(home).resolve())
        try:
            env.refresh()
            env.change("seed")
            assert (Path(home) / SKY).is_dir()
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            for line in sys.stdin:
                if line.strip() == "stop":
                    break
                env.change(line.strip())
                print("ok", flush=True)
        finally:
            env.close()


if __name__ == "__main__":
    main()
