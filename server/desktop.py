"""One visible desktop conversation, bound to one local confirmation and phone lease."""

from __future__ import annotations

import secrets
import threading
import time
from contextlib import suppress

from .codex import CodexError
from .control_target import live_target
from .desktop_adapter import Adapter, available
from .desktop_pick import Route
from .live_host import _bound
from .relay import ms
from .text import clean

OPS = {
    "desktop/allow": {"allowed", "device", "until", "confirm"},
    "desktop/locked": {"allowed", "device", "until", "confirm"},
    "desktop/connect": {"task", "device", "until", "confirm"},
    "desktop/disconnect": {"task", "confirm"},
    "desktop/message": {"task", "token", "text", "confirm"},
    "desktop/reveal": {"task", "token", "confirm"},
    "desktop/restore": {"task", "token", "confirm"},
    "desktop/probe": {"task", "token", "confirm"},
    "desktop/join": {"task", "token", "confirm"},
    "desktop/handoff": {"task", "token", "text", "write", "confirm"},
    "desktop/branch": {"task", "token", "text", "write", "confirm"},
    "desktop/locate": {"task", "token", "confirm"},
    "desktop/steer": {"task", "token", "text", "confirm"},
    "desktop/suspend": {"task", "token", "confirm"},
    "desktop/recover": {"task", "token", "text", "confirm"},
    "desktop/decide": {"task", "token", "request", "decision", "confirm"},
}
PC_ONLY = {"desktop/allow", "desktop/locked"}
RIGHT = {
    "message": "execute",
    "reveal": "execute",
    "restore": "execute",
    "probe": "execute",
    "join": "execute",
    "handoff": "execute",
    "locate": "execute",
    "steer": "execute",
    "suspend": "interrupt",
    "recover": "execute",
    "approve": "approve",
}
LABEL = {
    "reveal": "唤起最小化窗口",
    "restore": "还原 Codex 桌面窗口",
    "locate": "定位桌面对话",
    "steer": "向桌面追加指令",
    "suspend": "停止桌面当前轮次",
    "recover": "在桌面恢复任务",
    "accept": "桌面审批 · 仅本次允许",
    "decline": "桌面审批 · 拒绝",
}
NOTES = {
    "locked": "电脑已锁定或桌面不可用。本次未获锁屏接管许可，无法操作窗口。",
    "minimized": "Codex 主窗口已最小化。还原会在电脑上显示窗口内容。",
    "window": "请保持一个可见的 Codex 桌面主窗口，取消最小化。",
    "target": "桌面没有选中目标对话。请打开原对话并让它在侧栏可见。",
    "changed": "窗口或对话已改变。请在电脑重新连接。",
    "draft": "电脑输入框已有内容或附件。请先在电脑核对，星轨不会覆盖草稿。",
    "approval": "无法完整核对这张审批卡，请在桌面应用或已配对的 ChatGPT 中处理。",
    "controls": "未识别到匹配本轮的桌面控件，请在原窗口检查。",
    "unavailable": "暂时无法核验桌面对话、项目或轮次。请检查是否有重名对话、窗口被遮挡或版本不兼容。",
    "stale": "该轮次已经结束或有新的轮次。请断开后重新选择。",
}
VERIFY = {
    "reveal": "已核对原窗口展开，电脑仍锁定。请确认对话状态后再操作。",
    "restore": "已核对窗口还原。请确认当前对话后再操作。",
    "locate": "已在桌面核对原对话。",
    "steer": "已在原轮次核对追加内容。",
    "suspend": "电脑已确认本轮中断，已有文件改动保留。",
    "recover": "已在原对话核对恢复指令和新轮次。",
}
UNCERTAIN = "未能确认执行结果，请核对桌面、草稿及原生队列。避免重复提交。"


BACKGROUND = {
    "idle": "",
    "checking": "正在检查原轮次能否在后台接入。",
    "available": "官方服务已加载原轮次。接入时还会复核实际权限。",
    "offline": "未连上兼容的官方后台服务。桌面接管可用时，可以直接操作原对话。",
    "external": "当前轮次由独立客户端执行，官方后台服务未托管这一轮。",
    "restricted": "账号、目录或执行策略不符合后台接入条件。",
}


def probe_background(spec):
    """An independent server's copy of a history entry is never evidence of a live turn."""
    from .background import BackgroundHost

    try:
        state = BackgroundHost(spec).probe()
    except CodexError as exc:
        if exc.code in ("notHosted", "stale", "foreign"):
            return "external"
        if exc.code in ("protected", "changed", "target"):
            return "restricted"
        return "offline"
    except Exception:
        return "offline"
    return state if state in ("input", "approval") else "available" if state == "running" else "external"


