"""PC-only ordinary control beside a trusted desktop. Synthetic windows and loopback HTTP only."""

import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

from server.control import _check_fields
from server.relay import ms
from tests import test_preserved_http
from tests.test_control_http import BASE
from tests.test_pick_http import REJECTED

OP = "enable/alongside"


class AlongsideFieldsTests(unittest.TestCase):
    def test_requires_separate_confirmation_and_both_exact_cutoffs(self):
        valid = dict(
            project="a",
            focus="b",
            device="phone",
            rights=["approve"],
            minutes=30,
            until=100,
            focusUntil=200,
            ticket=uuid4().hex,
            confirm=True,
        )
        _check_fields(OP, valid)
        for field in valid:
            with self.subTest(missing=field), self.assertRaises(ValueError):
                _check_fields(OP, {k: v for k, v in valid.items() if k != field})
        for extra in (
            dict(confirm=1),
            dict(confirm=False),
            dict(focus=None),
            dict(until=None),
            dict(until=False),
            dict(focusUntil=1.5),
            dict(focusUntil=True),
            dict(ticket="a" * 31),
            dict(ticket="B" * 32),
            dict(channel="x"),
            dict(nonce=uuid4().hex),
            dict(task="a"),
            dict(allowed=True),
        ):
            with self.subTest(change=extra), self.assertRaises(ValueError):
                _check_fields(OP, valid | extra)


