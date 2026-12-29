"""One scoped, non-ephemeral local Codex turn, on a private stdio connection.

Only this worker touches the protocol. The HTTP layer gets opaque ids and a
small set of display events, never RPC methods, host paths or approval objects.
"""

from __future__ import annotations

import base64
import json
import os
import queue
import re
import secrets
import sqlite3
import threading
import time
from collections import deque
from collections.abc import Callable
from contextlib import closing, suppress
from pathlib import Path

from . import VERSION
from .accounts import credential_revision
from .codex import MAX_LINE, CodexError, Identity
from .dispatch import _Process, _same, _text
from .media import key, pathstr
from .source import ROLLOUT, connect, db_file
from .text import clean, shorten

RPC_TIMEOUT = 25
REVIEW_TIMEOUT = 15 * 60
TURN_TIMEOUT = 8 * 60 * 60
STOP_GRACE = 1.5
COMMAND = "item/commandExecution/requestApproval"
FILE = "item/fileChange/requestApproval"
PERMISSIONS = "item/permissions/requestApproval"
INPUT = "item/tool/requestUserInput"
EVENTS = {
    "account/updated",
    "item/started",
    "item/completed",
    "turn/completed",
    "serverRequest/resolved",
}
# Never approve a partially displayed command, an opaque terminal input,
# or text that changed as a result of filtering private data.
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")
_ABSOLUTE = re.compile(
    r"""(?i)(?<![a-z0-9_])[a-z]:[/\\]|\\\\|(?<![\w:./])/(?:[A-Za-z0-9._~-]+/|(?:home|etc|users|root)\b)"""
)
_SYSTEM_SHELL = re.compile(
    r"(?ix)"
    r"(?:[a-z]:/program\ files/(?:windowsapps/openai\.codexprimaryruntime[\w.-]+/"
    r"dependencies/native/powershell|powershell/\d+)/pwsh\.exe"
    r"|[a-z]:/windows/system32/windowspowershell/v1\.0/powershell\.exe"
    r"|/(?:usr/)?bin/(?:sh|bash|zsh|pwsh))"
)
_HOST = re.compile(r"(?i)(?:[a-z0-9._-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?")
_SAFE_ROLES = {"cli", "vscode", "appServer", "exec", "unknown"}


class _ControlProcess(_Process):
    """Same bounded transport as dialogue, but we need file proposals and turn events."""

    def _read(self):
        try:
            while line := self.proc.stdout.readline(MAX_LINE + 1):
                if len(line) > MAX_LINE:
                    break
                event = json.loads(line)
                if not isinstance(event, dict):
                    continue
                method = event.get("method")
                if "id" not in event:
                    if method not in EVENTS:
                        continue
                    if method in {"item/started", "item/completed"}:
                        item = event["params"]["item"]
                        if item.get("type") not in {"agentMessage", "fileChange"}:
                            continue
                self.messages.put_nowait(event)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError, queue.Full):
            pass
        finally:
            with suppress(OSError):
                self.proc.stdout.close()
            with suppress(queue.Full):
                self.messages.put_nowait(None)


def _relative(value: str, root: Path) -> str:
    if not isinstance(value, str) or not value.strip() or value.strip() != value:
        raise ValueError
    raw = pathstr(value)
    if ".." in raw.split("/") or raw.startswith(("//", "UNC/")) or ":" in raw[2:]:
        raise ValueError
    candidate = root / Path(raw)
    if not candidate.is_relative_to(root) or candidate.resolve() != candidate:
        raise ValueError
    return candidate.relative_to(root).as_posix()


def _visible(value: str, limit: int) -> str:
    if not isinstance(value, str) or not value or len(value) > limit:
        raise ValueError
    if _CONTROL.search(value) or _ABSOLUTE.search(value) or clean(value) != value.strip():
        raise ValueError
    return value


def _message(text, root, maximum):
    if not isinstance(text, str):
        return ""
    for spelling in (str(root), root.as_posix()):
        text = text.replace(spelling, ".")
    return shorten(clean(text), maximum)


