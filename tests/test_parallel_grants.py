"""Two control grants, one synthetic account. No listener, CLI or desktop window."""

import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

from server.codex import CodexError, Identity, Scope
from server.control import Control, Job, Lease
from server.control_target import live_target, project_identity
from server.media import key
from server.relay import ms
from server.remote import Remote
from server.settings import DAY, DesktopTrust, Settings

OWNER, PHONE, A, B = map(key, ("sample", "phone", "temporary", "trusted"))


class ParallelGrantTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        home = root / "home"
        home.mkdir()
        self.scope = Scope(Identity(OWNER, "sample", "", ""), frozenset(), frozenset({A, B}))
        self.settings = Settings()
        self.settings.grant(OWNER, PHONE, "device")
        accounts = SimpleNamespace(current=lambda: self.scope, settings=self.settings)
        self.remote = Remote(accounts, net=object())
        self.grant = self.remote._grant(SimpleNamespace(id=PHONE))
        self.devices = [dict(id=PHONE, name="sample", os="test")]
        self.view = SimpleNamespace(
            manifest=dict(view=self.scope.stamp, projects=[dict(id=p, name=p) for p in (A, B)], tasks=[]),
            details={},
            roots={A: root / "alpha", B: root / "beta"},
        )
        app = SimpleNamespace(
            accounts=accounts,
            stopping=threading.Event(),
            board=SimpleNamespace(reader=SimpleNamespace(home=home), account=lambda scope: self.view),
            remote=self.remote,
        )
        self.enterContext(patch("server.desktop.available", return_value=True))
        self.enterContext(patch("server.control.ControlEngine", side_effect=AssertionError))
        self.c = Control(app, root)
        self.c.owner = OWNER
        self.enterContext(patch.object(self.c, "_devices", return_value=self.devices))
        self.rules = {}
        now = ms()
        for pid, path in self.view.roots.items():
            path.mkdir()
            identity = project_identity(app, self.scope, self.view, pid)
            rule = self.rules[pid] = DesktopTrust(
                key("rule", pid),
                PHONE,
                "device",
                self.c._root_key(identity),
                ("execute", "approve", "interrupt") if pid == A else ("execute", "interrupt"),
                now,
                now + 30 * DAY,
            )
            lease = Lease(
                self.grant,
                pid,
                identity,
                frozenset(rule.rights),
                time.monotonic() + 600,
                now + 600000,
                trust=rule if pid == B else None,
                selectable=True,
                lock_access=True,
            )
            if pid == A:
                self.temp = self.c.temporary = lease
            else:
                self.focus = self.c.focus = lease
        self.settings.add_trust(OWNER, {}, self.rules)

    def sync(self):
        with self.c.lock:
            self.c._sync(self.scope, self.view)

    def review(self, action="revoke", projects=(B,)):
        with self.c.lock:
            data = self.c.policy.read(self.scope, self.view, self.devices)
        return dict(
            ticket=data["ticket"],
            action=action,
            projects=list(projects),
            device=PHONE,
            confirm=True,
            days=90 if action == "renew" else 0,
            remove=["interrupt"] if action == "restrict" else [],
        )

    def apply(self, request):
        with self.c.lock:
            self.c.policy.apply(request, self.scope, self.view, self.devices, self.grant)

    def call(self, op, fields, grant=None):
        return self.c.act(op, fields, self.scope, self.view, grant, lambda: True)

    def permission(self, lease, op="native/allow", allowed=True):
        return self.call(
            op,
            dict(
                project=lease.project,
                device=PHONE,
                until=lease.until,
                allowed=allowed,
                confirm=True,
                nonce=uuid4().hex,
                channel=self.c.channel,
            ),
        )

    def preview(self):
        return self.call(
            "preview",
            dict(
                project=A,
                channel=self.temp.channel,
                prompt="sample",
                queue=True,
                mode="new",
                task="",
                write=False,
                effort="",
                model="",
                upload="",
                image="",
            ),
            self.grant,
        )

    def queued(self):
        self.c.paused.add(A)
        preview = self.preview()
        fields = dict(
            project=A, channel=self.temp.channel, ticket=preview["ticket"], confirm=True, track=uuid4().hex
        )
        self.call("send", fields, self.grant)
        return fields

    def test_trust_editor_excludes_parked_temporary_authority_even_in_mixed_batches(self):
        with self.c.lock:
            data = self.c.policy.read(self.scope, self.view, self.devices)
        rules = {row["project"]: row for row in data["rules"]}
        self.assertTrue(rules[A]["temporary"] and rules[B]["active"])
        self.assertFalse(rules[A]["active"] or rules[B]["temporary"])
        self.assertFalse(rules[A]["canRenew"] or rules[B]["canRenew"])
        for action in ("restrict", "renew", "revoke"):
            for projects in ((A,), (B, A)):
                with self.subTest(action=action, projects=projects), self.assertRaises(CodexError):
                    self.apply(self.review(action, projects))
        self.assertEqual(self.settings.trusted(OWNER), self.rules)
        self.assertIs(self.c.parked, self.temp)
        self.assertIs(self.c.lease, self.focus)

    def test_ending_parked_lease_invalidates_an_open_review_of_the_other_project(self):
        request = self.review()
        with self.c.lock:
            self.c._disable(self.temp)
        with self.assertRaises(CodexError):
            self.apply(request)
        self.assertEqual(self.settings.trusted(OWNER), self.rules)
        self.assertIs(self.c.focus, self.focus)

    def test_revoking_focus_preserves_pending_send_draft_channel_and_deduplication(self):
        self.permission(self.temp)
        sent = self.queued()
        draft = self.preview()
        queued = self.c.queue[0]
        before = self.call("status", dict(project=A), self.grant)
        self.assertTrue(before["parked"])
        self.assertEqual([r["id"] for r in before["receipts"]], [sent["track"]])
        self.apply(self.review())
        self.assertEqual(self.settings.trusted(OWNER), {A: self.rules[A]})
        self.assertIsNone(self.c.focus)
        self.assertIsNone(self.c.parked)
        self.assertIs(self.c.lease, self.temp)
        self.assertIs(self.c.links.allowed, self.temp)
        self.assertIs(self.c.drafts[draft["ticket"]].lease, self.temp)
        after = self.call("send", sent, self.grant)
        self.assertFalse(after["parked"])
        self.assertEqual(self.c.queue, [queued])
        for field in ("channel", "until", "rights", "paused", "jobs", "receipts"):
            self.assertEqual(before[field], after[field])

    def test_native_and_desktop_permissions_are_scoped_to_the_addressed_lease(self):
        with self.assertRaises(ValueError):
            self.permission(self.focus)
        self.assertTrue(self.permission(self.temp)["live"]["nativeAllowed"])
        self.assertIs(self.c.links.allowed, self.temp)
        for op in ("desktop/locked", "desktop/allow"):
            self.permission(self.temp, op, False)
        self.assertFalse(self.temp.selectable or self.temp.lock_access)
        self.assertIs(self.c.desktop.selectable, self.focus)
        self.assertIs(self.c.desktop.lock_lease, self.focus)
        self.assertEqual(self.settings.trusted(OWNER), {B: self.rules[B]})
        self.assertIs(self.c.links.allowed, self.temp)
        self.assertIn(self.preview()["ticket"], self.c.drafts)
        with self.c.lock:
            self.c._disable(self.focus)
        self.assertIsNone(self.c.desktop.selectable)
        self.assertIsNone(self.c.desktop.lock_lease)
        self.assertFalse(self.permission(self.temp, allowed=False)["live"]["nativeAllowed"])

    def test_expiring_parked_grant_detaches_its_worker_without_disturbing_focused_desktop(self):
        self.permission(self.temp)
        pc_receipts = self.c.receipts.copy()
        self.queued()
        draft = self.preview()
        spec = self.c.drafts[draft["ticket"]].spec
        job = self.c.active[A] = Job(
            spec,
            None,
            dict(id=key("attach"), mode="attach", state="running"),
            self.c.channel,
            engine=Mock(),
            attached_by=self.temp,
        )
        window = self.c.desktop.session = SimpleNamespace(lease=self.focus, delivery=None, wake=Mock())
        self.temp.deadline = 0
        self.sync()
        self.assertIsNone(self.c.temporary)
        self.assertIs(self.c.lease, self.focus)
        self.assertIs(self.c.desktop.session, window)
        window.wake.set.assert_not_called()
        self.assertIsNone(self.c.links.allowed)
        self.assertFalse(self.c.queue or self.c.drafts or self.c.deliveries.items)
        self.assertEqual(self.c.receipts, pc_receipts)
        job.engine.detach.assert_called_once()
        job.engine.interrupt.assert_not_called()

    def test_both_clock_limits_expire_in_one_sync_without_promoting_a_stale_grant(self):
        self.queued()
        self.temp.until = ms()
        self.focus.deadline = 0
        self.sync()
        self.assertIsNone(self.c.temporary)
        self.assertIsNone(self.c.focus)
        self.assertIsNone(self.c.lease)
        self.assertFalse(self.c.queue or self.c.receipts or self.c.deliveries.items)
        self.assertEqual(self.settings.trusted(OWNER), self.rules)

    def test_external_restriction_of_focused_rule_does_not_inherit_temporary_rights(self):
        old = self.rules[B]
        self.settings.change_trust(OWNER, B, old, replace(old, id=key("restricted"), rights=("execute",)))
        self.sync()
        self.assertIsNone(self.c.focus)
        self.assertIs(self.c.lease, self.temp)
        self.assertIsNone(self.c._access(B, self.grant))
        self.assertEqual(self.c._access(A, self.grant).rights, frozenset(self.rules[A].rights))

    def test_worker_requires_exact_identity_project_and_device_generation(self):
        draft = self.preview()
        spec = self.c.drafts[draft["ticket"]].spec
        self.assertTrue(self.c._valid(spec, self.temp))
        self.assertFalse(self.c._valid(dict(spec, project=B), self.temp))
        self.assertFalse(self.c._valid(spec, replace(self.temp)))
        self.assertFalse(self.c._valid(spec, self.focus))
        self.remote.suspend()
        self.assertFalse(self.c._valid(spec, self.temp))
        self.sync()
        self.assertIsNone(self.c.temporary)
        self.assertIsNone(self.c.focus)
        self.assertFalse(self.c.drafts)

    def test_worker_can_validate_while_switch_is_awaiting_the_trust_commit(self):
        with self.c.lock:
            self.c._disable(self.focus)
        task, thread = key("task"), key("thread")
        self.scope = replace(self.scope, threads=frozenset({thread}))
        turn = dict(id=task, thread=thread, project=B, state="running", updated=1, number=1, title="sample")
        self.view.manifest["tasks"] = [turn]
        self.view.details[task] = turn
        selection = live_target(self.c.app, self.scope, self.view, B, task)
        draft = self.preview()
        spec = self.c.drafts[draft["ticket"]].spec
        reviewing, proceed = threading.Event(), threading.Event()
        commit = self.remote.bind_trust

        def hold_commit(*args):
            reviewing.set()
            if not proceed.wait(5):
                raise AssertionError("Switch blocked the existing worker")
            return commit(*args)

        def switch():
            with self.c.lock:
                self.c._resume_trust(
                    dict(project=B, id=self.rules[B].id),
                    self.scope,
                    self.view,
                    self.grant,
                    replacing=self.temp,
                    selection=selection,
                    across=True,
                )

        # The switch holds Control.lock. The independent worker's validity
        # callback must not see a gap in the original grant at any stage.
        with (
            patch.object(self.c.desktop, "prepare", return_value=(None, None)),
            patch.object(self.remote, "bind_trust", side_effect=hold_commit),
            ThreadPoolExecutor(max_workers=1) as pool,
        ):
            future = pool.submit(switch)
            try:
                self.assertTrue(reviewing.wait(3))
                self.assertTrue(self.c._valid(spec, self.temp))
                self.assertIsNone(self.c.focus)
            finally:
                proceed.set()
            future.result(timeout=3)
        self.assertIs(self.c.parked, self.temp)
        self.assertTrue(self.c._valid(spec, self.temp))
        self.assertTrue(self.c._valid(selection, self.c.focus))
        with self.c.lock:
            self.c._disable(self.c.focus)
        self.assertIs(self.c.lease, self.temp)
        self.assertTrue(self.c._valid(spec, self.temp))
        self.assertIs(self.c.drafts[draft["ticket"]].lease, self.temp)

    def test_account_change_clears_both_authorities_and_original_channel_state(self):
        self.permission(self.temp)
        self.queued()
        self.preview()
        old_channel = self.c.channel
        self.scope = replace(self.scope, identity=replace(self.scope.identity, principal=key("other")))
        self.sync()
        self.assertNotEqual(old_channel, self.c.channel)
        self.assertIsNone(self.c.temporary)
        self.assertIsNone(self.c.focus)
        self.assertIsNone(self.c.links.allowed)
        self.assertFalse(self.c.queue or self.c.receipts or self.c.drafts or self.c.deliveries.items)
