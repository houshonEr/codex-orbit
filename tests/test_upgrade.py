"""In-process maintenance samples and two disposable loopback listeners only."""

import threading
import time
import unittest
from dataclasses import replace
from types import SimpleNamespace as NS
from unittest.mock import patch

from server import collab, control, relay
from server.codex import Identity, Scope
from server.dispatch import Dispatch
from server.live import Links, Outgoing
from server.media import key
from server.remote import Grant, Remote, Session
from server.settings import DesktopTrust, Settings
from server.upgrade import upgrade_status
from tests import test_control_http

EMPTY = dict(
    running=0,
    queued=0,
    waiting=0,
    paused=0,
    terminal=False,
    desktop=False,
    grants=0,
    messages=0,
    unknown=False,
)
INFO = "/api/maintenance/info"
OWNER, PHONE, A, B, THREAD = map(key, ("owner", "phone", "A", "B", "thread"))


class UpgradeTests(unittest.TestCase):
    def setUp(self):
        self.scope = Scope(Identity(OWNER, "test", "", ""), frozenset({THREAD}), frozenset({A, B}))
        self.board = dict(view=self.scope.stamp, projects=[dict(id=A), dict(id=B)])
        self.c = NS(
            owner=OWNER,
            channel="private-channel",
            lock=threading.Lock(),
            closed=False,
            temporary=None,
            focus=None,
            active={},
            queue=[],
            paused=set(),
            desktop=NS(session=None),
        )
        self.c.links = Links(self.c)
        accounts = NS(settings=Settings())
        accounts.settings.grant(OWNER, PHONE, "device")
        remote = Remote(accounts, NS())
        remote._principal = OWNER
        remote._versions[PHONE] = 1
        self.app = NS(
            control=self.c,
            remote=remote,
            accounts=accounts,
            collab=NS(lease=None, lock=threading.Lock()),
            relay=NS(lease=None, job=None, lock=threading.Lock()),
        )
        self.spec = dict(principal=OWNER, project=A, thread=THREAD)
        self.grant = Grant(OWNER, PHONE, "device", 1)
        self.limit = dict(deadline=time.monotonic() + 90, until=relay.ms() + 90_000)
        self.until = self.limit["until"]
        self.c.temporary = control.Lease(self.grant, A, (), frozenset({"execute"}), **self.limit)

    def check(self, **fields):
        sample = upgrade_status(self.app, self.scope, self.board)
        self.assertEqual(sample, EMPTY | fields)
        if "terminalReview" in sample:
            self.assertTrue(sample["terminal"] and sample["unknown"])
            self.assertIn(
                sample.pop("terminalReview"), ("opening", "closing", "offline", "stale", "unverified")
            )
        self.assertEqual({k: type(v) for k, v in sample.items()}, {k: type(v) for k, v in EMPTY.items()})

    def job(self, state, **changes):
        item = dict(state=state, question={"detail": "private-question"}, prompt="private-job")
        return control.Job(self.spec, None, item | changes, self.c.channel)

    def test_distinct_leases_neither_refresh_sessions_nor_consume_authority(self):
        settings = self.app.accounts.settings
        rule = DesktopTrust(key("id"), PHONE, "device", key("root"), ("execute",), relay.ms(), self.until)
        settings.change_trust(OWNER, B, None, rule)
        self.c.focus = replace(self.c.temporary, project=B, trust=rule)
        self.app.collab.lease = collab.Access(A, self.grant, **self.limit)
        self.app.relay.lease = relay.Lease(self.grant, B, **self.limit)
        remote = self.app.remote
        remote._sessions["private-cookie"] = Session(self.grant, 0)
        remote._proofs["pending"] = NS(proof=NS(deadline=0, close=lambda: self.fail("proof closed")))
        with patch.object(remote, "_active", side_effect=AssertionError("permission mutation")) as sync:
            self.check(grants=3, desktop=True)
            sync.assert_not_called()
        self.assertIn("private-cookie", remote._sessions)
        self.assertIn("pending", remote._proofs)
        self.assertEqual(self.app.collab.lease.remaining, collab.LIMIT)
        self.assertEqual(self.app.relay.lease.remaining, 10)
        self.app.collab.lease.deadline = 0
        self.app.relay.lease.until = 0
        self.check(grants=1, desktop=True)
        settings.change_trust(OWNER, B, rule, None)
        self.check(grants=1, unknown=True)
        remote._versions[PHONE] += 1
        self.check(unknown=True)
        self.assertIsNotNone(self.c.temporary)
        self.assertIsNotNone(self.c.focus)

    def test_trusted_focus_is_not_an_extra_temporary_authorization(self):
        rule = DesktopTrust(
            key("trusted"), PHONE, "device", key("root"), ("execute",), relay.ms(), self.until
        )
        self.app.accounts.settings.change_trust(OWNER, B, None, rule)
        self.check(grants=1)
        temporary = self.c.temporary
        self.c.temporary = None
        self.check()
        self.c.focus = replace(temporary, project=B, trust=rule)
        self.check(desktop=True)
        self.c.temporary = temporary
        self.check(desktop=True, grants=1)
        self.c.focus = None
        self.check(grants=1)

    def test_raw_connections_in_flight_and_uncertain_native_messages(self):
        links = self.c.links
        links.spec, links.phase, links.host, links.seen = self.spec, "online", object(), time.monotonic()
        self.c.desktop.session = NS(spec=self.spec)
        states = ["queued", "sending", "checking", "removing", "gone", "failed"]
        links.messages = [Outgoing(self.spec, None, dict(state=s, text="private-text")) for s in states]
        self.check(terminal=True, desktop=True, grants=1, messages=4)
        links.phase = "offline"
        self.check(terminal=True, desktop=True, grants=1, messages=4, unknown=True, terminalReview="offline")
        links.phase = "online"
        links.messages.append(Outgoing(self.spec, None, dict(state="uncertain")))
        self.check(terminal=True, desktop=True, grants=1, messages=5, unknown=True)
        self.assertEqual([r.row["state"] for r in links.messages], states + ["uncertain"])

    def test_terminal_review_uses_existing_observation_only_and_never_surfaces_notes(self):
        links = self.c.links
        links.spec, links.host, links.note = self.spec, object(), "private-note"
        self.c.temporary = None
        for phase, closing, reason in [
            ("starting", False, "opening"),
            ("starting", True, "closing"),
            ("offline", False, "offline"),
            ("online", False, "stale"),
            ("private-state", False, "unverified"),
        ]:
            links.phase, links.closing = phase, closing
            links.seen = time.monotonic() - 30
            self.check(terminal=True, unknown=True, terminalReview=reason)
            self.assertEqual((links.phase, links.closing, links.note), (phase, closing, "private-note"))
        links.phase, links.seen = "online", time.monotonic()
        self.check(terminal=True)
        links.phase = "offline"
        self.scope = replace(self.scope, projects=frozenset({B}))
        self.check(unknown=True)

    def test_attached_jobs_count_once_and_only_current_work_is_reported(self):
        self.c.active[A] = self.job("waiting", background=True)
        self.c.queue = [self.job("queued")]
        self.c.paused.update((A, B))
        self.check(grants=1, running=1, queued=1, waiting=1, paused=2, desktop=True)
        self.c.active[A] = self.job("stopping", shared=True)
        self.check(grants=1, running=1, queued=1, paused=2, terminal=True)
        self.c.active[A].session = "previous-channel"
        self.check(grants=1, queued=1, paused=2, unknown=True)
        self.scope = replace(self.scope, projects=frozenset({B}))
        self.check(paused=1, unknown=True)
        self.c.owner = key("old")
        self.check(unknown=True)
        self.board["view"] = "old-stamp"
        self.check(unknown=True)

    def test_partial_sample_keeps_known_risks_and_never_waits_for_a_worker(self):
        relay_job = Dispatch(NS(context=""), "private-prompt", lambda: False)
        draft = NS(principal=OWNER, project=A, target=NS(principal=OWNER))
        self.app.relay.job = relay.Job(draft, relay_job, {})
        self.check(grants=1, running=1)
        relay_job._status.update(state="waiting", questions=["private-content"])
        relay_job._expires = time.monotonic() + 45
        self.check(grants=1, running=1, waiting=1)
        with self.c.lock:
            self.check(running=1, waiting=1, unknown=True)
        with relay_job._lock:
            self.check(grants=1, unknown=True)
        with self.app.relay.lock:
            self.check(grants=1, unknown=True)
        relay_job._expires = 0
        self.check(grants=1, unknown=True)
        relay_job._status.update(state="done")
        self.check(grants=1, unknown=True)
        self.assertIsNone(relay_job._worker.ident)
        self.assertFalse(relay_job._stop.is_set())
        self.assertIsNotNone(self.app.relay.job)
        self.app.relay = None
        self.check(grants=1, unknown=True)

    def test_disconnected_or_cross_scope_items_cannot_supply_positive_counts(self):
        self.c.desktop.session = NS(spec=self.spec | dict(thread=key("hidden")))
        self.c.links.messages = [
            Outgoing(self.spec | dict(principal=key("old")), None, dict(state="sending"))
        ]
        self.c.active[A] = self.job("running")
        self.app.relay.job = relay.Job(
            NS(principal=OWNER, project=A, target=NS(principal=key("old"))), None, {}
        )
        self.check(grants=1, running=1, unknown=True)
        self.board["warning"] = "private warning"
        self.check(unknown=True)


