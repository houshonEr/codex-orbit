"""Transient view of a shared Codex server and explicitly confirmed desktop queue messages."""

from __future__ import annotations

import os
import secrets
import threading
import time
from dataclasses import dataclass
from typing import Any

from .codex import CodexError
from .control_target import live_target
from .relay import ms

OPERATIONS = {
    "terminal/start": {"confirm"},
    "terminal/close": {"confirm"},
    "attach": {"task", "confirm"},
    "suspend": {"id"},
    "recover": {"id", "text", "write", "confirm"},
    "native/allow": {"allowed", "confirm", "device", "until"},
    "native/add": {"task", "text", "confirm"},
    "native/check": {"id"},
    "native/cancel": {"id", "confirm"},
}
LOCAL = {"terminal/start", "terminal/close", "native/allow"}
HOST_ERRORS = {
    "cliMissing": "未找到交互式 Codex CLI，请先在电脑安装官方应用或 CLI。",
    "cliFailed": "共享终端未能打开，请检查 Codex 版本和本机登录。",
    "hostBusy": "共享终端还有执行中的任务，请先在电脑确认。",
    "hostDisconnected": "共享终端已断开，请在电脑检查后重新打开。",
    "busy": "终端仍有运行中的任务，暂时无法关闭。",
    "changed": "电脑登录已变化，请重新确认。",
    "unsupported": "本机组件不支持共享终端，请检查版本。",
}


@dataclass(eq=False)
class Outgoing:
    spec: dict
    lease: Any
    row: dict
    handle: Any = None


def _host():
    from .live_host import LiveHost

    return LiveHost()


def _engine(host):
    from .live_engine import LiveEngine

    return LiveEngine(host)


def _queue():
    from .native_queue import NativeQueue

    return NativeQueue()


def _start(name, target):
    th = threading.Thread(name="orbit-live-" + name, target=target, daemon=True)
    th.start()
    return th


