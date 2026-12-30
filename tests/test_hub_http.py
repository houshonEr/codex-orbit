"""Multi-project desktop access on two loopback listeners. No real accounts, devices or tasks."""

import json
import sqlite3
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

from server.settings import MAX_TRUST
from tests import test_locked_http as locked
from tests import test_pick_http as pick
from tests.test_control_http import BASE


class HubHTTPTests(unittest.TestCase):
    request = pick.PickHTTPTests.request
    ok = pick.PickHTTPTests.ok
    login_phone = pick.PickHTTPTests.login_phone
    approve = pick.PickHTTPTests.approve
    call = pick.PickHTTPTests.call
    enable = pick.PickHTTPTests.enable
    poll = pick.PickHTTPTests.poll
    denied = pick.PickHTTPTests.denied
    binding = pick.PickHTTPTests.binding
    selection = pick.PickHTTPTests.selection
    wait = pick.PickHTTPTests.wait
    access = pick.PickHTTPTests.access
    temporary = pick.PickHTTPTests.temporary
    next_window = pick.PickHTTPTests.next_window
    reconnect = pick.PickHTTPTests.reconnect
    restart = pick.PickHTTPTests.restart
    expire = pick.PickHTTPTests.expire
    running_tasks = pick.PickHTTPTests.running_tasks
    action = locked.LockedHTTPTests.action

    def setUp(self):
        pick.PickHTTPTests.setUp(self)
        self.source = self.project
        self.destination, self.other = next(
            (t["project"], t["id"])
            for t in self.view.manifest["tasks"]
            if t["project"] != self.source and t["state"] == "running"
        )
        self.projects = [self.source, self.destination]
        self.unselected = next(
            p["id"] for p in self.view.manifest["projects"] if p["id"] not in self.projects
        )

    def post(self, op, fields, *, mobile=True, denied=False):
        code, data, _ = self.request(
            BASE + op, data=fields, headers=self.headers, **(self.phone if mobile else {})
        )
        if denied:
            self.assertIn(code, pick.REJECTED, op)
            return
        self.assertEqual(code, 200, (op, data.get("error")))
        return data

    def hub(self, mobile=True):
        return self.post("hub", {}, mobile=mobile)

    def setup_fields(self, **changes):
        return (
            dict(
                ticket=self.hub(mobile=False)["setup"],
                projects=self.projects,
                device=self.peer.id,
                rights=self.grant["rights"],
                days=30,
                confirm=True,
            )
            | changes
        )

    def batch(self, **changes):
        return self.post("trust/batch", self.setup_fields(**changes), mobile=False)

    @staticmethod
    def rows(hub):
        return {row["project"]: row for row in hub["projects"]}

    @staticmethod
    def turns(row):
        return {turn["task"]: turn for turn in row["tasks"]}

    def choice(self, project=None, task=None):
        project, task = project or self.source, task or self.task
        row = self.rows(self.hub())[project]
        self.assertTrue(self.turns(row)[task]["selectable"])
        self.assertTrue(row["ticket"])
        return dict(project=project, task=task, ticket=row["ticket"], confirm=True)

    def switch(self, fields):
        data = self.post("trust/switch", fields)
        self.assertEqual(data["project"], fields["project"])
        self.assertTrue(data["enabled"] and data["channel"])
        self.channel, self.project = data["channel"], data["project"]
        return data

    def interrupted(self):
        # The synthetic adapter and the disposable history database are separate.
        # Publish the observed interruption to the same projection the HTTP handler reads.
        f = self.env.fixture
        with self.app.board.lock, closing(sqlite3.connect(f.history)) as history:
            with history:
                written = history.execute(
                    "UPDATE thread_turns SET status='interrupted',completed_at=? WHERE turn_id=?",
                    (int(time.time()), f.running),
                )
                self.assertEqual(written.rowcount, 1)
                history.execute(
                    "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?",
                    (uuid4().hex, f.segment),
                )
            self.env.refresh()
        self.assertEqual(self.app.board.account(self.scope).details[self.task]["state"], "interrupted")

    def test_batch_creates_manual_trust_only_and_phone_sees_just_its_projects(self):
        self.assertFalse(self.hub()["projects"])
        initial = self.hub(mobile=False)
        self.assertTrue(initial["local"] and initial["setup"])
        self.assertEqual(initial["free"], MAX_TRUST)
        self.assertEqual([d["id"] for d in initial["devices"]], [self.peer.id])
        for row in initial["projects"]:
            self.assertEqual(row["mode"], "available")
            self.assertFalse(row["ticket"])
        result = self.batch(days=90)
        self.assertTrue(result["local"])
        self.assertEqual(result["free"], MAX_TRUST - len(self.projects))
        self.assertFalse(result["activeProject"] or result["activeTask"])
        self.assertEqual(self.rows(result)[self.unselected]["mode"], "available")
        phone = self.hub()
        self.assertFalse(phone["local"] or phone["devices"] or phone["setup"])
        self.assertNotIn(self.peer.id, json.dumps(phone))
        self.assertEqual(set(self.rows(phone)), set(self.projects))
        for project, row in self.rows(phone).items():
            self.assertEqual(row["mode"], "trusted")
            self.assertEqual(row["rights"], sorted(self.grant["rights"]))
            self.assertTrue(row["ticket"])
            self.assertEqual(len(row["tasks"]), 1)
            self.assertEqual(row["tasks"][0]["state"], "running")
            self.assertTrue(row["tasks"][0]["selectable"])
            self.assertFalse(row["tasks"][0]["approval"] or row["tasks"][0]["current"])
            saved = self.call(project=project, mobile=True)
            self.assertEqual(row["until"], saved["trust"]["until"])
            self.assertFalse(saved["enabled"] or saved["resumed"] or saved["auto"]["enabled"])
        summary = self.call("summary", mobile=True)["projects"]
        self.assertEqual({row["project"] for row in summary if row["hub"]}, set(self.projects))
        settings = self.env.identity.settings
        self.assertEqual(settings.devices(self.scope.principal), {self.peer.id: "device"})
        self.assertEqual(set(settings.trusted(self.scope.principal)), set(self.projects))
        for rule in settings.trusted(self.scope.principal).values():
            self.assertEqual(rule.until - rule.created, 90 * 86_400_000)
        self.adapter.assert_not_called()

    def test_pc_only_batch_checks_every_field_and_never_grants_partial_access(self):
        self.post("hub", dict(project=self.project), denied=True)
        fields = self.setup_fields()
        self.post("trust/batch", fields, denied=True)
        for invalid in (
            dict(confirm=False),
            dict(confirm=1),
            dict(ticket=""),
            dict(device=self.env.net.network.peers[1].id),
            dict(device=""),
            dict(projects=[]),
            dict(projects=self.source),
            dict(projects=[self.source, self.source]),
            dict(projects=[self.source, "f" * 24]),
            dict(projects=[self.source, None]),
            dict(days=True),
            dict(days=31),
            dict(days=30.0),
            dict(rights=[]),
            dict(rights=["interrupt", "approve"]),
            dict(rights=["execute", "execute"]),
            dict(rights=["execute", "unknown"]),
            dict(rights="execute"),
            dict(automatic=True),
            dict(channel=self.pc),
            dict(nonce=uuid4().hex),
        ):
            with self.subTest(invalid=invalid):
                self.post("trust/batch", fields | invalid, mobile=False, denied=True)
        self.assertFalse(self.hub()["projects"])
        self.assertFalse(self.env.identity.settings.trusted(self.scope.principal))
        self.adapter.assert_not_called()

    def test_batch_rejects_occupied_or_already_trusted_projects_and_old_setup(self):
        stale = self.setup_fields()
        self.temporary()
        self.post("trust/batch", stale, mobile=False, denied=True)
        self.post("trust/batch", self.setup_fields(), mobile=False, denied=True)
        self.assertFalse(self.env.identity.settings.trusted(self.scope.principal))
        self.assertTrue(self.call()["enabled"])
        self.assertEqual(self.call()["rights"], sorted(self.grant["rights"]))
        self.call("disable")
        initial = self.setup_fields(projects=[self.source], rights=["execute"])
        self.post("trust/batch", initial, mobile=False)
        self.post("trust/batch", initial | dict(projects=[self.destination]), mobile=False, denied=True)
        self.post("trust/batch", self.setup_fields(), mobile=False, denied=True)
        self.assertEqual(set(self.rows(self.hub())), {self.source})
        self.assertEqual(self.call()["trust"]["rights"], ["execute"])
        self.assertFalse(self.call()["enabled"])

    def test_batch_rechecks_directory_and_fails_atomically_on_settings_write_error(self):
        fields = self.setup_fields()
        with patch.dict(self.view.roots, {self.destination: None}):
            self.post("trust/batch", fields, mobile=False, denied=True)
        self.assertFalse(self.hub()["projects"])
        fresh = self.setup_fields()
        prefs = self.env.identity.settings
        baseline = prefs.path.read_bytes()
        with patch.object(prefs, "_commit", side_effect=OSError("test storage unavailable")):
            code, _, _ = self.request(BASE + "trust/batch", data=fresh, headers=self.headers)
            self.assertEqual(code, 503)
        self.assertEqual(prefs.path.read_bytes(), baseline)
        self.assertFalse(self.hub()["projects"])
        self.assertEqual(prefs.devices(self.scope.principal), {self.peer.id: "device"})

    def test_batch_skips_queued_and_running_control_jobs_and_preserves_other_projects(self):
        before = self.setup_fields()
        self.call("pause", paused=True)
        draft = self.call("preview", **(self.fields | dict(prompt="持续检查样本", queue=True)))
        self.call("send", ticket=draft["ticket"], confirm=True)
        self.assertEqual(self.call()["jobs"][0]["state"], "queued")
        self.post("trust/batch", before, mobile=False, denied=True)
        for state in ("queued", "running"):
            with self.subTest(state=state):
                if state == "running":
                    self.call("pause", paused=False)
                    self.poll(lambda s: s["jobs"][0]["state"] == "running")
                rows = self.rows(self.hub(mobile=False))
                self.assertEqual(rows[self.source]["mode"], "blocked")
                self.assertTrue(rows[self.source]["reason"])
                self.assertEqual(rows[self.destination]["mode"], "available")
                self.post("trust/batch", self.setup_fields(), mobile=False, denied=True)
                self.assertFalse(self.hub()["projects"])
        self.batch(projects=[self.destination])
        self.assertEqual(set(self.rows(self.hub())), {self.destination})
        job = self.call()["jobs"][0]
        self.assertEqual((job["id"], job["state"]), (draft["id"], "running"))
        self.call("interrupt", id=job["id"])
        self.poll(lambda s: s["jobs"][0]["state"] == "interrupted")

    def test_revocation_and_reapproval_of_same_phone_invalidates_setup_and_switch(self):
        def reauthorize():
            self.ok("/api/remote/revoke", data={"device": self.peer.id})
            self.ok(
                "/api/remote/approve",
                data=dict(account=self.scope.stamp, mode="device", device=self.peer.id),
            )
            self.reconnect()

        initial = self.setup_fields()
        reauthorize()
        self.post("trust/batch", initial, mobile=False, denied=True)
        fresh = self.setup_fields()
        self.assertNotEqual(fresh["ticket"], initial["ticket"])
        self.post("trust/batch", fresh, mobile=False)
        stale = self.choice()
        reauthorize()
        self.assertFalse(self.hub()["projects"])
        self.post("trust/switch", stale, denied=True)
        self.batch()
        self.post("trust/switch", stale, denied=True)
        self.adapter.assert_not_called()

    def test_one_setup_review_cannot_apply_two_concurrent_batches(self):
        shared = self.setup_fields()
        barrier = threading.Barrier(2, timeout=4)

        def apply(project):
            barrier.wait()
            return self.request(
                BASE + "trust/batch", data=shared | dict(projects=[project]), headers=self.headers
            )[0]

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(apply, self.projects))
        self.assertEqual(results.count(200), 1)
        self.assertIn(next(code for code in results if code != 200), pick.REJECTED)
        self.assertEqual(set(self.rows(self.hub())), {self.projects[results.index(200)]})
        self.assertFalse(self.hub()["activeProject"])
        self.adapter.assert_not_called()

    def test_switch_is_phone_only_and_does_not_accept_picks_or_action_fields(self):
        self.batch()
        switch = self.choice()
        old_pick = self.call(mobile=True)["pick"]
        self.assertNotEqual(old_pick["ticket"], switch["ticket"])
        self.post("trust/switch", switch, mobile=False, denied=True)
        self.post("trust/pick", switch, denied=True)
        for invalid in (
            dict(ticket=old_pick["ticket"]),
            dict(ticket=""),
            dict(project=self.destination),
            dict(task=self.other),
            dict(task=self.image["task"]),
            dict(confirm=False),
            dict(confirm=1),
            dict(nonce=uuid4().hex),
            dict(channel=self.pc),
            dict(text="不应发送"),
            dict(decision="accept"),
        ):
            with self.subTest(invalid=invalid):
                self.post("trust/switch", switch | invalid, denied=True)
        self.adapter.assert_not_called()
        self.assertTrue(self.switch(switch)["resumed"])
        self.wait(lambda row: row["lockReady"])
        self.post("trust/switch", switch, denied=True)
        hub = self.hub()
        self.assertEqual((hub["activeProject"], hub["activeTask"]), (self.source, self.task))
        row = self.rows(hub)[self.source]
        self.assertEqual(row["mode"], "active")
        self.assertTrue(self.turns(row)[self.task]["current"])
        self.assertFalse(self.turns(row)[self.task]["selectable"])
        self.adapter.assert_called_once()
        self.assertFalse(self.window.actions)

    def test_steer_suspend_switch_approve_once_then_return_without_auto_recovery(self):
        self.batch()
        other_window = self.next_window(self.other)
        other_window.screen.update(approval="演示审批内容", request="mock-request", steer=False)
        self.adapter.side_effect = lambda spec: {self.task: self.window, self.other: other_window}[
            spec["task"]
        ]
        self.switch(self.choice())
        ready = self.wait(lambda d: d["lockReady"])
        self.call("desktop/steer", mobile=True, **self.action(ready, text="核对原始图像"))
        fresh = self.wait(lambda d: d["state"] == "ready" and d["token"] != ready["token"])
        self.call("desktop/suspend", mobile=True, **self.action(fresh))
        paused = self.wait(lambda d: d["state"] == "paused")
        self.interrupted()
        self.assertEqual(self.turns(self.rows(self.hub())[self.source])[self.task]["state"], "interrupted")
        self.switch(self.choice(self.destination, self.other))
        review = self.wait(lambda d: d.get("approval"))
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.window.head["state"], "interrupted")
        hub = self.hub()
        self.assertTrue(self.turns(self.rows(hub)[self.destination])[self.other]["approval"])
        self.assertNotIn("演示审批内容", json.dumps(hub, ensure_ascii=False))
        self.assertFalse(other_window.actions)
        decision = self.action(review, request=review["approval"]["id"], decision="accept", nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/decide", mobile=True, **decision)
        self.wait(lambda d: d["state"] == "ready" and not d.get("approval"))
        self.assertEqual(other_window.actions, [("accept", "")])
        self.assertFalse(self.turns(self.rows(self.hub())[self.destination])[self.other]["approval"])
        self.assertIsNone(self.call(project=self.source, mobile=True)["pick"])
        self.window.screen = pick.TARGET.copy()
        self.window.selected.update(steer=False, suspend=False, recover=True)
        self.switch(self.choice())
        back = self.wait(lambda d: d["state"] == "paused" and d["lockReady"])
        self.assertEqual(back["capabilities"], ["recover"])
        self.assertEqual(self.window.actions, [("steer", "核对原始图像"), ("suspend", ""), ("locate", "")])
        self.denied("desktop/recover", **self.action(paused, text="旧状态"))
        self.assertEqual(self.window.head["state"], "interrupted")
        resume = self.action(back, text="继续复核", nonce=uuid4().hex)
        for _ in range(2):
            self.call("desktop/recover", mobile=True, **resume)
        self.wait(lambda d: d["state"] == "ready" and d["task"] == "new-turn")
        self.assertEqual(self.window.head["previous"], self.task)
        self.assertEqual(self.window.actions.count(("recover", "继续复核")), 1)
        self.assertFalse(self.call()["jobs"])

    def test_expired_offers_and_restarted_server_require_new_review(self):
        setup = self.setup_fields()
        control = self.app.control
        with control.lock:
            control.hub.setup = replace(control.hub.setup, deadline=0)
        self.post("trust/batch", setup, mobile=False, denied=True)
        self.assertFalse(self.hub()["projects"])
        self.batch()
        old = self.choice()
        with control.lock:
            offers = control.picker.hub_offers
            offers[self.source] = replace(offers[self.source], deadline=0)
        self.post("trust/switch", old, denied=True)
        fresh = self.choice()
        self.assertNotEqual(old["ticket"], fresh["ticket"])
        self.restart()
        self.post("trust/switch", fresh, denied=True)
        self.assertEqual(set(self.rows(self.hub())), set(self.projects))
        self.assertFalse(self.hub()["activeProject"])
        self.adapter.assert_not_called()

    def test_expired_project_trust_prevents_renewal_even_with_a_recent_offer(self):
        self.batch()
        fields = self.choice()
        until = self.call()["trust"]["until"]
        with patch("time.time", return_value=until / 1000 + 1):
            self.post("trust/switch", fields, denied=True)
            self.assertFalse(self.hub()["projects"])
            self.assertEqual(self.hub(mobile=False)["free"], MAX_TRUST)
        self.adapter.assert_not_called()

    def test_network_failure_and_expired_phone_login_never_start_or_replay_operations(self):
        self.batch()
        fields = self.choice()
        self.env.change("untrusted")
        self.post("hub", {}, denied=True)
        self.post("trust/switch", fields, denied=True)
        self.env.change("trusted")
        self.assertFalse(self.hub()["activeProject"])
        self.env.change("expire")
        self.post("hub", {}, denied=True)
        self.post("trust/switch", fields, denied=True)
        self.reconnect()
        self.assertFalse(self.hub()["activeProject"])
        self.adapter.assert_not_called()
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        self.env.change("untrusted")
        self.post("hub", {}, denied=True)
        self.env.change("trusted")
        self.assertEqual(self.hub()["activeTask"], self.task)
        self.adapter.assert_called_once()
        self.assertFalse(self.window.actions)

    def test_device_scoping_hides_other_projects_and_active_conversation(self):
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.batch(projects=[self.source])
        self.batch(projects=[self.destination], device=tablet.id)
        self.assertEqual(set(self.rows(self.hub())), {self.source})
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        other = self.hub()
        self.assertEqual(set(self.rows(other)), {self.destination})
        self.assertFalse(other["activeProject"] or other["activeTask"])
        self.assertNotIn(self.source, json.dumps(other))
        self.assertNotIn(self.task, json.dumps(other))
        self.assertFalse(self.rows(other)[self.destination]["ticket"])
        self.assertEqual(self.hub(mobile=False)["activeProject"], self.source)
        self.assertEqual(self.call()["desktop"]["task"], self.task)

    def test_temporary_grant_refreshes_offers_but_pc_selected_conversation_blocks_switch(self):
        self.batch(projects=[self.destination])
        cross = self.choice(self.destination, self.other)
        self.env.change("review")
        (other,) = self.running_tasks() - {self.task}
        self.temporary()
        fresh = self.choice(self.destination, self.other)
        self.assertNotEqual(fresh["ticket"], cross["ticket"])
        self.post("trust/switch", cross, denied=True)
        same = self.choice(task=other)
        self.call("desktop/connect", **self.binding())
        self.wait(lambda d: d["lockReady"])
        self.post("trust/switch", same, denied=True)
        self.post("trust/switch", fresh, denied=True)
        rows = self.rows(self.hub())
        self.assertFalse(rows[self.destination]["ticket"])
        current = rows[self.source]
        self.assertFalse(self.turns(current)[other]["selectable"])
        self.assertFalse(self.call()["resumed"])
        self.assertEqual(self.call()["desktop"]["task"], self.task)
        self.assertFalse(self.window.closed.is_set() or self.window.actions)

    def test_same_project_switch_preserves_both_tasks_and_original_restricted_rights(self):
        self.env.change("review")
        (other,) = self.running_tasks() - {self.task}
        self.batch(projects=[self.source], rights=["execute"])
        stale = self.choice(task=other)
        self.switch(self.choice())
        row = self.wait(lambda d: d["lockReady"])
        self.denied("desktop/suspend", **self.action(row))
        self.post("trust/switch", stale, denied=True)
        alternate = self.next_window(other)
        latest = self.choice(task=other)
        self.switch(latest)
        self.wait(lambda d: d["task"] == other and d["lockReady"])
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(self.call()["rights"], ["execute"])
        self.assertEqual(self.running_tasks(), {self.task, other})
        self.assertFalse(self.window.actions or alternate.actions)

    def test_setup_is_bound_to_current_account_scope_and_visible_projects(self):
        fields = self.setup_fields()
        self.env.identity.projects = frozenset({self.source})
        self.env.identity.api.check()
        self.post("trust/batch", fields, mobile=False, denied=True)
        self.scope = self.app.accounts.current()
        self.headers = {"X-Orbit-View": self.scope.stamp}
        self.assertEqual(set(self.rows(self.hub(mobile=False))), {self.source})
        self.post("trust/batch", self.setup_fields(), mobile=False, denied=True)
        self.assertFalse(self.env.identity.settings.trusted(self.scope.principal))

    def test_stale_or_archived_turn_never_opens_a_window(self):
        self.batch()
        request = self.choice()
        task = next(t for t in self.view.manifest["tasks"] if t["id"] == self.task)
        with patch.dict(task, archived=True):
            current = self.rows(self.hub())[self.source]
            self.assertNotIn(self.task, self.turns(current))
            self.post("trust/switch", request, denied=True)
        stale = self.choice()
        self.interrupted()
        self.post("trust/switch", stale, denied=True)
        newer = self.choice()
        self.env.change("finish")
        self.assertFalse(self.running_tasks())
        self.post("trust/switch", newer, denied=True)
        self.assertFalse(self.hub()["activeProject"])
        self.adapter.assert_not_called()

    def test_interrupted_record_does_not_drive_a_window_showing_a_running_turn(self):
        self.batch()
        self.interrupted()
        self.window.screen = pick.TARGET.copy()
        self.switch(self.choice())
        self.poll(lambda d: (d["pick"] or {}).get("phase") == "manual", mobile=True)
        self.assertEqual(self.window.head["state"], "inProgress")
        self.assertFalse(self.window.actions)