def _display_command(value):
    """Shorten only the recognized system shell prefix. Preserve its entire argument string."""
    if not isinstance(value, str):
        raise ValueError
    match = re.match(r"""^(?:"([^"]+)"|'([^']+)'|([^ \n]+))([ \n].*)$""", value, re.S)
    if match:
        program = next(v for v in match.groups()[:3] if v).replace("\\\\", "\\").replace("\\", "/")
        if _SYSTEM_SHELL.fullmatch(program):
            return "（系统解释器）" + program.rsplit("/", 1)[1] + _visible(match[4], 1800)
    return _visible(value, 1800)


def _denial(params):
    decisions = params.get("availableDecisions")
    if isinstance(decisions, list) and "decline" not in decisions and "cancel" in decisions:
        return "cancel"
    return "decline"


def _command(params, root):
    decisions = params.get("availableDecisions")
    if decisions is not None and (
        not isinstance(decisions, list) or "accept" not in decisions or _denial(params) not in decisions
    ):
        raise ValueError
    if (
        params.get("kind", "command") not in ("command", "humanCommand")
        or params.get("environmentId") not in (None, "local")
        or params.get("additionalPermissions") not in (None, {})
    ):
        raise ValueError
    network = params.get("networkApprovalContext")
    if network is not None:
        host = network["host"]
        protocol = network["protocol"]
        if (
            not isinstance(host, str)
            or len(host) > 260
            or not _HOST.fullmatch(host)
            or protocol not in ("http", "https", "socks5Tcp", "socks5Udp")
        ):
            raise ValueError
        detail = f"目的地　{protocol}://{host}\n仅限本次请求，不保存网络规则。"
        if params.get("cwd") is not None:
            detail += "\n项目内目录　" + _relative(params["cwd"], root)
        if params.get("command") is not None:
            detail += "\n\n关联命令　" + _display_command(params["command"])
        return "network", "访问网络", detail
    cwd = _relative(params["cwd"], root)
    text = _display_command(params["command"])
    return "command", "执行命令", f"项目内目录　{cwd}\n可能在项目沙箱外执行，请核对整条命令。\n\n{text}"


def _files(params, root, changes):
    if params.get("grantRoot") is not None or not isinstance(changes, list) or not 1 <= len(changes) <= 12:
        raise ValueError
    lines = []
    for change in changes:
        kind = change["kind"]
        op = {"add": "新增", "update": "修改", "delete": "删除"}[kind["type"]]
        path = _relative(change["path"], root)
        if kind.get("move_path"):
            path += " → " + _relative(kind["move_path"], root)
        lines.append(f"{op}　{_visible(path, 450)}")
        if change.get("diff"):
            lines.append(_visible(change["diff"], 3000))
    return "file", "修改项目文件", _visible("\n".join(lines), 3500)


def _inputs(params):
    questions = params["questions"]
    if not isinstance(questions, list) or not 1 <= len(questions) <= 5:
        raise ValueError
    pages = []
    keys = set()
    for q in questions:
        token = q["id"]
        if not isinstance(token, str) or not token or token in keys or q.get("isSecret"):
            raise ValueError
        keys.add(token)
        title = q.get("header") or "补充说明"
        detail = _visible(q["question"], 1000)
        options = q.get("options") or []
        if not isinstance(options, list) or len(options) > 8:
            raise ValueError
        choices = []
        for choice in options:
            label = _visible(choice["label"], 150)
            if label in choices:
                raise ValueError
            choices.append(label)
            if choice.get("description"):
                detail += f"\n{label} · " + _visible(choice["description"], 300)
        pages.append(
            (
                token,
                dict(
                    kind="input", title=_visible(title, 100), detail=_visible(detail, 3500), options=choices
                ),
            )
        )
    return pages


