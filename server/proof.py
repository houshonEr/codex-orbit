"""Optional additional ChatGPT verification for an already trusted Tailscale device.

The isolated helper uses the official Codex device grant and an ephemeral
credential store. Its only output after verification is a yes/no owner match.
The desktop Codex account is never selected or changed by a mobile sign-in.
"""

from __future__ import annotations

import contextlib
import tempfile
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .accounts import LOGIN_TTL
from .codex import CodexError, CodexProcess
from .native import InvalidRuntime, locate


def isolated_client(home: Path) -> CodexProcess:
    try:
        program = locate("codex")
    except InvalidRuntime as exc:
        raise CodexError("invalidRuntime") from exc
    if not program:
        raise CodexError("missing")
    return CodexProcess(program, home, ephemeral=True)


class DeviceProof:
    def __init__(self, owner: str, create: Callable[[Path], CodexProcess] = isolated_client):
        self.owner = owner
        self._create = create
        self._mutex = threading.Lock()
        self._closed = threading.Event()
        self.deadline = time.monotonic() + LOGIN_TTL
        self._reply = {"state": "starting"}
        self._worker = threading.Thread(target=self._run, name="orbit-device-check", daemon=True)

    def start(self):
        self._worker.start()

    def _publish(self, state: str, **fields):
        with self._mutex:
            if not self._closed.is_set():
                self._reply = {"state": state, **fields}

    def _prove(self, rpc: CodexProcess) -> str:
        if not rpc.ephemeral or not self.owner or self._closed.is_set():
            return "failed"
        try:
            rpc.identity()
        except CodexError as exc:
            if exc.code != "signedOut":
                raise
        else:
            return "failed"  # never regard cached credentials as a fresh confirmation
        login = rpc.begin_login(device=True)
        left = max(0, self.deadline - time.monotonic())
        self._publish("waiting", url=login.url, code=login.code, expires=int((time.time() + left) * 1000))
        while time.monotonic() < self.deadline and not self._closed.wait(0.4):
            if not rpc.alive:
                return "failed"
            verdict = rpc.login_result(login)
            if verdict is None:
                continue
            if not verdict:
                return "failed"
            return "verified" if rpc.identity().principal == self.owner else "mismatch"
        with contextlib.suppress(CodexError):
            rpc.cancel_login(login)
        return "expired"

    def _run(self):
        result = "failed"
        private = None
        try:
            # The temporary home is independent from every desktop profile.
            with tempfile.TemporaryDirectory(prefix="orbit-mobile-", ignore_cleanup_errors=True) as folder:
                private = Path(folder).resolve()
                with self._create(private) as client:
                    result = self._prove(client)
                    if (private / "auth.json").exists():
                        result = "failed"
        except (OSError, CodexError, ValueError, TypeError, TimeoutError, RuntimeError):
            result = "failed"
        self._publish(result)
        # A Windows file scanner may briefly hold the already-empty, private directory.
        # rmdir cannot remove a nonempty directory. Never follow files after a grant ends.
        if private is not None:
            for delay in (0.03, 0.25, 0.8, 1.6):
                try:
                    private.rmdir()
                    break
                except FileNotFoundError:
                    break
                except OSError:
                    time.sleep(delay)

    def status(self) -> dict:
        with self._mutex:
            if self._closed.is_set() or time.monotonic() >= self.deadline:
                return {"state": "expired"}
            return dict(self._reply)

    def close(self):
        with self._mutex:
            self._closed.set()
            self._reply = {"state": "expired"}