class Desktop:
    """Access and state updates run under Control.lock. UIA and history reads never do."""

    def __init__(self, control):
        self.control = control
        self.supported = available()
        self.session = None
        self.worker = None
        self.mutex = threading.Lock()

    @property
    def selectable(self):
        lease = self.control.lease
        return lease if lease and lease.selectable else None

    @property
    def lock_lease(self):
        lease = self.control.lease
        return lease if lease and lease.lock_access else None

    def reset(self):
        self.disconnect()

    def disconnect(self):
        self.control.picker.clear()
        self.control.alongside.offers.clear()
        if self.session:
            self.session.last_switch = None
            if self.session.delivery:
                self.session.delivery.settle("uncertain")
                self.session.delivery = None
            self.session.wake.set()
        self.session = None

    def bound(self, project):
        return self.session if self.session and self.session.spec["project"] == project else None

    def status(self, project, lease, mobile):
        row = self.bound(project)
        selectable = bool(lease and lease.selectable)
        access = bool(lease and lease.lock_access)
        if not row or not lease or row.lease is not lease:
            return dict(
                supported=self.supported,
                state="off",
                condition="",
                lockAccess=access,
                lockReady=False,
                background="idle",
                backgroundNote="",
                mobile=False,
                selectable=selectable,
                task="",
                token="",
                capabilities=[],
                note="请先断开其他项目中的桌面连接。" if self.session and not mobile else "",
            )
        return row.status() | dict(mobile=row.mobile, selectable=selectable, lockAccess=access)

    def prepare(self, spec, lease, *, mobile, picking=False):
        row = Binding(self, spec, lease)
        row.mobile = mobile
        if picking:
            row.route = Route(row, interrupted=spec.get("interrupted", False))
        worker = threading.Thread(target=row.run, name="orbit-desktop", daemon=True)
        # Start under Control.lock. The new worker checks binding and takes the
        # shared desktop mutex before reading or operating on the window.
        try:
            worker.start()
        except RuntimeError:
            raise CodexError("failed") from None
        # The worker cannot pass Binding.valid() until Control.lock is
        # released. If a settings write fails, it exits without opening a window.
        return row, worker

    def activate(self, prepared):
        self.disconnect()
        self.session, self.worker = prepared

    def select(self, spec, lease):
        c = self.control
        pid, task = spec["project"], spec["task"]
        if not c._valid(spec, lease) or not lease.selectable or not lease.lock_access:
            raise CodexError("changed")
        row = self.session
        same = row and row.task == task and row.lease is lease
        prepared = None if same else self.prepare(spec, lease, mobile=True, picking=True)
        c.auto.remember(pid, task)
        c.auto.clear(pid)
        if same:
            # Preserve a PC-owned binding, original window anchor and approval history.
            row.permission_changed()
            row.route = Route(row, interrupted=spec.get("interrupted", False))
            row.receipt = None
        else:
            if lease is c.parked:
                # Explicit return from a trusted project. The temporary grant
                # and all its jobs have remained valid throughout the switch.
                c._disable(c.focus)
            self.activate(prepared)
        c._log(pid, "手机选择正在执行的桌面任务", True)

    def mutate(self, op, fields, actor, scope, view, *, automatic=False, route=None):
        c = self.control
        pid, task = fields["project"], fields.get("task")
        row = self.bound(pid)
        target = c._access(pid, None)
        if op in ("desktop/connect", "desktop/allow", "desktop/locked"):
            if not self.supported:
                raise ValueError("此版本未安装 Windows 桌面连接组件。")
            if (
                not target
                or actor
                and (self.selectable is not actor or op != "desktop/connect")
                or target.project != pid
                or fields["device"] != ("" if actor else target.grant.device)
                or type(fields["until"]) is not int
                or fields["until"] != target.until
            ):
                raise CodexError("stale")
            if op == "desktop/locked":
                enabled = fields["allowed"]
                if enabled != target.lock_access:
                    target.lock_access = enabled
                    c.picker.clear()
                    if row:
                        row.permission_changed()
                    c._log(pid, "允许锁屏接管" if enabled else "关闭锁屏接管")
                return
            if op == "desktop/allow":
                if "execute" not in target.rights:
                    raise ValueError("手机选取桌面任务需要执行权限。")
                target.selectable = fields["allowed"]
                c.picker.clear()
                if row and row.mobile and not target.selectable:
                    self.disconnect()
                job = c.active.get(pid)
                if not target.selectable and job and job.desktop_selected and job.attached_by is target:
                    c._revoke(job)
                c._log(pid, "允许手机选择桌面任务" if target.selectable else "关闭手机选择桌面任务")
                return
            if (
                target is not c.lease
                or self.session
                or pid in c.active
                or any(j.project == pid for j in c.queue)
                or task in c.links.tasks
            ):
                raise CodexError("busy")
            spec = live_target(c.app, scope, view, pid, task)
            if not c._valid(spec, target):
                raise CodexError("changed")
            c.auto.remember(pid, task, manual=not automatic)
            self.activate(self.prepare(spec, target, mobile=bool(actor)))
            c._log(pid, "自动连接原桌面任务" if automatic else "连接指定桌面对话", bool(actor))
            return
        if not row or row.task != task or target is not row.lease or target is not c.lease:
            raise CodexError("stale")
        if row.joining:
            raise CodexError("busy")
        if op == "desktop/disconnect":
            if actor and (self.selectable is not actor or not row.mobile):
                raise CodexError("stale")
            c.auto.pause(pid)
            self.disconnect()
            c._log(pid, "断开桌面对话", bool(actor))
            return
        kind = op.split("/")[1]
        name = {"decide": "approve", "branch": "handoff"}.get(kind, kind)
        data = row.status()
        if (
            not fields["token"]
            or data["token"] != fields["token"]
            or name not in data["capabilities"]
            or not row.valid()
            or row.action
        ):
            raise CodexError("stale")
        if route is not None:
            if (
                kind not in ("locate", "reveal")
                or not route.valid(row)
                or not row.screen.get("locked")
                or kind == "locate"
                and row.screen.get("canLocate") is not True
            ):
                raise CodexError("stale")
        elif row.picking():
            raise CodexError("busy")
        else:
            row.route = None
        if kind == "message":
            if c.links.allowed is not row.lease:
                raise CodexError("stale")
            c.links.native("native/add", fields, actor, scope, view)
            row.mark = None
            row.publish("checking", "已请求提交到下一轮，请核对下方留言记录。")
            row.wake.set()
            return
        if kind == "probe":
            if time.monotonic() < row.retry_at:
                raise ValueError("请稍后再检查后台服务。")
            row.retry_at = time.monotonic() + 5
            row.reset_probe()
            row.publish("checking", BACKGROUND["checking"])
            row.wake.set()
            return
        if name in ("join", "handoff"):
            # Do not run two controllers against one turn. No UI action is in flight.
            c._connect(op, fields, scope, view, actor)
            row.joining = True
            row.publish("checking", "正在核对后台权限，已暂停窗口操作。")
            return
        if name == "approve":
            kind = fields["decision"]
            if kind not in ("accept", "decline") or fields["request"] != data["approval"]["id"]:
                raise CodexError("stale")
        if kind == "reveal" and row.screen.get("locked") is not True:
            raise CodexError("stale")
        if row.screen.get("locked") and (self.lock_lease is not target or kind == "restore"):
            raise CodexError("stale")
        locked = row.screen.get("locked") is True
        permit = c.auto.before_reveal(pid, automatic=automatic) if kind == "reveal" else None
        row.action = (
            kind,
            fields.get("text", ""),
            row.head,
            row.screen,
            row.permission,
            permit if automatic else None,
            route,
        )
        row.publish("sending", "正在重新核对桌面控件和最新轮次。")
        row.receipt = dict(state="pending", text="等待电脑确认。", created=ms())
        row.wake.set()
        c._log(
            pid,
            ("自动 · " if automatic or route else "") + ("锁屏 · " if locked else "") + LABEL[kind],
            bool(actor),
        )