def _pages(method, params, root, write, changes):
    if method == INPUT:
        return _inputs(params)
    if not write:
        raise ValueError
    if method == COMMAND:
        kind, title, detail = _command(params, root)
        if _denial(params) == "cancel":
            detail = "拒绝将中断本轮。\n" + detail
    elif method == FILE:
        kind, title, detail = _files(params, root, changes)
    else:
        raise ValueError
    if params.get("reason"):
        detail += "\n\n申请理由　" + _visible(params["reason"], 450)
    return [("", dict(kind=kind, title=title, detail=_visible(detail, 4000), options=[]))]


def _refuse(proc, method, mid, params):
    if method in (COMMAND, FILE):
        proc.send({"id": mid, "result": {"decision": _denial(params)}})
    elif method == PERMISSIONS:
        # Even the shortest native permission grant lasts the entire turn.
        proc.send({"id": mid, "result": {"permissions": {}, "scope": "turn"}})
    else:
        proc.send({"id": mid, "error": {"code": -32601, "message": "Unsupported in Orbit"}})


def _safe_thread(thread, root, project, *, loaded=False, legacy=False, active=False):
    if (
        not _same(thread.get("cwd"), root)
        or (thread.get("projectId") != project and not (legacy and thread.get("projectId") is None))
        or thread.get("ephemeral") is not False
        or thread.get("modelProvider") != "openai"
        or thread.get("attachedToThreadId")
        or thread.get("agentRole")
        or thread.get("agentNickname")
        or thread.get("source") not in _SAFE_ROLES
        or thread.get("threadSource") in {"subagent", "automation", "chatgpt_handoff"}
    ):
        raise CodexError("target")
    status = (thread.get("status") or {}).get("type")
    if active and (not loaded or status != "active"):
        raise CodexError("foreign")
    if not active and status not in (("idle",) if loaded else ("notLoaded", "idle")):
        raise CodexError("foreign")
    if loaded:
        environments = thread.get("environments")
        if (
            thread.get("canAcceptDirectInput") is not True
            or not isinstance(environments, list)
            or len(environments) != 1
            or environments[0].get("environmentId") != "local"
            or not _same(environments[0].get("cwd"), root)
            or not _root_only(environments[0].get("runtimeWorkspaceRoots"), root)
        ):
            raise CodexError("protected")


def _root_only(values, root):
    return isinstance(values, list) and len(values) == 1 and _same(values[0], root)


def _policy(write):
    if not write:
        return {"type": "readOnly", "networkAccess": False}
    return dict(
        type="workspaceWrite",
        networkAccess=False,
        writableRoots=[],
        excludeTmpdirEnvVar=True,
        excludeSlashTmp=True,
    )


def _options(root, write):
    # Restrict this thread and turn only. Keep the user's files and permanent
    # configuration untouched. Fail if the effective policy differs.
    config = {
        "sandbox_workspace_write": {
            "writable_roots": [],
            "network_access": False,
            "exclude_tmpdir_env_var": True,
            "exclude_slash_tmp": True,
        },
        "features": {"multi_agent": False, "apps": False, "default_mode_request_user_input": True},
        "web_search": "disabled",
    }
    if os.name == "nt":
        config["features"]["prefer_mxc"] = True
    return dict(
        cwd=str(root),
        runtimeWorkspaceRoots=[str(root)],
        modelProvider="openai",
        sandbox="workspace-write" if write else "read-only",
        approvalPolicy="on-request" if write else "never",
        approvalsReviewer="user",
        config=config,
    )


class _Stopped(Exception):
    """Interrupted before any turn was sent."""


