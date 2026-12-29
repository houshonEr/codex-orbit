"""Explicit phone selection on loopback servers with synthetic Codex tasks, windows and peers."""

import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

from tests import test_auto_http as auto
from tests.test_control_http import BASE
from tests.test_locked_http import LockedWindow

TARGET = dict(auto.MINIMIZED, code="target", canLocate=True)
REJECTED = (400, 401, 403, 409)


class PickHTTPTests(unittest.TestCase):
    setUp = auto.AutoHTTPTests.setUp
    request = auto.AutoHTTPTests.request
    ok = auto.AutoHTTPTests.ok
    login_phone = auto.AutoHTTPTests.login_phone
    approve = auto.AutoHTTPTests.approve
    call = auto.AutoHTTPTests.call
    enable = auto.AutoHTTPTests.enable
    poll = auto.AutoHTTPTests.poll
    denied = auto.AutoHTTPTests.denied
    binding = auto.AutoHTTPTests.binding
    selection = auto.AutoHTTPTests.selection
    wait = auto.AutoHTTPTests.wait
    access = auto.AutoHTTPTests.access
    change = auto.AutoHTTPTests.change
    another_project = auto.AutoHTTPTests.another_project
    save = auto.AutoHTTPTests.save
    save_fields = auto.AutoHTTPTests.save_fields
    expire = auto.AutoHTTPTests.expire
    reconnect = auto.AutoHTTPTests.reconnect
    restart = auto.AutoHTTPTests.restart
    prepare = auto.AutoHTTPTests.prepare
    toggle = auto.AutoHTTPTests.toggle
    step = auto.AutoHTTPTests.step
    running_tasks = auto.AutoHTTPTests.running_tasks

    def temporary(self):
        self.enable()
        self.call("desktop/allow", **self.selection())
        self.access()

    def trusted(self):
        self.save()
        self.expire()
        return self.call(mobile=True)

    def next_window(self, task):
        window = LockedWindow(task)
        window.selected.update(locked=True, anchor="404:505:606:document")
        window.screen = window.selected.copy()
        self.addCleanup(window.release.set)
        self.adapter.return_value = window
        return window

    def body(self, status, task=None):
        selection = status["pick"]
        self.assertEqual(set(selection), {"tasks", "ticket", "fromProject", "fromTask", "phase", "target"})
        self.assertTrue(selection["ticket"])
        self.assertIn(task or self.task, selection["tasks"])
        return dict(
            project=status["project"], task=task or self.task, ticket=selection["ticket"], confirm=True
        )

    def send(self, fields, mobile=True):
        return self.request(
            BASE + "trust/pick", data=fields, headers=self.headers, **(self.phone if mobile else {})
        )[:2]

    def reject(self, fields, *, mobile=True):
        code, _ = self.send(fields, mobile)
        self.assertIn(code, REJECTED)

    def select(self, fields):
        code, data = self.send(fields)
        self.assertEqual(code, 200, data.get("error"))
        self.assertTrue(data["enabled"])
        self.channel = data["channel"]
        return data

    def phase(self, state, task=None):
        data = self.poll(lambda d: (d["pick"] or {}).get("phase") == state, mobile=True)
        self.assertEqual(data["pick"]["target"], task or self.task)
        self.assertEqual(data["desktop"]["task"], task or self.task)
        return data

    def assert_unavailable(self, status):
        self.assertFalse((status["pick"] or {}).get("ticket"))

    def test_temporary_lease_needs_execute_selection_and_locked_access(self):
        self.assert_unavailable(self.call(mobile=True))
        self.grant["rights"] = ["approve"]
        self.enable()
        self.access()
        self.assert_unavailable(self.call(mobile=True))
        self.call("disable")
        self.grant["rights"] = ["execute"]
        self.enable()
        self.access()
        self.assert_unavailable(self.call(mobile=True))
        self.access(False)
        self.call("desktop/allow", **self.selection())
        self.assert_unavailable(self.call(mobile=True))
        self.access()
        mobile = self.call(mobile=True)
        self.assertIsNone(mobile["trust"])
        self.assertIsNone(mobile["auto"])
        self.assert_unavailable(self.call())
        fields = self.body(mobile)
        self.assertEqual(mobile["pick"]["tasks"], [self.task])
        self.reject(fields, mobile=False)
        for invalid in (
            dict(project=self.another_project()),
            dict(task=self.image["task"]),
            dict(task=""),
            dict(ticket=""),
            dict(confirm=False),
            dict(confirm=1),
            dict(channel=self.channel),
            dict(nonce=uuid4().hex),
            dict(allowed=True),
            dict(text="不应发送"),
            dict(decision="accept"),
        ):
            with self.subTest(invalid=invalid):
                self.reject(fields | invalid)
        self.adapter.assert_not_called()
        selected = self.select(fields)
        self.assertFalse(selected["resumed"])
        self.assertEqual(selected["until"], mobile["until"])
        self.assertEqual(selected["rights"], ["execute"])
        ready = self.phase("ready")
        self.assertIn("steer", ready["desktop"]["capabilities"])
        self.assertFalse({"suspend", "approve"}.intersection(ready["desktop"]["capabilities"]))
        self.reject(fields)
        self.adapter.assert_called_once()
        self.assertFalse(self.window.actions)

    def test_one_explicit_pick_reveals_then_locates_without_more_requests_or_approval(self):
        self.window.screen = auto.MINIMIZED.copy()
        self.window.after_reveal = TARGET.copy()
        self.window.selected.update(approval="需要人工核对", request="sample-card", steer=False)
        located = threading.Event()
        perform = self.window.perform

        def record(head, screen, action, text, valid):
            result = perform(head, screen, action, text, valid)
            if action == "locate" and result:
                located.set()
            return result

        self.window.perform = record
        status = self.trusted()
        self.assertFalse(status["enabled"] or status["auto"]["enabled"])
        fields = self.body(status)
        self.assertTrue(self.select(fields)["resumed"])
        self.assertTrue(located.wait(5))
        ready = self.phase("ready")
        self.assertTrue(ready["desktop"]["lockReady"])
        self.assertEqual(ready["desktop"]["approval"]["detail"], "需要人工核对")
        self.assertFalse(ready["auto"]["enabled"])
        self.reject(fields)
        self.assertEqual(self.window.actions, [("reveal", ""), ("locate", "")])
        self.assertEqual(self.window.head["messages"], ("原始任务",))
        self.assertFalse(self.call()["jobs"])

    def test_page_changes_between_window_reveal_and_navigation(self):
        self.window.screen = auto.MINIMIZED.copy()
        self.window.after_reveal = dict(TARGET, locateKey="original")
        scan = self.window.scan

        def changed(head):
            result = scan(head)
            if result.get("locateKey") == "original":
                self.window.screen["locateKey"] = "another"
            return result

        self.window.scan = changed
        self.select(self.body(self.trusted()))
        self.phase("manual")
        self.assertEqual(self.window.actions, [("reveal", "")])

    def test_manual_only_without_positive_locked_target_check_or_after_unlock(self):
        self.temporary()
        for screen in (
            dict(auto.MINIMIZED, code="target"),
            dict(TARGET, canLocate=False),
            dict(auto.MINIMIZED, locked=False),
            dict(TARGET, locked=False),
        ):
            with self.subTest(screen=screen):
                self.window.screen = screen.copy()
                self.select(self.body(self.call(mobile=True)))
                self.phase("manual")
                self.assertFalse(self.window.actions)
                self.call("desktop/disconnect", mobile=True, task=self.task, confirm=True)
                self.assertTrue(self.window.closed.wait(3))
                self.window.closed.clear()

    def test_ambiguous_location_result_stops_and_does_not_retry(self):
        self.window.screen = TARGET.copy()
        self.window.lost_reply = True
        fields = self.body(self.trusted())
        self.select(fields)
        self.phase("manual")
        self.assertEqual(self.window.actions, [("locate", "")])
        self.reject(fields)
        self.change(**TARGET)
        self.phase("manual")
        self.assertEqual(self.window.actions, [("locate", "")])

    def test_revoking_permission_during_reveal_prevents_both_window_operations(self):
        self.window.screen = auto.MINIMIZED.copy()
        self.window.after_reveal = TARGET.copy()
        self.window.release.clear()
        fields = self.body(self.trusted())
        self.select(fields)
        self.assertTrue(self.window.invoked.wait(3))
        self.phase("reveal")
        self.access(False)
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        self.reject(fields)
        self.assert_unavailable(self.call(mobile=True))
        self.assertFalse(self.window.actions)

    def test_same_project_switch_keeps_both_turns_running_and_rejects_old_page(self):
        self.env.change("review")
        (other,) = self.running_tasks() - {self.task}
        self.temporary()
        first = self.call(mobile=True)
        self.assertEqual(set(first["pick"]["tasks"]), {self.task, other})
        stale = self.body(first, other)
        self.select(self.body(first))
        ready = self.phase("ready")
        self.assertEqual(ready["pick"]["fromTask"], self.task)
        self.reject(stale)
        changed = self.next_window(other)
        current = self.body(ready, other)
        self.select(current)
        self.phase("ready", other)
        self.assertTrue(self.window.closed.wait(3))
        self.reject(current)
        self.denied(
            "desktop/steer", task=self.task, token=ready["desktop"]["token"], text="旧页面", confirm=True
        )
        self.assertEqual(self.running_tasks(), {self.task, other})
        self.assertFalse(self.window.actions or changed.actions)

    def test_phone_cannot_replace_a_pc_bound_conversation(self):
        self.env.change("review")
        (other,) = self.running_tasks() - {self.task}
        self.temporary()
        stale = self.body(self.call(mobile=True), other)
        self.call("desktop/connect", **self.binding())
        self.wait(lambda d: d["lockReady"])
        status = self.call(mobile=True)
        self.assertNotIn(other, (status["pick"] or {}).get("tasks", []))
        self.reject(stale)
        self.assertEqual(self.call()["desktop"]["task"], self.task)
        self.assertFalse(self.window.closed.is_set() or self.window.actions)
        self.change(**TARGET)
        self.wait(lambda d: "locate" in d["capabilities"])
        blocked = self.call(mobile=True)
        self.assertEqual(blocked["pick"]["tasks"], [self.task])
        fields = self.body(blocked)
        self.reject(fields | dict(task=other))
        self.select(fields)
        self.assertFalse(self.phase("ready")["desktop"]["mobile"])
        self.denied("desktop/disconnect", task=self.task, confirm=True)
        self.adapter.assert_called_once()
        self.assertEqual(self.window.actions, [("locate", "")])

    def test_cross_project_switch_requires_two_trusted_projects_and_resumed_source(self):
        source = self.project
        destination, other = next(
            (task["project"], task["id"])
            for task in self.view.manifest["tasks"]
            if task["project"] != source and task["state"] == "running"
        )
        self.project = destination
        old = self.body(self.trusted(), other)
        self.project = source
        self.temporary()
        self.select(self.body(self.call(mobile=True)))
        self.phase("ready")
        self.assert_unavailable(self.call(mobile=True, project=destination))
        self.reject(old)
        self.assertEqual(self.call()["desktop"]["task"], self.task)
        self.call("disable")
        self.assertTrue(self.window.closed.wait(3))
        self.window.closed.clear()
        self.select(self.body(self.trusted()))
        self.phase("ready")
        self.project = destination
        offered = self.call(mobile=True)
        self.assertEqual(offered["pick"]["fromProject"], source)
        self.assertEqual(offered["pick"]["fromTask"], self.task)
        self.reject(old)
        changed = self.next_window(other)
        current = self.body(offered, other)
        self.assertTrue(self.select(current)["resumed"])
        self.phase("ready", other)
        self.assertTrue(self.window.closed.wait(3))
        self.assertFalse(self.call(project=source)["enabled"])
        self.assertIsNotNone(self.call(project=source)["trust"])
        self.reject(current)
        self.assertFalse(self.window.actions or changed.actions)

    def test_completed_or_archived_target_cannot_be_selected_from_stale_status(self):
        fields = self.body(self.trusted())
        task = next(t for t in self.view.manifest["tasks"] if t["id"] == self.task)
        with patch.dict(task, archived=True), patch.dict(self.view.details[self.task], archived=True):
            self.assertNotIn(self.task, (self.call(mobile=True)["pick"] or {}).get("tasks", []))
            self.reject(fields)
        fields = self.body(self.call(mobile=True))
        self.env.change("finish")
        self.assertFalse(self.running_tasks())
        self.reject(fields)
        self.assertFalse(self.call()["enabled"])
        self.adapter.assert_not_called()

    def test_ticket_expires_and_does_not_survive_a_restart_or_new_grant(self):
        initial = self.trusted()
        fields = self.body(initial)
        with self.app.control.lock:
            offers = self.app.control.picker.offers
            offers[self.project] = replace(offers[self.project], deadline=0)
        self.reject(fields)
        fresh = self.body(self.call(mobile=True, known=initial["rev"]))
        self.assertNotEqual(fields["ticket"], fresh["ticket"])
        self.restart()
        self.reject(fresh)
        current = self.body(self.call(mobile=True))
        self.call("trust/forget", id=self.call()["trust"]["id"], confirm=True)
        self.temporary()
        self.reject(current)
        self.assertEqual(self.call()["desktop"]["state"], "off")
        self.adapter.assert_not_called()

    def test_other_approved_phone_cannot_see_or_redeem_a_selection(self):
        source = self.body(self.trusted())
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        self.assertIsNone(self.call(mobile=True)["pick"])
        self.reject(source)
        self.assertFalse(self.call()["enabled"])
        self.adapter.assert_not_called()

    def test_pick_takes_priority_over_automatic_resume_and_pins_the_explicit_turn(self):
        offered = self.prepare()
        self.assertEqual(offered["auto"]["state"], "resume")
        self.env.change("review")
        self.assertEqual(len(self.running_tasks()), 2)
        self.window.screen = auto.MINIMIZED.copy()
        self.window.after_reveal = TARGET.copy()
        self.window.release.clear()
        fields = self.body(self.call(mobile=True))
        self.select(fields)
        self.assertTrue(self.window.invoked.wait(3))
        during = self.phase("reveal")
        self.assertFalse(during["auto"]["ticket"])
        self.assert_unavailable(during)
        self.step(offered, denied=True)
        self.window.release.set()
        self.phase("ready")
        self.assertEqual(self.window.actions, [("reveal", ""), ("locate", "")])
        self.expire()
        self.assertTrue(self.window.closed.wait(3))
        automatic = self.step(self.call(mobile=True))["auto"]
        self.assertEqual((automatic["state"], automatic["task"]), ("connect", self.task))

    def test_changed_lock_during_location_cancels_the_action(self):
        self.window.screen = TARGET.copy()
        self.window.release.clear()
        fields = self.body(self.trusted())
        self.select(fields)
        self.assertTrue(self.window.invoked.wait(3))
        self.phase("locate")
        self.change(**dict(TARGET, locked=False))
        self.window.release.set()
        self.phase("manual")
        self.reject(fields)
        self.assertFalse(self.window.actions)

    def test_two_simultaneous_taps_can_bind_and_locate_only_once(self):
        self.window.screen = TARGET.copy()
        fields = self.body(self.trusted())
        start = threading.Barrier(2, timeout=4)

        def tap():
            start.wait()
            return self.send(fields)[0]

        with ThreadPoolExecutor(max_workers=2) as pool:
            taps = [pool.submit(tap) for _ in range(2)]
            codes = [tap.result(timeout=8) for tap in taps]
        self.assertEqual(codes.count(200), 1)
        self.assertIn(next(code for code in codes if code != 200), REJECTED)
        self.phase("ready")
        self.adapter.assert_called_once()
        self.assertEqual(self.window.actions, [("locate", "")])
