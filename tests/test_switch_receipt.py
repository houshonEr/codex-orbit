"""Recover a lost selection response by reading the hub. All devices and windows are synthetic."""

import http.client
import json
import unittest
from dataclasses import replace
from unittest.mock import patch

from server.desktop_pick import SwitchReceipt
from server.httpd import Handler
from tests import test_preserved_http
from tests.test_control_http import BASE


class SwitchReceiptTests(unittest.TestCase):
    def test_both_clocks_limit_visibility_and_a_rewound_wall_clock_fails_closed(self):
        ack = SwitchReceipt(object(), "ref", "project", "task", received=500, deadline=2000)
        with patch("server.desktop_pick.time.monotonic", return_value=1999):
            self.assertTrue(ack.expired(499))
            self.assertFalse(ack.expired(500))
            self.assertFalse(ack.expired(500 + 1_799_999))
            self.assertTrue(ack.expired(500 + 1_800_000))
        with patch("server.desktop_pick.time.monotonic", return_value=2000):
            self.assertTrue(ack.expired(500))


class SwitchReceiptHTTPTests(unittest.TestCase):
    def setUp(self):
        c = self.case = test_preserved_http.PreservedHTTPTests()
        self.addCleanup(c.doCleanups)
        c.setUp()
        self.control = c.app.control

    def offer(self, project=None, task=None):
        c = self.case
        project = project or c.source
        task = task or c.task
        row = c.rows(c.hub())[project]
        self.assertTrue(c.turns(row)[task]["selectable"])
        self.assertRegex(row["switchRef"], "^[0-9a-f]{24}$")
        self.assertRegex(row["ticket"], "^[0-9a-f]{32}$")
        self.assertNotIn(row["switchRef"], row["ticket"])
        return dict(project=project, task=task, ticket=row["ticket"], confirm=True), row["switchRef"]

    def check(self, fields, ref):
        c = self.case
        hub = c.hub()
        row = c.rows(hub)[fields["project"]]
        ack = hub["lastSwitch"]
        self.assertEqual(set(ack), {"project", "task", "ref", "received"})
        self.assertEqual((ack["project"], ack["task"], ack["ref"]), (fields["project"], fields["task"], ref))
        self.assertEqual((hub["activeProject"], hub["activeTask"]), (ack["project"], ack["task"]))
        self.assertIn(row["mode"], ("active", "temporary"))
        self.assertTrue(c.turns(row)[ack["task"]]["current"])
        self.assertIs(type(ack["received"]), int)
        self.assertTrue(0 <= hub["serverTime"] - ack["received"] < 1_800_000)
        self.assertNotIn(fields["ticket"], json.dumps(hub))
        return ack

    def test_lost_http_reply_is_reconciled_by_reading_without_reselection_or_approval(self):
        c = self.case
        c.batch()
        c.window.screen.update(approval="模拟审批内容", request="sample-question", steer=False)
        fields, ref = self.offer()
        send = Handler.json

        def drop(handler, data, status=200, headers=None):
            if handler.path == BASE + "trust/switch" and status == 200:
                handler.close_connection = True
                return
            return send(handler, data, status, headers)

        with patch.object(Handler, "json", drop), self.assertRaises(http.client.RemoteDisconnected):
            c.request(BASE + "trust/switch", data=fields, headers=c.headers, **c.phone)
        ack = self.check(fields, ref)
        row = c.wait(lambda d: d["lockReady"] and d.get("approval"))
        self.assertNotIn("模拟审批内容", json.dumps(ack, ensure_ascii=False))
        self.assertNotIn(row["token"], json.dumps(ack))
        settings = c.env.identity.settings.path
        stable = settings.read_bytes()
        for _ in range(3):
            self.assertEqual(self.check(fields, ref), ack)
        c.post("trust/switch", fields, denied=True)
        self.assertEqual(self.check(fields, ref), ack)
        self.assertEqual(settings.read_bytes(), stable)
        self.assertFalse(c.window.actions or c.away.actions)
        c.adapter.assert_called_once()

    def test_refs_are_stable_per_offer_rotate_and_never_authorize_a_request(self):
        c = self.case
        c.batch()
        first = self.offer()
        second = self.offer(c.destination, c.other)
        self.assertNotEqual(first[1], second[1])
        self.assertEqual(self.offer(), first)
        for project in c.hub(False)["projects"]:
            self.assertNotIn("switchRef", project)
        with self.control.lock:
            cache = self.control.picker.hub_offers
            cache[c.source] = replace(cache[c.source], deadline=0)
        fields, ref = self.offer()
        self.assertNotEqual(first[0]["ticket"], fields["ticket"])
        self.assertNotEqual(first[1], ref)
        self.assertEqual(self.offer(c.destination, c.other), second)
        for bad in (
            first[0],
            fields | dict(ticket=ref),
            fields | dict(switchRef=ref),
            fields | dict(confirm=False),
        ):
            c.post("trust/switch", bad, denied=True)
        c.post("trust/pick", fields, denied=True)
        c.post("trust/switch", fields, mobile=False, denied=True)
        self.assertNotIn("lastSwitch", c.hub())
        c.adapter.assert_not_called()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        self.check(fields, ref)
        current = c.hub()
        self.assertNotIn("switchRef", c.rows(current)[c.source])
        for read in (c.hub(False), c.call(mobile=True), c.call(), c.call("summary", mobile=True)):
            self.assertNotIn("lastSwitch", read)
            self.assertNotIn(ref, json.dumps(read))

    def test_only_the_initiating_phone_session_can_reconcile_even_on_the_same_device(self):
        c = self.case
        c.batch()
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        ack = self.check(fields, ref)
        old = c.phone.copy()
        c.reconnect()
        self.assertEqual(c.hub()["activeTask"], c.task)
        self.assertNotIn("lastSwitch", c.hub())
        c.phone = old
        self.assertEqual(self.check(fields, ref), ack)
        c.env.change("expire")
        c.post("hub", {}, denied=True)
        c.reconnect()
        self.assertNotIn("lastSwitch", c.hub())
        self.assertFalse(c.window.closed.is_set() or c.window.actions)

    def test_failed_commit_keeps_last_success_and_new_success_replaces_it(self):
        c = self.case
        c.batch()
        first, a = self.offer()
        c.post("trust/switch", first)
        c.wait(lambda d: d["lockReady"])
        ack = self.check(first, a)
        failure, b = self.offer(c.destination, c.other)
        with patch.object(
            c.env.identity.settings, "_commit", side_effect=OSError("test storage unavailable")
        ):
            code, _, _ = c.request(BASE + "trust/switch", data=failure, headers=c.headers, **c.phone)
        self.assertEqual(code, 503)
        self.assertEqual(self.check(first, a), ack)
        self.assertNotIn(b, json.dumps(c.hub()))
        self.assertFalse(c.window.closed.is_set())
        later, new = self.offer(c.destination, c.other)
        self.assertNotEqual(b, new)
        c.visit(later)
        self.check(later, new)
        self.assertNotIn(a, json.dumps(c.hub()))
        self.assertTrue(c.window.closed.wait(3))
        self.assertFalse(c.window.actions or c.away.actions)

    def test_acknowledged_does_not_mean_a_window_is_ready_and_expiry_does_not_rebind(self):
        c = self.case
        c.batch()
        c.window.screen = dict(code="unavailable", locked=True)
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["state"] == "blocked")
        self.check(fields, ref)
        self.assertFalse(c.hub()["readiness"]["desktop"]["lockReady"])
        with self.control.lock:
            row = self.control.desktop.session
            row.last_switch = replace(row.last_switch, deadline=0)
        self.assertNotIn("lastSwitch", c.hub())
        self.assertIsNone(row.last_switch)
        self.assertIs(self.control.desktop.session, row)
        self.assertFalse(c.window.closed.is_set() or c.window.actions)
        c.adapter.assert_called_once()

    def test_another_phone_never_receives_the_switch_or_the_original_projects(self):
        c = self.case
        net = c.env.net.network
        tablet = net.peers[1]
        c.ok("/api/remote/approve", data=dict(account=c.scope.stamp, mode="device", device=tablet.id))
        c.batch(projects=[c.source])
        c.batch(projects=[c.destination], device=tablet.id)
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        ack = self.check(fields, ref)
        phone = c.phone.copy()
        c.env.net.network = replace(net, peers=(replace(c.peer, ip=tablet.ip), replace(tablet, ip=c.peer.ip)))
        c.reconnect()
        other = c.hub()
        self.assertNotIn("lastSwitch", other)
        self.assertNotIn(ref, json.dumps(other))
        self.assertNotIn(c.source, c.rows(other))
        self.assertNotIn("switchRef", c.rows(other)[c.destination])
        c.env.net.network = net
        c.phone = phone
        self.assertEqual(self.check(fields, ref), ack)

    def test_archived_task_is_no_longer_identifiable_even_if_the_window_remains_bound(self):
        c = self.case
        c.batch()
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        self.check(fields, ref)
        item = next(t for t in c.view.manifest["tasks"] if t["id"] == c.task)
        with patch.dict(item, archived=True):
            data = c.hub()
            self.assertNotIn("lastSwitch", data)
            self.assertNotIn(c.task, c.turns(c.rows(data)[c.source]))
        self.assertNotIn("lastSwitch", c.hub())
        self.assertFalse(c.window.actions)

    def test_permission_change_even_if_restored_and_legacy_pick_never_inherit_a_receipt(self):
        c = self.case
        c.temporary()
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        self.check(fields, ref)
        c.access(False)
        c.access(True)
        c.wait(lambda d: d["lockReady"])
        self.assertNotIn("lastSwitch", c.hub())
        c.call("desktop/disconnect", task=c.task, confirm=True)
        self.assertTrue(c.window.closed.wait(3))
        pick = c.call(mobile=True)["pick"]
        self.assertTrue(pick["ticket"])
        self.assertNotIn("switchRef", pick)
        c.window = c.next_window(c.task)
        c.post("trust/pick", fields | dict(ticket=pick["ticket"]))
        c.wait(lambda d: d["lockReady"])
        self.assertNotIn("lastSwitch", c.hub())
        self.assertFalse(c.window.actions)

    def test_return_to_interrupted_temporary_turn_does_not_recover_it_and_revocation_removes_ack(self):
        c = self.case
        c.prepare()
        first, a = self.offer(c.destination, c.other)
        c.visit(first)
        self.check(first, a)
        c.interrupted()
        c.window.head.update(state="interrupted")
        c.window.screen.update(steer=False, suspend=False, recover=True)
        back, b = self.offer()
        c.post("trust/switch", back)
        c.wait(lambda d: d["state"] == "paused" and d["lockReady"])
        self.check(back, b)
        self.assertEqual(c.hub()["readiness"]["desktop"]["state"], "paused")
        self.assertFalse(c.window.actions or c.away.actions)
        c.call("disable")
        self.assertTrue(c.window.closed.wait(3))
        self.assertNotIn("lastSwitch", c.hub())
        self.assertNotIn(b, json.dumps(c.hub()))

    def test_network_outage_can_be_rechecked_by_original_session_without_replaying(self):
        c = self.case
        c.batch()
        fields, ref = self.offer()
        c.post("trust/switch", fields)
        c.wait(lambda d: d["lockReady"])
        c.env.change("untrusted")
        c.post("hub", {}, denied=True)
        c.env.change("trusted")
        with (
            patch.object(self.control.desktop, "mutate", side_effect=AssertionError),
            patch.object(self.control.picker, "choose", side_effect=AssertionError),
            patch.object(self.control, "_resume_trust", side_effect=AssertionError),
        ):
            self.check(fields, ref)
        self.assertFalse(c.window.actions)
        c.adapter.assert_called_once()
        with self.control.lock:
            self.control.lease.deadline = 0
        self.assertNotIn("lastSwitch", c.hub())
        self.assertTrue(c.window.closed.wait(3))
        self.assertFalse(c.window.actions)
