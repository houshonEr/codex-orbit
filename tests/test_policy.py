"""Desktop policy tests with disposable settings, projects and simulated devices."""

import json
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from server.codex import CodexError, Identity, Scope
from server.control import Control, Lease
from server.control_target import project_identity
from server.media import key
from server.policy import check_manage
from server.relay import ms
from server.remote import Remote, RemoteDenied
from server.settings import DAY, MAX_TRUST, DesktopTrust, Settings

OWNER, PHONE, TABLET = map(key, ("sample", "phone", "tablet"))
A, B, OTHER, HIDDEN = map(key, ("alpha", "beta", "other", "hidden"))


class PolicyTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        home = tmp / "home"
        home.mkdir()
        self.settings = Settings(tmp / "prefs.json")
        self.settings.link(True)
        self.settings.grant(OWNER, PHONE, "device")
        self.settings.grant(OWNER, TABLET, "chatgpt")
        self.scope = Scope(Identity(OWNER, "sample", "", ""), frozenset())
        accounts = SimpleNamespace(settings=self.settings, current=lambda: self.scope)
        self.remote = Remote(accounts, net=object())
        self.devices = [dict(id=d, name="sample device", os="test") for d in (PHONE, TABLET)]
        self.approved = self.remote._grant(SimpleNamespace(id=PHONE))
        app = SimpleNamespace(
            accounts=accounts,
            remote=self.remote,
            stopping=threading.Event(),
            board=SimpleNamespace(reader=SimpleNamespace(home=home)),
        )
        self.c = Control(app, tmp)
        self.c.owner = OWNER
        self.c.desktop.supported = True
        self.policy = self.c.policy
        projects = [dict(id=p, name="sample " + p) for p in (A, B, OTHER, HIDDEN)]
        self.view = SimpleNamespace(manifest=dict(view=self.scope.stamp, projects=projects), roots={})
        self.now = ms()
        self.enterContext(patch("server.policy.ms", return_value=self.now))
        self.initial = {}
        for pid in (A, B, OTHER, HIDDEN):
            root = tmp / pid
            root.mkdir()
            self.view.roots[pid] = root
            created = self.now - 2 * DAY
            self.initial[pid] = DesktopTrust(
                id=key("policy", pid),
                device=TABLET if pid == OTHER else PHONE,
                mode="chatgpt" if pid == OTHER else "device",
                root=self.c._root_key(project_identity(app, self.scope, self.view, pid)),
                rights=("execute", "approve", "interrupt") if pid == A else ("execute", "interrupt"),
                created=created,
                until=created + (90 if pid == B else 30) * DAY,
                automatic=pid == A,
                paused=pid == A,
                pin=key("turn") if pid == A else "",
                attempted=pid == A,
            )
        self.settings.add_trust(OWNER, {}, self.initial)
        self.scope = replace(self.scope, projects=frozenset({A, B, OTHER}))

    def read(self):
        with self.c.lock:
            return self.policy.read(self.scope, self.view, self.devices)

    def request(self, action="revoke", **changes):
        return (
            dict(
                action=action,
                ticket=self.read()["ticket"],
                device=PHONE,
                projects=[A, B],
                days=90 if action == "renew" else 0,
                remove=["approve"] if action == "restrict" else [],
                confirm=True,
            )
            | changes
        )

    def apply(self, fields, approved=None):
        with self.c.lock:
            self.policy.apply(fields, self.scope, self.view, self.devices, approved)

    def stored(self):
        return Settings(self.settings.path).trusted(OWNER)

    def connect(self, *, temporary=False):
        lease = Lease(
            self.approved,
            A,
            (),
            frozenset(self.initial[A].rights),
            time.monotonic() + 60,
            self.now + 60000,
            trust=None if temporary else self.initial[A],
        )
        if temporary:
            self.c.temporary = lease
        else:
            self.c.focus = lease
        return lease

    def test_strict_parameter_shapes(self):
        valid = self.request()
        for action in ("restrict", "renew", "revoke"):
            check_manage(self.request(action))
        for change in (
            dict(confirm=1),
            dict(confirm=False),
            dict(device=""),
            dict(device=None),
            dict(ticket="0" * 31),
            dict(ticket="0" * 33),
            dict(projects=[]),
            dict(projects=[A, A]),
            dict(projects=(A, B)),
            dict(projects=[[A]]),
            dict(projects=[key(str(i)) for i in range(MAX_TRUST + 1)]),
            dict(days=False),
            dict(days=30),
            dict(action="renew", days=30.0),
            dict(action="renew", days=1),
            dict(action="restrict"),
            dict(action="restrict", remove=["approve", "approve"]),
            dict(action="restrict", remove=["execute"]),
            dict(action="restrict", remove=[[]]),
            dict(remove=["interrupt"]),
            dict(remove=None),
            dict(action="activate"),
            dict(pin=key("thread")),
        ):
            with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                check_manage(valid | change)

    def test_read_is_minimal_and_scoped_and_cannot_target_another_device(self):
        data = self.read()
        self.assertEqual(self.read(), data)
        self.assertRegex(data["ticket"], "^[a-f0-9]{32}$")
        self.assertEqual(set(data), {"rules", "ticket"})
        self.assertEqual({r["project"] for r in data["rules"]}, {A, B, OTHER})
        for r in data["rules"]:
            self.assertEqual(
                set(r),
                {
                    "project",
                    "device",
                    "rights",
                    "until",
                    "active",
                    "temporary",
                    "automatic",
                    "paused",
                    "canRenew",
                },
            )
            self.assertTrue(r["canRenew"])
        for private in (
            OWNER,
            HIDDEN,
            self.initial[A].pin,
            self.initial[A].id,
            self.initial[A].root,
            self.c.channel,
            str(self.view.roots[A]),
            "sample device",
        ):
            self.assertNotIn(private, json.dumps(data))
        for projects in ([A, OTHER], [A, HIDDEN], [A, key("new")]):
            with self.assertRaises(CodexError):
                self.apply(self.request(projects=projects))
        self.assertEqual(self.stored(), self.initial)
        self.scope = replace(self.scope, projects=frozenset())
        self.assertEqual(self.read(), dict(ticket="", rules=[]))

    def test_renew_is_one_commit_preserving_manual_and_automatic_state(self):
        req = self.request("renew")
        self.c.auto.offers.update({A: object(), B: object(), OTHER: object()})
        self.c.hub.setup = object()
        self.c.picker.hub_offers[A] = object()
        self.c.picker.offers[B] = object()
        with patch.object(self.settings, "_commit", wraps=self.settings._commit) as commit:
            self.apply(req, self.approved)
            commit.assert_called_once()
        rules = self.stored()
        for pid in (A, B):
            old, new = self.initial[pid], rules[pid]
            self.assertNotEqual(new.id, old.id)
            self.assertEqual(new, replace(old, id=new.id, created=self.now, until=self.now + 90 * DAY))
        for pid in (OTHER, HIDDEN):
            self.assertEqual(rules[pid], self.initial[pid])
        self.assertEqual(set(self.c.auto.offers), {OTHER})
        self.assertIsNone(self.c.hub.setup)
        self.assertFalse(self.c.picker.hub_offers or self.c.picker.offers)
        self.assertIsNone(self.c.lease)
        with self.assertRaises(CodexError):
            self.apply(req, self.approved)

    def test_no_shortening_or_renewal_with_stale_or_unavailable_authority(self):
        with self.assertRaises(ValueError):
            self.apply(self.request("renew", days=30), self.approved)
        for grant in (
            None,
            replace(self.approved, version=42),
            replace(self.approved, mode="chatgpt"),
            replace(self.approved, principal=key("other-account")),
            replace(self.approved, device=TABLET),
        ):
            with self.assertRaises(RemoteDenied):
                self.apply(self.request("renew"), grant)
        self.devices = []
        self.assertTrue(all(not r["canRenew"] for r in self.read()["rules"]))
        with self.assertRaises(ValueError):
            self.apply(self.request("renew"), self.approved)
        self.assertEqual(self.stored(), self.initial)

    def test_local_restriction_and_revocation_work_offline(self):
        self.devices = []
        self.view.roots.pop(A)
        self.apply(self.request("restrict"))
        restricted = self.stored()
        current = restricted[A]
        self.assertNotEqual(current.id, self.initial[A].id)
        self.assertEqual(current, replace(self.initial[A], id=current.id, rights=("execute", "interrupt")))
        self.assertEqual(restricted[B], self.initial[B])
        with self.assertRaises(ValueError):
            self.apply(self.request("restrict"))
        self.apply(self.request("restrict", remove=["interrupt"]))
        self.assertEqual(self.stored()[A].rights, ("execute",))
        self.apply(self.request())
        self.assertEqual(set(self.stored()), {OTHER, HIDDEN})
        self.assertEqual(self.settings.devices(OWNER), {PHONE: "device", TABLET: "chatgpt"})

    def test_tickets_expire_or_change_with_scope_device_labels_and_directory(self):
        req = self.request()
        self.policy.offer = replace(self.policy.offer, deadline=0)
        with self.assertRaises(CodexError):
            self.apply(req)
        req = self.request()
        self.devices[0]["name"] = "other name"
        with self.assertRaises(CodexError):
            self.apply(req)
        req = self.request()
        self.remote.suspend()
        with self.assertRaises(CodexError):
            self.apply(req)
        req = self.request()
        self.scope = replace(self.scope, projects=frozenset({A, B}))
        with self.assertRaises(CodexError):
            self.apply(req)
        req = self.request("renew")
        self.view.roots[B] = self.view.roots[OTHER]
        with self.assertRaises(CodexError):
            self.apply(req, self.approved)
        self.assertFalse(next(r for r in self.read()["rules"] if r["project"] == B)["canRenew"])
        with self.assertRaises(ValueError):
            self.apply(self.request("renew"), self.approved)
        self.assertEqual(self.stored(), self.initial)

    def test_temporary_control_blocks_the_whole_batch_and_cannot_be_replaced(self):
        old = self.request()
        lease = self.connect(temporary=True)
        with self.assertRaises(CodexError):
            self.apply(old)
        row = next(r for r in self.read()["rules"] if r["project"] == A)
        self.assertTrue(row["temporary"])
        self.assertFalse(row["active"] or row["canRenew"])
        for action in ("renew", "restrict", "revoke"):
            with self.assertRaises(CodexError):
                self.apply(self.request(action, projects=[B, A]), self.approved)
        self.assertIs(self.c.lease, lease)
        self.assertEqual(self.stored(), self.initial)

    def test_active_revocation_disconnects_without_cancelling_the_original_work(self):
        lease = self.connect()
        row = next(r for r in self.read()["rules"] if r["project"] == A)
        self.assertTrue(row["active"])
        self.assertFalse(row["temporary"] or row["canRenew"])
        for action in ("renew", "restrict"):
            with self.assertRaises(CodexError):
                self.apply(self.request(action), self.approved)
        desktop = self.c.desktop.session = SimpleNamespace(wake=Mock(), delivery=None, task=key("task"))
        lease.lock_access = lease.selectable = True
        job = self.c.active[OTHER] = SimpleNamespace(lease=None, attached_by=None, engine=Mock())
        self.apply(self.request())
        self.assertIsNone(self.c.lease)
        self.assertIsNone(self.c.desktop.session)
        desktop.wake.set.assert_called_once()
        self.assertIs(self.c.active[OTHER], job)
        self.assertFalse(job.engine.mock_calls)
        self.assertEqual(set(self.stored()), {OTHER, HIDDEN})

    def test_write_failure_leaves_live_control_and_settings_intact(self):
        lease = self.connect()
        req = self.request()
        with patch("server.settings.os.replace", side_effect=OSError), self.assertRaises(OSError):
            self.apply(req)
        self.assertEqual(self.stored(), self.initial)
        self.assertIs(self.c.lease, lease)

    def test_rogue_attached_worker_blocks_batch_without_interruption(self):
        lease = self.connect()
        job = self.c.active[A] = SimpleNamespace(lease=None, attached_by=lease, engine=Mock())
        with self.assertRaises(CodexError):
            self.apply(self.request())
        self.assertIs(self.c.lease, lease)
        self.assertFalse(job.engine.mock_calls)
        self.assertEqual(self.stored(), self.initial)

    def test_only_one_simultaneous_review_commits(self):
        request = self.request()

        def submit(_):
            try:
                self.apply(request)
                return True
            except CodexError:
                return False

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(submit, range(2)), (True, False))
        self.assertEqual(set(self.stored()), {OTHER, HIDDEN})

    def test_management_is_local_only_and_revoke_does_not_reauthenticate_device(self):
        self.view.manifest["tasks"] = []
        self.c.app.board.account = lambda scope: self.view

        def call(op, body, grant=None):
            return self.c.act(op, body, self.scope, self.view, grant, lambda: True)

        with (
            patch.object(self.c, "_devices", return_value=self.devices),
            patch.object(self.remote, "approved_grant") as check,
        ):
            local = call("hub", {})
            req = self.request(ticket=local["management"]["ticket"])
            self.assertNotIn("management", call("hub", {}, self.approved))
            with self.assertRaises(RemoteDenied):
                call("trust/manage", req, self.approved)
            applied = call("trust/manage", req)
            self.assertEqual([r["project"] for r in applied["management"]["rules"]], [OTHER])
            check.assert_not_called()

    def test_settings_compare_and_swap_rejects_cross_profile_changes_and_escalation(self):
        old = self.initial[A]
        for invalid in (
            replace(old, device=TABLET),
            replace(old, root=key("replacement")),
            replace(old, paused=False),
            replace(old, pin=key("other-turn")),
            replace(old, rights=("execute", "new")),
            replace(old, rights=("approve",)),
        ):
            change = replace(invalid, id=key("replacement-id"))
            with self.assertRaises(ValueError):
                self.settings.edit_trust(OWNER, PHONE, self.initial, {B: None, A: change})
            self.assertEqual(self.stored(), self.initial)
        second = Settings(self.settings.path)
        second.change_trust(OWNER, HIDDEN, self.initial[HIDDEN])
        with self.assertRaises(ValueError):
            self.settings.edit_trust(OWNER, PHONE, self.initial, {A: None, B: None})
        self.assertEqual(set(self.stored()), {A, B, OTHER})