class ControlEngine:
    def __init__(self):
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._active = False
        self._closed = False
        self._reply = None
        self._current = ""
        self._kind = ""
        self._steer = ""
        self._steer_ref = ""
        self._steer_id = ""
        self._interrupt_id = ""
        self._early = deque()
        self._pending = {}
        self._seen = set()
        self._changes = {}
        self._thread = ""
        self._turn = ""
        self._previous = None
        self._submitted = False
        self._final = ""
        self._received_end = False
        self._verified = False
        self._observer = False

    def interrupt(self):
        with self._lock:
            if self._closed:
                raise CodexError("stale")
            self._stop.set()

    def steer(self, text: str) -> str:
        """Queue a single request and return its controller-local receipt reference."""
        text = _text(text, 2000)
        with self._lock:
            if not self._active or self._stop.is_set() or self._closed:
                raise CodexError("stale")
            if self._current or self._steer_ref:
                raise CodexError("busy")
            self._steer_ref = secrets.token_hex(16)
            self._steer = text
            return self._steer_ref

    def _settle_steer(self, accepted: bool | None):
        # Only the RPC worker consumes this slot. Never take the controller's
        # lock (via emit) while holding the lock used by incoming requests.
        with self._lock:
            ref = self._steer_ref
            self._steer_ref = self._steer_id = self._steer = ""
        if ref:
            self._emit("steered", {"id": ref, "accepted": accepted})

    def respond(self, request: str, decision: str, answer: str):
        with self._lock:
            if (
                self._closed
                or self._stop.is_set()
                or not self._current
                or self._current != request
                or self._reply
            ):
                raise CodexError("stale")
            if self._kind == "input":
                if decision != "answer":
                    raise CodexError("invalid")
                _text(answer, 2000)
            elif decision not in ("accept", "decline") or answer != "":
                raise CodexError("invalid")
            self._reply = (decision, answer)

    def _check(self):
        if self._stop.is_set() and not self._submitted:
            raise _Stopped
        if (
            not self._valid()
            or credential_revision(self.home) != self._revision
            or self._revision is None
            or self.root.resolve(strict=True) != self.root
        ):
            raise CodexError("changed")
        if "rootId" in self.spec:
            info = self.root.stat()
            if (info.st_dev, info.st_ino) != self.spec["rootId"]:
                raise CodexError("changed")
        if time.monotonic() > self._deadline:
            raise CodexError("timeout")

    def _call(self, method, **params):
        if method not in {
            "initialize",
            "account/read",
            "project/list",
            "thread/list",
            "thread/loaded/list",
            "thread/read",
            "thread/turns/list",
            "thread/start",
            "thread/resume",
            "thread/fork",
            "turn/start",
        }:
            raise CodexError("unsupported")
        self._check()
        mid = secrets.token_hex(16)
        if method == "turn/start":
            self._submitted = True
        self.proc.send({"id": mid, "method": method, "params": params})
        until = time.monotonic() + RPC_TIMEOUT
        while time.monotonic() < until:
            self._check()
            event = self.proc.receive()
            if not event:
                continue
            if event.get("method"):
                if event["method"] == "account/updated":
                    if self._verified:
                        raise CodexError("changed")
                elif self._submitted or self._observer:
                    if len(self._early) >= 64:
                        raise CodexError("detached")
                    self._early.append(event)
                elif "id" in event:
                    _refuse(self.proc, event["method"], event["id"], event.get("params") or {})
                continue
            if event.get("id") != mid:
                continue
            error = event.get("error")
            if error is not None:
                self._submitted = False
                if method == "thread/resume" and "already has an active writer" in str(
                    error.get("message", "")
                ):
                    raise CodexError("writerBusy")
                if error.get("code") in (-32601, -32602):
                    raise CodexError("upgrade")
                if (error.get("data") or {}).get("type") == "modelProviderMismatch":
                    raise CodexError("model")
                raise CodexError("protected" if method.startswith("thread/") else "unavailable")
            if not isinstance(event.get("result"), dict):
                raise CodexError("upgrade")
            return event["result"]
        raise CodexError("timeout")

    def _initialize(self):
        ack = self._call(
            "initialize",
            clientInfo={"name": "codex_orbit", "title": "Codex Orbit", "version": VERSION},
            capabilities={"experimentalApi": True, "requiredHumanApproval": True},
        )
        if not _same(ack.get("codexHome"), self.home):
            raise CodexError("changed")
        self.proc.send({"method": "initialized"})

    def _identity(self):
        identity = Identity.read(self._call("account/read", refreshToken=False))
        if identity.principal != self.spec["principal"]:
            raise CodexError("changed")
        self._verified = True

    def _lookup(self, method, target, **params):
        cursor = None
        seen = set()
        for _ in range(1000):
            result = self._call(method, limit=100, cursor=cursor, **params)
            for row in result["data"]:
                if key(_text(row.get("id"), 160)) == target:
                    return row
            cursor = result.get("nextCursor")
            if not cursor or not isinstance(cursor, str) or cursor in seen:
                break
            seen.add(cursor)
        raise CodexError("target")

    def _project(self):
        row = self._lookup("project/list", self.spec["project"])
        roots = row.get("roots", [])
        if len(roots) != 1 or not _same(roots[0].get("path"), self.root):
            raise CodexError("target")
        return row["id"]

    def _idle(self):
        if not self._previous:
            return
        # A separate app-server can report a foreign in-progress turn as
        # interrupted. Verify the durable projection too, including immediately
        # before submitting. Never request full messages or modify Codex data.
        tid, sid, turn = self._previous
        try:
            path = db_file(self.home, "thread_history")
            if not path:
                raise CodexError("unsupported")
            with closing(connect(path)) as db:
                row = db.execute(
                    "SELECT turn_id,status,completed_at FROM thread_turns WHERE thread_id IN (?,?) "
                    "ORDER BY started_at DESC, rollout_ordinal DESC LIMIT 1",
                    (tid, sid),
                ).fetchone()
        except (sqlite3.Error, OSError):
            raise CodexError("unsupported") from None
        if not row:
            raise CodexError("unsupported")
        if row["status"] not in ("completed", "interrupted", "failed") or row["completed_at"] is None:
            raise CodexError("foreign")
        if self.spec.get("handoff") and row["status"] != "interrupted":
            raise CodexError("stale")
        if row["turn_id"] != turn:
            raise CodexError("stale")

    def _source(self, project):
        row = self._lookup(
            "thread/list",
            self.spec["thread"],
            currentAccountOnly=True,
            useStateDbOnly=True,
            archived=False,
            sourceKinds=sorted(_SAFE_ROLES),
            modelProviders=[],
        )
        # Pre-project desktop sessions are assigned by their local project root.
        # The caller has already checked ownership and Orbit's project assignment.
        _safe_thread(row, self.root, project, legacy=True)
        # A fresh process may see a foreign live thread as "notLoaded".
        # Also read its latest durable turn header without any command history.
        latest = self._call(
            "thread/turns/list",
            threadId=row["id"],
            limit=1,
            sortDirection="desc",
            itemsView="notLoaded",
        )["data"]
        if not latest or latest[0].get("status") not in ("completed", "interrupted", "failed"):
            raise CodexError("foreign")
        tid, turn = row["id"], _text(latest[0].get("id"), 160)
        if self.spec.get("latest") and self.spec["latest"] != key(tid, turn):
            raise CodexError("stale")
        path = ROLLOUT.search(Path(row.get("path") or "").name)
        sid = path[2] if path and path[1] == tid and path[2] else tid
        self._previous = tid, sid, turn
        self._idle()
        return tid, row.get("projectId") is None

    def _open(self):
        spec = self.spec
        project = self._project()
        source = ""
        legacy = False
        opts = _options(self.root, spec["write"])
        if spec["model"]:
            opts["model"] = spec["model"]
        if spec["mode"] == "new":
            response = self._call("thread/start", projectId=project, ephemeral=False, **opts)
        else:
            source, legacy = self._source(project)
            if spec["mode"] == "resume":
                response = self._call("thread/resume", threadId=source, excludeTurns=True, **opts)
            elif spec["mode"] == "fork":
                response = self._call(
                    "thread/fork",
                    threadId=source,
                    excludeTurns=True,
                    ephemeral=False,
                    deferGoalContinuation=True,
                    **opts,
                )
            else:
                raise CodexError("invalid")
        if (
            not _same(response.get("cwd"), self.root)
            or not _root_only(response.get("runtimeWorkspaceRoots"), self.root)
            or response.get("modelProvider") != "openai"
            or response.get("approvalPolicy") != opts["approvalPolicy"]
            or response.get("approvalsReviewer") != "user"
            or response.get("sandbox") != _policy(spec["write"])
            or response.get("isolatedDynamicTools")
        ):
            raise CodexError("protected")
        if spec["model"] and response.get("model") != spec["model"]:
            raise CodexError("model")
        thread = response["thread"]
        _safe_thread(thread, self.root, project, loaded=True, legacy=legacy)
        tid = _text(thread.get("id"), 160)
        if spec["mode"] == "resume" and tid != source:
            raise CodexError("target")
        if spec["mode"] == "fork" and (tid == source or thread.get("forkedFromId") != source):
            raise CodexError("target")
        self._thread = tid

    def _begin(self):
        spec = self.spec
        message = [{"type": "text", "text": _text(spec["prompt"], 6000)}]
        if spec["image"]:
            data = base64.b64encode(spec["image"]).decode("ascii")
            message.append({"type": "image", "url": "data:image/png;base64," + data})
        self._idle()
        turn = self._call(
            "turn/start",
            threadId=self._thread,
            input=message,
            cwd=str(self.root),
            runtimeWorkspaceRoots=[str(self.root)],
            approvalPolicy="on-request" if spec["write"] else "never",
            approvalsReviewer="user",
            sandboxPolicy=_policy(spec["write"]),
            **({"model": spec["model"]} if spec["model"] else {}),
            **({"effort": spec["effort"]} if spec["effort"] else {}),
        )["turn"]
        self._turn = _text(turn["id"], 160)
        with self._lock:
            self._active = True
        self._emit("running", {"task": key(self._thread, self._turn)})

    def _show_next(self):
        if self._current or self._stop.is_set() or not self._pending:
            return
        entry = next(iter(self._pending.values()))
        token = secrets.token_hex(16)
        _, page = entry["pages"][0]
        with self._lock:
            self._current = token
            self._kind = page["kind"]
            self._reply = None
        self._emit("question", {"id": token, **page})

    def _resolve_page(self, *, sent=False):
        with self._lock:
            token = self._current
            self._current = self._kind = ""
            self._reply = None
        if token:
            self._emit("resolved", dict(id=token, sent=True) if sent else dict(id=token))
        self._show_next()

    def _withdraw(self, mid):
        if type(mid) not in (int, str) or mid not in self._pending:
            return
        current = mid == next(iter(self._pending))
        entry = self._pending.pop(mid)
        if current:
            self._resolve_page(sent=entry.get("sent", False))

    def _ask(self, event, params):
        mid = event["id"]
        method = event["method"]
        if type(mid) not in (str, int):
            raise CodexError("detached")
        if mid in self._seen:
            return
        self._seen.add(mid)
        if (
            self._stop.is_set()
            or params.get("threadId") != self._thread
            or params.get("turnId") != self._turn
            or not params.get("itemId")
            or len(self._pending) >= 12
        ):
            if not self._observer:
                _refuse(self.proc, method, mid, params)
            return
        try:
            changes = self._changes.get(params["itemId"])
            pages = _pages(method, params, self.root, self.spec["write"], changes)
        except (KeyError, ValueError, TypeError, OSError, RuntimeError):
            if self._observer:
                self._emit("progress", {"text": "本次操作无法在手机完整核对，请在原终端处理。"})
                return
            _refuse(self.proc, method, mid, params)
            text = (
                "已拒绝整轮或长期授权。如确有需要，请在电脑上处理。"
                if method == PERMISSIONS or params.get("grantRoot") is not None
                else "已拒绝无法完整展示或超出授权范围的请求，请在电脑上核对。"
            )
            self._emit("progress", {"text": text})
            return
        self._pending[mid] = dict(
            pages=deque(pages), answers={}, denial=_denial(params), deadline=time.monotonic() + REVIEW_TIMEOUT
        )
        self._show_next()

    def _submit_reply(self):
        if not self._pending:
            return
        mid, entry = next(iter(self._pending.items()))
        if time.monotonic() >= entry["deadline"]:
            raise CodexError("timeout")
        with self._lock:
            reply = self._reply
        if not reply or not entry["pages"]:
            return
        decision, answer = reply
        field, _ = entry["pages"].popleft()
        if field:
            entry["answers"][field] = {"answers": [answer]}
            if entry["pages"]:
                self._resolve_page()
                return
            result = {"answers": entry["answers"]}
        else:
            result = {"decision": "accept" if decision == "accept" else entry["denial"]}
        self._check()
        if self._stop.is_set():
            return
        self.proc.send({"id": mid, "result": result})
        # The shared host's resolution event has no responder identity. Only
        # the private transport can attribute a completed write to this client.
        # This acknowledges neither execution nor the contents of an answer.
        entry["sent"] = not self._observer
        # The UI remains locked until Codex confirms resolution or withdraws it.
        entry["deadline"] = time.monotonic() + RPC_TIMEOUT

    def _actions(self):
        now = time.monotonic()
        if self._stop.is_set():
            if not self._interrupt_id:
                self._interrupt()
            elif now >= self._interrupt_until:
                raise CodexError("detached")
            return
        self._submit_reply()
        if self._steer_id and now >= self._steer_until:
            raise CodexError("detached")
        with self._lock:
            if self._current or not self._steer or self._stop.is_set():
                return
            self._steer_id = mid = secrets.token_hex(16)
            self._steer_until = now + RPC_TIMEOUT
            text, self._steer = self._steer, ""
        self._check()
        self.proc.send(
            {
                "method": "turn/steer",
                "id": mid,
                "params": {
                    "threadId": self._thread,
                    "expectedTurnId": self._turn,
                    "input": [{"type": "text", "text": text}],
                },
            }
        )

    def _interrupt(self):
        self._interrupt_id = secrets.token_hex(16)
        self._interrupt_until = time.monotonic() + RPC_TIMEOUT
        self.proc.send(
            {
                "method": "turn/interrupt",
                "id": self._interrupt_id,
                "params": {"threadId": self._thread, "turnId": self._turn},
            }
        )

    def _abort(self):
        """Stop after a revoked grant. Never surface pending prompts, results or credentials."""
        if not self._interrupt_id:
            self._interrupt()
        until = time.monotonic() + STOP_GRACE
        while time.monotonic() < until:
            event = self._early.popleft() if self._early else self.proc.receive()
            if not event or event.get("method") != "turn/completed":
                continue
            params = event.get("params") or {}
            turn = params.get("turn") or {}
            if params.get("threadId") == self._thread and turn.get("id") == self._turn:
                if turn.get("status") == "interrupted":
                    self._received_end = True
                    self._finish("interrupted", "中断已确认。已执行的改动会保留，请在电脑上检查。")
                return

    def _item(self, item):
        if item.get("type") != "agentMessage" or item.get("channel") not in (None, "commentary", "final"):
            return
        text = _message(item.get("text"), self.root, 13000)
        if not text:
            return
        phase = item.get("phase")
        if phase in (None, "final_answer", "partial_answer") and item.get("channel") != "commentary":
            self._final = text
        elif phase in ("commentary", None):
            self._emit("progress", {"text": shorten(text, 1200)})

    def _event(self, event):
        method = event.get("method")
        params = event.get("params") or {}
        if not method:
            mid = event.get("id")
            if mid and mid == self._steer_id:
                result, error = event.get("result"), event.get("error")
                if (
                    error is None
                    and isinstance(result, dict)
                    and result.get("turnId") == self._turn
                    and result.get("threadId", self._thread) == self._thread
                ):
                    accepted, note = True, "补充要求已送达本轮任务。"
                elif (
                    result is None
                    and isinstance(error, dict)
                    and (
                        type(error.get("code")) is int
                        or isinstance(error.get("message"), str)
                        and error["message"].strip()
                    )
                ):
                    accepted, note = False, "本轮未接收补充要求，请检查进度。"
                else:
                    accepted, note = None, "无法确认补充要求是否送达，请先核对本轮进度。"
                self._settle_steer(accepted)
                self._emit("progress", {"text": note})
            # A successful interrupt RPC only acknowledges the request.
            # Wait for turn/completed before claiming the turn was interrupted.
            return
        if "id" in event:
            self._ask(event, params)
        elif method == "account/updated":
            raise CodexError("changed")
        elif params.get("threadId") == self._thread:
            if method == "serverRequest/resolved" and params.get("turnId") in (None, self._turn):
                self._withdraw(params.get("requestId"))
            elif method == "turn/completed" and params["turn"]["id"] == self._turn:
                self._received_end = True
                turn = params["turn"]
                for item in turn.get("items") or []:
                    self._item(item)
                if turn["status"] == "interrupted":
                    self._finish("interrupted", "电脑已确认中断。已执行的改动会保留，继续前请检查项目。")
                elif turn["status"] == "completed":
                    self._finish("done", self._final or "本轮已结束，请在项目工作台核对改动。")
                else:
                    self._finish("failed", "Codex 未完成本轮，请在电脑上检查任务记录。")
            elif params.get("turnId") == self._turn and method in ("item/started", "item/completed"):
                item = params["item"]
                if item.get("type") == "fileChange":
                    iid = item["id"]
                    if method == "item/started" and len(self._changes) < 12:
                        changes = item.get("changes")
                        if isinstance(changes, list) and len(str(changes)) <= 12000:
                            self._changes[iid] = changes
                    else:
                        self._changes.pop(iid, None)
                elif method == "item/completed":
                    self._item(item)

    def _finish(self, state, text):
        with self._lock:
            self._closed = True
        self._settle_steer(None)
        self._emit("finished", {"state": state, "text": text})

    def _execute(self):
        self._initialize()
        self._identity()
        self._open()
        self._identity()
        self._emit("thread", {"thread": key(self._thread)})
        self._begin()
        self._stream()

    def _stream(self):
        try:
            while not self._received_end:
                self._check()
                event = self._early.popleft() if self._early else self.proc.receive()
                if event is not None:
                    self._check()
                    self._event(event)
                if not self._received_end and not self._early:
                    self._actions()
        finally:
            # Applies to private, shared and background streams, including
            # timeout/disconnection paths that never produce turn/completed.
            with self._lock:
                self._active = False
            self._settle_steer(None)

    def run(self, spec: dict, emit: Callable[[str, dict], None], valid: Callable[[], bool]):
        """Blocking single-use worker. The controller owns scheduling, grants and history."""
        self.spec = spec
        self.home, self.root = spec["home"], spec["root"]
        self._revision = spec.get("revision", credential_revision(self.home))
        self._emit, self._valid = emit, valid
        self._deadline = time.monotonic() + TURN_TIMEOUT
        try:
            self._check()
            with closing(_ControlProcess(self.home, self.root)) as self.proc:
                try:
                    self._execute()
                finally:
                    if self._turn and not self._received_end:
                        with suppress(OSError, ValueError, CodexError):
                            self._abort()
        except _Stopped:
            self._finish("interrupted", "任务已在提交给 Codex 前停止。")
        except Exception as exc:
            if self._received_end and self._closed:
                return
            if self._submitted and not self._received_end:
                raise CodexError("detached") from None
            if isinstance(exc, CodexError):
                raise
            raise CodexError("unavailable") from None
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
