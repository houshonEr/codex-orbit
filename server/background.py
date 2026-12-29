"""Join one existing turn via the official CLI's default app-server proxy.

The CLI owns endpoint selection. Never start a service, search for sockets,
subscribe to another project's turns, or fall back to a new local server.
"""

from __future__ import annotations

import json
import subprocess
import threading
import time
from contextlib import contextmanager, suppress

from websockets.exceptions import WebSocketException
from websockets.sync.client import unix_connect

from . import native
from .codex import MAX_LINE, CodexError
from .control_engine import _policy
from .dispatch import WRITE_TIMEOUT
from .live_engine import LiveEngine
from .live_host import _BINDINGS, _bound, _dispose, _environment, _Inspector, _Socket
from .media import key

_TARGET = (*_BINDINGS, "thread", "task", "latest", "mode")


class _Pipes:
    """The official proxy carries a WebSocket over stdio, not line-oriented JSON.

    Adapt the child pipes directly to websockets' stream interface. No TCP
    listener, filesystem endpoint, authentication material or shell is needed.
    """

    def __init__(self, proc):
        self.proc = proc
        self.timeout = WRITE_TIMEOUT

    def settimeout(self, value):
        # The library enforces handshake/close deadlines via shutdown(), which
        # releases a blocking pipe read. Cap writes even on a stalled proxy.
        self.timeout = min(WRITE_TIMEOUT, value) if value is not None else WRITE_TIMEOUT

    def recv(self, size):
        return self.proc.stdout.read1(size)

    def sendall(self, data):
        timer = threading.Timer(self.timeout, self.close)
        timer.daemon = True
        timer.start()
        try:
            self.proc.stdin.write(data)
            self.proc.stdin.flush()
        finally:
            timer.cancel()

    def shutdown(self, how):
        self.close()

    def close(self):
        # This is only our per-connection proxy. Never stop the owning daemon.
        _dispose(self.proc)


def _running_cli(spec):
    binary = native.locate_cli()
    if not binary:
        raise CodexError("cliMissing")
    try:
        status = subprocess.run(
            [str(binary), "app-server", "daemon", "version"],
            cwd=spec["home"],
            env=_environment(spec),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=native.HIDDEN,
            timeout=3,
            check=True,
        )
        if json.loads(status.stdout).get("status") != "running":
            raise CodexError("daemonUnavailable")
    except (OSError, ValueError, AttributeError, subprocess.SubprocessError):
        raise CodexError("daemonUnavailable") from None
    return binary


class _Proxy(_Socket):
    def __init__(self, spec):
        binary = _running_cli(spec)
        self.process = subprocess.Popen(
            [str(binary), "app-server", "proxy"],
            cwd=spec["home"],
            env=_environment(spec),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=native.HIDDEN,
        )
        try:
            self.ws = unix_connect(
                sock=_Pipes(self.process),
                open_timeout=3,
                close_timeout=0.5,
                compression=None,
                max_size=MAX_LINE,
                max_queue=48,
            )
        except BaseException:
            self._release()
            raise

    def _release(self):
        _dispose(self.process)
        for stream in (self.process.stdin, self.process.stdout):
            with suppress(OSError):
                stream.close()

    def close(self):
        try:
            super().close()
        finally:
            self._release()


class _Target(_Inspector):
    def probe(self, spec, proc):
        self.spec, self.proc = spec, proc
        self.home, self.root = spec["home"], spec["root"]
        self._revision = spec["revision"]
        self._valid = lambda: True
        self._observer = True
        self._deadline = time.monotonic() + 5
        self._initialize()
        self._identity()
        tid = next((tid for tid in self._loaded() if key(tid) == spec["thread"]), None)
        if not tid:
            raise CodexError("notHosted")
        project = self._project()
        active = spec["mode"] == "attach"
        self._owned(tid, project)
        thread = self._details(tid, project, active=active)
        # Most releases only disclose these settings on thread/resume. If
        # advertised earlier, reject incompatible scopes without subscribing.
        if (
            ("sandbox" in thread and thread["sandbox"] not in (_policy(True), _policy(False)))
            or ("approvalPolicy" in thread and thread["approvalPolicy"] not in ("untrusted", "on-request"))
            or ("approvalsReviewer" in thread and thread["approvalsReviewer"] != "user")
            or thread.get("isolatedDynamicTools")
        ):
            raise CodexError("protected")
        turn, status = self._head(tid)
        if status != ("inProgress" if active else "interrupted") or key(tid, turn) != spec["task"]:
            raise CodexError("stale")
        self._identity()
        if not active:
            return "paused"
        flags = thread["status"].get("activeFlags") or []
        if "waitingOnApproval" in flags:
            return "approval"
        return "input" if "waitingOnUserInput" in flags else "running"


class BackgroundHost:
    """A scoped factory, never a daemon owner. Probe and join independently verify the live turn."""

    def __init__(self, spec):
        # Do not retain the user's prompt, attachments or display text.
        self.spec = {k: spec[k] for k in _TARGET if k in spec}

    @contextmanager
    def connection(self, spec):
        if (
            spec.get("mode") not in ("attach", "resume")
            or not spec.get("task")
            or spec.get("latest") != spec["task"]
            or not spec.get("principal")
            or not spec.get("thread")
            or not spec.get("project")
            or any(spec.get(k) != self.spec.get(k) for k in _TARGET)
            or not _bound(spec)
        ):
            raise CodexError("stale")
        try:
            client = _Proxy(spec)
        except (OSError, WebSocketException, ValueError, subprocess.SubprocessError):
            raise CodexError("daemonUnavailable") from None
        try:
            yield client
        except (OSError, WebSocketException, ValueError, TypeError, KeyError, AttributeError):
            raise CodexError("hostDisconnected") from None
        finally:
            client.close()

    def probe(self):
        # No thread/resume in a probe. LiveEngine verifies the returned policy
        # and exact turn again before it exposes any actions to the caller.
        with self.connection(self.spec) as proc:
            return _Target().probe(self.spec, proc)

    def engine(self):
        return LiveEngine(self)
