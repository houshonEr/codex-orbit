"""Locked desktop grants and confirmations using only a synthetic window and phone."""

import json
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

from tests import test_desktop_http as desktop

WINDOW_ACTIONS = {"steer", "suspend", "recover", "approve", "locate", "restore", "reveal"}


class LockedWindow(desktop.Window):
    """A successful reveal leaves the workstation locked and the current conversation unchanged."""

    def perform(self, head, screen, action, text, valid):
        if action != "reveal":
            return super().perform(head, screen, action, text, valid)
        self.invoked.set()
        if not self.release.wait(5) or not valid() or head != self.head or screen != self.screen:
            return False
        self.actions.append((action, text))
        self.screen = getattr(self, "after_reveal", self.selected).copy()
        return True


class LockedHTTPTests(unittest.TestCase):
    request = desktop.DesktopHTTPTests.request
    ok = desktop.DesktopHTTPTests.ok
    login_phone = desktop.DesktopHTTPTests.login_phone
    approve = desktop.DesktopHTTPTests.approve
    call = desktop.DesktopHTTPTests.call
    enable = desktop.DesktopHTTPTests.enable
    poll = desktop.DesktopHTTPTests.poll
    denied = desktop.DesktopHTTPTests.denied
    binding = desktop.DesktopHTTPTests.binding
    selection = desktop.DesktopHTTPTests.selection
    action = desktop.DesktopHTTPTests.action
    wait = desktop.DesktopHTTPTests.wait
    receipt = desktop.DesktopHTTPTests.receipt

    def setUp(self):
        with patch.object(desktop, "Window", LockedWindow):
            desktop.DesktopHTTPTests.setUp(self)
        self.window.selected.update(locked=True, anchor="101:202:303:document")
        self.window.screen = self.window.selected.copy()
        self.window.allow_locked = False

    def access(self, allowed=True):
        return self.call("desktop/locked", **(self.selection() | dict(allowed=allowed)))["desktop"]

    def bind(self, mobile=False):
        self.enable()
        self.access()
        fields = self.binding()
        if mobile:
            self.call("desktop/allow", **self.selection())
            fields["device"] = ""
        self.call("desktop/connect", mobile=mobile, **fields)
        return self.wait(lambda d: d["state"] in ("ready", "blocked") and d["background"] != "checking")

    def change(self, **screen):
        with self.app.control.lock:
            self.window.screen = screen
            self.app.control.desktop.session.wake.set()

    def assert_inactive(self, row):
        self.assertFalse(row["lockReady"])
        self.assertFalse(WINDOW_ACTIONS.intersection(row["capabilities"]))
        self.assertFalse(row.get("approval"))

    def test_only_pc_can_grant_lock_access_to_exact_project_device_and_expiry(self):
        self.denied("desktop/locked", mobile=False, **self.selection())
        self.enable()
        self.assertFalse(self.call()["desktop"]["lockAccess"])
        fields = self.selection()
        self.denied("desktop/locked", **fields)
        other = next(p["id"] for p in self.view.manifest["projects"] if p["id"] != self.project)
        for bad in (
            dict(device=""),
            dict(device="other"),
            dict(project=other),
            dict(until=fields["until"] + 1),
            dict(until=True),
            dict(allowed=1),
            dict(confirm=False),
            dict(handle="untrusted"),
        ):
            with self.subTest(bad=bad):
                self.denied("desktop/locked", mobile=False, **(fields | bad))
        self.assertFalse(self.call(mobile=True)["desktop"]["lockAccess"])
        permission = fields | dict(nonce=uuid4().hex)
        self.call("desktop/locked", **permission)
        mobile = self.call(mobile=True)["desktop"]
        self.assertTrue(mobile["lockAccess"])
        self.assertFalse(mobile["selectable"])
        self.assert_inactive(mobile)
        self.denied("desktop/connect", **(self.binding() | dict(device="")))
        self.denied("desktop/locked", **(fields | dict(allowed=False)))
        self.access(False)
        # A delayed HTTP retry of the original request must not re-enable access.
        self.call("desktop/locked", **permission)
        self.assertFalse(self.call(mobile=True)["desktop"]["lockAccess"])
        self.adapter.assert_not_called()

    def test_selection_alone_cannot_authorize_locked_window_or_reveal_approval(self):
        self.enable()
        self.call("desktop/allow", **self.selection())
        # Even an unexpected positive scan must not override missing local consent.
        self.window.screen.update(approval="需要核对的示例请求", request="internal-request", steer=False)
        self.call("desktop/connect", mobile=True, **(self.binding() | dict(device="")))
        row = self.wait(lambda d: d["state"] in ("blocked", "ready"))
        self.assertFalse(self.window.allow_locked)
        self.assertFalse(row["lockAccess"])
        self.assertTrue(row["selectable"])
        self.assert_inactive(row)
        self.assertNotIn("需要核对的示例请求", json.dumps(row, ensure_ascii=False))
        self.denied("desktop/decide", **self.action(row, request=row["token"], decision="accept"))
        self.denied("desktop/steer", **self.action(row, text="未授权"))
        self.assertEqual(self.window.actions, [])

    def test_already_locked_phone_selection_steers_original_turn_once_then_suspends_and_recovers(self):
        row = self.bind(mobile=True)
        self.assertTrue(row["lockAccess"] and row["lockReady"] and row["mobile"])
        self.assertTrue(self.window.allow_locked)
        self.assertEqual((row["state"], row["condition"], row["task"]), ("ready", "locked", self.task))
        self.assertEqual(WINDOW_ACTIONS.intersection(row["capabilities"]), {"steer", "suspend"})
        self.assertNotIn(self.window.screen["anchor"], json.dumps(row))
        text = "保持现有对话，核对手机布局"
        fields = self.action(row, text=text, nonce=uuid4().hex)
        for invalid in (dict(confirm=False), dict(locked=True), dict(task="other"), dict(token="other")):
            self.denied("desktop/steer", **(fields | invalid))
        for _ in range(2):
            self.call("desktop/steer", mobile=True, **fields)
        self.receipt("confirmed")
        self.denied("desktop/steer", **(fields | dict(text="更换文字")))
        fresh = self.wait(lambda d: d["state"] == "ready" and d["token"] != row["token"])
        self.assertEqual(self.window.head["task"], self.task)
        self.assertEqual(self.window.head["messages"], ("原始任务", text))
        self.denied("desktop/suspend", **self.action(row))
        self.denied("desktop/recover", **self.action(fresh, text="过早恢复"))
        self.call("desktop/suspend", mobile=True, **self.action(fresh))
        paused = self.wait(lambda d: d["state"] == "paused")
        self.assertTrue(paused["lockReady"])
        self.assertEqual(paused["condition"], "locked")
        self.assertEqual(WINDOW_ACTIONS.intersection(paused["capabilities"]), {"recover"})
        self.assertEqual(self.window.head["state"], "interrupted")
        resume = self.action(paused, text="继续核对", nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/recover", mobile=True, **resume)
        after = self.wait(lambda d: d["task"] == "new-turn" and d["state"] == "ready")
        self.assertTrue(after["lockReady"])
        self.assertEqual(self.window.head["previous"], self.task)
        self.assertEqual(self.window.actions, [("steer", text), ("suspend", ""), ("recover", "继续核对")])
        status = self.call(mobile=True)
        self.assertFalse(status["jobs"])
        self.assertFalse(status["live"]["messages"])

    def test_approval_replacement_invalidates_old_card_and_confirms_only_once(self):
        self.window.screen.update(approval="生成示例预览", request="internal-first", steer=False)
        first = self.bind()
        self.assertTrue(first["lockReady"])
        self.assertEqual(WINDOW_ACTIONS.intersection(first["capabilities"]), {"approve"})
        self.assertNotIn("internal-first", json.dumps(first))
        old = self.action(first, request=first["approval"]["id"], decision="accept")
        self.change(**(self.window.screen | dict(approval="更新示例预览", request="internal-second")))
        row = self.wait(lambda d: d["token"] != first["token"] and d.get("approval"))
        self.assertEqual(row["approval"]["detail"], "更新示例预览")
        self.denied("desktop/decide", **old)
        self.denied("desktop/decide", **(old | dict(token=row["token"])))
        fields = self.action(row, request=row["approval"]["id"], decision="decline", nonce=uuid4().hex)
        self.denied("desktop/decide", **(fields | dict(decision="always")))
        for _ in range(2):
            self.call("desktop/decide", mobile=True, **fields)
        self.receipt("confirmed")
        self.assertEqual(self.window.actions, [("decline", "")])

    def test_execute_right_does_not_include_interrupt_or_approval_when_locked(self):
        self.grant["rights"] = ["execute"]
        row = self.bind()
        self.assertEqual(WINDOW_ACTIONS.intersection(row["capabilities"]), {"steer"})
        self.denied("desktop/suspend", **self.action(row))
        self.change(**(self.window.screen | dict(approval="审批正文", request="internal", steer=False)))
        pending = self.wait(lambda d: d["token"] != row["token"] and d["state"] != "checking")
        self.assertFalse(pending.get("approval"))
        self.assertNotIn("审批正文", json.dumps(pending, ensure_ascii=False))
        self.denied("desktop/decide", **self.action(pending, request=pending["token"], decision="accept"))
        self.assertEqual(self.window.actions, [])

    def test_approval_only_lease_can_answer_one_request_on_pc_selected_conversation(self):
        self.grant["rights"] = ["approve"]
        self.window.screen.update(approval="更新演示稿中的插图", request="internal-request", steer=False)
        row = self.bind()
        self.assertTrue(row["lockReady"])
        self.assertFalse(row["selectable"])
        self.assertEqual(row["capabilities"], ["approve"])
        self.denied("desktop/allow", mobile=False, **self.selection())
        self.denied("desktop/steer", **self.action(row, text="未经执行授权"))
        self.denied("desktop/suspend", **self.action(row))
        fields = self.action(row, request=row["approval"]["id"], decision="accept")
        self.call("desktop/decide", mobile=True, **fields)
        self.receipt("confirmed")
        self.denied("desktop/decide", **fields)
        self.assertEqual(self.window.actions, [("accept", "")])

    def test_lock_transition_cannot_reuse_confirmation_even_in_same_window(self):
        locked = self.bind()
        self.change(**(self.window.screen | dict(locked=False)))
        unlocked = self.wait(lambda d: d["condition"] != "locked" and d["state"] == "ready")
        self.assertTrue(unlocked["lockAccess"])
        self.assertFalse(unlocked["lockReady"])
        self.assertNotEqual(locked["token"], unlocked["token"])
        self.denied("desktop/steer", **self.action(locked, text="失效"))
        self.change(**self.window.selected)
        relocked = self.wait(lambda d: d["condition"] == "locked" and d["state"] == "ready")
        self.assertTrue(relocked["lockReady"])
        self.assertNotIn(relocked["token"], (unlocked["token"], locked["token"]))
        self.denied("desktop/suspend", **self.action(unlocked))
        self.denied("desktop/suspend", **self.action(locked))
        self.assertEqual(self.window.actions, [])

    def test_reveal_is_a_separate_locked_window_confirmation_before_location(self):
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        self.window.after_reveal = dict(code="target", locked=True, anchor="101:202:303:")
        minimized = self.bind(mobile=True)
        self.assertEqual(minimized["condition"], "locked")
        self.assertFalse(minimized["lockReady"])
        self.assertEqual(WINDOW_ACTIONS.intersection(minimized["capabilities"]), {"reveal"})
        self.assertNotIn(self.window.screen["anchor"], json.dumps(minimized))
        self.denied("desktop/locate", **self.action(minimized))
        self.denied("desktop/restore", **self.action(minimized))
        self.denied("desktop/steer", **self.action(minimized, text="尚未确认对话"))
        fields = self.action(minimized, nonce=uuid4().hex)
        for invalid in (
            dict(token="expired"),
            dict(confirm=False),
            dict(task="other"),
            dict(text="禁止附加"),
        ):
            self.denied("desktop/reveal", **(fields | invalid))
        for _ in range(2):
            self.call("desktop/reveal", mobile=True, **fields)
        self.receipt("confirmed")
        target = self.wait(lambda d: "locate" in d["capabilities"])
        self.assertEqual(target["condition"], "locked")
        self.assertEqual(WINDOW_ACTIONS.intersection(target["capabilities"]), {"locate"})
        self.assertEqual(self.window.actions, [("reveal", "")])
        self.assertEqual(self.window.head["task"], self.task)
        self.assertEqual(self.window.head["messages"], ("原始任务",))
        self.assertFalse(self.call()["jobs"])
        self.denied("desktop/locate", **self.action(minimized))
        self.denied("desktop/reveal", **self.action(target))
        self.call("desktop/locate", mobile=True, **self.action(target))
        self.wait(lambda d: d["lockReady"] and "steer" in d["capabilities"])
        self.assertEqual(self.window.actions, [("reveal", ""), ("locate", "")])

    def test_reveal_cannot_inherit_unlocked_restore_or_missing_consent(self):
        self.window.screen = dict(code="minimized", locked=False, anchor="101:202:303:")
        unlocked = self.bind()
        self.assertEqual(WINDOW_ACTIONS.intersection(unlocked["capabilities"]), {"restore"})
        self.denied("desktop/reveal", **self.action(unlocked))
        self.change(**(self.window.screen | dict(locked=True)))
        locked = self.wait(lambda d: "reveal" in d["capabilities"])
        self.denied("desktop/reveal", **self.action(unlocked))
        self.denied("desktop/restore", **self.action(locked))
        self.access(False)
        blocked = self.wait(lambda d: d["state"] == "blocked" and not d["lockAccess"])
        self.assert_inactive(blocked)
        self.denied("desktop/reveal", **self.action(locked))
        self.denied("desktop/reveal", **self.action(blocked))
        self.assertFalse(self.window.actions)

    def test_reveal_never_accepts_pending_approval(self):
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        self.window.after_reveal = dict(self.window.selected, approval="更新演示海报", request="card")
        minimized = self.bind()
        self.call("desktop/reveal", mobile=True, **self.action(minimized))
        card = self.wait(lambda d: d["lockReady"] and d.get("approval"))
        self.assertEqual(card["approval"]["detail"], "更新演示海报")
        self.denied(
            "desktop/decide", **self.action(minimized, decision="accept", request=card["approval"]["id"])
        )
        self.assertEqual(self.window.actions, [("reveal", "")])

    def test_approval_permission_alone_never_reveals_a_window(self):
        self.grant["rights"] = ["approve"]
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        blocked = self.bind()
        self.assert_inactive(blocked)
        self.denied("desktop/reveal", **self.action(blocked))
        self.assertFalse(self.window.actions)

    def test_unlock_during_reveal_fails_without_window_action(self):
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        minimized = self.bind()
        self.window.release.clear()
        self.call("desktop/reveal", mobile=True, **self.action(minimized))
        self.assertTrue(self.window.invoked.wait(3))
        self.change(**(self.window.screen | dict(locked=False)))
        self.window.release.set()
        self.receipt("failed")
        self.wait(lambda d: "restore" in d["capabilities"])
        self.assertFalse(self.window.actions)

    def test_locked_target_needs_separate_location_and_minimized_window_cannot_restore(self):
        self.window.screen = dict(code="target", locked=True, anchor="101:202:303:")
        target = self.bind()
        self.assertEqual(target["condition"], "locked")
        self.assertEqual(WINDOW_ACTIONS.intersection(target["capabilities"]), {"locate"})
        self.denied("desktop/steer", **self.action(target, text="禁止投向错误对话"))
        self.call("desktop/locate", mobile=True, **self.action(target))
        self.receipt("confirmed")
        ready = self.wait(lambda d: d["state"] == "ready")
        self.assertTrue(ready["lockReady"])
        self.change(code="minimized", locked=True, anchor="101:202:303:")
        blocked = self.wait(lambda d: d["state"] == "blocked")
        self.assertFalse(blocked["lockReady"])
        self.assertEqual(WINDOW_ACTIONS.intersection(blocked["capabilities"]), {"reveal"})
        self.denied("desktop/restore", **self.action(blocked))
        self.denied("desktop/suspend", **self.action(ready))
        self.assertEqual(self.window.actions, [("locate", "")])

    def test_inaccessible_locked_window_has_no_direct_actions(self):
        self.window.screen = dict(code="locked")
        blocked = self.bind()
        self.assertTrue(blocked["lockAccess"])
        self.assert_inactive(blocked)
        self.denied("desktop/restore", **self.action(blocked))
        self.denied("desktop/locate", **self.action(blocked))
        self.assertEqual(self.window.actions, [])

    def test_control_expiry_does_not_carry_lock_access_to_next_lease(self):
        first = self.bind(mobile=True)
        with self.app.control.lock:
            self.app.control.lease.deadline = 0
        self.denied("desktop/suspend", **self.action(first))
        self.assertTrue(self.window.closed.wait(3))
        self.enable()
        current = self.call(mobile=True)["desktop"]
        self.assertFalse(current["lockAccess"] or current["selectable"])
        self.assert_inactive(current)
        self.denied("desktop/steer", **self.action(first, text="旧授权"))
        self.assertEqual(self.window.actions, [])

    def test_revocation_discards_in_flight_decision_even_if_reenabled(self):
        self.window.screen.update(approval="核对示例稿", request="internal-id", steer=False)
        row = self.bind()
        finished = threading.Event()
        perform = self.window.perform

        def record(*args):
            try:
                return perform(*args)
            finally:
                finished.set()

        self.window.perform = record
        self.window.release.clear()
        old = self.action(row, request=row["approval"]["id"], decision="accept")
        self.call("desktop/decide", mobile=True, **old)
        self.assertTrue(self.window.invoked.wait(3))
        revoked = self.access(False)
        self.assertFalse(revoked["lockAccess"])
        self.assert_inactive(revoked)
        self.denied("desktop/decide", **old)
        self.access()
        self.window.release.set()
        self.assertTrue(finished.wait(3))
        self.denied("desktop/decide", **old)
        self.assertEqual(self.window.actions, [])

    def test_unlock_after_confirm_before_invocation_does_not_send(self):
        current = self.bind()
        self.window.release.clear()
        self.call("desktop/steer", mobile=True, **self.action(current, text="只用于该确认"))
        self.assertTrue(self.window.invoked.wait(3))
        self.change(**(self.window.screen | dict(locked=False)))
        self.window.release.set()
        self.receipt("failed")
        self.wait(lambda d: d["state"] == "ready" and d["condition"] != "locked")
        self.assertEqual(self.window.actions, [])
