"""Readiness is an observation only. It never runs a desktop control or submits a prompt."""

import json
import unittest
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import patch

from server.desktop_hub import readiness
from tests import test_hub_http


class ReadinessTests(unittest.TestCase):
    def test_local_listener_is_not_a_phone_confirmation(self):
        desk = SimpleNamespace(supported=False, selectable=None, lock_lease=None)
        c = SimpleNamespace(app=SimpleNamespace(outside=None), desktop=desk)
        self.assertEqual(
            readiness(c, None, None, None, {}),
            dict(installed=False, listener=False, selectable=False, lockAccess=False, desktop=None),
        )
        c.app.outside = object()
        self.assertTrue(readiness(c, None, None, None, {})["listener"])
        self.assertIsNone(readiness(c, None, None, None, {})["desktop"])

    def test_drop_observations_for_a_different_binding_or_inactive_state(self):
        a, b = object(), object()
        desk = SimpleNamespace(supported=True, selectable=a, lock_lease=a)
        c = SimpleNamespace(app=SimpleNamespace(outside=None), desktop=desk)
        row = SimpleNamespace(lease=b, mobile=False)
        data = dict(
            state="ready",
            condition="locked",
            lockReady=True,
            capabilities=["steer", "approve", "unknown"],
            token="not-for-display",
            approval={"detail": "demo operation"},
            note="opaque note",
        )
        self.assertIsNone(readiness(c, True, a, row, data)["desktop"])
        row.lease = a
        observed = readiness(c, True, a, row, data)
        self.assertTrue(observed["listener"])
        self.assertEqual(
            observed["desktop"],
            dict(
                state="ready",
                condition="locked",
                lockReady=True,
                mobile=False,
                capabilities=["steer", "approve"],
            ),
        )
        for state in ("sending", "checking", "ended", "unexpected"):
            info = readiness(c, True, a, row, dict(data, state=state, condition="private marker"))
            self.assertFalse(info["desktop"]["lockReady"] or info["desktop"]["capabilities"])
            self.assertNotIn("private marker", json.dumps(info))
        desk.lock_lease = b
        self.assertFalse(readiness(c, True, a, row, data)["desktop"]["lockReady"])


class ReadinessHTTPTests(unittest.TestCase):
    base = test_hub_http.HubHTTPTests
    request, ok, login_phone, approve = base.request, base.ok, base.login_phone, base.approve
    setUp, call, wait, poll = base.setUp, base.call, base.wait, base.poll
    hub, post, setup_fields, batch = base.hub, base.post, base.setup_fields, base.batch
    choice, switch, reconnect = base.choice, base.switch, base.reconnect
    rows, turns = staticmethod(base.rows), staticmethod(base.turns)

    def test_repeated_read_never_binds_or_operates_a_window(self):
        self.batch()
        with (
            patch.object(self.app.control.desktop, "prepare", side_effect=AssertionError),
            patch.object(self.app.control.desktop, "activate", side_effect=AssertionError),
        ):
            for mobile in (True, False, True):
                data = self.hub(mobile)["readiness"]
                self.assertTrue(data["installed"])
                self.assertIsNone(data["desktop"])
                self.assertFalse(data["selectable"] or data["lockAccess"])
        self.assertFalse(self.window.actions)
        self.assertIsNone(self.app.control.lease)

    def test_locked_restricted_session_is_readable_only_by_the_bound_device(self):
        self.batch(rights=["execute"])
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        current = self.hub()["readiness"]
        self.assertTrue(current["selectable"] and current["lockAccess"] and current["desktop"]["lockReady"])
        self.assertNotIn("approve", current["desktop"]["capabilities"])
        self.assertNotIn("suspend", current["desktop"]["capabilities"])
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        other = self.hub()["readiness"]
        self.assertFalse(other["selectable"] or other["lockAccess"] or other["desktop"])
        self.assertTrue(self.hub(mobile=False)["readiness"]["desktop"]["lockReady"])
        self.assertFalse(self.window.actions)
