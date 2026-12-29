"""One-shot access to the official queue of an independently running Codex thread.

This is next-turn delivery, never a live turn subscription. No resume, start,
approval or direct database writes. Only the controller retains receipts.
"""

from __future__ import annotations

import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import closing, contextmanager
from dataclasses import dataclass, replace
from pathlib import Path

from .codex import CodexError
from .control_engine import _SAFE_ROLES, ControlEngine, _ControlProcess, _safe_thread
from .dispatch import _text
from .media import key
from .relay import content
from .source import ROLLOUT, connect, db_file

TIMEOUT = 15


@dataclass(frozen=True, repr=False)
class _Receipt:
    target: tuple
    client: str
    digest: str
    submission: str = ""


class NativeQueueUncertain(CodexError):
    """A write may have reached Codex. Reconcile by client id without replay."""

    def __init__(self, handle: _Receipt):
        super().__init__("detached")
        self.handle = handle


def _target(spec):
    if (
        spec.get("mode") != "attach"
        or not spec.get("task")
        or spec["task"] != spec.get("latest")
        or not spec.get("principal")
        or not spec.get("project")
        or not spec.get("thread")
        or not spec.get("rootId")
        or spec.get("revision") is None
    ):
        raise CodexError("target")
    return tuple(spec[k] for k in ("principal", "project", "thread", "task", "rootId"))


def _digest(entry):
    parts = entry.get("input")
    if not isinstance(parts, list) or len(parts) != 1:
        return None
    part = parts[0]
    if part.get("type") != "text" or part.get("text_elements") or not isinstance(part.get("text"), str):
        return None
    return key(part["text"])


class _QueueClient(ControlEngine):
    """Reuse account, root and local stdio checks without opening the selected thread."""

    def locate_thread(self):
        self._initialize()
        self._identity()
        project = self._project()
        row = self._lookup(
            "thread/list",
            self.spec["thread"],
            currentAccountOnly=True,
            useStateDbOnly=True,
            archived=False,
            sourceKinds=sorted(_SAFE_ROLES),
            modelProviders=[],
        )
        _safe_thread(row, self.root, project, legacy=True)
        if row.get("parentThreadId") or row.get("canAcceptDirectInput") is False:
            raise CodexError("target")
        self._thread = row["id"]
        match = ROLLOUT.search(Path(row.get("path") or "").name)
        self._segment = match[2] if match and match[1] == self._thread and match[2] else self._thread
        self._identity()

    def verify_active(self):
        # An independent app-server can report an active turn as interrupted.
        # Inspect only the latest durable turn header, never its private items.
        path = db_file(self.home, "thread_history")
        if not path:
            raise CodexError("unsupported")
        with closing(connect(path)) as db:
            row = db.execute(
                "SELECT turn_id,status,completed_at FROM thread_turns WHERE thread_id IN (?,?) "
                "ORDER BY started_at DESC, rollout_ordinal DESC LIMIT 1",
                (self._thread, self._segment),
            ).fetchone()
        if (
            not row
            or row["status"] != "inProgress"
            or row["completed_at"] is not None
            or key(self._thread, row["turn_id"]) != self.spec["latest"]
        ):
            raise CodexError("stale")

    def _queue(self, operation, **fields):
        if operation not in ("list", "add", "delete"):
            raise CodexError("unsupported")
        self._check()
        mid = secrets.token_hex(16)
        message = dict(
            id=mid, method="thread/queue/" + operation, params=dict(threadId=self._thread, **fields)
        )
        self.writing = operation != "list"
        self.proc.send(message)
        while True:
            self._check()
            event = self.proc.receive()
            if not event:
                continue
            if event.get("method"):
                if event["method"] == "account/updated" or "id" in event:
                    raise CodexError("changed")
                continue
            if event.get("id") != mid:
                continue
            error = event.get("error")
            if isinstance(error, dict) and error.get("code") in (-32601, -32602):
                self.writing = False
                raise CodexError("unsupported")
            if error is not None or not isinstance(event.get("result"), dict):
                raise CodexError("unavailable")
            return event["result"]

    def queued(self, handle, *, adding=False):
        cursor = None
        for _ in range(16):
            page = self._queue("list", limit=50, cursor=cursor)
            for entry in page["data"]:
                if _digest(entry) != handle.digest:
                    continue
                if adding:
                    # An identical instruction is already waiting. Do not claim
                    # that item or enqueue a duplicate under a new client id.
                    raise CodexError("busy")
                if entry.get("clientUserMessageId") == handle.client:
                    sid = _text(entry["id"], 160)
                    if not handle.submission or sid == handle.submission:
                        return sid
            cursor = page.get("nextCursor")
            if not cursor:
                return None
        raise CodexError("unsupported")

    def enqueue(self, handle, text):
        self.queued(handle, adding=True)
        self._identity()
        self.verify_active()
        entry = self._queue("add", clientUserMessageId=handle.client, input=[{"type": "text", "text": text}])[
            "queuedSubmission"
        ]
        if entry.get("clientUserMessageId") != handle.client or _digest(entry) != handle.digest:
            raise CodexError("detached")
        return replace(handle, submission=_text(entry["id"], 160))

    def withdraw(self, handle):
        sid = self.queued(handle)
        if not sid:
            raise CodexError("stale")
        removed = self._queue("delete", queuedSubmissionId=sid)["deleted"]
        if removed is False:
            self.writing = False
            raise CodexError("stale")
        if removed is not True:
            raise CodexError("detached")


class NativeQueue:
    def __init__(self):
        self._lock = threading.Lock()
        self._busy = set()

    @contextmanager
    def _client(self, spec, handle, valid):
        if not isinstance(handle, _Receipt) or handle.target != _target(spec):
            raise CodexError("target")
        thread = spec["thread"]
        with self._lock:
            if thread in self._busy or len(self._busy) >= 4:
                raise CodexError("busy")
            self._busy.add(thread)
        client = _QueueClient()
        client.writing = False
        try:
            client.spec = spec
            client.home, client.root = spec["home"], spec["root"]
            client._valid, client._revision = valid, spec["revision"]
            client._deadline = time.monotonic() + TIMEOUT
            client._check()
            with closing(_ControlProcess(client.home, client.root)) as client.proc:
                client.locate_thread()
                yield client
        except Exception as exc:
            if client.writing:
                raise NativeQueueUncertain(handle) from None
            if isinstance(exc, CodexError):
                raise
            if isinstance(exc, sqlite3.Error):
                raise CodexError("unsupported") from None
            raise CodexError("unavailable") from None
        finally:
            with self._lock:
                self._busy.discard(thread)

    def add(self, spec, text, valid):
        try:
            checked = content(text, 2000)
        except ValueError:
            raise CodexError("invalid") from None
        if checked != text:
            raise CodexError("invalid")
        handle = _Receipt(_target(spec), str(uuid.uuid4()), key(text))
        with self._client(spec, handle, valid) as client:
            return client.enqueue(handle, text)

    def pending(self, spec, handle, valid):
        with self._client(spec, handle, valid) as client:
            return bool(client.queued(handle))

    def cancel(self, spec, handle, valid):
        with self._client(spec, handle, valid) as client:
            client.withdraw(handle)
