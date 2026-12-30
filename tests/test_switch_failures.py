"""Simulated failure before committing a desktop switch must preserve the source."""

import threading
import unittest
from unittest.mock import patch

from tests import test_hub_http
from tests.test_control_http import BASE


class SwitchFailureTests(unittest.TestCase):
    def setUp(self):
        case = self.case = test_hub_http.HubHTTPTests()
        self.addCleanup(case.doCleanups)
        case.setUp()
        case.batch(projects=[case.destination])
        case.temporary()
        case.post("trust/switch", case.choice())
        case.wait(lambda d: d["lockReady"])
        self.c = case.app.control
        self.old = self.c.lease
        self.original = self.c.desktop.session
        self.prefs = case.env.identity.settings
        self.saved = self.prefs.path.read_bytes()
        self.offer = case.choice(case.destination, case.other)

    def check_unchanged(self):
        case = self.case
        self.assertEqual(self.prefs.path.read_bytes(), self.saved)
        self.assertIs(self.c.lease, self.old)
        self.assertIsNone(self.c.parked)
        self.assertIs(self.c.desktop.session, self.original)
        self.assertTrue(self.original.valid())
        self.assertFalse(case.window.closed.is_set() or case.window.actions)
        self.assertEqual(case.call(mobile=True)["channel"], self.old.channel)
        self.assertEqual(case.hub()["activeTask"], case.task)
        self.assertEqual(case.adapter.call_count, 1)

    def test_failed_commit_keeps_window_and_does_not_leak_a_blocked_worker(self):
        case = self.case
        staged = []
        prepare = self.c.desktop.prepare

        def capture(*args, **kwargs):
            row, thread = prepare(*args, **kwargs)
            staged.append(thread)
            return row, thread

        with (
            patch.object(self.c.desktop, "prepare", side_effect=capture),
            patch.object(self.prefs, "_commit", side_effect=OSError("storage not available")),
        ):
            code, _, _ = case.request(
                BASE + "trust/switch", data=self.offer, headers=case.headers, **case.phone
            )
            self.assertEqual(code, 503)
        self.assertEqual(len(staged), 1)
        staged[0].join(3)
        self.assertFalse(staged[0].is_alive())
        self.check_unchanged()
        case.post("trust/switch", self.offer, denied=True)

    def test_cannot_start_target_reader_preserves_the_original_reader(self):
        start = threading.Thread.start

        def limited(thread):
            if thread.name == "orbit-desktop":
                raise RuntimeError("reader unavailable")
            return start(thread)

        with patch.object(threading.Thread, "start", limited):
            self.case.post("trust/switch", self.offer, denied=True)
        self.check_unchanged()

    def test_toggle_lock_permission_invalidates_offer_even_if_restored(self):
        case = self.case
        case.access(False)
        case.access(True)
        case.wait(lambda d: d["lockReady"])
        case.post("trust/switch", self.offer, denied=True)
        self.check_unchanged()
        self.assertNotEqual(self.offer["ticket"], case.choice(case.destination, case.other)["ticket"])
