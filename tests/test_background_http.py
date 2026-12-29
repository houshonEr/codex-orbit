"""Phone-to-background transitions with a synthetic desktop, daemon and private queue."""

import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

from server.codex import CodexError
from server.media import key
from tests import test_desktop_http as desktop
from tests.control_fixture import DemoEngine, DemoLive


class BackgroundHTTPTests(unittest.TestCase):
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
    wait_for = desktop.live.LiveTests.wait_for

    def setUp(self):
        desktop.DesktopHTTPTests.setUp(self)
        self.probe = self.enterContext(patch("server.desktop.probe_background", return_value="available"))
        self.host_factory = self.enterContext(patch("server.control.BackgroundHost"))
        self.host_factory.return_value.engine.side_effect = lambda: DemoLive(self.host)
        self.window.screen = {"code": "locked"}

    def bind(self, mobile=False):
        self.enable()
        fields = self.binding()
        if mobile:
            self.call("desktop/allow", **self.selection())
            fields["device"] = ""
        self.call("desktop/connect", mobile=mobile, **fields)
        return self.wait(lambda row: row["state"] == "blocked" and row["background"] != "checking")

    def test_locked_join_steer_suspend_recover_and_decide(self):
        row = self.bind()
        self.assertIn("join", row["capabilities"])
        for action in ("suspend", "restore", "locate"):
            self.denied("desktop/" + action, **self.action(row))
        self.denied("desktop/handoff", **self.action(row, text="错误的轮次", write=False))
        self.denied("desktop/branch", **self.action(row, text="错误的轮次", write=False))
        fields = self.action(row, nonce=uuid4().hex)
        for invalid in (dict(task=self.image["task"]), dict(token="expired"), dict(confirm=False)):
            self.denied("desktop/join", **(fields | invalid))
        self.host_factory.assert_not_called()
        for _ in range(2):
            self.call("desktop/join", mobile=True, **fields)
        current = self.wait_for("running")
        self.host_factory.assert_called_once()
        self.assertTrue(current["background"])
        self.assertTrue(current["mobile"])
        self.assertFalse(current["shared"])
        self.assertEqual((current["mode"], current["point"]), ("attach", self.task))
        self.assertEqual(self.call()["desktop"]["state"], "off")
        self.denied("desktop/join", **self.action(row))
        self.call("steer", mobile=True, id=current["id"], text="核对尺寸")
        self.poll(lambda d: "核对尺寸" in d["jobs"][0]["text"])
        self.call("suspend", mobile=True, id=current["id"])
        paused = self.wait_for("paused")
        self.assertTrue(paused["recoverable"])
        resume = dict(id=paused["id"], text="继续检查", write=False, confirm=True)
        self.call("recover", mobile=True, **resume)
        review = self.wait_for("waiting")
        self.assertEqual(self.host_factory.call_count, 2)
        self.assertEqual(review["mode"], "resume")
        self.assertTrue(review["background"])
        self.assertTrue(self.call()["jobs"][1]["recovered"])
        self.call(
            "respond",
            mobile=True,
            id=review["id"],
            request=review["question"]["id"],
            answer="",
            decision="decline",
        )
        self.wait_for("done")
        self.denied("recover", **resume)
        self.assertEqual(self.window.actions, [])

    def test_locked_approval_signal_cannot_be_used_as_a_decision(self):
        self.probe.return_value = "approval"
        row = self.bind()
        self.assertIn("join", row["capabilities"])
        self.assertNotIn("approve", row["capabilities"])
        self.assertNotIn("approval", row)
        signal = self.call("summary", mobile=True)["projects"][0]
        self.assertEqual((signal["running"], signal["waiting"], signal["inspect"]), (0, 1, self.task))
        self.denied("desktop/decide", **self.action(row, request=row["token"], decision="accept"))
        self.assertEqual(self.window.actions, [])
        self.host_factory.assert_not_called()

    def test_probe_rotates_token_and_throttles_repeated_checks(self):
        self.probe.return_value = "external"
        row = self.bind()
        self.assertIn("probe", row["capabilities"])
        self.denied("desktop/join", **self.action(row))
        self.probe.return_value = "available"
        fields = self.action(row, nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/probe", mobile=True, **fields)
        fresh = self.wait(lambda d: "join" in d["capabilities"])
        self.assertEqual(self.probe.call_count, 2)
        self.assertNotEqual(row["token"], fresh["token"])
        self.denied("desktop/join", **self.action(row))
        self.denied("desktop/probe", **self.action(fresh))
        self.assertEqual(self.window.actions, [])

    def test_without_execute_no_probe_or_transition(self):
        self.grant["rights"] = ["approve", "interrupt"]
        row = self.bind()
        self.assertFalse(row["capabilities"])
        self.probe.assert_not_called()
        for action in ("probe", "join"):
            self.denied("desktop/" + action, **self.action(row))
        self.denied("desktop/message", **self.action(row, text="下一轮"))
        self.denied("desktop/handoff", **self.action(row, text="继续", write=False))
        self.denied("desktop/branch", **self.action(row, text="继续", write=False))
        self.host_factory.assert_not_called()

    def test_revoke_mobile_selection_detaches_without_stopping_original_task(self):
        row = self.bind(mobile=True)
        self.call("desktop/join", mobile=True, **self.action(row))
        self.wait_for("running")
        engine = self.app.control.active[self.project].engine
        self.call("desktop/allow", **(self.selection() | dict(allowed=False)))
        status = self.poll(lambda d: not d["jobs"], mobile=True)
        self.assertTrue(status["enabled"])
        self.assertTrue(engine.detached)
        self.assertFalse(status["desktop"]["selectable"])
        task = next(t for t in self.env.refresh()["tasks"] if t["id"] == self.task)
        self.assertEqual(task["state"], "running")

    def interrupted_desktop(self):
        self.probe.return_value = "offline"
        running = self.bind()
        self.window.head["state"] = "interrupted"
        self.app.control.desktop.session.wake.set()
        return running, self.wait(lambda d: "handoff" in d["capabilities"])

    def sync_interruption(self):
        # Publish the same interruption to the synthetic archive after the desktop reports it.
        engine = DemoLive(self.host)
        engine.interrupt()
        engine.run(self.adapter.call_args.args[0], lambda *_: None, lambda: True)

    def test_handoff_needs_synced_interruption_and_starts_only_once(self):
        running, row = self.interrupted_desktop()
        fields = self.action(row, text="持续核对", write=False, nonce=uuid4().hex)
        self.denied("desktop/handoff", **fields)
        self.denied("desktop/branch", **fields)
        self.sync_interruption()
        for invalid in (dict(token=running["token"]), dict(write=1), dict(confirm=False), dict(text="/run")):
            self.denied("desktop/handoff", **(fields | invalid))
        for _ in range(2):
            self.call("desktop/handoff", mobile=True, **fields)
        job = self.wait_for("running")
        self.assertTrue(job["handoff"])
        self.assertFalse(job["shared"] or job["background"] or job["write"])
        self.assertEqual(
            (job["mode"], job["task"], job["thread"]), ("resume", self.task, self.running["thread"])
        )
        self.assertEqual(self.call()["desktop"]["state"], "off")
        self.assertTrue(self.app.control.active[self.project].spec["handoff"])
        self.host_factory.assert_not_called()
        self.assertEqual(self.window.actions, [])
        self.call("disable")
        self.wait_for("interrupted")

    def busy_writer(self, op):
        _, row = self.interrupted_desktop()
        self.sync_interruption()
        fields = self.action(row, text="持续核对", write=False, nonce=uuid4().hex)
        with patch.object(DemoEngine, "run", side_effect=CodexError("writerBusy")) as run:
            self.call(op, mobile=True, **fields)
            failed = self.wait_for("failed")
            self.call(op, mobile=True, **fields)
            run.assert_called_once()
        self.assertTrue(failed["handoff"])
        self.assertIn("分支", failed["text"])
        self.assertEqual(failed["mode"], "resume" if op == "desktop/handoff" else "fork")
        fresh = self.wait(lambda d: "handoff" in d["capabilities"])
        self.assertEqual(fresh["task"], self.task)
        self.assertNotEqual(fresh["token"], row["token"])
        self.assertFalse(self.window.closed.is_set())
        self.assertFalse(self.window.actions)
        self.denied("desktop/branch", **(fields | dict(nonce=uuid4().hex)))
        return fresh

    def test_busy_handoff_allows_explicit_branch_once_in_a_new_conversation(self):
        fresh = self.busy_writer("desktop/handoff")
        fields = self.action(fresh, text="持续核对新分支", write=False, nonce=uuid4().hex)
        for invalid in (dict(task=self.image["task"]), dict(confirm=False), dict(write=1), dict(text="/run")):
            self.denied("desktop/branch", **(fields | invalid))
        fork = key("synthetic-fork")

        class ForkEngine(DemoEngine):
            def run(self, spec, emit, valid):
                super().run(dict(spec, thread=fork, latest=key(fork, "new-turn")), emit, valid)

        with patch("server.control.ControlEngine", side_effect=ForkEngine) as factory:
            for _ in range(2):
                self.call("desktop/branch", mobile=True, **fields)
            job = self.wait_for("running")
            factory.assert_called_once()
        self.assertEqual((job["mode"], job["task"], job["thread"]), ("fork", self.task, fork))
        self.assertNotEqual(job["thread"], self.running["thread"])
        self.assertTrue(job["handoff"] and job["mobile"])
        self.assertFalse(job["shared"] or job["background"] or job["write"])
        spec = self.app.control.active[self.project].spec
        self.assertEqual((spec["thread"], spec["latest"]), (self.running["thread"], self.task))
        self.assertTrue(spec["handoff"])
        self.assertEqual(self.call()["desktop"]["state"], "off")
        self.denied("desktop/branch", **(fields | dict(text="重复提交")))
        self.denied("desktop/branch", **(fields | dict(nonce=uuid4().hex)))
        self.assertEqual(len(self.call()["jobs"]), 2)
        self.assertFalse(self.window.actions)
        self.call("disable")
        self.wait_for("interrupted")

    def test_busy_branch_preserves_binding_but_cannot_reuse_outdated_interruption(self):
        fresh = self.busy_writer("desktop/branch")
        self.env.fixture.update(True)
        self.env.refresh()
        for op in ("desktop/branch", "desktop/handoff"):
            self.denied(op, **self.action(fresh, text="过期轮次", write=False))
        self.assertEqual(len(self.call()["jobs"]), 1)
        self.assertFalse(self.window.actions)

    def test_message_requires_separate_permission_and_is_not_a_live_instruction(self):
        self.probe.return_value = "external"
        row = self.bind()
        text = "下一轮核对排版"
        self.denied("desktop/message", **self.action(row, text=text))
        permission = self.selection()
        self.call("native/allow", **permission)
        self.app.control.desktop.session.wake.set()
        row = self.wait(lambda d: "message" in d["capabilities"])
        fields = self.action(row, text=text, nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/message", mobile=True, **fields)
        status = self.poll(lambda d: d["live"]["messages"][0]["state"] == "queued", mobile=True)
        self.assertEqual([m["text"] for m in status["live"]["messages"]], [text])
        self.assertFalse(status["jobs"])
        self.assertEqual(self.window.actions, [])
        self.denied("desktop/message", **self.action(row, text=text))
        fresh = self.wait(lambda d: "message" in d["capabilities"])
        self.call("native/allow", **(permission | dict(allowed=False)))
        self.denied("desktop/message", **self.action(fresh, text="已撤销"))
        self.assertFalse(self.call(mobile=True)["live"]["messages"])

    def pending_join(self, row):
        started, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def fail(*args):
            started.set()
            release.wait(5)
            raise CodexError("hostDisconnected")

        engine = DemoLive(self.host)
        engine.run = fail
        self.host_factory.return_value.engine.side_effect = None
        self.host_factory.return_value.engine.return_value = engine
        self.call("desktop/join", mobile=True, **self.action(row))
        self.assertTrue(started.wait(2))
        pending = self.call(mobile=True)["desktop"]
        self.assertEqual(pending["state"], "checking")
        self.assertFalse(pending["capabilities"])
        self.denied("desktop/join", **self.action(row))
        return release, engine

    def test_revocation_during_join_prevents_restoring_an_expired_binding(self):
        self.window.screen = {"code": "minimized", "anchor": "pid:hwnd:start:"}
        row = self.bind()
        self.assertIn("restore", row["capabilities"])
        release, engine = self.pending_join(row)
        self.denied("desktop/restore", **self.action(row))
        self.call("disable")
        self.assertTrue(engine.detached)
        self.enable()
        release.set()
        status = self.poll(lambda d: not d["jobs"], mobile=True)
        self.assertEqual(status["desktop"]["state"], "off")
        self.denied("desktop/join", **self.action(row))
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.actions, [])

    def test_failed_join_preserves_pc_selected_binding_and_invalidates_old_actions(self):
        row = self.bind()
        release, _ = self.pending_join(row)
        release.set()
        failed = self.wait_for("failed")
        self.assertNotIn("共享终端", failed["text"])
        restored = self.wait(lambda d: d["state"] == "blocked" and bool(d["capabilities"]))
        self.assertEqual(restored["task"], self.task)
        self.assertFalse(restored["selectable"] or restored["mobile"])
        self.assertNotEqual(restored["token"], row["token"])
        self.denied("desktop/join", **self.action(row))
        self.window.screen = self.window.selected.copy()
        self.app.control.desktop.session.wake.set()
        ready = self.wait(lambda d: d["state"] == "ready")
        self.assertIn("steer", ready["capabilities"])
        self.assertEqual(self.window.actions, [])
