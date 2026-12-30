"""Live, account-scoped Codex work. No queues, approval decisions or active leases survive restart."""

from __future__ import annotations

import json
import re
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field, replace

from .accounts import credential_revision
from .alongside import Alongside
from .auto_desktop import Automatic
from .background import BackgroundHost
from .codex import CodexError
from .control_engine import ControlEngine
from .control_target import _target, live_target, prepare, project_identity, validate
from .desktop import OPS, PC_ONLY, Binding, Desktop
from .desktop_hub import Hub, check_batch
from .desktop_pick import Picker
from .inbox import project_inbox
from .live import HOST_ERRORS, LOCAL, OPERATIONS, Links
from .media import key
from .policy import Policy, check_manage
from .receipts import WINDOW, Deliveries, reference
from .relay import MESSAGES as RELAY_MESSAGES
from .relay import content, ms
from .remote import Grant, RemoteDenied, Viewer
from .settings import DAY, RIGHTS, DesktopTrust
from .source import OTHER
from .text import clean, shorten

MESSAGES = {
    **RELAY_MESSAGES,
    **HOST_ERRORS,
    "daemonUnavailable": "官方后台服务不可用，原任务仍需在原客户端核对。",
    "notHosted": "当前轮次未由可连接的官方后台服务托管。",
    "writerBusy": "原对话仍由另一个客户端占用。可从暂停点新建对话分支，或等原客户端释放后再继续。",
    "busy": "任务状态已变化，请核对最新进度。",
    "timeout": "操作超时，请到电脑核对任务状态。",
    "stale": "该操作已处理或已失效，请刷新后重试。",
    "unsupported": "官方组件不支持该操作或当前项目没有可用的受限运行环境。",
    "protected": "电脑权限策略不允许本次执行，请到电脑核对。",
    "foreign": "原对话正在其他客户端运行，请先在原客户端结束该轮。",
    "model": "模型或推理强度不可用，请改为跟随电脑设置。",
    "detached": "已与运行任务断开，请到电脑检查实际结果，勿重复发送。",
    "failed": "本轮执行未完成，请核对电脑上的项目、网络和 Codex 状态。",
}

RESUMED_ACTIONS = {
    "desktop/connect",
    "desktop/disconnect",
    "desktop/reveal",
    "desktop/restore",
    "desktop/locate",
    "desktop/steer",
    "desktop/suspend",
    "desktop/recover",
    "desktop/decide",
    "trust/end",
}
TRUST_PC = {"trust/save", "trust/forget", "trust/auto", "trust/batch", "trust/manage"}
ENABLE = {"project", "device", "minutes", "rights", "confirm"}
SIMPLE = {
    "summary": set(),
    "hub": set(),
    "trust/manage": {"ticket", "device", "projects", "action", "days", "remove", "confirm"},
    "trust/batch": {"ticket", "device", "projects", "rights", "days", "confirm"},
    "trust/switch": {"project", "task", "ticket", "confirm"},
    "trust/return": {"project", "id", "ticket"},
    "trust/pick": {"project", "task", "ticket", "confirm"},
    "trust/resume": {"project", "id", "nonce", "confirm"},
    "status": {"project"},
    "disable": {"project"},
    "enable": ENABLE,
    "enable/alongside": ENABLE | {"ticket", "focus", "focusUntil", "until"},
}
TASK = {
    "preview": {"mode", "task", "prompt", "image", "upload", "write", "model", "effort", "queue"},
    "send": {"ticket", "confirm"},
}
ACTIONS = {
    "trust/auto": {"id", "allowed", "confirm"},
    "trust/save": {"device", "until", "days", "confirm"},
    "trust/forget": {"id", "confirm"},
    "trust/end": {"id", "confirm"},
    **OPS,
    **OPERATIONS,
    "pause": {"paused"},
    "move": {"id", "direction"},
    "cancel": {"id"},
    "interrupt": {"id"},
    "steer": {"id", "text"},
    "respond": {"id", "request", "decision", "answer"},
}
FINISHED = {
    "done": "任务完成",
    "failed": "任务未完成",
    "interrupted": "已中断本轮",
    "cancelled": "取消排队",
    "paused": "已暂停并保存恢复点",
}
LIMIT_ACTIVE = 4
LIMIT_PROJECT = 12
LIMIT_QUEUE = 36
LIMIT_IMAGES = 128 * 1024 * 1024


def _token() -> str:
    return secrets.token_hex(16)


def _input(value):
    text = content(value, 2000)
    if value.strip().replace("\r\n", "\n") != text:
        raise ValueError("请移除私人路径或隐藏内容，确认文字后再发送。")
    return text


def _check_fields(op, fields):
    if op in SIMPLE:
        expected = SIMPLE[op]
    elif op in TASK:
        expected = {"project", "channel"} | TASK[op]
    elif op in ACTIONS:
        expected = {"project", "channel", "nonce"} | ACTIONS[op]
    else:
        raise ValueError("未知的控制操作。")
    if fields.keys() != expected or any(
        not isinstance(value, str)
        for name, value in fields.items()
        if name
        not in {
            "rights",
            "projects",
            "remove",
            "minutes",
            "days",
            "confirm",
            "until",
            "focusUntil",
            "allowed",
            "paused",
            "queue",
            "write",
        }
    ):
        raise ValueError("请检查任务参数。")
    if "confirm" in fields and fields["confirm"] is not True:
        raise ValueError("请核对后确认。")
    for name in ("paused", "queue", "write", "allowed"):
        if name in fields and type(fields[name]) is not bool:
            raise ValueError("请检查任务选项。")
    if op == "trust/manage":
        check_manage(fields)
    if op == "trust/batch":
        check_batch(fields)
    if op == "enable/alongside" and any(type(fields[k]) is not int for k in ("until", "focusUntil")):
        raise ValueError("请重新核对授权截止时间。")
    if op in (
        "trust/return",
        "trust/pick",
        "trust/switch",
        "trust/batch",
        "enable/alongside",
    ) and not re.fullmatch("[a-f0-9]{32}", fields["ticket"]):
        raise ValueError("确认已失效，请刷新后重新核对。")
    if "nonce" in fields and not re.fullmatch("[a-fA-F0-9]{32}", fields["nonce"]):
        raise ValueError("操作编号无效，请刷新后再试。")


@dataclass(eq=False, repr=False)
class Lease:
    grant: Grant
    project: str
    identity: tuple
    rights: frozenset[str]
    deadline: float
    until: int
    channel: str = field(default_factory=_token)
    trust: DesktopTrust | None = None
    selectable: bool = False
    lock_access: bool = False
    draft_epoch: int = 0

    def fresh(self):
        return time.monotonic() < self.deadline and ms() < self.until


