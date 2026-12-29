"""Desktop-control HTTP tests. The window, history and phone are all synthetic."""

import json
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

from server.codex import CodexError
from tests import test_live_http as live


class Window:
    """Record only actions reaching the adapter, separately from durable acknowledgements."""

    def __init__(self, task):
        self.head = dict(task=task, state="inProgress", messages=("原始任务",))
        self.selected = dict(
            code="ok",
            anchor="private-window-handle",
            steer=True,
            suspend=True,
            recover=False,
            approval="",
            request="",
        )
        self.screen = self.selected.copy()
        self.actions = []
        self.invoked = threading.Event()
        self.closed = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.lost_reply = False

    def read(self):
        return self.head.copy()

    def scan(self, head):
        return self.screen.copy()

    def perform(self, head, screen, action, text, valid):
        self.invoked.set()
        if not self.release.wait(5) or not valid():
            return False
        if head != self.head or screen != self.screen:
            return False
        self.actions.append((action, text))
        if self.lost_reply:
            raise CodexError("detached")
        if action == "restore":
            self.screen = getattr(self, "after_restore", self.selected).copy()
        elif action == "locate":
            self.screen = self.selected.copy()
        elif action == "steer":
            self.head = dict(head, messages=(*head["messages"], text))
        elif action == "suspend":
            self.screen = dict(screen, steer=False, suspend=False, recover=True)
            self.head = dict(head, state="interrupted")
        elif action == "recover":
            self.head = dict(task="new-turn", previous=head["task"], state="inProgress", messages=(text,))
            self.screen = dict(screen, steer=True, suspend=True, recover=False)
        elif action in ("accept", "decline"):
            self.screen = dict(screen, approval="", request="", steer=True)
        return True

    def close(self):
        self.closed.set()


