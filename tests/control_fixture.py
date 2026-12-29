"""A local-only demonstration of the control flow with a synthetic Codex engine."""

import queue
import sys
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

from server.codex import CodexError
from server.media import key
from tests.archive_fixture import SKY, ArchiveDemo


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
        emit("running", {})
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


def main():
    with (
        tempfile.TemporaryDirectory(prefix="orbit-control-") as home,
        patch("server.control.ControlEngine", DemoEngine),
        patch("server.httpd.addresses", return_value=[]),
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
