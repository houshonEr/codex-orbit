"""Join one exact live turn on the Orbit-owned server, without taking it away from the terminal."""

from __future__ import annotations

import threading
import time
from contextlib import suppress

from .codex import CodexError
from .control_engine import STOP_GRACE, TURN_TIMEOUT, _policy, _root_only, _safe_thread, _Stopped
from .dispatch import _same
from .live_host import _bound, _Inspector
from .media import key


def _scope(response, tid, root, project, active):
    thread = response["thread"]
    policy = response.get("sandbox")
    if (
        thread.get("id") != tid
        or not _same(response.get("cwd"), root)
        or not _root_only(response.get("runtimeWorkspaceRoots"), root)
        or response.get("modelProvider") != "openai"
        or response.get("isolatedDynamicTools")
        or response.get("approvalsReviewer") != "user"
        or response.get("approvalPolicy") not in ("untrusted", "on-request")
        or policy not in (_policy(True), _policy(False))
    ):
        raise CodexError("protected")
    _safe_thread(thread, root, project, loaded=True, active=active, legacy=True)
    return policy == _policy(True)


class LiveEngine(_Inspector):
    def __init__(self, host):
        super().__init__()
        self._host = host
        self._detached = threading.Event()
        self._observer = True
        self._resuming = False
        self._closing = False

    def detach(self):
        # Losing a phone connection is not a user request to stop terminal work.
        self._detached.set()

    def _check(self):
        if self._detached.is_set():
            raise CodexError("detached")
        if self._closing:
            # Only the final same-turn stop check runs after a phone grant
            # expires. No new action, tool answer or prompt may be submitted.
            if time.monotonic() >= self._deadline or not _bound(self.spec):
                raise CodexError("changed")
            return
        super()._check()

    def _match(self, active):
        turn, status = self._head(self._thread)
        if (
            status != ("inProgress" if active else "interrupted")
            or key(self._thread, turn) != self.spec["task"]
            or self.spec["task"] != self.spec["latest"]
        ):
            raise CodexError("stale")
        return turn

    def _join(self):
        self._initialize()
        self._identity()
        project = self._project()
        tid = next((tid for tid in self._loaded() if key(tid) == self.spec["thread"]), None)
        if not tid:
            raise CodexError("stale")
        self._thread = tid
        active = not self._resuming
        self._details(tid, project, active=active)
        self._owned(tid, project)
        self._match(active)
        # No settings are passed when joining. The desktop keeps its execution policy.
        response = self._call("thread/resume", threadId=tid, excludeTurns=True)
        write = _scope(response, tid, self.root, project, active)
        self._identity()
        turn = self._match(active)
        if active:
            self.spec["write"] = write
        elif self.spec["write"] and not write:
            raise CodexError("protected")
        self._emit("thread", {"thread": key(tid), "write": self.spec["write"]})
        if active:
            self._turn = turn
            self._submitted = True
            with self._lock:
                self._active = True
            self._emit("running", {"task": key(tid, turn)})
        else:
            self._match(False)
            self._begin()
        self._stream()

    def _interrupt(self):
        # Refuse a delayed stop that could otherwise affect a different live turn.
        until = time.monotonic() + 1
        while self._head(self._thread) != (self._turn, "inProgress"):
            # A fresh turn/start acknowledgement can arrive a little ahead
            # of the readable turn projection. Never fall back to a different id.
            if time.monotonic() >= until:
                raise CodexError("stale")
            time.sleep(0.06)
        super()._interrupt()

    def run(self, spec, emit, valid):
        if spec.get("mode") not in ("resume", "attach"):
            raise CodexError("target")
        self._resuming = spec["mode"] == "resume"
        self.spec = dict(spec)
        self.home, self.root = spec["home"], spec["root"]
        self._revision = spec["revision"]
        self._emit, self._valid = emit, valid
        self._deadline = time.monotonic() + TURN_TIMEOUT
        try:
            self._check()
            with self._host.connection(spec) as self.proc:
                try:
                    self._join()
                finally:
                    # Only a *new* Orbit-initiated continuation is owned by Orbit.
                    # A joined turn survives timeout, revocation and disconnection.
                    if self._resuming and self._turn and not self._received_end:
                        self._closing = True
                        self._deadline = time.monotonic() + STOP_GRACE
                        with suppress(OSError, ValueError, CodexError):
                            self._abort()
        except _Stopped:
            if self._resuming:
                self._finish("interrupted", "任务已在提交给 Codex 前停止。")
            else:
                raise CodexError("detached") from None
        except Exception as exc:
            if self._received_end and self._closed:
                return
            if self._submitted and not self._received_end:
                raise CodexError("detached") from None
            if isinstance(exc, CodexError):
                raise
            raise CodexError("hostDisconnected") from None
        finally:
            with self._lock:
                self._closed = True
                self._reply = None
                self._steer = ""
            self._early.clear()
            self._changes.clear()
            self._pending.clear()
            self._seen.clear()
            self._final = ""
            self.spec = {}
            self._emit = self._valid = self.proc = None