class Binding:
    def __init__(self, service, spec, lease):
        self.service, self.spec, self.lease = service, spec, lease
        self.c = service.control
        self.task = spec["task"]
        self.mobile = False
        self.route: Route | None = None
        self.permission = object()
        self.last_switch = None
        self.wake = threading.Event()
        self.action = self.head = self.screen = self.receipt = None
        self.delivery = None
        self.window_prefix = ""
        self.mark = self.anchor = self.handled = None
        self.stamp = self.retry_at = 0
        self.joining = False
        self.probing = None
        self.reset_probe()
        self.publish("checking", "正在确认电脑上选中的对话。")

    def reset_probe(self):
        # A delayed daemon observation from the preceding turn or decision is no
        # longer evidence for a join hint, even if this binding is still live.
        self.probe_epoch = object()
        self.probed = self.pending = ""
        self.probe_at = 0
        self.background = "checking" if not self.lease.trust and "execute" in self.lease.rights else "idle"

    def picking(self):
        return bool(self.route and self.route.phase in ("checking", "reveal", "locate"))

    def permission_changed(self):
        self.route = None
        self.last_switch = None
        self.c.picker.clear()
        # Permission epochs keep a revoked confirmation invalid even after a new opt-in.
        self.permission = object()
        self.mark = None
        if not self.action and not self.joining and self.data["state"] != "ended":
            self.publish("checking", "接管许可已更新，正在重新核对窗口与轮次。")
        self.wake.set()

    def retry(self):
        # No new turn has been submitted. Resume observation only, never replay an action.
        self.joining = False
        self.reset_probe()
        self.mark = None
        self.publish("checking", "未接入后台，正在重新核对原任务。")
        self.wake.set()

    def check_host(self, task, epoch):
        result = probe_background(dict(self.spec, task=task, latest=task))
        with self.c.lock:
            self.probing = None
            if (
                self.service.session is not self
                or self.task != task
                or self.joining
                or epoch is not self.probe_epoch
            ):
                return
            self.pending = result if result in ("input", "approval") else ""
            self.background = "available" if self.pending else result
            self.probed = task
            self.probe_at = time.monotonic() + (20 if self.background == "available" else 90)
            self.wake.set()

    def valid(self):
        with self.c.lock:
            return (
                self.service.session is self
                and self.c.lease is self.lease
                and self.c._valid(self.spec, self.lease)
                and _bound(self.spec)
            )

    def status(self):
        if self.data["capabilities"] and time.monotonic() - self.stamp > 9:
            return dict(
                self.data,
                state="checking",
                capabilities=[],
                token="",
                lockReady=False,
                note="正在更新桌面状态。",
                approval=None,
            )
        return self.data | ({"receipt": self.receipt} if self.receipt else {})

    def publish(self, state, note, head=None, screen=None, caps=()):
        self.head, self.screen = head, screen
        code = (screen or {}).get("code", "")
        locked = (screen or {}).get("locked") is True
        condition = "locked" if locked else code
        lock_ready = (
            locked and code == "ok" and state in ("ready", "paused") and self.service.lock_lease is self.lease
        )
        background = "idle"
        options = list(caps)
        if (
            not self.lease.trust
            and head
            and head["task"] == self.task
            and state in ("blocked", "ready", "paused")
        ):
            if head["state"] == "interrupted":
                options.append("handoff")
            elif head["state"] == "inProgress":
                background = self.background
                if background == "available":
                    options.append("join")
                elif (
                    not lock_ready
                    and condition in ("minimized", "locked")
                    and background in ("external", "offline")
                    and self.c.links.allowed is self.lease
                ):
                    options.append("message")
                if background not in ("idle", "checking"):
                    options.append("probe")
        elif state == "checking":
            background = self.background
        caps = [cap for cap in options if RIGHT[cap] in self.lease.rights]
        mark = (
            state,
            self.task,
            tuple(caps),
            condition,
            code,
            lock_ready,
            background,
            self.pending,
            (screen or {}).get("anchor"),
            (screen or {}).get("canLocate"),
            (screen or {}).get("locateKey"),
            (screen or {}).get("request"),
            (screen or {}).get("approval"),
            (head or {}).get("messages"),
        )
        if self.mark != mark or time.monotonic() - self.stamp > 9:
            self.token = secrets.token_hex(16)
            self.mark = mark
        self.stamp = time.monotonic()
        self.data = dict(
            supported=True,
            state=state,
            task=self.task,
            note=note,
            token=self.token,
            capabilities=caps,
            condition=condition,
            lockReady=lock_ready,
            background=background,
            backgroundNote=BACKGROUND[background],
        )
        if "approve" in caps:
            self.data["approval"] = dict(id=self.token, detail=screen["approval"])

    def update(self, head, screen):
        if not head or head["task"] != self.task or head["state"] not in ("inProgress", "interrupted"):
            self.publish("ended", NOTES["stale"])
            return
        locked = (screen or {}).get("locked") is True
        if locked and self.service.lock_lease is not self.lease:
            self.publish("blocked", NOTES["locked"], head, {"code": "locked"})
            return
        anchor = (screen or {}).get("anchor", "")
        if self.window_prefix and anchor and not anchor.startswith(self.window_prefix):
            self.publish("blocked", NOTES["changed"])
            return
        if not screen or screen["code"] != "ok":
            code = screen["code"] if screen else "unavailable"
            caps = ["locate"] if code == "target" and not locked else []
            note = NOTES.get(code, NOTES["unavailable"])
            if code == "locked" and self.service.lock_lease is self.lease:
                note = "无法核实本机锁屏会话。请在电脑检查登录状态和桌面窗口。"
            if code == "minimized" or (locked and code == "target"):
                anchor = screen.get("anchor", "")
                if (
                    not anchor
                    or not anchor.endswith(":")
                    or self.anchor
                    and not self.anchor.startswith(anchor)
                ):
                    self.publish("blocked", NOTES["changed"])
                    return
                self.window_prefix = anchor
                if locked:
                    caps.append("reveal" if code == "minimized" else "locate")
                    note = (
                        "电脑已锁定，Codex 已最小化。可以先唤起原窗口，再核对所选对话。"
                        if code == "minimized"
                        else "桌面未选中这条对话。请先核对标题，再在电脑打开原对话。"
                    )
                else:
                    caps.append("restore")
            self.publish("blocked", note, head, screen, caps)
            return
        if not screen.get("anchor") or self.anchor and self.anchor != screen["anchor"]:
            self.publish("blocked", NOTES["changed"])
            return
        self.anchor = screen["anchor"]
        if head["state"] == "interrupted":
            if not screen.get("recover"):
                self.publish("blocked", NOTES["controls"], head, screen)
                return
            self.publish("paused", "原轮次已中断，恢复将在桌面原对话开启下一轮。", head, screen, ["recover"])
            return
        if screen.get("approval"):
            detail = screen["approval"]
            if (
                len(detail) > 3500
                or not detail.strip()
                or clean(detail) != detail
                or not screen.get("request")
                or screen["request"] == self.handled
                or any(
                    ord(ch) < 32
                    and ch not in "\n\t"
                    or 0x202A <= ord(ch) <= 0x202E
                    or 0x2066 <= ord(ch) <= 0x2069
                    for ch in detail
                )
            ):
                self.publish("blocked", NOTES["approval"], head, screen)
                return
            self.publish("ready", "桌面正在等待一次性审批。", head, screen, ["approve"])
            return
        caps = [k for k in ("steer", "suspend") if screen.get(k)]
        if not caps:
            self.publish("blocked", NOTES["controls"], head, screen)
        else:
            self.publish("ready", "当前桌面对话已核对，操作沿用桌面权限。", head, screen, caps)

    def _verify(self, adapter, kind, text, before, screen, valid, route=None):
        """Only acknowledge an observed effect, never infer delivery from a successful UI invocation."""
        deadline = time.monotonic() + 9
        while valid() and time.monotonic() < deadline:
            head = adapter.read()
            if route and head["state"] != route.expected:
                return None
            same = head["task"] == before["task"]
            if kind == "steer" and same and head["messages"][len(before["messages"]) :] == (text,):
                return head
            if kind == "suspend" and same and head["state"] == "interrupted":
                return head
            if (
                kind == "recover"
                and not same
                and head["messages"] == (text,)
                and head.get("previous", before["task"]) == before["task"]
            ):
                return head
            if not same and kind != "recover":
                return None
            if kind in ("restore", "reveal"):
                after = adapter.scan(head)
                if (after.get("locked") is True) != (kind == "reveal"):
                    return None
                if after.get("anchor") and not after["anchor"].startswith(screen["anchor"]):
                    return None
                if after["code"] in ("ok", "target", "draft", "approval", "controls") and after.get(
                    "anchor", ""
                ).startswith(screen["anchor"]):
                    if route and after["code"] == "target" and after.get("canLocate") is True:
                        route.revealed_source = after.copy()
                    return head
            if kind in ("locate", "accept", "decline"):
                after = adapter.scan(head)
                if bool(after.get("locked")) != bool(screen.get("locked")):
                    return None
                if self.window_prefix and not after.get("anchor", "").startswith(self.window_prefix):
                    return None
                if after["code"] == "ok" and (not self.anchor or self.anchor == after["anchor"]):
                    if kind == "locate" or after.get("request") != screen.get("request"):
                        return head
            self.wake.wait(0.35)
        return None

    def _send(self, adapter, action):
        kind, text, before, screen, permission, automatic, route = action

        def valid():
            with self.c.lock:
                return (
                    permission is self.permission
                    and (not route or route.valid(self))
                    and (
                        not automatic
                        or self.c.app.remote.settings.trusted(self.c.owner).get(self.spec["project"])
                        == automatic
                    )
                    and (not screen.get("locked") or self.service.lock_lease is self.lease)
                    and self.valid()
                )

        outcome, message = "uncertain", UNCERTAIN
        updated = None
        try:
            if valid() and adapter.perform(before, screen, kind, text, valid):
                if kind in ("accept", "decline"):
                    self.handled = screen["request"]
                updated = self._verify(adapter, kind, text, before, screen, valid, route)
                if updated:
                    outcome = "confirmed"
                    message = VERIFY.get(kind, "已点击所选选项，原审批卡已消失。请核对执行结果。")
            else:
                outcome, message = "failed", "未发送。对话、授权或控件已变化，请核对电脑。"
        except Exception:
            pass  # An interrupted UI call must never be retried automatically.
        with self.c.lock:
            if self.service.session is self:
                if updated and kind == "recover":
                    self.task = updated["task"]
                    self.last_switch = None
                if kind in ("accept", "decline", "recover", "suspend"):
                    self.reset_probe()
                if updated and permission is self.permission and kind in ("recover", "reveal"):
                    with suppress(OSError, ValueError, RuntimeError):
                        self.c.auto.confirmed(self, kind)
                if route and route is self.route:
                    route.phase = "checking" if updated else "manual"
                if self.delivery:
                    self.delivery.settle(outcome, self.task)
                    self.delivery = None
                self.receipt = dict(state=outcome, text=message, created=ms())
                self.action = None
                self.publish("checking", "正在读取桌面最新状态。")
                self.c._log(self.spec["project"], LABEL[kind] + " · " + message)

    def run(self):
        # A prepared worker may be discarded if committing trust failed. Don't
        # leave it waiting behind the still-active desktop reader in that case.
        with self.c.lock:
            if self.service.session is not self:
                return
        adapter = None
        # Rebinding must not overlap a previous window operation still winding down.
        with self.service.mutex:
            try:
                while self.valid():
                    with self.c.lock:
                        self.wake.clear()
                        todo = self.action
                        joining = self.joining
                        permission = self.permission
                        allow_locked = self.service.lock_lease is self.lease
                    if joining:
                        self.wake.wait(2)
                        continue
                    if todo:
                        self._send(adapter, todo)
                        continue
                    try:
                        if adapter is None:
                            adapter = Adapter(self.spec)
                        head = adapter.read()
                        if (
                            head["task"] == self.task
                            and head["state"] == "inProgress"
                            and not self.lease.trust
                            and "execute" in self.lease.rights
                            and (
                                self.probed != self.task
                                or self.background == "checking"
                                or time.monotonic() >= self.probe_at
                            )
                        ):
                            with self.c.lock:
                                if not self.probing and not self.joining and not self.action:
                                    probe = threading.Thread(
                                        target=self.check_host,
                                        args=(self.task, self.probe_epoch),
                                        name="orbit-probe",
                                        daemon=True,
                                    )
                                    probe.start()
                                    self.probing = probe
                                else:
                                    probe = None
                            if probe:
                                probe.join(timeout=0.3)
                            if not self.valid():
                                break
                        try:
                            adapter.allow_locked = allow_locked
                            screen = adapter.scan(head) if head["task"] == self.task else None
                        except Exception:
                            # A window outage cannot invalidate a separately verified daemon.
                            screen = {"code": "unavailable"}
                        if not self.valid():
                            break
                        with self.c.lock:
                            if not self.action and not self.joining and permission is self.permission:
                                self.update(head, screen)
                                if self.picking():
                                    self.route.advance(self)
                                elif (
                                    self.route
                                    and self.route.phase == "ready"
                                    and self.data["state"] not in ("ready", "paused")
                                ):
                                    self.route = None
                                if self.data["state"] == "ended":
                                    break
                    except Exception:
                        with self.c.lock:
                            if not self.action and not self.joining and permission is self.permission:
                                if self.route:
                                    self.route.phase = "manual"
                                self.publish("blocked", NOTES["unavailable"])
                    self.wake.wait(2)
            finally:
                if adapter:
                    with suppress(Exception):
                        adapter.close()
                with self.c.lock:
                    if self.service.session is self and self.data["state"] != "ended":
                        self.service.disconnect()
