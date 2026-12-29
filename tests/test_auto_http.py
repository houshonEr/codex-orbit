"""Opt-in return to an existing desktop turn. All peers, windows and tasks are synthetic."""

import json
import unittest
from dataclasses import replace
from uuid import uuid4

from server.settings import Settings
from tests import test_trust_http as trust
from tests.test_control_http import BASE

MINIMIZED = dict(code="minimized", locked=True, anchor="101:202:303:")


class AutoHTTPTests(unittest.TestCase):
    setUp = trust.TrustHTTPTests.setUp
    request = trust.TrustHTTPTests.request
    ok = trust.TrustHTTPTests.ok
    login_phone = trust.TrustHTTPTests.login_phone
    approve = trust.TrustHTTPTests.approve
    call = trust.TrustHTTPTests.call
    enable = trust.TrustHTTPTests.enable
    poll = trust.TrustHTTPTests.poll
    denied = trust.TrustHTTPTests.denied
    binding = trust.TrustHTTPTests.binding
    selection = trust.TrustHTTPTests.selection
    wait = trust.TrustHTTPTests.wait
    access = trust.TrustHTTPTests.access
    change = trust.TrustHTTPTests.change
    another_project = trust.TrustHTTPTests.another_project
    save = trust.TrustHTTPTests.save
    save_fields = trust.TrustHTTPTests.save_fields
    expire = trust.TrustHTTPTests.expire
    resume = trust.TrustHTTPTests.resume
    connect = trust.TrustHTTPTests.connect
    reconnect = trust.TrustHTTPTests.reconnect
    restart = trust.TrustHTTPTests.restart

    def toggle(self, allowed):
        return self.call("trust/auto", id=self.call()["trust"]["id"], allowed=allowed, confirm=True)

    def prepare(self):
        self.save()
        self.toggle(True)
        self.expire()
        return self.call(mobile=True)

    def check_state(self, status, state):
        auto = status["auto"]
        self.assertEqual(set(auto), {"enabled", "paused", "state", "ticket", "task"})
        self.assertEqual(auto["state"], state)
        self.assertIs(auto["enabled"], state != "off")
        self.assertIs(auto["paused"], state == "paused")
        self.assertEqual(bool(auto["ticket"]), state in ("resume", "connect", "reveal"))
        return auto

    def step(self, status, *, mobile=True, denied=False, **extra):
        fields = dict(project=status["project"], id=status["trust"]["id"], ticket=status["auto"]["ticket"])
        code, data, _ = self.request(
            BASE + "trust/return", data=fields | extra, headers=self.headers, **(self.phone if mobile else {})
        )
        if denied:
            self.assertIn(code, (400, 401, 403, 409))
            return code
        self.assertEqual(code, 200, data.get("error"))
        self.channel = data["channel"]
        return data

    def auto_connect(self):
        resumed = self.step(self.prepare())
        self.check_state(resumed, "connect")
        self.step(resumed)

    def offer(self, state):
        status = self.poll(lambda data: data["auto"]["state"] == state, mobile=True)
        self.check_state(status, state)
        return status

    def running_tasks(self):
        return {
            t["id"]
            for t in self.env.refresh()["tasks"]
            if t["project"] == self.project and t["state"] == "running"
        }

    def test_opt_in_is_pc_only_per_project_and_does_not_start_desktop_control(self):
        self.assertIsNone(self.call()["auto"])
        self.assertIsNone(self.call(mobile=True)["auto"])
        self.denied("trust/auto", mobile=False, id="0" * 24, allowed=True, confirm=True)
        rule = self.save()
        self.check_state(self.call(mobile=True), "off")
        fields = dict(id=rule["id"], allowed=True, confirm=True)
        self.denied("trust/auto", **fields)
        for invalid in (
            dict(channel=self.channel),
            dict(project=self.another_project()),
            dict(id="0" * 24),
            dict(allowed=1),
            dict(confirm=False),
            dict(nonce=""),
            dict(task=self.task),
        ):
            with self.subTest(fields=invalid):
                self.denied("trust/auto", mobile=False, **(fields | invalid))
        request = fields | dict(nonce=uuid4().hex)
        enabled = self.call("trust/auto", **request)
        self.assertTrue(enabled["auto"]["enabled"])
        self.assertFalse(enabled["auto"]["ticket"])
        self.assertNotEqual(enabled["trust"]["id"], rule["id"])
        self.assertEqual(enabled["trust"]["until"], rule["until"])
        self.assertEqual(enabled["rights"], rule["rights"])
        self.expire()
        offered = self.call(mobile=True)
        self.check_state(offered, "resume")
        self.assertFalse(self.call()["auto"]["ticket"])
        self.assertFalse(self.call(mobile=True)["enabled"])
        disabled = self.toggle(False)
        self.assertNotEqual(disabled["trust"]["id"], enabled["trust"]["id"])
        self.call("trust/auto", **request)
        self.check_state(self.call(mobile=True), "off")
        self.step(offered, denied=True)
        self.assertIsNotNone(self.call()["trust"])
        self.adapter.assert_not_called()

    def test_ticket_expiry_renews_the_offer_without_enabling_control(self):
        first = self.prepare()
        self.assertEqual(self.call(mobile=True)["auto"], first["auto"])
        with self.app.control.lock:
            offers = self.app.control.auto.offers
            offers[self.project] = replace(offers[self.project], deadline=0)
        self.step(first, denied=True)
        refreshed = self.call(mobile=True, known=first["rev"])
        self.assertFalse(refreshed["enabled"])
        self.assertNotEqual(refreshed["auto"]["ticket"], first["auto"]["ticket"])
        self.assertEqual(refreshed["trust"], first["trust"])
        self.assertTrue(self.step(refreshed)["resumed"])
        self.adapter.assert_not_called()

    def test_each_step_requires_the_current_ticket_and_takes_no_action_parameters(self):
        first = self.prepare()
        self.check_state(first, "resume")
        self.step(first, mobile=False, denied=True)
        for extra in (
            dict(ticket=""),
            dict(id="0" * 24),
            dict(project=self.another_project()),
            dict(confirm=True),
            dict(nonce=uuid4().hex),
            dict(channel=self.channel),
            dict(task=self.task),
            dict(text="不得发送"),
            dict(decision="accept"),
        ):
            with self.subTest(extra=extra):
                self.step(first, denied=True, **extra)
        renewed = self.step(first)
        self.assertTrue(renewed["resumed"] and renewed["enabled"])
        self.assertNotEqual(renewed["trust"]["id"], first["trust"]["id"])
        self.assertEqual(self.check_state(renewed, "connect")["task"], self.task)
        self.assertEqual(renewed["desktop"]["state"], "off")
        self.assertEqual(self.step(first, denied=True), 409)
        self.step(renewed, ticket=first["auto"]["ticket"], denied=True)
        self.step(renewed, mobile=False, denied=True)
        self.adapter.assert_not_called()
        self.step(renewed)
        self.step(renewed, denied=True)
        self.wait(lambda row: row["lockReady"])
        ready = self.call(mobile=True)
        self.check_state(ready, "ready")
        self.assertEqual(ready["desktop"]["task"], self.task)
        self.assertFalse(ready["jobs"] or ready["live"]["nativeAllowed"])
        self.step(ready, denied=True)
        self.adapter.assert_called_once()
        self.assertFalse(self.window.actions)

    def test_ambiguous_project_needs_manual_selection(self):
        first = self.prepare()
        self.env.change("review")
        self.assertEqual(len(self.running_tasks()), 2)
        multiple = self.step(first)
        self.assertTrue(multiple["resumed"])
        self.check_state(multiple, "choose")
        self.step(multiple, denied=True)
        self.assertEqual(multiple["desktop"]["state"], "off")
        self.adapter.assert_not_called()

    def test_idle_project_resumes_only_the_lease(self):
        self.env.change("finish")
        self.assertFalse(self.running_tasks())
        first = self.prepare()
        self.check_state(first, "resume")
        idle = self.step(first)
        self.assertTrue(idle["resumed"])
        self.check_state(idle, "idle")
        self.assertEqual(idle["desktop"]["state"], "off")
        self.adapter.assert_not_called()

    def test_new_second_task_invalidates_a_pending_automatic_selection(self):
        single = self.step(self.prepare())
        self.check_state(single, "connect")
        self.env.change("review")
        self.assertEqual(len(self.running_tasks()), 2)
        self.step(single, denied=True)
        self.check_state(self.call(mobile=True), "choose")
        self.adapter.assert_not_called()

    def test_remembers_selected_turn_and_never_substitutes_a_new_one(self):
        self.auto_connect()
        self.wait(lambda row: row["lockReady"])
        self.expire()
        self.assertTrue(self.window.closed.wait(3))
        self.env.change("finish")
        self.env.change("review")
        (other,) = self.running_tasks()
        self.assertNotEqual(other, self.task)
        renewed = self.step(self.call(mobile=True))
        self.check_state(renewed, "stale")
        self.step(renewed, denied=True)
        self.adapter.assert_called_once()
        self.task = self.window.head["task"] = other
        self.connect()
        self.expire()
        again = self.step(self.call(mobile=True))
        self.assertEqual(self.check_state(again, "connect")["task"], other)
        self.assertFalse(self.window.actions)

    def test_disconnect_and_end_pause_until_an_explicit_return(self):
        self.auto_connect()
        self.wait(lambda row: row["lockReady"])
        paused = self.call("desktop/disconnect", mobile=True, task=self.task, confirm=True)
        self.assertTrue(paused["enabled"])
        self.check_state(paused, "paused")
        self.assertTrue(self.window.closed.wait(3))
        self.connect()
        self.check_state(self.call(mobile=True), "ready")
        ended = self.call("trust/end", mobile=True, id=self.call()["trust"]["id"], confirm=True)
        self.assertFalse(ended["enabled"])
        self.check_state(ended, "paused")
        self.restart()
        still = self.call(mobile=True)
        self.check_state(still, "paused")
        self.step(still, denied=True)
        manual = self.resume(still["trust"])
        self.assertEqual(self.check_state(manual, "connect")["task"], self.task)
        self.assertFalse(self.window.actions)

    def test_locked_minimized_window_can_be_revealed_but_not_located_or_approved(self):
        self.window.screen = MINIMIZED.copy()
        self.window.after_reveal = dict(MINIMIZED, code="target")
        self.auto_connect()
        offer = self.offer("reveal")
        self.assertEqual(self.window.actions, [])
        self.step(offer, denied=True, action="locate")
        self.step(offer)
        self.step(offer, denied=True)
        self.wait(lambda row: "locate" in row["capabilities"])
        self.check_state(self.call(mobile=True), "manual")
        self.assertEqual(self.window.actions, [("reveal", "")])
        # Another minimization is a fresh event only after the first was verified.
        self.window.after_reveal = dict(self.window.selected, approval="演示审批", request="r1", steer=False)
        self.change(**MINIMIZED)
        second = self.offer("reveal")
        self.assertNotEqual(second["auto"]["ticket"], offer["auto"]["ticket"])
        self.step(offer, denied=True)
        self.step(second)
        self.wait(lambda row: bool(row.get("approval")))
        approval = self.call(mobile=True)
        self.assertFalse(approval["auto"]["ticket"])
        self.step(approval, denied=True)
        self.assertEqual(self.window.actions, [("reveal", ""), ("reveal", "")])
        self.assertEqual(self.window.head["messages"], ("原始任务",))
        self.assertFalse(self.call()["jobs"])

    def test_unlocked_restore_and_changed_lock_state_require_manual_intervention(self):
        self.window.screen = MINIMIZED.copy()
        self.auto_connect()
        offer = self.offer("reveal")
        self.change(**dict(MINIMIZED, locked=False))
        self.wait(lambda row: "restore" in row["capabilities"])
        self.check_state(self.call(mobile=True), "manual")
        self.step(offer, denied=True)
        self.assertFalse(self.window.actions)

    def test_failed_automatic_reveal_is_never_retried_in_this_binding(self):
        self.window.screen = MINIMIZED.copy()
        self.auto_connect()
        offer = self.offer("reveal")
        attempts = []

        def rejected(head, screen, action, text, valid):
            attempts.append(action)
            return False

        self.window.perform = rejected
        self.step(offer)
        self.wait(
            lambda row: (
                (row.get("receipt") or {}).get("state") == "failed" and "reveal" in row["capabilities"]
            )
        )
        self.step(offer, denied=True)
        self.check_state(self.call(mobile=True), "manual")
        self.change(**self.window.selected)
        self.wait(lambda row: row["lockReady"])
        self.change(**MINIMIZED)
        self.wait(lambda row: "reveal" in row["capabilities"])
        self.check_state(self.call(mobile=True), "manual")
        self.restart()
        self.step(self.step(self.call(mobile=True)))
        self.wait(lambda row: "reveal" in row["capabilities"])
        self.check_state(self.call(mobile=True), "manual")
        self.assertEqual(attempts, ["reveal"])

    def test_pc_switching_off_during_reveal_cancels_only_the_pending_automatic_action(self):
        self.window.screen = MINIMIZED.copy()
        self.auto_connect()
        offer = self.offer("reveal")
        self.window.release.clear()
        self.step(offer)
        self.assertTrue(self.window.invoked.wait(3))
        self.check_state(self.call(mobile=True), "checking")
        self.toggle(False)
        self.window.release.set()
        self.wait(lambda row: (row.get("receipt") or {}).get("state") == "failed")
        self.step(offer, denied=True)
        active = self.call(mobile=True)
        self.check_state(active, "off")
        self.assertTrue(active["enabled"] and active["resumed"])
        self.assertEqual(active["desktop"]["task"], self.task)
        self.assertFalse(self.window.actions)

    def test_another_project_is_busy_and_cannot_consume_the_first_projects_offer(self):
        first = self.project
        offer = self.prepare()
        self.project = self.another_project()
        self.assertIsNone(self.call(mobile=True)["auto"])
        self.save()
        self.toggle(True)
        self.step(offer, denied=True)
        self.check_state(self.call(mobile=True, project=first), "busy")
        self.expire()
        second = self.call(mobile=True)
        self.step(second, ticket=offer["auto"]["ticket"], denied=True)
        self.project = first
        self.step(self.call(mobile=True))
        self.step(second, denied=True)
        self.check_state(self.call(mobile=True, project=second["project"]), "busy")
        self.adapter.assert_not_called()

    def test_other_device_cannot_see_or_consume_offers_and_reapproval_clears_them(self):
        first = self.prepare()
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        self.assertIsNone(self.call(mobile=True)["auto"])
        self.step(first, denied=True)
        self.assertTrue(self.call()["auto"]["enabled"])
        self.env.net.network = net
        self.ok(
            "/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=self.peer.id)
        )
        self.reconnect()
        self.assertIsNone(self.call(mobile=True)["auto"])
        self.step(first, denied=True)
        self.adapter.assert_not_called()

    def test_restart_requires_new_ticket_and_revocation_cancels_pending_connection(self):
        first = self.prepare()
        self.restart()
        self.step(first, denied=True)
        renewed = self.step(self.call(mobile=True))
        self.check_state(renewed, "connect")
        self.call("trust/forget", id=renewed["trust"]["id"], confirm=True)
        self.step(renewed, denied=True)
        current = self.call(mobile=True)
        self.assertIsNone(current["auto"])
        self.assertIsNone(current["trust"])
        self.assertFalse(current["enabled"])
        self.adapter.assert_not_called()

    def test_persistence_records_a_digest_but_no_tasks_or_live_offers(self):
        self.auto_connect()
        self.wait(lambda row: row["lockReady"])
        path = self.env.identity.settings.path
        item = json.loads(path.read_text("utf8"))["desktopTrust"][self.project]
        extra = {"automatic", "paused", "pin", "attempted"}
        self.assertEqual(set(item) - extra, {"id", "root", "device", "mode", "rights", "created", "until"})
        self.assertRegex(item["pin"], "^[0-9a-f]{24}$")
        self.assertNotEqual(item["pin"], self.task)
        self.assertTrue(item["automatic"])
        self.assertFalse(item["paused"])
        self.assertNotIn(self.task, json.dumps(item))
        self.restart()
        self.env.change("review")
        self.assertEqual(len(self.running_tasks()), 2)
        renewed = self.step(self.call(mobile=True))
        self.assertEqual(self.check_state(renewed, "connect")["task"], self.task)
        self.toggle(False)
        self.step(renewed, denied=True)
        manual = json.loads(path.read_text("utf8"))["desktopTrust"][self.project]
        self.assertFalse(extra.intersection(manual))
        self.assertFalse(Settings(path).trusted(self.scope.principal)[self.project].automatic)

    def test_old_manual_policy_stays_manual_and_invalid_automation_is_rejected(self):
        self.save()
        path = self.env.identity.settings.path
        data = json.loads(path.read_text("utf8"))
        owner = self.scope.principal
        manual = data["desktopTrust"][self.project]
        self.assertEqual(set(manual), {"id", "root", "device", "mode", "rights", "created", "until"})
        self.assertFalse(Settings(path).trusted(owner)[self.project].automatic)
        # Exercise the reader against independent copies, never edit the running fixture's profile.
        path = path.with_name("invalid-automation.json")
        extra = dict(automatic=True, paused=False, pin="", attempted=False)
        for malformed in (
            dict(automatic=True),
            extra | dict(automatic=1),
            extra | dict(automatic=False),
            extra | dict(paused=0),
            extra | dict(attempted=1),
            extra | dict(attempted=True),
            extra | dict(pin=None),
            extra | dict(pin="not-a-digest"),
            extra | dict(task=self.task),
        ):
            with self.subTest(malformed=malformed):
                data["desktopTrust"][self.project] = manual | malformed
                path.write_text(json.dumps(data), encoding="utf8")
                loaded = Settings(path)
                self.assertFalse(loaded.trusted(owner))
                self.assertEqual(loaded.devices(owner), {self.peer.id: "device"})
