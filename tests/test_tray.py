"""Tray actions use fake callbacks. The live shell integration is explicitly opt-in."""

import os
import queue
import sys
import unittest

from server.tray import NIN_SELECT, WM_TRAY, Tray


class TrayTests(unittest.TestCase):
    def setUp(self):
        self.events = queue.Queue()
        self.url = "http://127.0.0.1:40000/"
        self.tray = Tray(self.url, self.events.put, lambda: self.events.put("exit"))
        self.addCleanup(self.tray.close)

    def test_menu_targets_are_local_and_fixed(self):
        for number, target in ((1, ""), (2, "#phone"), (3, "#settings")):
            self.tray._choose(number)
            self.assertEqual(self.events.get(timeout=1), self.url + target)
        self.tray._choose(4)
        self.assertEqual(self.events.get(timeout=1), "exit")
        self.tray._choose(17)
        self.tray.close()
        self.tray._choose(1)
        self.assertTrue(self.events.empty())

    @unittest.skipUnless(
        sys.platform == "win32" and os.environ.get("ORBIT_TRAY_TEST") == "1", "needs a desktop shell"
    )
    def test_notification_area(self):
        self.tray.start()
        self.assertTrue(self.tray.ready.wait(4))
        self.assertTrue(self.tray.visible)
        self.assertTrue(self.tray._api.post(self.tray._window, WM_TRAY, 0, NIN_SELECT))
        self.assertEqual(self.events.get(timeout=2), self.url)
        self.tray.close()
        self.assertFalse(self.tray._thread.is_alive())
        self.assertIsNone(self.tray._window)
        self.assertFalse(self.tray.visible)
