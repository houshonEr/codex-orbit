"""A single explicitly started, authenticated local Codex app-server for a terminal.

No discovery of other processes. The server itself binds to port zero. Only its
startup announcement may select the endpoint. Neither terminal arguments nor
HTTP responses contain a credential. Each observer has a separate connection.
"""

from __future__ import annotations

import hashlib
import json
import os
import queue
import re
import secrets
import subprocess
import threading
import time
from contextlib import contextmanager, suppress

from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

from . import native
from .accounts import credential_revision
from .codex import MAX_LINE, CodexError
from .control_engine import EVENTS, ControlEngine, _safe_thread
from .dispatch import _same, _text
from .media import key

_ADDRESS = re.compile(rb"listening on: ws://127\.0\.0\.1:(\d{1,5})")
_BINDINGS = ("principal", "project", "home", "root", "rootId", "revision")
_AUTH_ENV = "ORBIT_TERMINAL_CAPABILITY"


def _read_port(stream, port):
    """Drain stderr without retaining messages (which could contain user data)."""
    with stream, suppress(OSError, ValueError):
        announced = False
        while line := stream.readline(8192):
            if not announced and (match := _ADDRESS.fullmatch(line.strip())):
                port.put_nowait(int(match[1]))
                announced = True
        if not announced:
            port.put_nowait(0)


def _dispose(proc):
    if proc is not None and proc.poll() is None:
        with suppress(OSError, subprocess.TimeoutExpired):
            proc.terminate()
            proc.wait(2)
        if proc.poll() is None:
            with suppress(OSError, subprocess.TimeoutExpired):
                proc.kill()
                proc.wait(1)


def _environment(spec):
    env = native.child_environment()
    env["CODEX_HOME"] = str(spec["home"])
    env.pop(_AUTH_ENV, None)
    return env