class Links:
    """Use the scheduler's lock for state only. No RPC runs on a status or tick thread."""

    def __init__(self, control):
        self.control = control
        self.host = None
        self.spec = {}
        self.phase = "off"
        self.note = ""
        self.tasks = {}
        self.seen = 0.0
        self.stop = threading.Event()
        self.allowed = None
        self.messages: list[Outgoing] = []
        self.queue = None
        self.closing = False
        self.supported = os.name == "nt"

    def reset(self):
        self.stop.set()
        self.closing = False
        self.allowed = self.host = None
        self.phase, self.spec, self.tasks, self.note = "off", {}, {}, ""
        self.messages.clear()
        self.queue = None

    def _monitor(self, host, spec, stop):
        c = self.control
        try:
            if stop.is_set() or not c._valid(spec, None):
                raise CodexError("changed")
            host.start(spec)
            while not stop.is_set():
                if self.closing:
                    stop.wait(0.25)
                    continue
                if not c._valid(spec, None):
                    raise CodexError("changed")
                try:
                    tasks = host.scan()
                except Exception:
                    with c.lock:
                        if self.host is not host:
                            break
                        self.note = HOST_ERRORS["hostDisconnected"]
                        self.phase, self.tasks = "offline", {}
                else:
                    with c.lock:
                        if self.host is not host:
                            break
                        self.tasks, self.seen = tasks, time.monotonic()
                        self.phase, self.note = "online", ""
                if stop.wait(3):
                    break
        except Exception as exc:
            with c.lock:
                if self.host is host:
                    self.note = HOST_ERRORS.get(getattr(exc, "code", ""), HOST_ERRORS["cliFailed"])
                    self.host, self.spec, self.phase, self.tasks = None, {}, "off", {}
        finally:
            try:
                host.close(force=True)
            except Exception:
                pass

    def terminal(self, op, spec):
        c = self.control
        if op == "terminal/start":
            if self.host or not self.supported or not c._valid(spec, None):
                raise CodexError("busy")
            host = _host()
            self.host, self.spec, self.phase = host, spec, "starting"
            self.note, self.tasks = "", {}
            self.stop = threading.Event()
            stop = self.stop
            self.worker = _start("host", lambda: self._monitor(host, spec, stop))
            c._log(spec["project"], "请求打开共享终端")
            return
        host = self.host
        if (
            not host
            or self.spec["project"] != spec["project"]
            or self.phase == "starting"
            or spec["project"] in c.active
            or self.tasks
        ):
            raise CodexError("hostBusy")
        self.phase = "starting"
        self.closing = True

        def close():
            try:
                host.close()
            except Exception as exc:
                with c.lock:
                    if self.host is host:
                        self.phase = "offline"
                        self.note = HOST_ERRORS.get(getattr(exc, "code", ""), HOST_ERRORS["hostBusy"])
            else:
                with c.lock:
                    if self.host is host:
                        self.stop.set()
                        self.host, self.spec, self.phase, self.tasks, self.note = None, {}, "off", {}, ""
                        c._log(spec["project"], "关闭共享终端")
            finally:
                with c.lock:
                    self.closing = False

        _start("close", close)

    def online(self, project):
        return (
            self.host is not None
            and self.spec.get("project") == project
            and self.phase == "online"
            and time.monotonic() - self.seen < 12
            and not getattr(self, "closing", False)
        )

    def engine(self, spec):
        if (
            not self.online(spec["project"])
            or self.spec["rootId"] != spec["rootId"]
            or self.spec["root"] != spec["root"]
            or self.spec["principal"] != spec["principal"]
            or spec["mode"] == "attach"
            and spec["task"] not in self.tasks
        ):
            raise CodexError("stale")
        return _engine(self.host)

    def data(self, project, view, permitted, lease, mobile):
        local = not mobile
        own = self.spec.get("project") == project
        online = self.online(project)
        running = {
            t["id"] for t in view.manifest["tasks"] if t["project"] == project and t["state"] == "running"
        }
        tasks = {k: v for k, v in self.tasks.items() if k in running} if permitted and online else {}
        allowed = bool(permitted and lease and self.allowed is lease and "execute" in lease.rights)
        rows = [
            r.row.copy()
            for r in self.messages
            if r.spec["project"] == project and (local or allowed and r.lease is lease)
        ]
        phase = self.phase if own or not self.spec else "other" if local else "off"
        if phase == "online" and not online:
            phase = "offline"
        return dict(
            host=phase if permitted else "off",
            supported=self.supported and local,
            tasks=tasks,
            note=self.note if permitted and (own or not self.spec and local) else "",
            nativeAllowed=allowed,
            messages=rows,
        )

    def _send(self, op, row, actor):
        c = self.control

        def valid():
            return c._valid(row.spec, actor) and (not actor or self.allowed is actor)

        try:
            if not valid():
                raise CodexError("changed")
            if op == "native/add":
                row.handle = self.queue.add(row.spec, row.row["text"], valid)
                state, label = "queued", "下一轮留言已排入 Codex"
            elif op == "native/check":
                pending = self.queue.pending(row.spec, row.handle, valid)
                state = "queued" if pending else "gone"
                label = "已核对原生队列"
            else:
                self.queue.cancel(row.spec, row.handle, valid)
                state, label = "gone", "已从原生队列撤回"
        except Exception as exc:
            if getattr(exc, "handle", None) is not None:
                row.handle = exc.handle
            state, label = "uncertain", "无法确认原生队列状态，请到原客户端核对"
            if (
                op == "native/add"
                and row.handle is None
                and isinstance(exc, CodexError)
                and exc.code != "detached"
            ):
                state, label = "failed", "原客户端未接收留言，请检查会话与项目"
        with c.lock:
            if row in self.messages:
                row.row.update(state=state, checkable=row.handle is not None)
                c._log(row.spec["project"], label, bool(actor))

    def native(self, op, fields, actor, scope, view):
        c = self.control
        project = fields["project"]
        if op == "native/allow":
            target = c.temporary
            if not target or target.project != project or "execute" not in target.rights:
                raise ValueError("请先为本项目开启执行任务权限。")
            if (
                type(fields["until"]) is not int
                or fields["until"] != target.until
                or fields["device"] != target.grant.device
            ):
                raise CodexError("stale")
            self.allowed = target if fields["allowed"] else None
            c._log(project, "开启手机下一轮留言" if self.allowed else "关闭手机下一轮留言")
            return
        if actor and self.allowed is not actor:
            raise ValueError("请先在电脑单独开启下一轮留言。")
        if any(
            r.row["state"] in {"sending", "checking", "removing"} and r.spec["project"] == project
            for r in self.messages
        ):
            raise CodexError("busy")
        if not self.queue:
            self.queue = _queue()
        if op == "native/add":
            spec = live_target(c.app, scope, view, project, fields["task"])
            if (
                self.online(project)
                and spec["task"] in self.tasks
                or project in c.active
                and c.active[project].item["thread"] == spec["thread"]
            ):
                raise ValueError("这是可直接控制的任务，请接入后追加指令。")
            if len(self.messages) >= 48:
                old = next((r for r in reversed(self.messages) if r.row["state"] in ("gone", "failed")), None)
                if not old:
                    raise ValueError("请先核对已提交的留言状态。")
                self.messages.remove(old)
            row = Outgoing(
                spec,
                actor,
                dict(
                    id=secrets.token_hex(16),
                    task=spec["task"],
                    text=fields["text"],
                    state="sending",
                    created=ms(),
                    mobile=bool(actor),
                    checkable=False,
                ),
            )
            self.messages.insert(0, row)
        else:
            row = next(
                (
                    r
                    for r in self.messages
                    if r.row["id"] == fields["id"]
                    and r.spec["project"] == project
                    and (not actor or r.lease is actor)
                ),
                None,
            )
            if not row or row.handle is None or row.row["state"] not in ("queued", "uncertain"):
                raise CodexError("stale")
            row.row["state"] = "checking" if op == "native/check" else "removing"
        _start("message", lambda: self._send(op, row, actor))