@dataclass(eq=False, repr=False)
class Draft:
    spec: dict
    lease: Lease | None
    queue: bool
    deadline: float
    until: int
    receipt: str = field(default_factory=_token)


@dataclass(eq=False, repr=False)
class Job:
    spec: dict
    lease: Lease | None
    item: dict
    session: str
    engine: ControlEngine | None = None
    worker: threading.Thread | None = None
    answering: str = ""
    revoked: bool = False
    suspending: bool = False
    attached_by: Lease | None = None
    desktop_selected: bool = False
    joining: Binding | None = None
    recovery: dict | None = None

    @property
    def project(self):
        return self.spec["project"]

    def set(self, **changes):
        self.item.update(updated=ms(), **changes)


class Control:
    """Only the scheduler starts workers. A running job keeps its slot until its worker exits.

    The lock serializes receipts, decisions, changes to the queue and worker events. Never wait
    for a worker, fetch devices or decode images under this lock. Codex remains the durable
    history. Only this process can answer its own pending requests.
    """

    def __init__(self, app, folder):
        self.app = app
        self.lock = threading.RLock()
        self.closed = False
        self.owner = ""
        self.channel = _token()
        self._draft_origins: dict[str, tuple[str, str]] = {}
        # A directory-scoped full grant outlives desktop focus changes. Worker
        # validity reads this stable reference even outside the scheduler lock.
        self.temporary: Lease | None = None
        self.focus: Lease | None = None
        self.devices = []
        self.links = Links(self)
        self.desktop = Desktop(self)
        self.auto = Automatic(self)
        self.picker = Picker(self)
        self.alongside = Alongside(self)
        self.hub = Hub(self)
        self.policy = Policy(self)
        self.checkpoints = {}
        self.drafts: dict[str, Draft] = {}
        self.receipts: dict[tuple[str, str], str] = {}
        self.deliveries = Deliveries()
        self.active: dict[str, Job] = {}
        self.queue: list[Job] = []
        self.paused: set[str] = set()
        self.history = deque(maxlen=80)
        self.log = deque(maxlen=240)

    @property
    def lease(self):
        """The only grant that can bind a desktop window."""
        return self.focus or self.temporary

    @property
    def parked(self):
        return self.temporary if self.focus else None

    def _temporary_info(self, grant):
        lease = self.temporary
        if not lease or grant and lease.grant != grant:
            return dict(temporaryProject="", temporaryUntil=0)
        return dict(temporaryProject=lease.project, temporaryUntil=lease.until)

    def _log(self, project, label, mobile=False):
        self.log.appendleft((project, dict(created=ms(), label=label, mobile=mobile)))

    def _valid(self, spec, lease):
        # Called from the worker during a live turn. Newly created threads legitimately change
        # the account's thread set. Do not test idle status or compare whole snapshots here.
        scope = self.app.accounts.current()
        return bool(
            not self.closed
            and not self.app.stopping.is_set()
            and scope
            and scope.principal == spec["principal"]
            and (scope.projects is None or spec["project"] in scope.projects)
            and (not spec["thread"] or spec["thread"] in scope.threads)
            and credential_revision(spec["home"]) == spec["revision"]
            and (
                not lease
                or (self.temporary is lease or self.focus is lease)
                and spec["project"] == lease.project
                and lease.fresh()
                and self._still_trusted(lease)
                and (spec["root"], spec["rootId"]) == lease.identity
                and self.app.remote.valid_grant(lease.grant)
            )
        )

    def _revoke(self, job):
        if job.revoked:
            return
        job.revoked = True
        job.set(
            state="stopping",
            question=None,
            text="授权已结束，正在断开接入。"
            if job.item["mode"] == "attach"
            else "授权已结束，正在请求中断。",
        )
        try:
            if job.item["mode"] == "attach":
                job.engine.detach()
            else:
                job.engine.interrupt()
        except CodexError:
            # A worker that has not yet started its turn also checks valid() before sending.
            pass

    def _disable(self, lease):
        """End exactly one grant. Dropping focus never resumes a window."""
        if not lease or lease not in (self.temporary, self.focus):
            return
        self.auto.offers.clear()
        self.picker.clear()
        if lease is self.lease:
            self.desktop.disconnect()
        if lease is self.temporary:
            self.temporary = None
        else:
            self.focus = None
        if self.links.allowed is lease:
            self.links.allowed = None
        self._log(lease.project, "结束手机控制")
        self.receipts = {k: v for k, v in self.receipts.items() if k[0] != lease.channel}
        self.deliveries.clear(lease.channel)
        self.drafts = {k: d for k, d in self.drafts.items() if d.lease is not lease}
        for job in self.queue.copy():
            if job.lease is lease:
                self._cancel(job, "手机授权已结束。")
        for job in self.active.values():
            if job.lease is lease or job.attached_by is lease:
                self._revoke(job)

    def _still_trusted(self, lease):
        return (
            not lease.trust
            or self.app.remote.settings.trusted(lease.grant.principal).get(lease.project) == lease.trust
        )

    @staticmethod
    def _root_key(identity):
        root, (drive, inode) = identity
        return key("desktop-root", str(root), str(drive), str(inode))

    def _trust(self, project, grant, view, rules=None):
        if rules is None:
            rules = self.app.remote.settings.trusted(self.owner)
        rule = rules.get(project)
        if not rule or grant and (rule.device != grant.device or rule.mode != grant.mode):
            return None
        root = view.roots.get(project)
        # A temporarily disconnected drive must not hide the local revoke button.
        if not root:
            return None if grant else rule
        try:
            stat = root.stat()
        except OSError:
            return None if grant else rule
        if self._root_key((root, (stat.st_dev, stat.st_ino))) != rule.root:
            # Replacing a directory must never transfer its policy to a new checkout.
            self.app.remote.settings.change_trust(self.owner, project, rule)
            self._log(project, "目录已更换，撤销设备信任")
            return None
        return rule

    def _forget(self, project, expected=None):
        rule = self.app.remote.settings.trusted(self.owner).get(project)
        if expected is not None and (not rule or rule.id != expected):
            raise CodexError("stale")
        if rule:
            self.app.remote.settings.change_trust(self.owner, project, rule)
            self._draft_origins.pop(project, None)
            self.auto.clear(project)
            self.picker.clear()
            self._log(project, "撤销本项目设备信任")

    def _save_trust(self, fields):
        lease = self.temporary
        days = fields["days"]
        project = fields["project"]
        if type(days) is not int or days not in (30, 90):
            raise ValueError("请选择设备信任期限。")
        if (
            not lease
            or lease.trust
            or lease.project != project
            or lease.grant.device != fields["device"]
            or type(fields["until"]) is not int
            or lease.until != fields["until"]
            or "execute" not in lease.rights
            or not lease.selectable
            or not lease.lock_access
            or not self.desktop.supported
            or not lease.fresh()
        ):
            raise CodexError("stale")
        now = ms()
        rule = DesktopTrust(
            secrets.token_hex(12),
            lease.grant.device,
            lease.grant.mode,
            self._root_key(lease.identity),
            tuple(sorted(lease.rights)),
            now,
            now + days * DAY,
        )
        self.app.remote.bind_trust(lease.grant, project, None, rule)
        self._log(project, f"记住本项目桌面接管权限 · {days} 天")

    def _draft_origin(self, project, rule):
        # Only a successful, explicit task switch may bridge a rotating trust id.
        # An independently issued rule is distinct even with identical dates and rights.
        expected, origin = self._draft_origins.get(project, ("", ""))
        return origin if expected == rule.id else key("draft-origin", self.channel, rule.id)

    def _resume_trust(self, fields, scope, view, grant, *, replacing=None, selection=None, across=False):
        project = fields["project"]
        if not grant or not self.desktop.supported:
            raise RemoteDenied()
        rule = self._trust(project, grant, view)
        if not rule or rule.id != fields["id"]:
            raise RemoteDenied()
        if replacing and (
            replacing.grant != grant
            or replacing.project == project
            or not replacing.trust
            and not (across and selection)
        ):
            raise RemoteDenied()
        if self.temporary and project == self.temporary.project:
            raise RemoteDenied()
        if self.lease is not replacing:
            raise ValueError("已有手机控制正在使用，请先结束本次接管或等待授权到期。")
        identity = project_identity(self.app, scope, view, project)
        if self._root_key(identity) != rule.root:
            raise RemoteDenied()
        # Consume the displayed id once. Even after a restart a delayed tap cannot
        # revive an ended lease. The new lease never inherits a window or command.
        rule_next = replace(rule, id=secrets.token_hex(12), paused=False)
        if selection and rule.automatic:
            rule_next = replace(rule_next, pin=self.auto._pin(project, selection["task"]), attempted=False)
        now, start = ms(), time.monotonic()
        until = min(now + 480 * 60_000, rule.until)
        candidate = Lease(
            grant,
            project,
            identity,
            frozenset(rule.rights),
            start + (until - now) / 1000,
            until,
            trust=rule_next,
            selectable=True,
            lock_access=True,
        )
        if not candidate.fresh():
            raise RemoteDenied()
        if selection:
            if (
                selection["project"] != project
                or identity != (selection["root"], selection["rootId"])
                or not self._valid(selection, None)
            ):
                raise CodexError("changed")
            prepared = self.desktop.prepare(selection, candidate, mobile=True, picking=True)
        # No change to the source grant or window on setup or persistence failure.
        self.app.remote.bind_trust(grant, project, rule, rule_next)
        if selection:
            self._draft_origins[project] = (rule_next.id, self._draft_origin(project, rule))
        else:
            self._draft_origins.pop(project, None)
        self.auto.offers.clear()
        self.picker.clear()
        if replacing and replacing.trust:
            self._disable(replacing)
        self.focus = candidate
        self._log(project, "可信设备续接桌面控制", True)
        if selection:
            self.desktop.activate(prepared)
            self._log(project, "手机选择正在执行的桌面任务", True)

    def _same_root(self, lease, scope, view):
        try:
            return lease.identity == project_identity(self.app, scope, view, lease.project)
        except (OSError, ValueError, RuntimeError, KeyError, AttributeError):
            return False

    def _sync(self, scope, view=None):
        """Fail closed on logout, expiry, changed device version or lost project access."""
        owner = scope.principal if scope and not self.closed and not self.app.stopping.is_set() else ""
        if self.owner != owner:
            self.owner, self.channel = owner, _token()
            self._draft_origins.clear()
            self.auto.offers.clear()
            self.hub.setup = None
            self.policy = Policy(self)
            self.desktop.reset()
            self.links.reset()
            self.checkpoints.clear()
            self.temporary = self.focus = None
            self.devices = []
            for job in self.active.values():
                self._revoke(job)
            self.drafts.clear()
            self.receipts.clear()
            self.deliveries.clear()
            self.paused.clear()
            self.queue.clear()
            self.log.clear()
            self.history.clear()
        if not owner:
            return
        allowed = scope.projects
        if view is not None:
            projects = self._projects(view)
            allowed = projects if allowed is None else projects & allowed
        for lease in (self.temporary, self.focus):
            if lease and (
                not lease.fresh()
                or not self._still_trusted(lease)
                or lease.grant.principal != owner
                or allowed is not None
                and lease.project not in allowed
                or not self.app.remote.valid_grant(lease.grant)
                or view is not None
                and not self._same_root(lease, scope, view)
            ):
                self._disable(lease)
        self.picker.prune_receipt()
        self.deliveries.prune(allowed)
        if allowed is not None:
            self.paused.intersection_update(allowed)
            for project in self._draft_origins.keys() - allowed:
                self._draft_origins.pop(project)
        self.drafts = {
            k: d
            for k, d in self.drafts.items()
            if d.deadline > time.monotonic()
            and d.until > ms()
            and (allowed is None or d.spec["project"] in allowed)
            and self._valid(d.spec, d.lease)
        }
        for job in self.queue.copy():
            if (allowed is not None and job.project not in allowed) or not self._valid(job.spec, job.lease):
                self._cancel(job, "原授权或项目已变更。")
        for job in self.active.values():
            if (allowed is not None and job.project not in allowed) or not self._valid(
                job.spec, job.lease or job.attached_by
            ):
                self._revoke(job)

    @staticmethod
    def _projects(view):
        return {p["id"] for p in view.manifest["projects"] if p["id"] != OTHER}

    def tick(self):
        with self.lock:
            scope = self.app.accounts.current()
            self._sync(scope)
            if not scope or not self.lease and (not self.queue or len(self.active) >= LIMIT_ACTIVE):
                return
        # Do not block the permission checks of running work on the archive reader.
        view = self.app.board.account(scope)
        with self.lock:
            if (
                self.closed
                or self.app.stopping.is_set()
                or self.app.accounts.current() != scope
                or view.manifest.get("view") != scope.stamp
                or view.manifest.get("warning")
            ):
                return
            self._sync(scope, view)
            self._drain(scope, view)

    def close(self):
        with self.lock:
            self.closed = True
            self._sync(None)
            workers = [j.worker for j in self.active.values()]
        monitor = getattr(self.links, "worker", None)
        if self.desktop.worker:
            self.desktop.worker.join(timeout=3)
        if monitor:
            monitor.join(timeout=28)
        deadline = time.monotonic() + 4
        for worker in workers:
            if worker and worker.ident is not None:
                worker.join(max(0, deadline - time.monotonic()))

    def _finish(self, job, state, text, mobile=None):
        job.spec["image"] = b""
        job.engine = None
        if job.session != self.channel:
            return
        self.deliveries.observe(job, "end", {"state": state})
        if job.revoked and job.item["mode"] == "attach":
            self._log(job.project, "已断开接入，原任务请在电脑核对")
            if any(j.project == job.project for j in self.queue):
                self.paused.add(job.project)
                self._log(job.project, "已暂停后续排队")
            return
        if state == "interrupted" and job.suspending and not job.revoked and job.item.get("point"):
            state = "paused"
            text = "电脑已确认中断。进度保留在原对话，恢复时从下一轮继续。"
            self.checkpoints[job.item["id"]] = (job.spec["rootId"], job.spec["model"], job.spec["effort"])
        job.set(state=state, text=shorten(clean(text), 14000), question=None)
        if len(self.history) == self.history.maxlen:
            self.checkpoints.pop(self.history[-1][1]["id"], None)
        self.history.appendleft((job.project, job.item))
        self._log(job.project, FINISHED[state], job.item["mobile"] if mobile is None else mobile)
        # Do not start queued work after an unconfirmed interruption or a failed task.
        # A grant expiry with an acknowledged stop leaves the desktop's own queue untouched.
        stopped_by_user = state == "interrupted" and not job.revoked and self._valid(job.spec, job.lease)
        if (state == "failed" or stopped_by_user) and any(j.project == job.project for j in self.queue):
            self.paused.add(job.project)
            self._log(job.project, "上一轮未完成，已暂停后续排队")

    def _cancel(self, job, reason="", mobile=False):
        self.queue.remove(job)
        self._finish(job, "cancelled", reason, mobile)

    def _event(self, job, kind, data):
        if job.revoked or job.item["state"] == "stopping":
            return
        self.deliveries.observe(job, kind, data)
        # A handoff can fail while the original desktop still owns the writer.
        # Keep the binding only until thread creation/resume, before turn/start.
        if job.joining and (kind == "running" or kind == "thread" and job.item["mode"] != "attach"):
            if self.desktop.session is job.joining:
                self.desktop.disconnect()
            job.joining = None
        if kind == "thread":
            job.set(thread=data["thread"], write=data.get("write", job.item["write"]))
        elif kind == "running":
            if job.recovery:
                job.recovery["recovered"] = True
                self.checkpoints.pop(job.recovery["id"], None)
            job.set(state="running", point=data.get("task", ""))
        elif kind == "progress":
            job.set(text=shorten(clean(data["text"]), 6000))
        elif kind == "question":
            if data["kind"] not in {"command", "file", "network", "permissions", "input"}:
                raise CodexError("unsupported")
            question = {k: data[k] for k in ("id", "kind", "title", "detail", "options")}
            job.set(state="waiting", question=question)
            self._log(job.project, "等待补充信息" if data["kind"] == "input" else "等待操作审批")
        elif kind == "resolved":
            current = job.item["question"]
            if job.answering == data["id"] or current and current["id"] == data["id"]:
                job.answering = ""
                job.set(state="running", question=None)
                self._log(job.project, "本次请求已处理或撤回")

    def _run(self, job):
        end = None

        def valid():
            return not job.revoked and self._valid(job.spec, job.lease or job.attached_by)

        def emit(kind, data):
            nonlocal end
            with self.lock:
                if end is not None:
                    return
                if kind == "finished":
                    if data["state"] not in ("done", "failed", "interrupted"):
                        raise CodexError("failed")
                    end = data["state"], data.get("text", "")
                else:
                    self._event(job, kind, data)

        try:
            if not valid():
                raise CodexError("changed")
            job.engine.run(job.spec, emit, valid)
        except CodexError as exc:
            message = MESSAGES.get(exc.code, MESSAGES["failed"])
            if job.item.get("background") and exc.code in ("hostDisconnected", "detached"):
                message = "后台连接已断开。请核对原任务的实际进展，避免重复发送。"
            end = end or ("failed", message)
        except Exception:
            # Native errors may contain account information, filesystem paths or provider output.
            end = end or ("failed", MESSAGES["detached"])
        finally:
            with self.lock:
                self.active.pop(job.project, None)
                if job.joining and self.desktop.session is job.joining:
                    job.joining.retry()
                self._finish(job, *(end or ("failed", MESSAGES["detached"])))

    def _drain(self, scope, view, project=None):
        for job in self.queue.copy():
            if len(self.active) >= LIMIT_ACTIVE:
                break
            if project is not None and job.project != project:
                continue
            if job.project in self.paused or job.project in self.active:
                continue
            if self.app.accounts.current() != scope:
                break
            self.queue.remove(job)
            try:
                if not self._valid(job.spec, job.lease) or not validate(self.app, scope, view, job.spec):
                    self._finish(job, "failed", "项目、图片或原会话已变化，请重新核对后发送。")
                    continue
                job.engine = ControlEngine()
                job.worker = threading.Thread(
                    target=self._run, args=(job,), name="orbit-control", daemon=True
                )
                job.set(state="starting")
                self.active[job.project] = job
                job.worker.start()
                self._log(job.project, "开始执行", job.item["mobile"])
            except (CodexError, RuntimeError, OSError, ValueError):
                self.active.pop(job.project, None)
                if job.joining and self.desktop.session is job.joining:
                    job.joining.retry()
                self._finish(job, "failed", "未能启动本轮任务，请检查项目和官方组件。")

    def _access(self, project, grant):
        for lease in (self.temporary, self.focus):
            if lease and lease.project == project and (not grant or lease.grant == grant):
                return lease
        return None

    def _summary(self, projects, grant, view):
        rows = []
        counts = dict(approve=0, answer=0, join=0)
        rules = self.app.remote.settings.trusted(self.owner)
        for pid in sorted(projects):
            lease = self._access(pid, grant)
            rule = self._trust(pid, grant, view, rules)
            trusted = bool(rule)
            if grant and not lease and not trusted:
                continue
            active = self.active.get(pid)
            if active and active.session != self.channel:
                active = None
            queued = sum(j.project == pid for j in self.queue)
            online = self.links.online(pid)
            if (
                not lease
                and not active
                and not queued
                and pid not in self.paused
                and not online
                and not trusted
            ):
                continue
            if grant and (not lease or lease.trust):
                active, online, queued = None, False, 0
            item = active.item if active else {}
            waiting = item.get("state") == "waiting"
            pending = (
                {
                    t["id"]: self.links.tasks[t["id"]]
                    for t in view.manifest["tasks"]
                    if online
                    and t["project"] == pid
                    and t["id"] in self.links.tasks
                    and t["state"] == "running"
                    and t["thread"] != item.get("thread")
                }
                if online
                else {}
            )
            attention = [t for t, state in pending.items() if state in ("input", "approval")]
            desktop = self.desktop.bound(pid) if not grant or lease else None
            info = desktop.status() if desktop else {}
            for entry in project_inbox(self, pid, grant, lease, view, desktop=info):
                counts[entry["action"]] += 1
            hosted = info.get("background") == "available" and "join" in info["capabilities"]
            linked = hosted or info.get("state") in ("ready", "sending")
            if desktop and (info.get("approval") or hosted and desktop.pending):
                if desktop.task not in attention:
                    attention.insert(0, desktop.task)
            row = dict(
                project=pid,
                enabled=bool(lease),
                parked=bool(lease and lease is self.parked),
                trusted=trusted,
                automatic=bool(rule and rule.automatic and not rule.paused),
                hub=True,
                running=int(bool(active) and not waiting or bool(linked) and not attention),
                waiting=int(waiting) + len(attention),
                available=len(pending),
                inspect=("" if waiting else next(iter(attention), next(iter(pending), ""))),
                queued=queued,
                paused=pid in self.paused and (not grant or bool(lease and not lease.trust)),
                desktop=bool(desktop),
                activeThread=desktop.spec["thread"] if desktop else item.get("thread", ""),
                canExecute=not grant or bool(lease and not lease.trust and "execute" in lease.rights),
            )
            if lease and lease is self.parked:
                row["temporaryUntil"] = lease.until
            row["rev"] = key(json.dumps(row), item.get("id", ""), str(item.get("updated", "")))
            rows.append(row)
        return {"projects": rows, "hub": True, "inbox": counts}

    def _status(self, project, grant, devices, known, view, scope, *, viewer=None):
        lease = self._access(project, grant)
        rule = self._trust(project, grant, view)
        permitted = not grant or bool(lease and not lease.trust)
        jobs, log = [], []
        if permitted:
            active = self.active.get(project)
            if active and active.session == self.channel:
                jobs.append(active.item.copy())
            jobs.extend(job.item.copy() for job in self.queue if job.project == project)
            recent = [row for pid, row in self.history if pid == project][:20]
            for row in recent:
                if row["state"] == "paused":
                    row = dict(
                        row,
                        recoverable=bool(self._point(view, row))
                        and not active
                        and (not row.get("shared") or self.links.online(project)),
                    )
                jobs.append(row)
            log = [row for pid, row in self.log if pid == project][:50]
        result = dict(
            project=project,
            local=not grant,
            trust=dict(
                id=rule.id,
                project=project,
                device="" if grant else rule.device,
                rights=list(rule.rights),
                until=rule.until,
            )
            if rule
            else None,
            **self._temporary_info(grant),
            parked=bool(lease and lease is self.parked),
            resumed=bool(lease and lease.trust),
            enabled=bool(lease),
            devices=devices,
            device=lease.grant.device if not grant and lease else "",
            other=self.lease.project if not grant and self.lease and not lease else "",
            until=lease.until if lease else 0,
            rights=sorted(lease.rights) if lease else [],
            channel=self.channel if not grant else lease.channel if lease else "",
            paused=bool(permitted and project in self.paused),
            desktop=self.desktop.status(project, lease, bool(grant)),
            live=self.links.data(project, view, permitted, lease, bool(grant)),
            jobs=jobs,
            log=log,
        )
        if (
            grant
            and isinstance(viewer, Viewer)
            and lease
            and lease is self.lease
            and lease.fresh()
            and "execute" in lease.rights
            and (not lease.trust or lease.trust == rule)
        ):
            # A read-only equality test for this browser's in-memory text. This
            # value is never accepted in a request and cannot replace a channel.
            authority = lease.channel
            if lease.trust:
                authority = key(
                    self._draft_origin(project, rule),
                    rule.root,
                    str(rule.created),
                    str(rule.until),
                    *sorted(rule.rights),
                )
            result["draftScope"] = key(
                "steer-draft",
                self.channel,
                viewer.tag,
                grant.principal,
                grant.device,
                grant.mode,
                str(grant.version),
                project,
                authority,
                str(lease.selectable),
                str(lease.lock_access),
                str(lease.draft_epoch),
                *sorted(lease.rights),
            )
        result["receipts"] = self.deliveries.for_project(project, result["channel"])
        if not grant:
            result["alongside"] = self.alongside.read(project, scope, view, devices)
        result["inbox"] = project_inbox(
            self, project, grant, lease, view, desktop=result["desktop"], live=result["live"]
        )
        result["pick"] = self.picker.status(project, grant, rule, scope, view)
        result["auto"] = self.auto.status(project, grant, rule, lease, view, result["desktop"])
        result["rev"] = key(json.dumps(result, ensure_ascii=False))
        if known == result["rev"]:
            return {"same": True, "serverTime": ms()}
        result["serverTime"] = ms()
        return result

    def _devices(self, scope):
        info = self.app.remote.info()
        if info.get("account") != scope.stamp:
            raise RemoteDenied()
        return [
            {k: p[k] for k in ("id", "os", "name")}
            for p in info["devices"]
            if p["approved"] and not p.get("unavailable")
        ]

    def _candidate(self, scope, fields, devices, view, cap=None):
        minutes = fields["minutes"]
        rights = fields["rights"]
        if type(minutes) is not int or minutes not in (30, 120, 480):
            raise ValueError("请选择控制授权时长。")
        if (
            not isinstance(rights, list)
            or not 1 <= len(rights) <= len(RIGHTS)
            or any(not isinstance(r, str) or r not in RIGHTS for r in rights)
            or len(set(rights)) != len(rights)
        ):
            raise ValueError("请明确选择允许手机执行的操作。")
        if not any(d["id"] == fields["device"] for d in devices):
            raise RemoteDenied()
        target = self.app.remote.approved_grant(fields["device"])
        if not target or target.principal != scope.principal:
            raise RemoteDenied()
        now, start = ms(), time.monotonic()
        until = now + minutes * 60000
        if cap is not None:
            if type(cap) is not int or not now < cap <= until:
                raise ValueError("请重新核对控制授权的截止时间。")
            until = cap
        return Lease(
            target,
            fields["project"],
            project_identity(self.app, scope, view, fields["project"]),
            frozenset(rights),
            start + (until - now) / 1000,
            until,
        )

    def _authenticate(self, op, fields, scope, view, grant, current):
        if (
            not current()
            or self.closed
            or self.app.stopping.is_set()
            or self.app.accounts.current() != scope
            or not scope
            or not scope.principal
            or view.manifest.get("view") != scope.stamp
            or view.manifest.get("warning")
            or grant
            and (
                grant.principal != scope.principal
                or op in ("enable", "enable/alongside", "disable")
                or op in TRUST_PC
                or op in PC_ONLY
                or op in LOCAL
                or not self.app.remote.valid_grant(grant)
            )
        ):
            raise RemoteDenied()
        projects = self._projects(view)
        self._sync(scope, view)
        if op in ("summary", "hub", "trust/batch", "trust/manage"):
            return None
        project = fields["project"]
        if project not in projects or scope.projects is not None and project not in scope.projects:
            raise ValueError("请选择当前账号下可用的项目。")
        lease = self._access(project, grant) if grant else None
        if op in ("trust/resume", "trust/return", "trust/pick", "trust/switch") and not grant:
            raise RemoteDenied()
        if op in SIMPLE:
            return lease
        if grant and not lease or fields["channel"] != (lease.channel if lease else self.channel):
            raise RemoteDenied()
        if lease and lease.trust and op not in RESUMED_ACTIONS:
            raise RemoteDenied()
        if lease and op != "attach":
            if op in OPS or op == "trust/end":
                right = {"desktop/suspend": "interrupt", "desktop/decide": "approve"}.get(op, "execute")
            elif op == "respond":
                right = "execute" if fields["decision"] == "answer" else "approve"
            else:
                right = (
                    "execute"
                    if op in TASK or op in ("steer", "recover") or op.startswith("native/")
                    else "interrupt"
                )
            if right not in lease.rights:
                raise ValueError("此手机未获准执行本项操作，请在电脑核对控制授权。")
        return lease

    def _preview(self, spec, lease, queue):
        if not self._valid(spec, lease):
            raise RemoteDenied()
        used = sum(len(v.spec["image"]) for v in [*self.active.values(), *self.queue, *self.drafts.values()])
        if used + len(spec["image"]) > LIMIT_IMAGES:
            raise ValueError("待处理图片较多，请稍后重试或减少图片。")
        if len(self.drafts) >= 12:
            self.drafts.pop(next(iter(self.drafts)))
        until = ms() + 120000
        if lease:
            until = min(until, lease.until)
        draft = Draft(spec, lease, queue, time.monotonic() + 120, until)
        ticket = _token()
        self.drafts[ticket] = draft
        return dict(
            ticket=ticket, id=draft.receipt, prompt=spec["prompt"], caption=spec["caption"], until=until
        )

    def _send(self, fields, scope, view, lease):
        draft = self.drafts.get(fields["ticket"])
        pid = fields["project"]
        if not draft or draft.lease is not lease or draft.spec["project"] != pid:
            raise ValueError("预览已过期，请先核对控制记录，再重新预览。")
        spec = draft.spec
        waiting = sum(job.project == pid for job in self.queue)
        if not draft.queue and (
            pid in self.paused or waiting or pid in self.active or len(self.active) >= LIMIT_ACTIVE
        ):
            raise ValueError("当前有任务在执行、排队或队列已暂停，请稍后再试或选择加入队列。")
        if len(self.queue) >= LIMIT_QUEUE or waiting >= LIMIT_PROJECT:
            raise ValueError("排队任务过多，请先完成现有任务。")
        if not self._valid(spec, lease) or not validate(self.app, scope, view, spec):
            raise ValueError("项目、图片或原会话已变化，请重新核对。")
        self.drafts.pop(fields["ticket"])
        item = {k: spec[k] for k in ("task", "mode", "title", "prompt", "caption", "write")}
        now = ms()
        item.update(
            id=draft.receipt,
            created=now,
            updated=now,
            mobile=bool(lease),
            state="queued",
            text="",
            thread="",
            question=None,
        )
        job = Job(spec, lease, item, self.channel)
        self.queue.append(job)
        self._log(pid, "加入队列" if draft.queue else "提交任务", bool(lease))
        return job

    def _queued_action(self, op, fields, mobile):
        project = fields["project"]
        if op == "pause":
            paused = fields["paused"]
            if paused:
                self.paused.add(project)
            else:
                self.paused.discard(project)
            self._log(project, "暂停项目队列" if paused else "恢复项目队列", mobile)
            return
        indices = [i for i, j in enumerate(self.queue) if j.project == project]
        at = next((k for k, i in enumerate(indices) if self.queue[i].item["id"] == fields["id"]), None)
        if at is None:
            raise CodexError("stale")
        i = indices[at]
        if op == "cancel":
            self._cancel(self.queue[i], mobile=mobile)
            return
        direction = fields["direction"]
        if direction in ("up", "down"):
            destination = at + (1 if direction == "down" else -1)
        else:
            destination = next(
                (k for k, n in enumerate(indices) if self.queue[n].item["id"] == direction), -1
            )
        if destination == at or not 0 <= destination < len(indices):
            raise ValueError("无法移动到该位置，请核对排队顺序。")
        ordered = [self.queue[n] for n in indices]
        ordered.insert(destination, ordered.pop(at))
        for n, job in zip(indices, ordered, strict=True):
            self.queue[n] = job
        self._log(project, "上移排队任务" if destination < at else "下移排队任务", mobile)

    def _point(self, view, row):
        if row["id"] not in self.checkpoints or row.get("recovered"):
            return None
        turn = view.details.get(row.get("point"))
        if (
            not turn
            or turn.get("archived")
            or turn["state"] != "interrupted"
            or turn["thread"] != row["thread"]
        ):
            return None
        latest = max(
            (t for t in view.manifest["tasks"] if t["thread"] == row["thread"]),
            key=lambda t: (t["number"], t["updated"]),
            default=None,
        )
        return turn if latest and latest["id"] == turn["id"] else None

    def _connect(self, op, fields, scope, view, lease):
        project = fields["project"]
        if project in self.active or len(self.active) >= LIMIT_ACTIVE:
            raise CodexError("busy")
        is_attach = op in ("attach", "desktop/join")
        background = op == "desktop/join"
        handoff = op in ("desktop/handoff", "desktop/branch")
        desktop = self.desktop.bound(project) if op.startswith("desktop/") else None
        checkpoint = None
        if is_attach:
            spec = live_target(self.app, scope, view, project, fields["task"])
            shared = not background
        else:
            if handoff:
                point = fields["task"]
                if not desktop or view.details.get(point, {}).get("state") != "interrupted":
                    raise ValueError("请等待中断记录同步后再转入后台。")
                root, model, effort = desktop.spec["rootId"], "", ""
                shared = False
            else:
                checkpoint = next(
                    (row for pid, row in self.history if pid == project and row["id"] == fields["id"]), None
                )
                if not checkpoint or not self._point(view, checkpoint):
                    raise CodexError("stale")
                root, model, effort = self.checkpoints[checkpoint["id"]]
                point = checkpoint["point"]
                shared = bool(checkpoint.get("shared"))
                background = bool(checkpoint.get("background"))
                handoff = bool(checkpoint.get("handoff"))
            spec = prepare(
                self.app,
                scope,
                view,
                dict(
                    project=project,
                    task=point,
                    mode="fork" if op == "desktop/branch" else "resume",
                    prompt=_input(fields["text"]),
                    image="",
                    upload="",
                    write=fields["write"],
                    model=model,
                    effort=effort,
                    queue=False,
                ),
            )
            if root != spec["rootId"] or spec["latest"] != point:
                raise CodexError("stale")
            if handoff:
                spec["handoff"] = True
        if desktop and any(
            spec[k] != desktop.spec[k]
            for k in ("principal", "thread", "project", "rootId", "root", "home", "revision")
        ):
            raise CodexError("stale")
        if not self._valid(spec, lease):
            raise RemoteDenied()
        now = ms()
        item = {k: spec[k] for k in ("task", "mode", "title", "prompt", "caption", "write", "thread")}
        item.update(
            id=_token(),
            created=now,
            updated=now,
            state="starting",
            shared=shared,
            background=background,
            handoff=handoff,
            mobile=bool(lease and (not is_attach or background)),
            text="",
            question=None,
        )
        job = Job(
            spec, None if is_attach else lease, item, self.channel, attached_by=lease if is_attach else None
        )
        job.desktop_selected = bool(is_attach and desktop and desktop.mobile)
        job.joining = desktop
        job.recovery = checkpoint
        if background:
            job.engine = BackgroundHost(spec).engine()
        else:
            job.engine = self.links.engine(spec) if shared else ControlEngine()
        job.worker = threading.Thread(target=self._run, args=(job,), name="orbit-connect", daemon=True)
        self.active[project] = job
        try:
            job.worker.start()
        except RuntimeError:
            self.active.pop(project, None)
            raise CodexError("failed") from None
        label = {
            "desktop/join": "接入后台原轮次",
            "desktop/handoff": "在原对话转入后台",
            "desktop/branch": "从暂停点新建后台对话分支",
        }.get(op)
        self._log(project, label or ("接入电脑轮次" if is_attach else "从暂停点继续"), bool(lease))

    def _live_action(self, op, fields, mobile):
        project = fields["project"]
        job = self.active.get(project)
        if (
            not job
            or job.session != self.channel
            or job.item["id"] != fields["id"]
            or job.revoked
            or job.item["state"] == "stopping"
            or not self._valid(job.spec, job.lease or job.attached_by)
        ):
            raise CodexError("stale")
        match = ""
        if op in ("interrupt", "suspend"):
            if op == "suspend" and (
                not job.item.get("point") or job.item["state"] not in ("running", "waiting")
            ):
                raise CodexError("busy")
            job.engine.interrupt()
            if op == "suspend":
                job.suspending = True
                self.paused.add(project)
            job.set(state="stopping", question=None, text="已请求中断，正在等待电脑确认。")
            label = "请求暂停本轮与队列" if op == "suspend" else "请求中断本轮"
        elif op == "steer":
            if job.item["state"] != "running" or job.answering:
                raise CodexError("busy")
            match = job.engine.steer(_input(fields["text"]))
            label = "请求追加指令"
        else:
            question = job.item["question"]
            if (
                not question
                or job.answering
                or question["id"] != fields["request"]
                or job.item["state"] != "waiting"
            ):
                raise CodexError("stale")
            decision = fields["decision"]
            if question["kind"] == "input":
                if decision != "answer":
                    raise ValueError("请填写答复。")
                answer = _input(fields["answer"])
                label = "答复问题"
            else:
                if decision not in ("accept", "decline") or fields["answer"]:
                    raise ValueError("请选择仅允许本次或拒绝。")
                answer = ""
                label = "仅允许本次操作" if decision == "accept" else "拒绝本次操作"
            match = question["id"]
            job.engine.respond(match, decision, answer)
            if job.item["question"] is question:
                job.answering = question["id"]
                job.set(question=None, state="running", text="已提交决定，正在等待电脑确认。")
        self._log(project, label, mobile)
        return match

    def _mutate(self, op, fields, scope, view, lease, track=""):
        # A retry of the same send or approval returns the latest status, never a second action.
        token = fields["ticket"] if op == "send" else fields["nonce"].lower()
        receipt = (fields["channel"], key("send" if op == "send" else "action", token))
        signature = key(op, json.dumps(fields, sort_keys=True), track)
        previous = self.receipts.get(receipt)
        if previous:
            if signature != previous:
                raise ValueError("该操作编号已用于另一项请求，请核对最新记录。")
            return
        delivery = self.deliveries.prepare(op, fields, track)
        job, match = None, ""
        if op == "trust/auto":
            self.auto.configure(fields, scope, view)
        elif op == "trust/save":
            self._save_trust(fields)
        elif op == "trust/forget":
            self._forget(fields["project"], fields["id"])
            self._disable(self._access(fields["project"], None))
        elif op == "trust/end":
            target = self._access(fields["project"], None)
            rule = self._trust(fields["project"], lease.grant if lease else None, view)
            if (
                not target
                or not rule
                or rule.id != fields["id"]
                or target.grant.device != rule.device
                or lease
                and lease.trust != rule
            ):
                raise RemoteDenied()
            self.auto.pause(fields["project"])
            self._draft_origins[fields["project"]] = (rule.id, _token())
            self._disable(target)
            self._log(fields["project"], "结束本次接管，保留设备信任", bool(lease))
            return
        elif op in OPS:
            if "text" in fields:
                text = _input(fields["text"])
                if (
                    len(text) > 500
                    or len(text.splitlines()) > 1
                    or text.startswith("/")
                    or any(
                        ord(ch) < 32 or 0x202A <= ord(ch) <= 0x202E or 0x2066 <= ord(ch) <= 0x2069
                        for ch in text
                    )
                ):
                    raise ValueError("请输入 500 字以内的单行普通文字。")
                fields = dict(fields, text=text)
            self.desktop.mutate(op, fields, lease, scope, view)
            if op in ("desktop/allow", "desktop/locked") and not fields["allowed"]:
                # A temporary lease can outlive disabling and re-enabling its
                # desktop permissions, including while the phone is elsewhere.
                if self.temporary and self.temporary.project == fields["project"]:
                    self.temporary.draft_epoch += 1
                self._forget(fields["project"])
                if self.focus and self.focus.project == fields["project"]:
                    self._disable(self.focus)
        elif self.desktop.bound(fields["project"]) and op in (
            "attach",
            "recover",
            "send",
            "native/add",
            "terminal/start",
        ):
            raise ValueError("本项目已连接桌面对话，请先在电脑断开。")
        elif op.startswith("terminal/"):
            self.links.terminal(op, _target(self.app, scope, view, fields["project"], "new", ""))
        elif op.startswith("native/"):
            if op == "native/add":
                fields = dict(fields, text=_input(fields["text"]))
            self.links.native(op, fields, lease, scope, view)
        elif op in ("attach", "recover"):
            self._connect(op, fields, scope, view, lease)
        elif op == "send":
            job = self._send(fields, scope, view, lease)
        elif op in ("pause", "cancel", "move"):
            self._queued_action(op, fields, bool(lease))
        else:
            match = self._live_action(op, fields, bool(lease))
        self.receipts[receipt] = signature
        # Workers obtain this same lock before publishing results. Bind the reference
        # before draining the queue so even immediate start failures are observed.
        if delivery:
            if op in WINDOW:
                self.deliveries.submitted(delivery, window=self.desktop.bound(fields["project"]))
            else:
                self.deliveries.submitted(
                    delivery, job=job or self.active.get(fields["project"]), match=match
                )
        if op == "send" or op == "pause" and not fields["paused"]:
            self._drain(scope, view, fields["project"])

    def act(self, op, body, scope, view, grant, current, *, viewer=None):
        fields = dict(body)
        cap = fields.pop("until", None) if op == "enable" and not grant else None
        known = fields.pop("known", "") if op == "status" else ""
        if not isinstance(known, str) or len(known) > 64:
            raise ValueError("请检查控制页版本。")
        # Older callers select a conversation. New forms also pin the exact
        # latest turn displayed before a resume or fork preview was requested.
        expected_thread = ""
        if op == "preview" and "expectedThread" in fields:
            expected_thread = fields.pop("expectedThread")
            if (
                not isinstance(expected_thread, str)
                or not expected_thread
                or fields.get("mode") not in ("resume", "fork")
            ):
                raise ValueError("请选择要继续的原始对话。")
        track = reference(op, fields)
        _check_fields(op, fields)
        with self.lock:
            self._authenticate(op, fields, scope, view, grant, current)
            if op == "summary":
                return self._summary(self.hub.projects(scope, view), grant, view)
        project = fields.get("project")
        # Reading Tailscale or preparing images may take time. Check view, grant and channel
        # again afterwards, in the same critical section as the requested change.
        # Do not delay a desktop stop or a decision on an unrelated device lookup. Device
        # labels are for display only. Grant creation always fetches and checks the peer anew.
        enabling = op in ("enable", "enable/alongside")
        devices = (
            self._devices(scope)
            if not grant and (enabling or op in ("status", "hub", "trust/batch", "trust/manage"))
            else None
        )
        approving = op == "trust/batch" or (op == "trust/manage" and fields["action"] == "renew")
        approved = self.app.remote.approved_grant(fields["device"]) if approving else None
        candidate = (
            self._candidate(scope, fields, devices, view, fields.get("until", cap)) if enabling else None
        )
        if op == "preview":
            spec = prepare(self.app, scope, view, {k: v for k, v in fields.items() if k != "channel"})
            if expected_thread and (spec["thread"] != expected_thread or spec["latest"] != spec["task"]):
                raise ValueError("原对话已更新，请重新选择最新轮次。")
        if (
            op
            in (
                "enable",
                "enable/alongside",
                "send",
                "pause",
                "trust/resume",
                "trust/save",
                "trust/auto",
                "trust/return",
                "trust/pick",
                "trust/switch",
                "trust/batch",
                "trust/manage",
            )
            or op in OPERATIONS
            or op in OPS
        ) and current():
            # Another tab may have removed the proposed snapshot or switched the project root.
            view = self.app.board.account(scope)
        with self.lock:
            lease = self._authenticate(op, fields, scope, view, grant, current)
            if devices is not None:
                self.devices = devices
            if op in ("hub", "trust/batch", "trust/manage"):
                if op == "trust/batch":
                    self.hub.add(fields, scope, view, devices, approved)
                elif op == "trust/manage":
                    self.policy.apply(fields, scope, view, devices, approved)
                hub = self.hub.read(scope, view, grant, devices or [], viewer=viewer)
                if not grant:
                    hub["management"] = self.policy.read(scope, view, devices)
                return hub
            if candidate:
                if op == "enable" and self.lease:
                    raise ValueError("请先关闭已有的手机控制授权。")
                if not self.app.remote.valid_grant(candidate.grant) or not self._same_root(
                    candidate, scope, view
                ):
                    raise RemoteDenied()
                if op == "enable/alongside":
                    self.alongside.confirm(fields, candidate, scope, view, devices)
                elif self._trust(project, None, view):
                    raise ValueError("本项目已记住接管权限。要更换授权，请先撤销设备信任。")
                self.temporary = candidate
                self._log(project, "开启手机控制")
            elif op == "disable":
                target = self._access(project, None)
                if self.lease and not target:
                    raise ValueError("请前往当前获授权项目关闭手机控制。")
                self._forget(project)
                self._disable(target)
            elif op in ("trust/pick", "trust/switch"):
                self.picker.choose(fields, scope, view, grant, across=op == "trust/switch", viewer=viewer)
            elif op == "trust/return":
                self.auto.advance(fields, scope, view, grant)
            elif op == "trust/resume":
                self._resume_trust(fields, scope, view, grant)
            elif op == "preview":
                return self._preview(spec, lease, fields["queue"])
            elif op != "status":
                self._mutate(op, fields, scope, view, lease, track)
            return self._status(
                project, grant, [] if grant else self.devices, known, view, scope, viewer=viewer
            )