class DesktopHTTPTests(unittest.TestCase):
    request = live.LiveTests.request
    ok = live.LiveTests.ok
    login_phone = live.LiveTests.login_phone
    approve = live.LiveTests.approve
    call = live.LiveTests.call
    enable = live.LiveTests.enable
    poll = live.LiveTests.poll
    denied = live.LiveTests.denied

    def setUp(self):
        self.enterContext(patch("server.desktop.probe_background", return_value="offline"))
        self.adapter = self.enterContext(patch("server.desktop.Adapter"))
        live.LiveTests.setUp(self)
        self.app.control.desktop.supported = True
        self.task = self.running["id"]
        self.window = Window(self.task)
        self.addCleanup(self.window.release.set)
        self.adapter.return_value = self.window

    def binding(self):
        return dict(task=self.task, device=self.peer.id, until=self.call()["until"], confirm=True)

    def selection(self):
        fields = self.binding()
        return dict(allowed=True, device=fields["device"], until=fields["until"], confirm=True)

    def wait(self, predicate):
        return self.poll(lambda d: predicate(d["desktop"]), mobile=True)["desktop"]

    def connect(self):
        self.enable()
        self.call("desktop/connect", **self.binding())
        row = self.wait(lambda d: d["state"] == "ready")
        self.assertEqual(row["task"], self.task)
        self.assertTrue(row["token"])
        self.assertEqual(self.adapter.call_args.args[0]["task"], self.task)
        self.assertNotIn(self.window.screen["anchor"], json.dumps(row))
        return row

    def action(self, row, **fields):
        return dict(task=row["task"], token=row["token"], confirm=True) | fields

    def receipt(self, state):
        return self.wait(lambda d: (d.get("receipt") or {}).get("state") == state)

    def test_computer_must_bind_current_device_and_running_turn(self):
        self.denied("desktop/connect", mobile=False, **self.binding())
        self.enable()
        fields = self.binding()
        self.denied("desktop/connect", **fields)
        for invalid in (
            dict(task=self.image["task"]),
            dict(device="wrong-device"),
            dict(confirm=False),
            dict(until=fields["until"] + 1),
            dict(until=True),
            dict(handle="untrusted"),
        ):
            with self.subTest(invalid=invalid):
                self.denied("desktop/connect", mobile=False, **(fields | invalid))
        self.adapter.assert_not_called()
        self.assertEqual(self.call(mobile=True)["desktop"]["state"], "off")
        self.call("desktop/connect", **fields)
        row = self.wait(lambda d: d["state"] == "ready")
        self.denied("desktop/disconnect", task=self.task, confirm=True)
        self.call("desktop/disconnect", task=self.task, confirm=True)
        self.wait(lambda d: d["state"] == "off")
        self.denied("desktop/suspend", **self.action(row))
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.actions, [])

    def test_phone_can_choose_and_release_only_with_separate_project_permission(self):
        self.enable()
        fields = self.binding() | dict(device="")
        permission = self.selection()
        self.assertFalse(self.call(mobile=True)["desktop"]["selectable"])
        self.denied("desktop/connect", **fields)
        self.denied("desktop/allow", **permission)
        for change in (dict(device="other"), dict(until=1), dict(confirm=False), dict(allowed=1)):
            self.denied("desktop/allow", mobile=False, **(permission | change))
        self.call("desktop/allow", **permission)
        self.assertTrue(self.call(mobile=True)["desktop"]["selectable"])
        other = max(
            (t for t in self.view.manifest["tasks"] if t["project"] != self.project),
            key=lambda t: t["state"] == "running",
        )
        for change in (
            dict(project=other["project"], task=other["id"]),
            dict(task=other["id"]),
            dict(task=self.image["task"]),
            dict(device=self.peer.id),
            dict(until=fields["until"] - 1),
            dict(confirm=False),
        ):
            with self.subTest(change=change):
                self.denied("desktop/connect", **(fields | change))
        self.adapter.assert_not_called()
        self.call("desktop/connect", mobile=True, **fields)
        ready = self.wait(lambda d: d["state"] == "ready")
        self.assertTrue(ready["mobile"])
        self.assertTrue(self.call()["desktop"]["mobile"])
        self.assertEqual(ready["task"], self.task)
        self.denied("desktop/connect", **fields)
        self.denied("desktop/disconnect", task=other["id"], confirm=True)
        self.call("desktop/disconnect", mobile=True, task=self.task, confirm=True)
        self.assertTrue(self.wait(lambda d: d["state"] == "off")["selectable"])
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.actions, [])

    def test_mobile_selection_requires_execute_and_does_not_override_pc_binding(self):
        self.grant["rights"] = ["approve", "interrupt"]
        self.enable()
        self.denied("desktop/allow", mobile=False, **self.selection())
        self.denied("desktop/connect", **(self.binding() | dict(device="")))
        self.call("disable")
        self.grant["rights"] = ["execute"]
        self.enable()
        permission = self.selection()
        self.call("desktop/allow", **permission)
        self.call("desktop/connect", **self.binding())
        ready = self.wait(lambda d: d["state"] == "ready")
        self.assertFalse(ready["mobile"])
        self.denied("desktop/disconnect", task=self.task, confirm=True)
        self.denied("desktop/connect", **(self.binding() | dict(device="")))
        self.call("desktop/allow", **(permission | dict(allowed=False)))
        self.assertEqual(self.call(mobile=True)["desktop"]["state"], "ready")

    def test_revoking_mobile_selection_disconnects_without_stopping_desktop(self):
        self.enable()
        permission = self.selection()
        fields = self.binding() | dict(device="")
        self.call("desktop/allow", **permission)
        self.call("desktop/connect", mobile=True, **fields)
        ready = self.wait(lambda d: d["state"] == "ready")
        self.call("desktop/allow", **(permission | dict(allowed=False)))
        off = self.call(mobile=True)
        self.assertTrue(off["enabled"])
        self.assertEqual(off["desktop"]["state"], "off")
        self.assertFalse(off["desktop"]["selectable"])
        self.denied("desktop/steer", **self.action(ready, text="已断开的窗口"))
        self.denied("desktop/connect", **fields)
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.actions, [])

    def test_selection_expires_with_device_lease_and_never_auto_renews(self):
        self.enable()
        self.call("desktop/allow", **self.selection())
        self.call("desktop/connect", mobile=True, **(self.binding() | dict(device="")))
        row = self.wait(lambda d: d["state"] == "ready")
        with self.app.control.lock:
            self.app.control.lease.deadline = 0
        self.denied("desktop/suspend", **self.action(row))
        self.assertTrue(self.window.closed.wait(3))
        self.enable()
        fresh = self.call(mobile=True)["desktop"]
        self.assertFalse(fresh["selectable"])
        self.assertEqual(fresh["state"], "off")
        self.denied("desktop/connect", **(self.binding() | dict(device="")))

    def test_steer_validates_text_and_replays_receipt_only(self):
        row = self.connect()
        self.assertIn("steer", row["capabilities"])
        fields = self.action(row, text="只调整标题的位置", nonce=uuid4().hex)
        for invalid in (
            dict(task=self.image["task"]),
            dict(token="expired"),
            dict(confirm=False),
            dict(text="  "),
            dict(text="a\nb"),
            dict(text="a\rb"),
            dict(text="a\u202eb"),
            dict(text="/help"),
            dict(text="a" * 501),
            dict(text=["a"]),
        ):
            with self.subTest(invalid=invalid):
                self.denied("desktop/steer", **(fields | invalid))
        self.assertEqual(self.window.actions, [])
        for _ in range(2):
            self.call("desktop/steer", mobile=True, **fields)
        self.denied("desktop/steer", **(fields | dict(text="另一条指令")))
        self.receipt("confirmed")
        self.assertEqual(self.window.actions, [("steer", fields["text"])])
        self.assertFalse(self.call()["jobs"])

    def test_suspend_then_recover_only_after_interruption(self):
        row = self.connect()
        self.assertIn("suspend", row["capabilities"])
        self.denied("desktop/recover", **self.action(row, text="不应开始新轮次"))
        self.call("desktop/suspend", mobile=True, **self.action(row))
        paused = self.wait(lambda d: d["state"] == "paused" and "recover" in d["capabilities"])
        self.assertEqual(self.window.head["state"], "interrupted")
        self.denied("desktop/steer", **self.action(paused, text="不应投递"))
        fields = self.action(paused, text="继续上轮的核对")
        self.call("desktop/recover", mobile=True, **fields)
        self.receipt("confirmed")
        self.assertEqual(self.window.head["task"], "new-turn")
        self.wait(lambda d: d["task"] == "new-turn" and d["state"] == "ready")
        self.denied("desktop/recover", **fields)
        self.assertEqual([a for a, _ in self.window.actions], ["suspend", "recover"])

    def test_execute_does_not_grant_interrupt_or_approval(self):
        self.grant["rights"] = ["execute"]
        self.window.screen.update(approval="准备写入示例文件", request="internal-id", steer=False)
        row = self.connect()
        self.assertNotIn("approve", row["capabilities"])
        self.assertNotIn("suspend", row["capabilities"])
        self.denied("desktop/suspend", **self.action(row))
        self.denied("desktop/decide", **self.action(row, request="internal-id", decision="accept"))
        self.assertEqual(self.window.actions, [])

    def test_approval_is_bound_to_request_and_not_repeated(self):
        self.grant["rights"] = ["approve"]
        self.window.screen.update(approval="准备写入示例文件", request="internal-id", steer=False)
        row = self.connect()
        self.assertIn("approve", row["capabilities"])
        self.assertNotIn("steer", row["capabilities"])
        self.denied("desktop/steer", **self.action(row, text="改动"))
        self.denied("desktop/suspend", **self.action(row))
        self.assertEqual(row["approval"]["detail"], self.window.screen["approval"])
        self.assertNotIn("internal-id", json.dumps(row))
        fields = self.action(row, request=row["approval"]["id"], decision="decline")
        self.denied("desktop/decide", **(fields | dict(request="expired")))
        self.denied("desktop/decide", **(fields | dict(decision="always")))
        self.call("desktop/decide", mobile=True, **fields)
        self.receipt("confirmed")
        self.denied("desktop/decide", **fields)
        self.assertEqual([a for a, _ in self.window.actions], ["decline"])

    def test_previous_probe_cannot_restore_a_join_hint_after_a_decision(self):
        # The daemon may be slower than both the window scan and the user.
        pending, release = threading.Event(), threading.Event()

        def delayed(spec):
            pending.set()
            release.wait(8)
            return "approval"

        self.window.screen.update(approval="是否写入演示文件", request="demo-card", steer=False)
        with patch("server.desktop.probe_background", side_effect=delayed):
            self.addCleanup(release.set)
            row = self.connect()
            self.assertTrue(pending.wait(2))
            binding = self.app.control.desktop.session
            probe = binding.probing
            self.assertIsNotNone(probe)
            fields = self.action(row, request=row["approval"]["id"], decision="decline")
            self.call("desktop/decide", mobile=True, **fields)
            self.receipt("confirmed")
        release.set()
        probe.join(2)
        self.assertFalse(probe.is_alive())
        self.assertFalse(binding.pending)
        self.assertEqual(self.call(mobile=True)["inbox"], [])
        self.assertEqual(self.window.actions, [("decline", "")])

    def test_revocation_while_checking_does_not_send_or_auto_rebind(self):
        row = self.connect()
        self.window.release.clear()
        fields = self.action(row, text="撤权后不能发出")
        self.call("desktop/steer", mobile=True, **fields)
        self.assertTrue(self.window.invoked.wait(3))
        self.denied("desktop/suspend", **self.action(row))
        self.call("disable")
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.actions, [])
        self.enable()
        fresh = self.call(mobile=True)["desktop"]
        self.assertEqual(fresh["state"], "off")
        self.assertFalse(fresh.get("receipt"))
        self.assertFalse(fresh["token"])
        self.denied("desktop/steer", **fields)

    def test_locate_only_on_target_mismatch_and_never_after_expiry(self):
        row = self.connect()
        self.denied("desktop/locate", **self.action(row))
        self.window.screen = {"code": "target"}
        blocked = self.wait(lambda d: d["state"] == "blocked")
        self.assertCountEqual(blocked["capabilities"], ["locate", "probe"])
        self.denied("desktop/steer", **self.action(row, text="不能投递到另一窗口"))
        self.denied("desktop/suspend", **self.action(blocked))
        self.call("desktop/locate", mobile=True, **self.action(blocked))
        self.receipt("confirmed")
        restored = self.wait(lambda d: d["state"] == "ready")
        self.assertNotIn("locate", restored["capabilities"])
        self.assertNotEqual(row["token"], restored["token"])
        self.window.screen = {"code": "target"}
        blocked = self.wait(lambda d: "locate" in d["capabilities"])
        with self.app.control.lock:
            self.app.control.lease.deadline = 0
        self.denied("desktop/locate", **self.action(blocked))
        self.assertEqual(self.call(mobile=True)["desktop"]["state"], "off")
        self.assertEqual(self.window.actions, [("locate", "")])

    def test_wrong_window_during_confirmation_does_not_receive_instruction(self):
        row = self.connect()
        self.window.release.clear()
        self.call("desktop/steer", mobile=True, **self.action(row, text="仅限原对话"))
        self.assertTrue(self.window.invoked.wait(3))
        self.window.screen = dict(self.window.screen, anchor="other-window")
        self.window.release.set()
        self.receipt("failed")
        blocked = self.wait(lambda d: d["state"] == "blocked")
        self.assertEqual(blocked["capabilities"], [])
        self.denied("desktop/locate", **self.action(blocked))
        self.assertEqual(self.window.actions, [])

    def test_unrelated_new_turn_cannot_inherit_binding(self):
        row = self.connect()
        self.window.head = dict(task="next", state="inProgress", messages=("另外一轮",), previous=self.task)
        ended = self.wait(lambda d: d["state"] == "ended")
        self.assertEqual(ended["task"], self.task)
        self.assertFalse(ended["capabilities"])
        self.assertTrue(self.window.closed.wait(3))
        self.denied("desktop/suspend", **self.action(row))
        self.denied("desktop/suspend", **self.action(ended, task="next"))
        self.assertEqual(self.window.actions, [])

    def test_lost_reply_is_uncertain_and_never_retried(self):
        row = self.connect()
        self.window.lost_reply = True
        fields = self.action(row, text="请勿重复执行", nonce=uuid4().hex)
        self.call("desktop/steer", mobile=True, **fields)
        self.receipt("uncertain")
        self.call("desktop/steer", mobile=True, **fields)
        self.denied("desktop/steer", **(fields | dict(nonce=uuid4().hex)))
        self.assertEqual(self.window.actions, [("steer", fields["text"])])

    def test_replaced_approval_is_never_accepted_by_stale_confirmation(self):
        self.window.screen.update(approval="本次创建预览图", request="first", steer=False)
        first = self.connect()
        old = self.action(first, request=first["approval"]["id"], decision="accept")
        self.window.screen = dict(self.window.screen, approval="本次修改示例文件", request="second")
        next_row = self.wait(lambda d: d["token"] != first["token"] and d.get("approval"))
        self.denied("desktop/decide", **old)
        self.denied("desktop/decide", **(old | dict(token=next_row["token"])))
        fields = self.action(next_row, request=next_row["approval"]["id"], decision="accept")
        self.call("desktop/decide", mobile=True, **fields)
        self.receipt("confirmed")
        self.assertEqual(self.window.actions, [("accept", "")])

    def minimize(self):
        window = "101:202:303:"
        self.window.selected["anchor"] = window + "document"
        self.window.screen = self.window.selected.copy()
        original = self.connect()
        self.denied("desktop/restore", **self.action(original))
        self.window.screen = dict(code="minimized", anchor=window)
        row = self.wait(lambda d: d["token"] != original["token"] and "restore" in d["capabilities"])
        self.assertNotIn(window, json.dumps(row))
        self.assertFalse({"steer", "suspend", "approve", "recover", "locate"} & set(row["capabilities"]))
        return row

    def test_restore_once_does_not_submit_or_open_other_conversations(self):
        row = self.minimize()
        self.denied("desktop/restore", **self.action(row, confirm=False))
        self.denied("desktop/restore", **self.action(row, anchor="other"))
        self.denied("desktop/restore", **self.action(row, task=self.image["task"]))
        self.denied("desktop/locate", **self.action(row))
        self.denied("desktop/steer", **self.action(row, text="不可在最小化时填写"))
        self.denied("desktop/suspend", **self.action(row))
        fields = self.action(row, nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/restore", mobile=True, **fields)
        self.receipt("confirmed")
        ready = self.wait(lambda d: d["state"] == "ready")
        self.assertIn("steer", ready["capabilities"])
        self.assertNotEqual(row["token"], ready["token"])
        self.denied("desktop/restore", **self.action(row))
        self.assertEqual(self.window.actions, [("restore", "")])

    def test_restore_to_different_conversation_requires_separate_locate(self):
        row = self.minimize()
        self.window.after_restore = dict(code="target", anchor=self.window.screen["anchor"])
        self.call("desktop/restore", mobile=True, **self.action(row))
        self.receipt("confirmed")
        target = self.wait(lambda d: "locate" in d["capabilities"])
        self.assertNotIn("steer", target["capabilities"])
        self.assertNotIn("restore", target["capabilities"])
        self.assertEqual(self.window.actions, [("restore", "")])

    def test_restore_denied_without_execute_or_with_lock_screen(self):
        self.grant["rights"] = ["approve", "interrupt"]
        self.window.screen = dict(code="minimized", anchor="101:202:303:")
        self.enable()
        self.call("desktop/connect", **self.binding())
        row = self.wait(lambda d: d["state"] == "blocked")
        self.assertNotIn("restore", row["capabilities"])
        self.denied("desktop/restore", **self.action(row))
        self.call("disable")
        self.assertTrue(self.window.closed.wait(3))
        self.grant["rights"] = ["execute"]
        self.window.screen = {"code": "locked"}
        self.enable()
        self.call("desktop/connect", **self.binding())
        locked = self.wait(lambda d: d["state"] == "blocked")
        self.assertNotIn("restore", locked["capabilities"])
        self.denied("desktop/restore", **self.action(locked))
        self.assertEqual(self.window.actions, [])

    def test_restore_rechecks_window_identity_during_confirmation(self):
        row = self.minimize()
        self.window.release.clear()
        self.call("desktop/restore", mobile=True, **self.action(row))
        self.assertTrue(self.window.invoked.wait(3))
        self.window.screen = dict(code="minimized", anchor="101:202:999:")
        self.window.release.set()
        self.receipt("failed")
        blocked = self.wait(lambda d: d["state"] == "blocked")
        self.assertNotIn("restore", blocked["capabilities"])
        self.denied("desktop/restore", **self.action(row))
        self.denied("desktop/restore", **self.action(blocked))
        self.assertEqual(self.window.actions, [])

    def test_restore_cannot_run_after_revocation(self):
        row = self.minimize()
        self.window.release.clear()
        self.call("desktop/restore", mobile=True, **self.action(row))
        self.assertTrue(self.window.invoked.wait(3))
        self.call("disable")
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        self.denied("desktop/restore", **self.action(row))
        self.assertEqual(self.window.actions, [])