def _run_server(executable, spec, token, port):
    args = [str(executable)]
    if executable.name.casefold() != native.SERVER_NAME:
        args.append("app-server")
    else:
        args.extend(["--session-source", "cli"])
    args.extend(
        [
            "--listen",
            "ws://127.0.0.1:0",
            "--ws-auth",
            "capability-token",
            "--ws-token-sha256",
            hashlib.sha256(token.encode("ascii")).hexdigest(),
        ]
    )
    for option in (
        "analytics.enabled=false",
        "check_for_update_on_startup=false",
        'sandbox_mode="workspace-write"',
        'approval_policy="on-request"',
        "sandbox_workspace_write.writable_roots=[]",
        "sandbox_workspace_write.network_access=false",
        "sandbox_workspace_write.exclude_tmpdir_env_var=true",
        "sandbox_workspace_write.exclude_slash_tmp=true",
        "features.multi_agent=false",
        "features.default_mode_request_user_input=true",
    ):
        args.extend(["-c", option])
    proc = subprocess.Popen(
        args,
        cwd=spec["root"],
        env=_environment(spec),
        creationflags=native.HIDDEN,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        threading.Thread(
            target=_read_port, args=(proc.stderr, port), daemon=True, name="orbit-terminal-port"
        ).start()
        return proc
    except BaseException:
        _dispose(proc)
        raise


def _terminal(executable, spec, url, token):
    """Explicit local PC action only. The CLI must own its interactive console."""
    env = _environment(spec)
    if env.get("TERM") == "dumb":
        env.pop("TERM")
    env[_AUTH_ENV] = token
    args = [
        str(executable),
        "--remote",
        url,
        "--remote-auth-token-env",
        _AUTH_ENV,
        "--cd",
        str(spec["root"]),
        "--sandbox",
        "workspace-write",
        "--ask-for-approval",
        "on-request",
    ]
    return subprocess.Popen(args, env=env, cwd=spec["root"], creationflags=subprocess.CREATE_NEW_CONSOLE)


class _Socket:
    def __init__(self, process, url, token):
        self.process = process
        self._alive()
        self.ws = connect(
            url,
            additional_headers={"Authorization": "Bearer " + token},
            proxy=None,
            compression=None,
            open_timeout=2,
            close_timeout=0.5,
            max_size=MAX_LINE,
            max_queue=48,
        )

    def _alive(self):
        if self.process.poll() is not None:
            raise CodexError("hostDisconnected")

    def receive(self):
        self._alive()
        try:
            event = json.loads(self.ws.recv(timeout=0.15))
        except TimeoutError:
            return None
        if not isinstance(event, dict):
            raise CodexError("unsupported")
        if "id" not in event and event.get("method") not in EVENTS:
            return None
        return event

    def send(self, value):
        self._alive()
        self.ws.send(json.dumps(value, ensure_ascii=False, separators=(",", ":")))

    def close(self):
        with suppress(OSError, WebSocketException):
            self.ws.close()


def _bound(spec):
    try:
        root = spec["root"]
        stat = root.stat()
        return (
            root.resolve(strict=True) == root
            and (stat.st_dev, stat.st_ino) == spec["rootId"]
            and spec["revision"] is not None
            and credential_revision(spec["home"]) == spec["revision"]
        )
    except (OSError, RuntimeError, KeyError, TypeError):
        return False


class _Inspector(ControlEngine):
    def _loaded(self):
        result = self._call("thread/loaded/list", limit=48)
        if result.get("nextCursor") or len(result["data"]) > 48:
            raise CodexError("busy")
        return [_text(tid, 160) for tid in result["data"]]

    def _head(self, tid):
        turns = self._call(
            "thread/turns/list", threadId=tid, limit=1, sortDirection="desc", itemsView="notLoaded"
        )["data"]
        if not turns:
            raise CodexError("stale")
        return _text(turns[0].get("id"), 160), turns[0].get("status")

    def _details(self, tid, project, *, active):
        thread = self._call("thread/read", threadId=tid, includeTurns=False)["thread"]
        if thread.get("id") != tid:
            raise CodexError("target")
        _safe_thread(thread, self.root, project, legacy=True, loaded=True, active=active)
        return thread

    def _owned(self, tid, project):
        row = self._lookup(
            "thread/list",
            key(tid),
            currentAccountOnly=True,
            archived=False,
            useStateDbOnly=True,
            sourceKinds=["cli", "appServer", "vscode", "exec", "unknown"],
            modelProviders=[],
        )
        if (
            row.get("id") != tid
            or not _same(row.get("cwd"), self.root)
            or row.get("projectId") not in (None, project)
        ):
            raise CodexError("target")

    def inspect(self, spec, proc, *, startup=False, closing=False):
        self.spec = spec
        self.proc, self.home, self.root = proc, spec["home"], spec["root"]
        self._deadline = time.monotonic() + (12 if startup else 2.5)
        self._valid = lambda: True
        self._revision = spec["revision"]
        self._observer = True
        self._initialize()
        self._identity()
        project = self._project()
        if startup:
            return {}
        visible = {}
        for tid in self._loaded():
            if closing:
                status = self._call("thread/read", threadId=tid, includeTurns=False)["thread"]["status"]
                if status.get("type") not in ("notLoaded", "idle"):
                    raise CodexError("busy")
                continue
            try:
                thread = self._details(tid, project, active=True)
                self._owned(tid, project)
                turn, state = self._head(tid)
            except CodexError as exc:
                if exc.code in ("target", "foreign", "stale", "protected"):
                    continue
                raise
            if state == "inProgress":
                flags = thread["status"].get("activeFlags") or []
                visible[key(tid, turn)] = (
                    "approval"
                    if "waitingOnApproval" in flags
                    else "input"
                    if "waitingOnUserInput" in flags
                    else "running"
                )
        return visible


class LiveHost:
    """Own only the process pair explicitly requested by this Orbit instance."""

    def __init__(self):
        self._lock = threading.RLock()
        self._spec = {}
        self._server = self._terminal = None
        self._clients = set()
        self._url = self._token = ""

    @property
    def project(self):
        with self._lock:
            if self._server and self._server.poll() is not None:
                self._stop()
            return self._spec.get("project", "")

    def start(self, spec):
        with self._lock:
            if self.project:
                raise CodexError("hostBusy")
            if not _bound(spec) or not spec["principal"]:
                raise CodexError("changed")
            try:
                executable = native.locate("codex")
                cli = native.locate_cli()
                if not cli or os.name != "nt":
                    raise CodexError("cliMissing")
                if not executable:
                    raise CodexError("unavailable")
                self._spec = {k: spec[k] for k in _BINDINGS}
                self._token = secrets.token_urlsafe(40)
                port = queue.Queue(maxsize=1)
                self._server = _run_server(executable, self._spec, self._token, port)
                number = port.get(timeout=10)
                if not 1 <= number <= 65535:
                    raise CodexError("unsupported")
                self._url = f"ws://127.0.0.1:{number}"
                with self.connection(self._spec) as proc:
                    _Inspector().inspect(self._spec, proc, startup=True)
                if not _bound(self._spec) or self._server.poll() is not None:
                    raise CodexError("changed")
                self._terminal = _terminal(cli, self._spec, self._url, self._token)
                try:
                    self._terminal.wait(timeout=0.8)
                except subprocess.TimeoutExpired:
                    return
                raise CodexError("cliFailed")
            except CodexError:
                self._stop()
                raise
            except Exception:
                self._stop()
                raise CodexError("cliFailed") from None

    @contextmanager
    def connection(self, spec):
        with self._lock:
            if not self.project or not _bound(spec) or any(self._spec[k] != spec[k] for k in _BINDINGS):
                raise CodexError("hostDisconnected")
            try:
                proc = _Socket(self._server, self._url, self._token)
            except (OSError, WebSocketException, ValueError):
                raise CodexError("hostDisconnected") from None
            self._clients.add(proc)
        try:
            yield proc
        except (OSError, WebSocketException, ValueError, TypeError, KeyError, AttributeError):
            raise CodexError("hostDisconnected") from None
        finally:
            proc.close()
            with self._lock:
                self._clients.discard(proc)

    def scan(self):
        # Serialize short read-only scans with close. An observer channel stays
        # registered for its whole turn, but a scan must not look like one.
        with self._lock:
            if not self.project or not self._terminal or self._terminal.poll() is not None:
                raise CodexError("hostDisconnected")
            with self.connection(self._spec) as proc:
                return _Inspector().inspect(self._spec, proc)

    def close(self, force=False):
        with self._lock:
            if not force and self.project:
                if self._clients:
                    raise CodexError("busy")
                with self.connection(self._spec) as proc:
                    _Inspector().inspect(self._spec, proc, closing=True)
            self._stop()

    def _stop(self):
        proc, term = self._server, self._terminal
        self._spec = {}
        self._server = self._terminal = None
        self._url = self._token = ""
        _dispose(proc)
        _dispose(term)
        for channel in list(self._clients):
            channel.close()
        self._clients.clear()
