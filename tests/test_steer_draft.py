"""Browser-only steering drafts. Real HTTP, synthetic identities and desktops."""

import json
import unittest
from dataclasses import replace

from server.media import key
from tests import test_preserved_http


class DraftScopeTests(unittest.TestCase):
    def setUp(self):
        c = self.case = test_preserved_http.PreservedHTTPTests()
        self.addCleanup(c.doCleanups)
        c.setUp()

    def select(self):
        c = self.case
        c.post("trust/switch", c.choice())
        c.wait(lambda d: d["lockReady"])
        return c.call(mobile=True)

    def test_scope_survives_only_normal_switches_and_never_authorizes_an_operation(self):
        c = self.case
        c.batch()
        self.assertNotIn("draftScope", c.call(mobile=True))
        first = self.select()
        marker = first["draftScope"]
        self.assertRegex(marker, "^[0-9a-f]{24}$")
        for read in (c.hub(), c.hub(False), c.call(), c.call("summary", mobile=True)):
            self.assertNotIn(marker, json.dumps(read))
        c.denied("desktop/suspend", channel=marker, **c.action(first["desktop"]))
        c.denied("desktop/suspend", draftScope=marker, **c.action(first["desktop"]))
        self.assertNotEqual(c.visit()["draftScope"], marker)
        self.assertNotIn("draftScope", c.call(mobile=True))
        again = self.select()
        self.assertNotEqual(first["channel"], again["channel"])
        self.assertNotEqual(first["trust"]["id"], again["trust"]["id"])
        self.assertEqual(marker, again["draftScope"])
        self.assertNotIn(marker, c.env.identity.settings.path.read_text("utf-8"))
        self.assertFalse(c.window.actions or c.away.actions)

    def test_temporary_draft_bound_to_original_grant_and_session(self):
        c = self.case
        c.prepare()
        first = self.select()
        c.visit()
        self.assertNotIn("draftScope", c.call(mobile=True))
        second = self.select()
        self.assertEqual(first["draftScope"], second["draftScope"])
        c.reconnect()
        other = c.call(mobile=True)
        self.assertEqual(first["channel"], other["channel"])
        self.assertNotEqual(first["draftScope"], other["draftScope"])
        self.assertNotEqual(second["rev"], other["rev"])
        self.assertFalse(c.window.actions or c.away.actions)

    def test_new_rule_even_with_identical_dates_or_a_changed_scope_drops_the_draft(self):
        c = self.case
        c.batch()
        before = self.select()
        settings = c.env.identity.settings
        for change in ({}, {"rights": ("execute",)}, {"until": before["trust"]["until"] + 1000}):
            c.visit()
            old = settings.trusted(c.scope.principal)[c.source]
            current = replace(old, id=key("replacement", old.id), **change)
            settings.change_trust(c.scope.principal, c.source, old, current)
            after = self.select()
            self.assertNotEqual(before["draftScope"], after["draftScope"])
            before = after
        self.assertFalse(c.window.actions or c.away.actions)

    def test_toggling_temporary_desktop_permission_away_and_back_invalidates_prior_scope(self):
        c = self.case
        c.prepare()
        first = self.select()
        c.visit()
        c.access(False)
        c.access(True)
        after = self.select()
        self.assertEqual(first["channel"], after["channel"])
        self.assertNotEqual(first["draftScope"], after["draftScope"])
        self.assertFalse(c.window.actions or c.away.actions)

    def test_manually_ending_an_active_lease_ends_continuity(self):
        c = self.case
        c.batch()
        first = self.select()
        c.call("trust/end", mobile=True, channel=first["channel"], id=first["trust"]["id"], confirm=True)
        self.assertNotIn("draftScope", c.call(mobile=True))
        self.assertNotEqual(first["draftScope"], self.select()["draftScope"])
        self.assertFalse(c.window.actions or c.away.actions)