class AlongsideHTTPTests(unittest.TestCase):
    def setUp(self):
        c = self.case = test_preserved_http.PreservedHTTPTests()
        self.addCleanup(c.doCleanups)
        c.setUp()
        self.control = c.app.control

    def start(self):
        c = self.case
        c.batch(projects=[c.destination], rights=["execute"])
        self.before = c.visit()
        self.focus = self.control.focus
        self.window = self.control.desktop.session
        self.saved = c.env.identity.settings.path.read_bytes()
        return self.fields()

    def fields(self, project=None):
        c = self.case
        project = project or c.source
        status = c.call(project=project)
        offer = status["alongside"]
        self.assertEqual(set(offer), {"project", "device", "until", "ticket", "expires"})
        self.assertEqual((offer["project"], offer["device"]), (c.destination, c.peer.id))
        self.assertRegex(offer["ticket"], "^[0-9a-f]{32}$")
        self.assertLess(status["serverTime"], offer["expires"])
        self.assertLessEqual(offer["expires"], min(offer["until"], status["serverTime"] + 120_000))
        return c.grant | dict(
            project=project,
            until=status["serverTime"] + 1_800_000,
            ticket=offer["ticket"],
            focus=offer["project"],
            focusUntil=offer["until"],
        )

    def submit(self, fields, *, denied=False):
        return self.case.post(OP, fields, mobile=False, denied=denied)

    def unchanged(self):
        c = self.case
        self.assertIs(self.control.focus, self.focus)
        self.assertIs(self.control.desktop.session, self.window)
        self.assertFalse(c.away.closed.is_set())
        self.assertEqual(c.env.identity.settings.path.read_bytes(), self.saved)
        other = c.call(project=c.destination, mobile=True)
        for field in ("channel", "until", "rights", "trust"):
            self.assertEqual(other[field], self.before[field], field)
        self.assertTrue(other["enabled"] and other["resumed"])
        self.assertEqual(c.hub()["activeTask"], c.other)
        c.adapter.assert_called_once()
        return other

    def test_explicit_approval_only_grant_preserves_both_local_work_and_the_other_window(self):
        c = self.case
        c.submit("等待核对源文件", mobile=False)
        job = c.wait_for("waiting")
        fields = self.start() | dict(rights=["approve"])
        self.assertEqual(fields["focusUntil"], self.before["until"])
        old = self.window.permission
        pc = self.submit(fields)
        self.assertTrue(pc["enabled"] and pc["parked"])
        self.assertFalse(pc["resumed"] or pc["alongside"] or pc["trust"])
        self.assertEqual((pc["until"], pc["device"]), (fields["until"], c.peer.id))
        phone = c.call(mobile=True)
        c.channel = phone["channel"]
        self.assertNotEqual(c.channel, self.before["channel"])
        self.assertEqual(phone["rights"], ["approve"])
        self.assertFalse(phone["desktop"]["selectable"] or phone["desktop"]["lockAccess"])
        self.assertFalse(c.rows(c.hub())[c.source]["ticket"])
        self.assertEqual(phone["inbox"][0]["action"], "approve")
        self.assertEqual(phone["jobs"][0]["id"], job["id"])
        c.denied("pause", paused=True)
        c.call(
            "respond", mobile=True, id=job["id"], request=job["question"]["id"], decision="decline", answer=""
        )
        c.wait_for("done")
        self.unchanged()
        self.assertIs(self.window.permission, old)
        self.assertFalse(c.away.actions)
        c.call("disable")
        self.assertFalse(c.call(mobile=True)["enabled"])
        self.submit(fields, denied=True)
        self.assertNotEqual(fields["ticket"], self.fields()["ticket"])
        self.unchanged()

    def test_phone_cannot_read_or_use_confirmation_and_old_enable_cannot_displace_focus(self):
        c = self.case
        self.assertFalse(c.call()["alongside"])
        fields = self.start()
        observed = c.call()
        self.assertEqual(c.call()["alongside"], observed["alongside"])
        self.assertTrue(c.call(known=observed["rev"])["same"])
        self.assertFalse(c.call(project=c.destination)["alongside"])
        for data in (c.call(mobile=True), c.call(mobile=True, project=c.destination), c.hub()):
            self.assertNotIn("alongside", data)
            self.assertNotIn(fields["ticket"], json.dumps(data))
        c.post(OP, fields, denied=True)
        c.post("enable", c.grant | dict(project=c.source), mobile=False, denied=True)
        c.post("enable", fields, mobile=False, denied=True)
        for bad in (
            dict(minutes=True),
            dict(minutes=99),
            dict(until=ms() - 1),
            dict(until=ms() + 1_801_000),
            dict(rights=[]),
            dict(rights=["admin"]),
            dict(rights=["execute", "execute"]),
            dict(ticket=c.hub(False)["setup"]),
            dict(track=uuid4().hex),
            dict(project=c.unselected),
            dict(project=c.destination),
            dict(focus=c.source),
            dict(focusUntil=fields["focusUntil"] + 1),
        ):
            with self.subTest(change=bad):
                self.submit(self.fields() | bad, denied=True)
                self.assertIsNone(self.control.temporary)
        self.unchanged()

    def test_in_flight_desktop_command_and_its_receipt_survive_enable_and_expiry(self):
        c = self.case
        fields = self.start()
        c.away.release.clear()
        self.addCleanup(c.away.release.set)
        track = uuid4().hex
        c.call(
            "desktop/steer",
            mobile=True,
            project=c.destination,
            channel=self.before["channel"],
            **c.action(self.before["desktop"], text="核对原有批注", track=track),
        )
        self.assertTrue(c.away.invoked.wait(3))
        self.submit(fields)
        source = c.call(mobile=True)
        c.channel = source["channel"]
        self.assertFalse(source["receipts"])
        self.assertEqual(self.unchanged()["receipts"][0]["id"], track)
        c.away.release.set()
        c.project = c.destination
        c.poll(lambda s: s["receipts"][0]["state"] == "confirmed", mobile=True)
        c.project = c.source
        with self.control.lock:
            self.control.temporary.deadline = 0
        self.assertFalse(c.call(mobile=True)["enabled"])
        c.denied("pause", paused=True)
        fresh = self.unchanged()["receipts"][0]
        self.assertEqual((fresh["id"], fresh["state"]), (track, "confirmed"))
        self.assertEqual(c.away.actions, [("steer", "核对原有批注")])

    def test_ending_focus_returns_to_temporary_without_reconnecting_or_losing_its_queue(self):
        c = self.case
        fields = self.start()
        self.submit(fields)
        phone = c.call(mobile=True)
        c.channel = phone["channel"]
        c.call("pause", mobile=True, paused=True)
        queued = c.submit("持续核对原图", queue=True)
        c.call(
            "trust/end",
            project=c.destination,
            mobile=True,
            channel=self.before["channel"],
            id=self.before["trust"]["id"],
            confirm=True,
        )
        self.assertTrue(c.away.closed.wait(3))
        after = c.original(phone, parked=False)
        self.assertEqual(after["jobs"][0]["id"], queued)
        self.assertFalse(c.hub()["activeTask"] or c.away.actions)
        self.assertFalse(c.call()["alongside"])
        self.assertFalse(c.call(project=c.unselected)["alongside"])
        c.adapter.assert_called_once()
        c.call("cancel", mobile=True, id=queued)

    def test_duplicate_submissions_for_two_projects_can_create_only_one_grant(self):
        c = self.case
        fields = self.start()
        second = self.fields(c.unselected)
        self.assertEqual(self.fields()["ticket"], fields["ticket"])
        self.assertNotEqual(fields["ticket"], second["ticket"])
        sync = threading.Barrier(3, timeout=6)

        def attempt(body):
            sync.wait()
            return c.request(BASE + OP, data=body, headers=c.headers)[0]

        with ThreadPoolExecutor(max_workers=3) as pool:
            codes = list(pool.map(attempt, [fields, fields, second]))
        self.assertEqual(codes.count(200), 1)
        self.assertTrue(all(code in REJECTED or code == 200 for code in codes))
        project = c.hub()["temporaryProject"]
        self.assertIn(project, (c.source, c.unselected))
        self.assertFalse(c.call()["alongside"] or c.call(project=c.unselected)["alongside"])
        c.call("disable", project=project)
        self.submit(fields, denied=True)
        self.submit(second, denied=True)
        self.assertIsNone(self.control.temporary)
        self.unchanged()

    def test_expired_review_or_focus_never_falls_back_to_old_enable(self):
        c = self.case
        old = self.start()
        for field in ("deadline", "expires"):
            with self.control.lock:
                cache = self.control.alongside.offers
                cache[c.source] = replace(cache[c.source], **{field: 0})
            self.submit(old, denied=True)
            fresh = self.fields()
            self.assertNotEqual(old["ticket"], fresh["ticket"])
            old = fresh
        self.unchanged()
        with self.control.lock:
            self.focus.deadline = 0
        self.submit(old, denied=True)
        self.assertIsNone(self.control.temporary)
        self.assertFalse(c.call()["alongside"])
        self.assertTrue(c.away.closed.wait(3))
        self.assertFalse(c.away.actions)

    def test_other_approved_device_cannot_claim_the_offer(self):
        c = self.case
        tablet = c.env.net.network.peers[1]
        c.ok("/api/remote/approve", data=dict(account=c.scope.stamp, mode="device", device=tablet.id))
        fields = self.start()
        self.submit(fields | dict(device=tablet.id), denied=True)
        self.assertFalse(c.call()["enabled"])
        self.unchanged()

    def test_ending_and_resuming_same_project_and_device_retires_old_review(self):
        c = self.case
        fields = self.start()
        c.call("trust/end", project=c.destination, id=self.before["trust"]["id"], confirm=True)
        self.assertTrue(c.away.closed.wait(3))
        self.assertFalse(c.call()["alongside"])
        self.submit(fields, denied=True)
        new = c.visit()
        self.assertNotEqual(self.before["channel"], new["channel"])
        self.submit(fields | dict(focusUntil=new["until"]), denied=True)
        self.assertFalse(self.control.temporary)
        self.assertNotEqual(self.fields()["ticket"], fields["ticket"])

    def test_reapproving_same_device_cannot_reuse_review_even_after_a_new_trust(self):
        c = self.case
        fields = self.start()
        c.ok("/api/remote/revoke", data={"device": c.peer.id})
        c.ok("/api/remote/approve", data=dict(account=c.scope.stamp, mode="device", device=c.peer.id))
        c.reconnect()
        self.assertFalse(c.call()["alongside"])
        self.assertFalse(c.hub()["projects"])
        self.assertTrue(c.away.closed.wait(3))
        c.adapter.assert_called_once()
        c.adapter.reset_mock()
        c.away = c.next_window(c.other)
        fresh = self.start()
        self.assertNotEqual(fresh["ticket"], fields["ticket"])
        self.submit(fresh | dict(ticket=fields["ticket"]), denied=True)
        self.assertFalse(self.control.temporary)
        self.submit(fresh)
        self.unchanged()

    def test_window_connection_cycle_invalidates_even_a_review_without_a_window(self):
        c = self.case
        c.batch(projects=[c.destination])
        rule = c.call(project=c.destination, mobile=True)["trust"]
        focus = c.post(
            "trust/resume", dict(project=c.destination, id=rule["id"], nonce=uuid4().hex, confirm=True)
        )
        old = self.fields()
        self.assertFalse(self.control.desktop.session)
        c.visit()
        bound = self.fields()
        self.assertNotEqual(old["ticket"], bound["ticket"])
        c.call("desktop/disconnect", project=c.destination, task=c.other, confirm=True)
        self.assertTrue(c.away.closed.wait(3))
        self.submit(old, denied=True)
        self.submit(bound, denied=True)
        self.assertFalse(self.control.temporary)
        self.submit(self.fields())
        self.assertEqual(c.call(project=c.destination, mobile=True)["channel"], focus["channel"])
        self.assertFalse(self.control.desktop.session)
        c.adapter.assert_called_once()

    def test_new_trust_in_target_invalidates_pending_review_even_after_revoke(self):
        c = self.case
        fields = self.start()
        c.batch(projects=[c.source])
        self.assertFalse(c.call()["alongside"])
        self.submit(fields, denied=True)
        self.assertFalse(c.call()["enabled"])
        c.call("trust/forget", id=c.call()["trust"]["id"], confirm=True)
        self.submit(fields, denied=True)
        self.assertNotEqual(self.fields()["ticket"], fields["ticket"])
        self.assertIs(self.control.desktop.session, self.window)

    def test_changed_root_or_peer_label_requires_a_fresh_local_review(self):
        c = self.case
        fields = self.start()
        with patch.dict(c.view.roots, {c.source: c.view.roots[c.unselected]}):
            self.submit(fields, denied=True)
        self.assertIsNone(self.control.temporary)
        fields = self.fields()
        net = c.env.net.network
        peer = replace(c.peer, name="另一台演示设备")
        with patch.object(c.env.net, "network", replace(net, peers=(peer, *net.peers[1:]))):
            self.submit(fields, denied=True)
        self.assertIsNone(self.control.temporary)
        self.unchanged()

    def test_control_rechecked_after_slow_device_lookup_when_focus_expires(self):
        c = self.case
        fields = self.start()
        fetch = c.app.remote.approved_grant

        def after_fetch(device):
            approved = fetch(device)
            with self.control.lock:
                self.focus.deadline = 0
            return approved

        with patch.object(c.app.remote, "approved_grant", side_effect=after_fetch):
            self.submit(fields, denied=True)
        self.assertFalse(c.call()["enabled"] or c.hub()["activeProject"])
        self.assertTrue(c.away.closed.wait(3))
        self.assertFalse(c.away.actions)
