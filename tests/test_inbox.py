"""Pure projections over synthetic controls. No network, desktop or account access."""

import json
import unittest
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import Mock

from server.control import LIMIT_ACTIVE, Job, Lease
from server.desktop_pick import Picker
from server.inbox import project_inbox
from server.remote import Grant


class InboxTests(unittest.TestCase):
    def setUp(self):
        self.grant = Grant("sample-account", "test-device", "device", 1)
        self.lease = Lease(self.grant, "p", (), frozenset({"approve", "execute"}), float("inf"), 2**53)
        self.turn = dict(id="t", thread="thread", project="p", state="running", number=2, updated=100)
        self.view = SimpleNamespace(details={"t": self.turn}, manifest={"tasks": [self.turn]})
        scope = SimpleNamespace(principal=self.grant.principal, threads={"thread"})
        self.c = SimpleNamespace(
            app=SimpleNamespace(accounts=SimpleNamespace(current=lambda: scope)),
            owner=scope.principal,
            active={},
            channel="private-channel",
            lease=self.lease,
            _access=lambda pid, grant: self.c.lease if pid == "p" else None,
            _valid=Mock(return_value=True),
            desktop=SimpleNamespace(bound=Mock(return_value=None)),
            links=SimpleNamespace(online=Mock(return_value=False), tasks={}),
            picker=SimpleNamespace(latest=Mock(wraps=Picker.latest)),
        )

    def read(self, mobile=True, **fields):
        return project_inbox(self.c, "p", self.grant if mobile else None, self.c.lease, self.view, **fields)

    def active(self, kind="command", **fields):
        q = dict(id="private-request", kind=kind, title="private-title", detail="private-detail", options=[])
        item = dict(id="private-job", thread="thread", state="waiting", question=q, updated=900, **fields)
        job = self.c.active["p"] = Job(dict(project="p"), None, item, self.c.channel, engine=Mock())
        return job

    def bind(self):
        token = "private-token"
        card = dict(id=token, detail="private-detail")
        data = dict(
            state="ready",
            task="t",
            token=token,
            capabilities=["approve", "join"],
            approval=card,
            condition="locked",
            lockReady=True,
            background="available",
        )
        row = SimpleNamespace(
            lease=self.lease,
            _access=lambda pid, grant: self.c.lease if pid == "p" else None,
            task="t",
            action=None,
            joining=False,
            pending="approval",
            picking=lambda: False,
            valid=Mock(return_value=True),
            status=Mock(return_value=data),
        )
        self.c.desktop.bound.return_value = row
        return row, data

    def test_no_details_and_no_reusable_request_or_device_keys(self):
        job = self.active(mode="fork", task="source-turn")
        (entry,) = self.read()
        self.assertEqual(set(entry), {"id", "project", "task", "source", "kind", "action", "created"})
        self.assertEqual(entry["task"], "")
        self.assertEqual((entry["created"], entry["action"]), (900, "approve"))
        self.assertRegex(entry["id"], "^[a-f0-9]{24}$")
        for hidden in ("private-", self.grant.device, self.grant.principal, self.lease.channel):
            self.assertNotIn(hidden, json.dumps(entry))
        self.assertEqual(self.read(), [entry])
        old = entry["id"]
        self.assertNotEqual(self.read(False)[0]["id"], old)
        for record, field in (
            (job.item["question"], "detail"),
            (job.item["question"], "id"),
            (job.item, "id"),
        ):
            record[field] += "-changed"
            current = self.read()[0]["id"]
            self.assertNotEqual(current, old)
            old = current
        self.lease.channel = "new-channel"
        self.assertNotEqual(self.read()[0]["id"], old)
        job.engine.respond.assert_not_called()

    def test_expiry_trust_and_device_changes_do_not_grant_queue_access(self):
        self.active()
        self.lease.trust = SimpleNamespace(id="trust")
        self.assertEqual(self.read(), [])
        self.assertEqual(len(self.read(False)), 1)
        self.lease.trust = None
        self.lease.grant = replace(self.grant, version=2)
        self.assertEqual(self.read(), [])
        self.lease.grant = self.grant
        self.lease.deadline = 0
        self.assertEqual(self.read(), [])
        self.c.lease = None
        self.assertEqual(self.read(), [])
        self.assertEqual(len(self.read(False)), 1)

    def test_fork_never_points_back_to_a_finished_source_turn(self):
        self.active(mode="fork", task="t", point="t")
        self.turn["state"] = "completed"
        (entry,) = self.read()
        self.assertEqual((entry["task"], entry["action"]), ("", "approve"))

    def test_only_current_actionable_questions_displace_shared_host_hints(self):
        self.c.links.online.return_value = True
        self.c.links.tasks["t"] = "approval"
        self.lease.rights = frozenset({"approve"})
        for kind in ("command", "network", "file"):
            self.active(kind, shared=True, point="t")
            (entry,) = self.read()
            self.assertEqual((entry["task"], entry["source"], entry["action"]), ("t", "terminal", "approve"))
        job = self.active("input", background=True, mode="attach", task="t")
        self.assertEqual(self.read(), [])
        self.lease.rights = frozenset({"execute"})
        (entry,) = self.read()
        self.assertEqual((entry["source"], entry["kind"], entry["action"]), ("background", "input", "answer"))
        for invalid in (
            replace(job, revoked=True),
            replace(job, answering="private-request"),
            replace(job, session="stale"),
            replace(job, engine=None),
            replace(job, item=dict(job.item, state="stopping")),
            replace(job, item=dict(job.item, question=None)),
        ):
            self.c.active["p"] = invalid
            self.assertEqual(self.read(), [])
        self.c.active["p"] = job
        self.c._valid.return_value = False
        self.assertEqual(self.read(), [])
        self.c.picker.latest.assert_not_called()

    def test_desktop_card_outranks_probe_and_refuses_changed_binding(self):
        row, data = self.bind()
        self.lease.rights = frozenset({"approve"})
        self.lease.trust = SimpleNamespace(id="trust")
        (entry,) = self.read(desktop=data)
        self.assertEqual(entry["source"], "desktop")
        row.status.assert_not_called()
        self.assertEqual(self.read(), [entry])
        for changed in (
            dict(lockReady=False),
            dict(task="other"),
            dict(state="checking"),
            dict(token="rotated"),
            dict(capabilities=["join"]),
            dict(approval=None),
        ):
            self.assertEqual(self.read(desktop=data | changed), [])
        row.action = ("decline",)
        self.assertEqual(self.read(), [])
        row.action = None
        row.valid.return_value = False
        self.assertEqual(self.read(), [])

    def test_hint_requires_current_turn_capacity_and_permission_to_respond(self):
        self.c.links.online.return_value = True
        self.c.links.tasks = {"t": "approval", "old": "input", "missing": "input"}
        self.view.manifest["tasks"].append(dict(self.turn, id="old", number=1))
        self.lease.rights = frozenset({"approve"})
        (entry,) = self.read()
        self.assertEqual((entry["task"], entry["source"], entry["action"]), ("t", "terminal", "join"))
        self.assertEqual(self.read(live={"tasks": dict(self.c.links.tasks)}), [entry])
        self.lease.rights = frozenset({"execute"})
        self.assertEqual(self.read(), [])
        self.c.links.tasks["t"] = "input"
        self.assertEqual(self.read()[0]["action"], "join")
        self.turn["archived"] = True
        self.assertEqual(self.read(), [])
        self.turn["archived"] = False
        self.c.active = {str(i): object() for i in range(LIMIT_ACTIVE)}
        self.assertEqual(self.read(), [])

    def test_unjoined_background_is_only_a_hint(self):
        row, data = self.bind()
        data["approval"] = None
        row.pending = True  # Older probes did not distinguish approvals from input.
        self.assertEqual(self.read(), [])
        row.pending = "input"
        (entry,) = self.read()
        self.assertEqual((entry["source"], entry["action"]), ("background", "join"))
        data["capabilities"] = ["approve"]
        self.assertEqual(self.read(), [])
        data["capabilities"] = ["join"]
        self.lease.trust = SimpleNamespace(id="trust")
        self.assertEqual(self.read(), [])

    def test_idle_projects_do_not_rescan_the_board(self):
        for i in range(500):
            self.assertEqual(project_inbox(self.c, str(i), None, None, self.view), [])
        self.c.picker.latest.assert_not_called()
