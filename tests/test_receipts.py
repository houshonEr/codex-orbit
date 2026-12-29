"""Receipt lifetimes and matching, without a real Codex process or device."""

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from server.receipts import MAX_AGE, TRACKED, Deliveries, reference


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.book = Deliveries()
        self.job = SimpleNamespace(item={"id": "job", "point": "task"}, revoked=False)

    def submit(self, op="steer", match="query", channel="phone", project="alpha", track=""):
        row = self.book.prepare(op, dict(channel=channel, project=project), track)
        self.book.submitted(row, job=self.job, match=match)
        return row

    def test_read_only_fields_and_ids(self):
        for op in TRACKED:
            data = dict(track="a" * 32, nonce="b" * 32)
            self.assertEqual(reference(op, data), "a" * 32)
            self.assertEqual(data, {"nonce": "b" * 32})
            self.assertEqual(reference(op, data), "")
        for bad in (False, None, [], "", "AB" * 16, "a" * 31, "a" * 33, "X" * 32, "b" * 32):
            with self.assertRaises(ValueError):
                reference("steer", dict(track=bad, nonce="B" * 32))
        for op in ("hub", "status", "preview", "enable", "trust/batch", "trust/switch"):
            with self.assertRaises(ValueError):
                reference(op, dict(track="a" * 32))
        row = self.submit()
        self.assertEqual(set(row.display()), {"id", "op", "task", "state", "created", "updated"})
        self.assertTrue(all(x not in str(row.display()) for x in ("job", "query", "phone", "alpha")))

    def test_late_steer_acknowledgements_settle_only_the_matching_submission(self):
        a = self.submit(match="first")
        b = self.submit(match="second")
        c = self.submit(match="third")
        self.book.observe(self.job, "steered", dict(id="unknown", accepted=True))
        self.book.observe(self.job, "steered", dict(id="second", accepted=False))
        self.assertEqual([a.state, b.state, c.state], ["pending", "failed", "pending"])
        self.book.observe(self.job, "steered", dict(id="first", accepted=True))
        self.book.observe(self.job, "steered", dict(id="second", accepted=True))
        self.book.observe(self.job, "steered", dict(id="third", accepted=None))
        self.assertEqual([a.state, b.state, c.state], ["confirmed", "failed", "uncertain"])

    def test_resolving_a_card_is_not_confirmation_that_our_reply_was_sent(self):
        a = self.submit("respond", "first")
        b = self.submit("respond", "second")
        self.book.observe(self.job, "resolved", dict(id="first"))
        self.book.observe(self.job, "resolved", dict(id="second", sent=True))
        self.book.observe(self.job, "resolved", dict(id="first", sent=True))
        self.assertEqual([a.state, b.state], ["received", "confirmed"])

    def test_interruption_waits_for_the_end_event(self):
        suspend = self.submit("suspend")
        steer = self.submit()
        self.book.observe(self.job, "progress", {"text": "confirmed"})
        self.assertEqual(suspend.state, "pending")
        self.book.observe(self.job, "end", {"state": "interrupted"})
        self.assertEqual([suspend.state, steer.state], ["confirmed", "uncertain"])
        second = self.submit("interrupt")
        self.job.revoked = True
        self.book.observe(self.job, "end", {"state": "interrupted"})
        self.assertEqual(second.state, "uncertain")

    def test_queue_admission_and_actual_start_are_different(self):
        row = self.submit("send")
        self.assertEqual(row.state, "received")
        self.book.observe(self.job, "running", dict(task="new"))
        self.assertEqual(row.task, "new")
        self.assertEqual(row.state, "confirmed")
        cancelled = self.submit("send")
        self.book.observe(self.job, "end", dict(state="cancelled"))
        self.assertEqual(cancelled.state, "failed")
        self.assertEqual(row.state, "confirmed")

    def test_expiration_is_independent_of_later_updates_and_does_not_reopen_an_old_reference(self):
        with patch("server.receipts.time.monotonic", return_value=0):
            row = self.submit(track="c" * 32)
            with self.assertRaises(ValueError):
                self.submit(project="beta", track=row.id)
            self.submit(channel="other", track=row.id)
        with patch("server.receipts.time.monotonic", return_value=MAX_AGE):
            self.book.prune()
            self.assertFalse(self.book.items)
            replacement = self.submit(track=row.id)
            row.settle("confirmed")
            self.assertEqual(replacement.state, "pending")
            self.assertEqual(self.book.for_project("alpha", "phone"), [replacement.display()])

    def test_retention_is_bounded_and_scoped_by_channel_and_project(self):
        for _ in range(300):
            self.submit()
        last = self.submit()
        self.assertEqual(len(self.book.items), 256)
        visible = self.book.for_project("alpha", "phone")
        self.assertEqual(len(visible), 24)
        self.assertEqual(visible[0], last.display())
        self.assertFalse(self.book.for_project("alpha", ""))
        peer = self.submit(channel="computer")
        self.submit(project="removed", channel="computer")
        self.book.prune({"alpha"})
        self.book.clear("phone")
        self.assertEqual(list(self.book.items), [peer])
        self.book.clear()
        self.assertFalse(self.book.items)
