"""Loopback-only text assistant and iOS fixture. No local account, model or CLI is used.

Run python -m tests.relay_fixture to print the computer and simulated mobile URLs.
Both belong to a temporary profile. Type 'stop' to release the listeners.
"""

import copy
import sys
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from server.codex import CodexError
from tests.archive_fixture import ArchiveDemo

QUESTION = "你想优先检查哪种场景？"
ANSWER = "手机竖屏"
RESULT = "建议先检查星名与刻度的间距，再对照日间版和夜间版的定位点。"


class DemoDispatch:
    """Drop-in transport that only ever returns synthetic questions and replies."""

    duration = 0.5

    def __init__(self, target, prompt, valid):
        self.target = target
        self.prompt = prompt
        self.valid = valid
        self.lock = threading.Lock()
        self.current = dict(
            state="starting", thread=uuid4().hex[:24], request="", questions=[], result="", error=""
        )

    def start(self):
        with self.lock:
            if self.prompt.endswith("直接总结"):
                self._advance()
            elif self.prompt.endswith("模拟失败"):
                self.current.update(state="failed", error="unavailable")
            else:
                question = {
                    "header": "补充说明",
                    "question": QUESTION,
                    "options": [{"label": text, "description": ""} for text in (ANSWER, "电脑宽屏")],
                    "isOther": True,
                }
                self.current.update(
                    state="waiting",
                    request=uuid4().hex,
                    questions=[question],
                    answerUntil=int((time.time() + 300) * 1000),
                )

    def _advance(self):
        self.current.update(state="running", request="", questions=[])
        self.end = time.monotonic() + self.duration

    def status(self):
        with self.lock:
            if self.current["state"] == "running" and time.monotonic() >= self.end:
                self.current.update(state="done", result=RESULT)
            return copy.deepcopy(self.current)

    def answer(self, request, answers):
        with self.lock:
            if self.current["state"] != "waiting" or self.current["request"] != request:
                raise CodexError("stale")
            if len(answers) != 1 or not answers[0].strip() or len(answers[0]) > 1000:
                raise CodexError("invalid")
            self._advance()

    def cancel(self):
        with self.lock:
            if self.current["state"] in ("starting", "running", "waiting"):
                self.current.update(state="cancelled", questions=[], request="")

    def close(self):
        self.cancel()


@contextmanager
def synthetic_dispatch():
    # Prevent runtime discovery even if the constructor binding moves.
    with (
        patch("server.dispatch.locate", return_value=None),
        patch("server.relay.Dispatch", DemoDispatch),
        patch("server.httpd.addresses", return_value=[]),
        patch("server.watch.disk_free", return_value=120 * 1024**3),
    ):
        yield


def main():
    with tempfile.TemporaryDirectory(prefix="orbit-relay-") as root, synthetic_dispatch():
        env = ArchiveDemo(Path(root))
        try:
            env.refresh()
            env.change("seed")
            phone = env.net.network.peers[0]
            env.remote.approve(phone.id, "device", env.identity.api.current().stamp)
            remote = env.app.remote_info()
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            print(remote["url"], flush=True)
            for line in sys.stdin:
                if line.strip() == "stop":
                    break
                env.change(line.strip())
                print("ok", flush=True)
        finally:
            env.close()


if __name__ == "__main__":
    main()
