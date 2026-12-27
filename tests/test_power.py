"""All routine tests use an in-memory power driver, even on a real laptop."""

import threading
import time
import unittest

from server.power import Awake


class PowerFixture:
    def __init__(self):
        self.connected = True
        self.failed = False
        self.calls = []
        self.released = threading.Event()

    def plugged_in(self):
        return self.connected

    def request(self, hold):
        self.calls.append((threading.get_ident(), hold))
        if not hold:
            self.released.set()
        return not self.failed


class PowerTests(unittest.TestCase):
    def setUp(self):
        self.power = PowerFixture()
        self.awake = Awake(self.power, interval=0.01)
        self.addCleanup(self.awake.close)

    def test_no_auto_start_and_only_bounded_requests(self):
        self.assertFalse(self.awake.info()["until"])
        for value in (True, [], None, -1, 2, 1.0, 99, "4"):
            with self.subTest(v=value), self.assertRaises(ValueError):
                self.awake.set(value)
        self.assertFalse(self.power.calls)

    def test_set_clear_same_thread_and_stop(self):
        value = self.awake.set(4)
        self.assertAlmostEqual(value["until"] / 1000 - time.time(), 14400, delta=2)
        self.assertFalse(self.awake.set(0)["until"])
        self.assertEqual(self.power.calls, [(self.power.calls[0][0], val) for val in (True, False)])
        self.awake.set(1)
        self.awake.close()
        self.assertEqual(self.power.calls[-1][1], False)
        with self.assertRaises(ValueError):
            self.awake.set(8)

    def test_battery_and_unplug(self):
        self.power.connected = False
        self.assertEqual(self.awake.set(4)["error"], "power")
        self.assertFalse(self.power.calls)
        self.power.connected = True
        self.assertTrue(self.awake.set(1)["until"])
        self.power.connected = False
        self.assertTrue(self.power.released.wait(timeout=1))
        self.assertFalse(self.awake.info()["until"])

    def test_unsupported_failed_and_elapsed(self):
        with self.assertRaises(ValueError):
            Awake(None).set(1)
        self.power.failed = True
        self.assertEqual(self.awake.set(8)["error"], "failed")
        self.power.failed = False
        self.awake._run(0.03)
        self.assertFalse(self.awake.info()["until"])
        self.assertEqual(self.power.calls[-1][1], False)
