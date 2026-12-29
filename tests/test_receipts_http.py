"""Read-only recovery after a dropped reply. All effects use simulated workers and windows."""

import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from uuid import uuid4

from tests import test_background_http as background
from tests import test_inbox_http as inbox
from tests import test_locked_http as locked
from tests.control_fixture import DemoEngine


class ReceiptHTTPTests(unittest.TestCase):
    setUp = inbox.InboxHTTPTests.setUp
    request = inbox.InboxHTTPTests.request
    ok = inbox.InboxHTTPTests.ok
    login_phone = inbox.InboxHTTPTests.login_phone
    approve = inbox.InboxHTTPTests.approve
    call = inbox.InboxHTTPTests.call
    enable = inbox.InboxHTTPTests.enable
    poll = inbox.InboxHTTPTests.poll
    denied = inbox.InboxHTTPTests.denied
    binding = inbox.InboxHTTPTests.binding
    wait = inbox.InboxHTTPTests.wait
    action = inbox.InboxHTTPTests.action
    expire = inbox.InboxHTTPTests.expire
    post = inbox.InboxHTTPTests.post
    start = inbox.InboxHTTPTests.start
    wait_for = inbox.InboxHTTPTests.wait_for
    change = inbox.InboxHTTPTests.change
    background = inbox.InboxHTTPTests.background
    selection = locked.LockedHTTPTests.selection
    access = locked.LockedHTTPTests.access
    bind = locked.LockedHTTPTests.bind
    receipt = locked.LockedHTTPTests.receipt

    def records(self, mobile=True, **fields):
        rows = self.call(mobile=mobile, **fields)["receipts"]
        self.assertLessEqual(len(rows), 24)
        self.assertEqual(len(rows), len({r["id"] for r in rows}))
        self.assertEqual(rows, sorted(rows, key=lambda r: r["created"], reverse=True))
        for row in rows:
            self.assertEqual(set(row), {"id", "op", "task", "state", "created", "updated"})
            self.assertRegex(row["id"], r"^[a-f0-9]{32}$")
            self.assertIsInstance(row["task"], str)
            self.assertGreater(row["created"], 10**12)
            self.assertGreaterEqual(row["updated"], row["created"])
        return rows

    def check(self, track, op, state, task=None, *, mobile=True):
        rows = self.records(mobile)
        row = next((r for r in rows if r["id"] == track), None)
        self.assertIsNotNone(row, (op, rows))
        self.assertEqual((row["op"], row["state"]), (op, state))
        if task is not None:
            self.assertEqual(row["task"], task)
        return row

    def submit(self, mobile=True, **changes):
        draft = self.call("preview", mobile=mobile, **(self.fields | dict(prompt="持续核对") | changes))
        args = dict(ticket=draft["ticket"], confirm=True, track=uuid4().hex)
        self.call("send", mobile=mobile, **args)
        return draft["id"], args

    def test_lost_response_recheck_while_pending_then_confirmed_and_concurrent_duplicate(self):
        row = self.bind(mobile=True)
        self.window.release.clear()
        self.addCleanup(self.window.release.set)
        track = uuid4().hex
        args = self.action(row, text="仅更新一次预览", nonce=uuid4().hex, track=track)
        with ThreadPoolExecutor(max_workers=2) as pool:
            # Discard both replies. Only the originating phone can reconcile via status.
            futures = [pool.submit(self.call, "desktop/steer", mobile=True, **args) for _ in range(2)]
            for future in futures:
                future.result(timeout=5)
        self.assertTrue(self.window.invoked.wait(3))
        pending = self.check(track, "desktop/steer", "pending", self.task)
        self.assertEqual(self.records(False), [])
        version = self.call(mobile=True)["rev"]
        self.window.release.set()
        self.receipt("confirmed")
        after = self.call(mobile=True, known=version)
        self.assertNotEqual(after.get("same"), True)
        self.assertEqual(len(after["receipts"]), 1)
        confirmed = self.check(track, "desktop/steer", "confirmed", self.task)
        self.assertEqual(confirmed["created"], pending["created"])
        for secret in (self.channel, args["nonce"], args["text"], args["token"]):
            self.assertNotIn(secret, json.dumps(confirmed, ensure_ascii=False))
        self.call("desktop/steer", mobile=True, **args)
        self.assertEqual(self.records(), [confirmed])
        self.assertEqual(self.window.actions, [("steer", args["text"])])

    def test_uncertain_after_adapter_error_is_not_retried_by_refresh(self):
        row = self.bind(mobile=True)
        self.window.lost_reply = True
        args = self.action(row, text="不要重复执行", nonce=uuid4().hex, track=uuid4().hex)
        self.call("desktop/steer", mobile=True, **args)
        self.receipt("uncertain")
        for _ in range(3):
            self.check(args["track"], "desktop/steer", "uncertain", self.task)
        self.assertEqual(self.window.actions, [("steer", args["text"])])

    def test_unsent_action_is_distinct_from_an_uncertain_result(self):
        row = self.bind(mobile=True)
        track = uuid4().hex
        with patch.object(self.window, "perform", return_value=False):
            self.call("desktop/suspend", mobile=True, **self.action(row, track=track))
            self.receipt("failed")
        self.check(track, "desktop/suspend", "failed", self.task)
        self.assertFalse(self.window.actions)

    def test_approval_pause_and_recovery_keep_their_own_task_ids(self):
        self.window.screen.update(approval="一次核对", request="private-card", steer=False)
        row = self.bind(mobile=True)
        card = row["approval"]["id"]
        decide, suspend, recover = [uuid4().hex for _ in range(3)]
        args = self.action(row, request=card, decision="accept", track=decide, nonce=uuid4().hex)
        self.call("desktop/decide", mobile=True, **args)
        self.receipt("confirmed")
        self.call("desktop/decide", mobile=True, **args)
        row = self.wait(lambda d: "suspend" in d["capabilities"])
        self.call("desktop/suspend", mobile=True, **self.action(row, track=suspend))
        paused = self.wait(lambda d: d["state"] == "paused")
        self.call("desktop/recover", mobile=True, **self.action(paused, text="核对剩余内容", track=recover))
        self.wait(lambda d: d["task"] == "new-turn" and d["state"] == "ready")
        self.check(decide, "desktop/decide", "confirmed", self.task)
        self.check(suspend, "desktop/suspend", "confirmed", self.task)
        self.check(recover, "desktop/recover", "confirmed", "new-turn")
        self.assertEqual([r["id"] for r in self.records()], [recover, suspend, decide])
        self.assertNotIn(card, json.dumps(self.records()))
        self.assertEqual([a[0] for a in self.window.actions], ["accept", "suspend", "recover"])

    def test_reveal_locate_and_restore_record_only_explicit_steps(self):
        self.window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        self.window.after_reveal = dict(code="target", locked=True, anchor="101:202:303:")
        self.bind(mobile=True)
        for kind in ("reveal", "locate", "restore"):
            if kind == "restore":
                self.change(code="minimized", locked=False, anchor="101:202:303:")
                self.window.after_restore = dict(self.window.selected, locked=False)
            row = self.wait(lambda d, kind=kind: kind in d["capabilities"])
            track = uuid4().hex
            self.call("desktop/" + kind, mobile=True, **self.action(row, track=track))
            self.receipt("confirmed")
            self.check(track, "desktop/" + kind, "confirmed", self.task)
        self.assertEqual([a[0] for a in self.window.actions], ["reveal", "locate", "restore"])

    def test_reference_cannot_replace_confirmation_or_be_added_to_untracked_calls(self):
        row = self.bind(mobile=True)
        nonce = uuid4().hex
        args = self.action(row, nonce=nonce, text="尚未发送")
        for invalid in ("", "a" * 31, "b" * 33, "F" * 32, "z" * 32, None, {}, True, nonce):
            self.denied("desktop/steer", **args, track=invalid)
        self.denied("desktop/steer", **(args | dict(confirm=False, track=uuid4().hex)))
        self.denied("desktop/steer", **(args | dict(token=uuid4().hex, track=uuid4().hex)))
        self.denied("desktop/steer", **args, track=uuid4().hex, channel=self.pc)
        self.denied("pause", paused=True, track=uuid4().hex)
        self.post("status", dict(project=self.project, track=uuid4().hex), denied=True)
        self.post("summary", dict(track=uuid4().hex), denied=True)
        self.post(
            "preview",
            self.fields | dict(project=self.project, channel=self.channel, track=uuid4().hex),
            denied=True,
        )
        self.assertFalse(self.records())
        self.assertFalse(self.window.actions)

    def test_legacy_send_and_steer_get_fresh_ids_independent_of_deduplication(self):
        self.enable()
        draft = self.call("preview", mobile=True, **(self.fields | dict(prompt="持续")))
        for _ in range(2):
            self.call("send", mobile=True, ticket=draft["ticket"], confirm=True)
        job = self.wait_for("running")
        nonce = uuid4().hex
        args = dict(id=job["id"], nonce=nonce, text="补充说明")
        for _ in range(2):
            self.call("steer", mobile=True, **args)
        rows = self.records()
        self.assertEqual([r["op"] for r in rows], ["steer", "send"])
        self.assertTrue({nonce, draft["ticket"]}.isdisjoint(r["id"] for r in rows))
        self.denied("steer", **args, track=uuid4().hex)
        self.assertEqual(self.records(), rows)

    def test_cancelled_queue_item_never_reports_started_and_no_duplicate_send(self):
        self.enable()
        self.call("pause", mobile=True, paused=True)
        first, args = self.submit(queue=True)
        self.call("send", mobile=True, **args)
        self.post(
            "send", args | dict(track=uuid4().hex, project=self.project, channel=self.channel), denied=True
        )
        second, later = self.submit(queue=True)
        self.check(args["track"], "send", "received", "")
        self.check(later["track"], "send", "received", "")
        self.assertEqual([j["id"] for j in self.call()["jobs"]], [first, second])
        self.call("cancel", mobile=True, id=first)
        self.call("pause", mobile=True, paused=False)
        job = self.wait_for("running")
        self.assertEqual(job["id"], second)
        self.check(args["track"], "send", "failed", "")
        self.check(later["track"], "send", "confirmed", job["point"])

    def test_track_reuse_and_out_of_order_responses_never_overwrite_another_action(self):
        self.enable()
        job_id, args = self.submit()
        self.wait_for("running")
        control = self.app.control
        job = control.active[self.project]
        tracks = [uuid4().hex for _ in range(3)]
        with patch.object(job.engine, "steer", side_effect=["first", "second", "third"]) as submit:
            for track in tracks:
                self.call("steer", mobile=True, id=job_id, text="核对配色", track=track)
                self.check(track, "steer", "pending")
            self.denied("steer", id=job_id, text="不同指令", track=tracks[0])
            self.denied("interrupt", id=job_id, track=args["track"])
            self.assertEqual(submit.call_count, 3)
        version = self.call(mobile=True)["rev"]
        with control.lock:
            for ref, result in (("second", False), ("third", None), ("first", True), ("second", True)):
                control._event(job, "steered", dict(id=ref, accepted=result))
        rows = self.call(mobile=True, known=version)["receipts"]
        self.assertEqual([r["id"] for r in rows], [*reversed(tracks), args["track"]])
        self.assertEqual([r["state"] for r in rows], ["uncertain", "failed", "confirmed", "confirmed"])
        self.assertNotIn("second", json.dumps(rows))

    def test_mobile_and_pc_channels_are_independent_and_revocation_is_scoped(self):
        self.enable()
        job_id, args = self.submit(mobile=False)
        self.wait_for("running")
        track = uuid4().hex
        self.call("steer", mobile=True, id=job_id, text="请继续核对", track=track)
        self.assertEqual([r["id"] for r in self.records()], [track])
        self.assertEqual([r["id"] for r in self.records(False)], [args["track"]])
        self.assertFalse(self.records(False, project=self.destination))
        old = self.channel
        self.call("disable")
        self.assertFalse(self.records())
        self.assertFalse(any(r.channel == old for r in self.app.control.deliveries.items))
        self.enable()
        self.assertNotEqual(self.channel, old)
        self.assertFalse(self.records())
        self.denied("steer", id=job_id, text="失效", track=uuid4().hex, channel=old)
        self.check(args["track"], "send", "confirmed", mobile=False)

    def test_lease_expiry_during_pending_action_never_restores_previous_receipt(self):
        row = self.bind(mobile=True)
        self.window.release.clear()
        self.addCleanup(self.window.release.set)
        track = uuid4().hex
        self.call("desktop/suspend", mobile=True, **self.action(row, track=track))
        self.assertTrue(self.window.invoked.wait(3))
        self.check(track, "desktop/suspend", "pending", self.task)
        self.expire()
        self.window.release.set()
        self.enable()
        self.assertFalse(self.records())
        self.assertFalse(self.window.actions)
        self.assertFalse(self.app.control.deliveries.items)

    def test_recent_24_only_and_expiry_changes_revision_without_replaying(self):
        self.enable()
        with patch("server.receipts.time") as clock:
            clock.monotonic.return_value = 1000
            job_id, _ = self.submit()
            self.wait_for("running")
            tracks = [uuid4().hex for _ in range(26)]
            worker = self.app.control.active[self.project].engine
            send = self.enterContext(patch.object(worker, "steer", return_value=""))
            for track in tracks:
                self.call("steer", mobile=True, id=job_id, text="核对", track=track)
            clock.monotonic.return_value += 1799
            self.assertEqual([r["id"] for r in self.records()], list(reversed(tracks[-24:])))
            version = self.call(mobile=True)["rev"]
            clock.monotonic.return_value += 1
            self.assertEqual(self.call(mobile=True, known=version)["receipts"], [])
            self.assertFalse(self.app.control.deliveries.items)
            self.assertEqual(send.call_count, len(tracks))

    def test_account_logout_clears_both_channels_and_relogin_cannot_recover_them(self):
        self.enable()
        job_id, _ = self.submit(mobile=False)
        self.wait_for("running")
        self.call("steer", mobile=True, id=job_id, text="仅本次核对", track=uuid4().hex)
        self.assertTrue(self.records() and self.records(False))
        self.env.change("logout")
        self.app.control.tick()
        self.assertFalse(self.app.control.deliveries.items)
        self.env.change("alice")
        self.app.control.tick()
        self.assertNotEqual(self.pc, self.app.control.channel)
        self.assertFalse(self.records(False))

    def test_confirmed_answer_requires_explicit_write_ack_and_matches_the_right_card(self):
        self.enable()

        class AcknowledgingEngine(DemoEngine):
            def run(self, spec, emit, valid):
                def relay(kind, data):
                    if kind == "resolved":
                        data = dict(data, sent=True)
                    emit(kind, data)

                super().run(spec, relay, valid)

        with patch("server.control.ControlEngine", AcknowledgingEngine):
            self.submit(prompt="请确认示例")
            job = self.wait_for("waiting")
        for decision, text, target in (("accept", "", "waiting"), ("answer", "模拟答复内容", "done")):
            args = dict(
                id=job["id"],
                request=job["question"]["id"],
                answer=text,
                decision=decision,
                track=uuid4().hex,
                nonce=uuid4().hex,
            )
            self.call("respond", mobile=True, **args)
            job = self.wait_for(target)
            self.call("respond", mobile=True, **args)
            self.check(args["track"], "respond", "confirmed", job["point"])
        self.assertEqual(len(self.records()), 3)
        self.assertNotIn("模拟答复内容", json.dumps(self.records(), ensure_ascii=False))

    def test_terminal_attach_suspend_and_manual_recovery_then_answer(self):
        self.enable()
        self.start()
        attach, suspend, recover, answer = [uuid4().hex for _ in range(4)]
        self.call("attach", task=self.task, mobile=True, confirm=True, track=attach)
        job = self.wait_for("running")
        self.check(attach, "attach", "confirmed", self.task)
        self.call("suspend", mobile=True, id=job["id"], track=suspend)
        held = self.wait_for("paused")
        self.check(suspend, "suspend", "confirmed", self.task)
        self.call(
            "recover", mobile=True, id=held["id"], text="恢复核对", write=True, confirm=True, track=recover
        )
        review = self.wait_for("waiting")
        self.check(recover, "recover", "confirmed", review["point"])
        args = dict(id=review["id"], request=review["question"]["id"], answer="", decision="decline")
        self.call("respond", mobile=True, **args, track=answer)
        self.wait_for("done")
        # The simulated shared client resolved the card without proving who answered.
        self.check(answer, "respond", "received", review["point"])

    def test_joined_background_turn_and_interrupt(self):
        self.enable()
        row, _ = self.background()
        join, stop = uuid4().hex, uuid4().hex
        self.call("desktop/join", mobile=True, **self.action(row, track=join))
        job = self.wait_for("waiting")
        self.check(join, "desktop/join", "confirmed", self.task)
        self.call("interrupt", mobile=True, id=job["id"], track=stop)
        self.wait_for("interrupted")
        self.check(stop, "interrupt", "confirmed", self.task)

    def handoff(self, op):
        self.enterContext(patch("server.desktop.probe_background", return_value="offline"))
        self.bind()
        self.window.head["state"] = "interrupted"
        self.app.control.desktop.session.wake.set()
        row = self.wait(lambda d: "handoff" in d["capabilities"])
        background.BackgroundHTTPTests.sync_interruption(self)
        track = uuid4().hex
        turn = uuid4().hex

        class NextTurn(DemoEngine):
            def run(self, spec, emit, valid):
                super().run(dict(spec, latest=turn), emit, valid)

        with patch("server.control.ControlEngine", NextTurn):
            self.call(op, mobile=True, **self.action(row, text="持续核对", write=False, track=track))
            self.wait_for("running")
        self.check(track, op, "confirmed", turn)
        self.assertFalse(self.window.actions)

    def test_handoff_tracks_new_turn_only(self):
        self.handoff("desktop/handoff")

    def test_branch_tracks_new_turn_only(self):
        self.handoff("desktop/branch")
