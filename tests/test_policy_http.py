"""Manage existing project trust through two loopback listeners and simulated devices."""

import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

from server.settings import DAY, MAX_TRUST, Settings
from tests import test_hub_http as suite
from tests import test_pick_http as pick
from tests.test_control_http import BASE


class PolicyHTTPTests(unittest.TestCase):
    setUp = suite.HubHTTPTests.setUp
    request = suite.HubHTTPTests.request
    ok = suite.HubHTTPTests.ok
    login_phone = suite.HubHTTPTests.login_phone
    approve = suite.HubHTTPTests.approve
    call = suite.HubHTTPTests.call
    enable = suite.HubHTTPTests.enable
    poll = suite.HubHTTPTests.poll
    denied = suite.HubHTTPTests.denied
    binding = suite.HubHTTPTests.binding
    selection = suite.HubHTTPTests.selection
    wait = suite.HubHTTPTests.wait
    access = suite.HubHTTPTests.access
    action = suite.HubHTTPTests.action
    expire = suite.HubHTTPTests.expire
    reconnect = suite.HubHTTPTests.reconnect
    restart = suite.HubHTTPTests.restart
    running_tasks = suite.HubHTTPTests.running_tasks
    post = suite.HubHTTPTests.post
    hub = suite.HubHTTPTests.hub
    rows = staticmethod(suite.HubHTTPTests.rows)
    turns = staticmethod(suite.HubHTTPTests.turns)
    batch = suite.HubHTTPTests.batch
    setup_fields = suite.HubHTTPTests.setup_fields
    choice = suite.HubHTTPTests.choice
    switch = suite.HubHTTPTests.switch
    save = pick.PickHTTPTests.save
    save_fields = pick.PickHTTPTests.save_fields
    toggle = pick.PickHTTPTests.toggle
    step = pick.PickHTTPTests.step

    def rules(self):
        return self.env.identity.settings.trusted(self.scope.principal)

    @staticmethod
    def managed(hub):
        return {r["project"]: r for r in hub["management"]["rules"]}

    def review(self, action="revoke", **changes):
        return (
            dict(
                ticket=self.hub(mobile=False)["management"]["ticket"],
                device=self.peer.id,
                projects=self.projects,
                action=action,
                confirm=True,
                days=90 if action == "renew" else 0,
                remove=["approve"] if action == "restrict" else [],
            )
            | changes
        )

    def apply(self, fields, *, denied=False):
        return self.post("trust/manage", fields, mobile=False, denied=denied)

    def test_only_pc_sees_management_and_phone_receives_effective_and_trusted_limits_separately(self):
        self.assertEqual(self.hub(False)["management"], dict(ticket="", rules=[]))
        created = self.batch()
        management = created["management"]
        self.assertRegex(management["ticket"], "^[a-f0-9]{32}$")
        self.assertNotEqual(management["ticket"], created["setup"])
        self.assertEqual(set(self.managed(created)), set(self.projects))
        saved = self.rules()
        for pid, row in self.managed(created).items():
            self.assertEqual(
                row,
                dict(
                    project=pid,
                    device=self.peer.id,
                    until=saved[pid].until,
                    rights=sorted(self.grant["rights"]),
                    active=False,
                    temporary=False,
                    automatic=False,
                    paused=False,
                    canRenew=True,
                ),
            )
        phone = self.hub()
        self.assertNotIn("management", phone)
        self.assertFalse(phone["devices"] or phone["setup"])
        self.assertLessEqual(created["serverTime"], phone["serverTime"])
        raw = json.dumps(phone)
        for secret in (
            management["ticket"],
            self.peer.id,
            self.unselected,
            saved[self.source].id,
            saved[self.source].root,
        ):
            self.assertNotIn(secret, raw)
        self.post("trust/manage", self.review(), denied=True)
        self.assertEqual(self.rules(), saved)
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        for local in (False, True):
            data = self.hub(mobile=not local)
            row = self.rows(data)[self.source]
            self.assertEqual(row["trustedUntil"], saved[self.source].until)
            self.assertEqual(row["trustedRights"], sorted(saved[self.source].rights))
            self.assertLess(row["until"], row["trustedUntil"])
            self.assertGreater(row["until"], data["serverTime"])
        self.assertEqual(self.rows(data)[self.unselected]["trustedUntil"], 0)
        self.assertEqual(self.rows(data)[self.unselected]["trustedRights"], [])

    def test_invalid_requests_never_change_one_member_of_a_batch(self):
        self.batch()
        before = self.rules()
        original = self.review()
        for field in original:
            self.apply({k: v for k, v in original.items() if k != field}, denied=True)
        for invalid in (
            dict(confirm=1),
            dict(confirm=False),
            dict(device=""),
            dict(device=self.env.net.network.peers[1].id),
            dict(projects=[]),
            dict(projects=self.source),
            dict(projects=[self.source, self.source]),
            dict(projects=[self.source, self.unselected]),
            dict(projects=[self.source, None]),
            dict(action="save"),
            dict(action=[]),
            dict(days=False),
            dict(days=30),
            dict(remove=["approve"]),
            dict(action="renew", days=31),
            dict(action="renew", days=30.0),
            dict(action="renew", days=90, remove=["approve"]),
            dict(action="restrict"),
            dict(action="restrict", remove=["execute"]),
            dict(action="restrict", remove=["approve", "approve"]),
            dict(action="restrict", remove=["approve", "execute"]),
            dict(action="restrict", remove=[{}]),
            dict(action="restrict", remove="approve"),
            dict(action="restrict", remove=["approve"], days=90),
            dict(ticket=""),
            dict(automatic=True),
            dict(channel=self.pc),
            dict(nonce=uuid4().hex),
            dict(track=uuid4().hex),
            dict(rights=["execute"]),
            dict(until=0),
        ):
            with self.subTest(invalid=invalid):
                self.apply(self.review() | invalid, denied=True)
                self.assertEqual(self.rules(), before)
        self.adapter.assert_not_called()

    def test_renew_both_uses_server_clock_preserves_permissions_and_forgets_stale_phone_offers(self):
        self.batch(rights=["execute", "interrupt"])
        before = self.rules()
        switch = self.choice()
        old = self.call(mobile=True)
        request = self.review("renew")
        start = self.hub(False)["serverTime"]
        result = self.apply(request)
        self.assertNotEqual(result["management"]["ticket"], request["ticket"])
        self.apply(request, denied=True)
        self.post("trust/switch", switch, denied=True)
        self.post("trust/pick", switch | dict(ticket=old["pick"]["ticket"]), denied=True)
        self.post(
            "trust/resume",
            dict(project=self.source, id=old["trust"]["id"], nonce=uuid4().hex, confirm=True),
            denied=True,
        )
        for project, rule in self.rules().items():
            prior = before[project]
            self.assertNotEqual(rule.id, prior.id)
            self.assertGreaterEqual(rule.created, start)
            self.assertLessEqual(rule.created, result["serverTime"])
            self.assertEqual(rule.until - rule.created, 90 * DAY)
            self.assertEqual(rule, replace(prior, id=rule.id, created=rule.created, until=rule.until))
            self.assertEqual(self.managed(result)[project]["until"], rule.until)
            self.assertEqual(self.rows(self.hub())[project]["trustedUntil"], rule.until)
        self.adapter.assert_not_called()

    def test_renew_30_days_only_when_every_expiry_would_be_later(self):
        self.batch(projects=[self.source])
        self.batch(projects=[self.destination], days=90)
        saved = self.rules()
        self.apply(self.review("renew", days=30), denied=True)
        self.assertEqual(self.rules(), saved)
        with patch("server.policy.ms", return_value=saved[self.source].created):
            self.apply(self.review("renew", days=30, projects=[self.source]), denied=True)
        self.assertEqual(self.rules(), saved)
        self.apply(self.review("renew", days=30, projects=[self.source]))
        after = self.rules()
        self.assertGreater(after[self.source].until, saved[self.source].until)
        self.assertEqual(after[self.source].until - after[self.source].created, 30 * DAY)
        self.assertEqual(after[self.destination], saved[self.destination])

    def test_restrict_persists_and_disallows_removed_operations_in_new_connection(self):
        self.batch()
        before = self.rules()
        old = self.choice()
        fields = self.review("restrict", remove=["approve", "interrupt"])
        result = self.apply(fields)
        saved = self.rules()
        for project, rule in saved.items():
            self.assertNotEqual(rule.id, before[project].id)
            self.assertEqual(rule, replace(before[project], id=rule.id, rights=("execute",)))
            self.assertEqual(self.managed(result)[project]["rights"], ["execute"])
        self.apply(self.review("restrict"), denied=True)
        self.post("trust/switch", old, denied=True)
        fresh = self.review("renew")
        self.restart()
        self.apply(fresh, denied=True)
        self.assertEqual(self.rules(), saved)
        self.window.screen.update(approval="模拟审批", request="sample", steer=False)
        status = self.switch(self.choice())
        self.assertEqual(status["rights"], ["execute"])
        row = self.wait(lambda d: d["lockReady"])
        self.assertNotIn("approve", row["capabilities"])
        self.assertNotIn("suspend", row["capabilities"])
        self.denied("desktop/decide", **self.action(row, request=row["token"], decision="accept"))
        self.denied("desktop/suspend", **self.action(row))
        self.assertFalse(self.window.actions)

    def test_remove_only_matching_rights_and_preserve_other_projects(self):
        self.batch(projects=[self.source], rights=["execute", "interrupt"])
        self.batch(projects=[self.destination])
        prior = self.rules()
        self.apply(self.review("restrict"))
        saved = self.rules()
        self.assertEqual(saved[self.source], prior[self.source])
        self.assertEqual(set(saved[self.destination].rights), {"execute", "interrupt"})
        self.apply(self.review("restrict", projects=[self.source], remove=["interrupt"]))
        self.assertEqual(self.rules()[self.source].rights, ("execute",))
        self.assertEqual(self.rules()[self.destination], saved[self.destination])

    def test_active_trust_allows_only_revocation_and_never_stops_the_task(self):
        self.batch()
        stale = self.review()
        self.switch(self.choice())
        row = self.wait(lambda d: d["lockReady"])
        prior = self.rules()
        self.apply(stale, denied=True)
        meta = self.managed(self.hub(False))[self.source]
        self.assertTrue(meta["active"])
        self.assertFalse(meta["temporary"] or meta["canRenew"])
        for action in ("restrict", "renew"):
            self.apply(self.review(action, projects=list(reversed(self.projects))), denied=True)
            self.assertEqual(self.rules(), prior)
        self.assertTrue(self.call()["resumed"])
        result = self.apply(self.review(projects=[self.source]))
        self.assertFalse(result["activeProject"] or result["activeTask"])
        self.assertTrue(self.window.closed.wait(3))
        self.assertFalse(self.call(mobile=True)["enabled"])
        self.denied("desktop/steer", **self.action(row, text="已撤销"))
        self.assertFalse(self.window.actions)
        self.assertEqual(self.running_tasks(), {self.task})
        self.assertEqual(self.rules(), {self.destination: prior[self.destination]})
        self.assertEqual(set(self.rows(self.hub())), {self.destination})
        self.assertEqual(self.env.identity.settings.devices(self.scope.principal), {self.peer.id: "device"})

    def test_temporary_control_blocks_all_edits_even_with_an_idle_second_member(self):
        self.batch(projects=[self.destination])
        self.save()
        prior = self.rules()
        meta = self.managed(self.hub(False))[self.source]
        self.assertTrue(meta["temporary"])
        self.assertFalse(meta["active"] or meta["canRenew"])
        for action in ("renew", "restrict", "revoke"):
            self.apply(self.review(action, projects=list(reversed(self.projects))), denied=True)
            self.assertEqual(self.rules(), prior)
        self.apply(self.review(projects=[self.destination]))
        self.assertTrue(self.call()["enabled"])
        self.assertFalse(self.call()["resumed"])
        self.assertEqual(self.call(mobile=True)["channel"], self.channel)
        self.assertEqual(self.rules(), {self.source: prior[self.source]})

    def test_automatic_trust_keeps_its_mode_pin_and_pause_but_old_resume_is_invalid(self):
        self.save()
        self.toggle(True)
        self.expire()
        old = self.call(mobile=True)
        self.assertEqual(old["auto"]["state"], "resume")
        self.apply(self.review("renew", projects=[self.source]))
        self.step(old, denied=True)
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        self.call("trust/end", mobile=True, id=self.call()["trust"]["id"], confirm=True)
        prior = self.rules()[self.source]
        self.assertTrue(prior.automatic and prior.paused and prior.pin)
        result = self.apply(self.review("restrict", projects=[self.source]))
        saved = self.rules()[self.source]
        self.assertEqual(
            saved, replace(prior, id=saved.id, rights=tuple(r for r in prior.rights if r != "approve"))
        )
        row = self.managed(result)[self.source]
        self.assertTrue(row["automatic"] and row["paused"])
        self.assertNotIn(prior.pin, json.dumps(result))
        self.assertEqual(self.call(mobile=True)["auto"]["state"], "paused")
        self.assertFalse(self.window.actions)

    def test_two_approved_devices_must_be_edited_separately(self):
        tablet = self.env.net.network.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.batch(projects=[self.source])
        self.batch(projects=[self.destination], device=tablet.id)
        prior = self.rules()
        for device in (tablet.id, self.peer.id):
            self.apply(self.review("renew", device=device), denied=True)
            self.apply(self.review("restrict", device=device), denied=True)
            self.apply(self.review("revoke", device=device), denied=True)
        self.assertEqual(self.rules(), prior)
        self.assertEqual(set(self.rows(self.hub())), {self.source})
        self.assertNotIn(tablet.id, json.dumps(self.hub()))
        result = self.apply(self.review(device=tablet.id, projects=[self.destination]))
        self.assertEqual(set(self.managed(result)), {self.source})
        self.assertEqual(self.rules(), {self.source: prior[self.source]})
        self.assertEqual(len(result["devices"]), 2)

    def test_offline_project_cannot_renew_but_can_be_revoked_locally(self):
        self.batch()
        stale = self.review("renew")
        before = self.rules()
        with patch.dict(self.view.roots, {self.destination: None}):
            self.apply(stale, denied=True)
            self.assertFalse(self.managed(self.hub(False))[self.destination]["canRenew"])
            self.apply(self.review("renew"), denied=True)
            self.assertEqual(self.rules(), before)
            self.apply(self.review(projects=[self.destination]))
        self.assertEqual(self.rules(), {self.source: before[self.source]})

    def test_missing_device_rejects_renewal_but_not_local_revocation(self):
        self.batch()
        stale = self.review("renew")
        prior = self.rules()
        with patch.object(self.app.control, "_devices", return_value=[]):
            self.apply(stale, denied=True)
            self.assertFalse(any(r["canRenew"] for r in self.managed(self.hub(False)).values()))
            self.apply(self.review("renew"), denied=True)
            self.assertEqual(self.rules(), prior)
            result = self.apply(self.review())
        self.assertFalse(self.rules())
        self.assertEqual(result["management"], dict(ticket="", rules=[]))
        self.assertEqual(result["free"], MAX_TRUST)
        self.assertFalse(self.hub()["projects"])

    def test_expired_tickets_and_unrelated_tokens_never_authorize_changes(self):
        self.batch()
        stale = self.review()
        prior = self.rules()
        control = self.app.control
        with control.lock:
            control.policy.offer = replace(control.policy.offer, deadline=0)
        self.apply(stale, denied=True)
        fresh = self.review()
        self.assertNotEqual(fresh["ticket"], stale["ticket"])
        for ticket in (
            self.hub(False)["setup"],
            self.choice()["ticket"],
            self.call(mobile=True)["pick"]["ticket"],
            uuid4().hex,
        ):
            self.apply(fresh | dict(ticket=ticket), denied=True)
        self.assertEqual(self.rules(), prior)
        self.post(
            "trust/batch",
            self.setup_fields(projects=[self.unselected], ticket=fresh["ticket"]),
            mobile=False,
            denied=True,
        )
        self.assertEqual(self.rules(), prior)
        self.adapter.assert_not_called()

    def test_current_account_scope_excludes_unselected_projects_and_invalidates_old_ticket(self):
        self.batch()
        before = self.rules()
        stale = self.review()
        self.env.identity.projects = frozenset({self.source})
        self.env.identity.api.check()
        self.apply(stale, denied=True)
        self.scope = self.app.accounts.current()
        self.headers = {"X-Orbit-View": self.scope.stamp}
        self.assertEqual(set(self.managed(self.hub(False))), {self.source})
        self.apply(self.review(), denied=True)
        self.assertEqual(self.rules(), before)
        self.apply(self.review(projects=[self.source]))
        self.assertEqual(self.rules(), {self.destination: before[self.destination]})

    def test_one_review_cannot_apply_two_concurrent_edits(self):
        self.batch()
        request = self.review()
        barrier = threading.Barrier(2, timeout=4)

        def apply(project):
            barrier.wait()
            return self.request(
                BASE + "trust/manage", data=request | dict(projects=[project]), headers=self.headers
            )[0]

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(apply, self.projects))
        self.assertEqual(results.count(200), 1)
        self.assertIn(next(code for code in results if code != 200), pick.REJECTED)
        self.assertEqual(set(self.rules()), {self.projects[1 - results.index(200)]})

    def test_rule_change_between_review_and_commit_rejects_entire_operation(self):
        self.batch()
        request = self.review("restrict")
        before = self.rules()
        prefs = self.env.identity.settings
        other = before[self.destination]
        replacement = replace(other, id=uuid4().hex[:24], rights=("execute",))
        edit = prefs.edit_trust

        def concurrent_edit(*args, **kwargs):
            prefs.change_trust(self.scope.principal, self.destination, other, replacement)
            edit(*args, **kwargs)

        with patch.object(prefs, "edit_trust", side_effect=concurrent_edit):
            self.apply(request, denied=True)
        self.assertEqual(self.rules(), before | {self.destination: replacement})

    def test_replaced_preferences_file_requires_review_even_when_rules_are_identical(self):
        self.batch()
        request = self.review()
        prior = self.rules()
        prefs = self.env.identity.settings
        second = Settings(prefs.path)
        owner = self.scope.principal
        edit = prefs.edit_trust
        rule = prior[self.source]

        def other_instance(*args, **kwargs):
            second.change_trust(owner, self.source, rule, rule)
            edit(*args, **kwargs)

        with patch.object(prefs, "edit_trust", side_effect=other_instance) as changed:
            self.apply(request, denied=True)
            changed.assert_called_once()
        self.assertEqual(self.rules(), prior)
        self.assertEqual(second.trusted(owner), prior)
        self.assertNotEqual(self.review()["ticket"], request["ticket"])

    def test_storage_failure_does_not_disconnect_active_phone_or_revoke_other_rules(self):
        self.batch()
        self.switch(self.choice())
        self.wait(lambda d: d["lockReady"])
        request = self.review()
        prior = self.rules()
        prefs = self.env.identity.settings
        baseline = prefs.path.read_bytes()
        with patch.object(prefs, "_commit", side_effect=OSError("simulated unavailable storage")):
            code, _, _ = self.request(BASE + "trust/manage", data=request, headers=self.headers)
            self.assertEqual(code, 503)
        self.assertEqual(prefs.path.read_bytes(), baseline)
        self.assertEqual(self.rules(), prior)
        self.assertEqual(self.call(mobile=True)["channel"], self.channel)
        self.assertTrue(self.call(mobile=True)["desktop"]["lockReady"])
        self.assertFalse(self.window.closed.is_set() or self.window.actions)
        self.apply(request, denied=True)

    def test_expired_policy_cannot_be_recreated_through_renew_or_stale_confirmation(self):
        self.batch()
        request = self.review("renew")
        deadline = max(rule.until for rule in self.rules().values())
        with patch("time.time", return_value=deadline / 1000 + 1):
            self.apply(request, denied=True)
            self.assertFalse(self.rules())
            self.assertFalse(self.hub()["projects"])
            self.assertEqual(self.hub(False)["management"], dict(ticket="", rules=[]))
            self.apply(self.review("renew", ticket=uuid4().hex), denied=True)
            self.assertFalse(self.rules())

    def test_reapproved_same_device_cannot_reuse_previous_review(self):
        self.batch()
        stale = self.review("renew")
        self.ok("/api/remote/revoke", data={"device": self.peer.id})
        self.ok(
            "/api/remote/approve",
            data=dict(account=self.scope.stamp, mode="device", device=self.peer.id),
        )
        self.reconnect()
        self.assertFalse(self.rules())
        self.apply(stale, denied=True)
        self.batch(rights=["execute"])
        fresh = self.rules()
        self.apply(stale, denied=True)
        self.assertEqual(self.rules(), fresh)
        self.assertNotEqual(stale["ticket"], self.review()["ticket"])

    def test_renew_requires_a_fresh_matching_device_even_if_list_is_unchanged(self):
        self.batch()
        request = self.review("renew")
        prior = self.rules()
        with patch.object(self.app.remote, "approved_grant", return_value=None):
            self.apply(request, denied=True)
        self.assertEqual(self.rules(), prior)
        self.apply(request, denied=True)

    def test_project_label_change_invalidates_review_even_when_directory_is_unchanged(self):
        self.batch()
        before = self.rules()
        stale = self.review()
        project = next(p for p in self.view.manifest["projects"] if p["id"] == self.source)
        with patch.dict(project, name="另一个示例名称"):
            self.apply(stale, denied=True)
            self.assertNotEqual(self.review()["ticket"], stale["ticket"])
            self.assertEqual(self.rules(), before)

    def test_revocation_during_window_check_discards_pending_action_and_old_lease(self):
        self.batch()
        self.switch(self.choice())
        row = self.wait(lambda d: d["lockReady"])
        self.window.release.clear()
        self.addCleanup(self.window.release.set)
        args = self.action(row, text="等待核对", nonce=uuid4().hex)
        self.call("desktop/steer", mobile=True, **args)
        self.assertTrue(self.window.invoked.wait(3))
        self.apply(self.review(projects=[self.source]))
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        self.denied("desktop/steer", **args)
        self.assertFalse(self.window.actions)
        self.assertFalse(self.call(mobile=True)["receipts"])
        self.assertEqual(self.running_tasks(), {self.task})
        self.assertEqual(set(self.rows(self.hub())), {self.destination})