class UpgradeHTTPTests(unittest.TestCase):
    base = test_control_http.ControlHTTPTests
    request, ok, approve, login_phone = base.request, base.ok, base.approve, base.login_phone
    setUp, call, enable, wait_for = base.setUp, base.call, base.enable, base.wait_for

    def test_local_account_only_no_side_effects_or_worker_payloads(self):
        def sample():
            return self.ok(INFO, headers=self.headers)["upgrade"]

        self.assertEqual(sample(), EMPTY)
        self.assertEqual(self.request(INFO, headers=self.headers, **self.phone)[0], 404)
        self.assertEqual(self.request("/api/computer/maintenance/info", headers=self.headers)[0], 404)
        self.assertEqual(self.request(INFO, headers={"X-Orbit-View": "stale"})[0], 409)
        self.enable()
        for name in ("relay", "collab"):
            self.ok(
                "/api/" + name + "/enable",
                data=dict(project=self.project, device=self.peer.id, minutes=30, confirm=True),
                headers=self.headers,
            )
        draft = self.call("preview", mobile=True, **self.fields)
        self.assertEqual(sample(), EMPTY | dict(grants=3))
        self.call("send", mobile=True, confirm=True, ticket=draft["ticket"])
        job = self.wait_for("waiting")
        self.call("pause", mobile=True, paused=True)
        draft = self.call("preview", mobile=True, **(self.fields | dict(queue=True)))
        self.call("send", mobile=True, confirm=True, ticket=draft["ticket"])
        expected = EMPTY | dict(grants=3, paused=1, running=1, waiting=1, queued=1)
        self.assertEqual(sample(), expected)
        with self.app.control.lock:
            self.assertEqual(sample(), EMPTY | dict(grants=2, unknown=True))
        self.assertEqual(sample(), expected)
        self.assertEqual(self.call(mobile=True)["jobs"][0]["question"], job["question"])
        self.assertEqual(self.call()["jobs"][1]["id"], draft["id"])

    def test_scope_switch_during_inventory_discards_response(self):
        def change(*_):
            self.env.change("bob")
            return EMPTY | dict(running=2)

        with patch("server.maintenance.upgrade_status", side_effect=change):
            code, body, _ = self.request(INFO, headers=self.headers)
        self.assertEqual(code, 409)
        self.assertNotIn("upgrade", body)

    def test_standalone_text_dialogue_counts_without_fetching_worker_content(self):
        def post(op, **body):
            return self.ok("/api/relay/" + op, headers=self.headers, data=dict(project=self.project, **body))

        draft = post("preview", prompt="阅读合成文档", task="", source="")
        with patch.object(Dispatch, "start", return_value=None):
            post("send", ticket=draft["ticket"], confirm=True)
        worker = self.app.relay.job.dispatch
        self.assertIsNone(worker._worker.ident)
        with worker._lock:
            worker._status.update(state="waiting", request="private-ticket", questions=["private-question"])
            worker._expires = time.monotonic() + 60
            worker._answer_until = relay.ms() + 60_000
        sample = self.ok(INFO, headers=self.headers)["upgrade"]
        self.assertEqual(sample, EMPTY | dict(running=1, waiting=1))
        self.assertEqual(worker._status["request"], "private-ticket")
        self.assertIsNone(worker._worker.ident)
