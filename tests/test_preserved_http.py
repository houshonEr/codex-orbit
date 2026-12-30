"""Temporary control survives an explicit same-phone switch. All workers and windows are synthetic."""

import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import uuid4

from tests import test_control_http, test_hub_http, test_pick_http
from tests.test_control_http import BASE


class PreservedHTTPTests(unittest.TestCase):
    base = test_hub_http.HubHTTPTests
    request, ok, login_phone, approve = base.request, base.ok, base.login_phone, base.approve
    call, wait, poll, denied = base.call, base.wait, base.poll, base.denied
    enable, temporary, access = base.enable, base.temporary, base.access
    binding, selection, action = base.binding, base.selection, base.action
    hub, post, batch, setup_fields = base.hub, base.post, base.batch, base.setup_fields
    rows, turns = staticmethod(base.rows), staticmethod(base.turns)
    choice, next_window, reconnect = base.choice, base.next_window, base.reconnect
    interrupted, running_tasks = base.interrupted, base.running_tasks
    wait_for = test_control_http.ControlHTTPTests.wait_for

    def setUp(self):
        self.base.setUp(self)
        self.away = self.next_window(self.other)
        self.adapter.side_effect = lambda spec: {self.task: self.window, self.other: self.away}[spec["task"]]

    def prepare(self, *, desk=True, rights=None):
        self.batch(projects=[self.destination], rights=rights or self.grant["rights"])
        if desk:
            self.temporary()
        else:
            self.enable()
        return self.call(mobile=True)

    def visit(self, request=None):
        # Leave the ordinary test client on the temporary project and its original channel.
        request = request or self.choice(self.destination, self.other)
        status = self.post("trust/switch", request)
        self.assertEqual(status["project"], self.destination)
        self.assertTrue(status["enabled"] and status["resumed"])
        self.assertFalse(status["parked"])
        self.assertNotEqual(status["channel"], self.channel)
        self.project = self.destination
        try:
            self.wait(lambda d: d["lockReady"] and d["task"] == self.other)
            return self.call(mobile=True)
        finally:
            self.project = self.source

    def original(self, before, *, parked):
        status = self.call(mobile=True)
        self.assertTrue(status["enabled"])
        self.assertFalse(status["resumed"])
        self.assertIs(status["parked"], parked)
        for field in ("project", "channel", "until", "rights"):
            self.assertEqual(status[field], before[field], field)
        self.assertEqual(
            (status["temporaryProject"], status["temporaryUntil"]), (self.source, before["until"])
        )
        for mobile in (True, False):
            data = self.hub(mobile)
            self.assertEqual(data["temporaryProject"], self.source)
            self.assertEqual(data["temporaryUntil"], before["until"])
            self.assertEqual(data["activeProject"], self.destination if parked else self.source)
            row = self.rows(data)[self.source]
            self.assertEqual(row["mode"], "temporary")
            self.assertEqual((row["rights"], row["until"]), (before["rights"], before["until"]))
        return status

    def submit(self, prompt, *, queue=False, mobile=True, project=None):
        fields = self.fields | dict(project=project or self.source, prompt=prompt, queue=queue)
        draft = self.call("preview", mobile=mobile, **fields)
        self.call("send", mobile=mobile, project=fields["project"], ticket=draft["ticket"], confirm=True)
        return draft["id"]

    def test_switch_and_return_keep_channel_and_permissions_but_never_a_window_confirmation(self):
        before = self.prepare(rights=["execute"])
        self.post("trust/switch", self.choice())
        row = self.wait(lambda d: d["lockReady"])
        old = self.action(row, text="原窗口确认")
        there = self.choice(self.destination, self.other)
        other = self.visit(there)
        self.assertTrue(self.window.closed.wait(3))
        self.assertEqual(other["rights"], ["execute"])
        self.assertEqual(self.hub()["activeTask"], self.other)
        self.assertEqual(self.original(before, parked=True)["desktop"]["state"], "off")
        self.denied("desktop/steer", **old)
        self.denied(
            "desktop/suspend",
            project=self.destination,
            channel=other["channel"],
            **self.action(other["desktop"]),
        )
        self.post("trust/switch", there, denied=True)
        back = self.choice()
        self.post("trust/switch", back)
        restored = self.wait(lambda d: d["lockReady"] and d["task"] == self.task)
        self.assertTrue(self.away.closed.wait(3))
        self.assertNotEqual(restored["token"], row["token"])
        self.denied("desktop/steer", **old)
        self.post("trust/switch", back, denied=True)
        self.original(before, parked=False)
        self.assertFalse(self.call(project=self.destination, mobile=True)["enabled"])
        self.assertFalse(self.window.actions or self.away.actions)
        self.call("desktop/steer", mobile=True, **self.action(restored, text="返回后重新确认"))
        self.wait(lambda d: (d.get("receipt") or {}).get("state") == "confirmed")
        self.assertEqual(self.window.actions, [("steer", "返回后重新确认")])

    def test_interrupted_temporary_turn_can_be_located_but_is_never_auto_recovered(self):
        before = self.prepare()
        self.visit()
        self.interrupted()
        self.window.head.update(state="interrupted")
        self.window.screen.update(steer=False, suspend=False, recover=True)
        choice = self.choice()
        self.assertEqual(self.turns(self.rows(self.hub())[self.source])[self.task]["state"], "interrupted")
        self.post("trust/pick", choice, denied=True)
        self.post("trust/switch", choice)
        held = self.wait(lambda d: d["state"] == "paused" and d["lockReady"])
        self.original(before, parked=False)
        self.assertCountEqual(held["capabilities"], ["recover", "handoff"])
        self.assertEqual(self.window.head["state"], "interrupted")
        self.assertFalse(self.window.actions or self.away.actions)

    def test_running_job_queue_draft_and_receipts_survive_switch_and_graceful_return(self):
        before = self.prepare()
        first = self.submit("持续核对初稿")
        self.wait_for("running")
        self.call("pause", mobile=True, paused=True)
        second = self.submit("后续检查", queue=True)
        preview = self.call("preview", mobile=True, **(self.fields | dict(prompt="稍后提交", queue=True)))
        initial = self.call(mobile=True)
        other = self.visit()
        source = self.original(before, parked=True)
        self.assertTrue(source["paused"])
        self.assertEqual(source["receipts"], initial["receipts"])
        self.assertFalse(other["jobs"] or other["receipts"])
        self.assertEqual(
            [(j["id"], j["state"]) for j in source["jobs"]], [(first, "running"), (second, "queued")]
        )
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        rows = self.rows(self.call("summary", mobile=True))
        row = rows[self.source]
        self.assertEqual(row["temporaryUntil"], before["until"])
        self.assertNotIn("temporaryUntil", rows[self.destination])
        self.assertTrue(row["enabled"] and row["canExecute"] and row["paused"] and row["parked"])
        self.assertEqual((row["running"], row["queued"]), (1, 1))
        self.denied("steer", channel=other["channel"], id=first, text="不能混用授权")
        self.call("steer", mobile=True, id=first, text="核对手机图标")
        self.poll(lambda d: "核对手机图标" in d["jobs"][0]["text"], mobile=True)
        self.call("send", mobile=True, ticket=preview["ticket"], confirm=True)
        self.assertEqual(self.hub()["activeTask"], self.other)
        self.call(
            "trust/end",
            project=self.destination,
            channel=other["channel"],
            id=other["trust"]["id"],
            mobile=True,
            confirm=True,
        )
        after = self.original(before, parked=False)
        self.assertEqual([j["id"] for j in after["jobs"]], [first, second, preview["id"]])
        self.assertEqual(after["jobs"][0]["state"], "running")
        self.assertTrue(after["paused"] and after["desktop"]["lockAccess"] and after["desktop"]["selectable"])
        self.assertFalse(self.hub()["activeTask"])
        self.assertEqual(after["desktop"]["state"], "off")
        self.assertFalse(self.window.actions or self.away.actions)
        self.adapter.assert_called_once()

    def test_approve_only_lease_remains_usable_without_gaining_execution_or_desktop_access(self):
        self.grant["rights"] = ["approve"]
        before = self.prepare(desk=False, rights=["execute"])
        self.submit("等待核对操作", mobile=False)
        job = self.wait_for("waiting")
        other = self.visit()
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        source = self.original(before, parked=True)
        self.assertEqual(source["rights"], ["approve"])
        self.assertEqual(source["inbox"][0]["action"], "approve")
        self.assertEqual(self.call("summary", mobile=True)["inbox"]["approve"], 1)
        args = dict(
            id=job["id"], request=job["question"]["id"], decision="accept", answer="", nonce=uuid4().hex
        )
        self.denied("respond", **args, channel=other["channel"])
        self.call("respond", mobile=True, **args)
        self.call("respond", mobile=True, **args)
        q = self.wait_for("waiting")["question"]
        self.assertEqual(q["kind"], "input")
        reply = dict(id=job["id"], request=q["id"], answer="电脑补充", decision="answer")
        self.denied("respond", **reply)
        self.call("respond", **reply)
        self.wait_for("done")
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        self.assertEqual(self.hub()["activeTask"], self.other)
        self.assertFalse(self.away.actions)

    def test_no_desktop_permission_allows_departure_and_basic_controls_not_window_return(self):
        before = self.prepare(desk=False)
        self.visit()
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        self.denied("desktop/connect", **(self.binding() | dict(device="")))
        self.call("pause", mobile=True, paused=True)
        queued = self.submit("临时项目继续排队", queue=True)
        self.assertEqual(self.original(before, parked=True)["jobs"][0]["id"], queued)
        self.call("cancel", mobile=True, id=queued)
        self.assertEqual(self.hub()["activeTask"], self.other)
        self.call("disable", project=self.destination)
        source = self.original(before, parked=False)
        self.assertTrue(source["paused"])
        self.assertFalse(source["desktop"]["selectable"] or source["desktop"]["lockAccess"])
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        self.assertFalse(self.window.actions or self.away.actions)

    def test_temporary_queue_survives_two_trusted_visits_including_an_interrupted_target(self):
        # Use the third project for ordinary work, leaving both desktop projects trusted.
        self.interrupted()
        self.window.head.update(state="interrupted")
        self.window.screen.update(steer=False, suspend=False, recover=True)
        self.batch()
        self.project = self.unselected
        self.enable()
        self.call("pause", mobile=True, paused=True)
        job = self.submit("等待继续核对展签", project=self.project, queue=True)
        before = self.call(mobile=True)
        self.project = self.destination
        first = self.post("trust/switch", self.choice(self.destination, self.other))
        row = self.wait(lambda d: d["lockReady"])
        self.project = self.source
        self.post("trust/switch", self.choice())
        self.wait(lambda d: d["state"] == "paused" and d["lockReady"])
        self.assertTrue(self.away.closed.wait(3))
        self.denied(
            "desktop/steer",
            project=self.destination,
            channel=first["channel"],
            **self.action(row, text="不允许沿用上一个项目的确认"),
        )
        self.assertFalse(self.call(project=self.destination, mobile=True)["enabled"])
        self.assertEqual(self.hub()["temporaryProject"], self.unselected)
        self.assertEqual(self.hub()["activeTask"], self.task)
        self.assertTrue(self.call(project=self.unselected, mobile=True)["parked"])
        self.call("disable")
        self.project = self.unselected
        current = self.call(mobile=True)
        self.assertFalse(current["parked"])
        for field in ("channel", "rights", "until", "paused", "jobs"):
            self.assertEqual(current[field], before[field], field)
        self.assertEqual(self.hub()["activeProject"], self.unselected)
        self.assertFalse(self.window.actions or self.away.actions)
        self.call("cancel", mobile=True, id=job)

    def test_unconfirmed_paths_and_legacy_pick_cannot_displace_a_temporary_grant(self):
        self.batch(projects=[self.destination])
        trust = self.call(project=self.destination)["trust"]
        self.call("trust/auto", project=self.destination, id=trust["id"], allowed=True, confirm=True)
        pending = self.call(project=self.destination, mobile=True)
        old = self.choice(self.destination, self.other)
        self.temporary()
        before = self.call(mobile=True)
        dest = self.call(project=self.destination, mobile=True)
        self.assertFalse((dest["pick"] or {}).get("ticket"))
        self.assertFalse((dest["auto"] or {}).get("ticket"))
        common = dict(project=self.destination, id=pending["trust"]["id"])
        self.post("trust/return", dict(common, ticket=pending["auto"]["ticket"]), denied=True)
        self.post("trust/resume", dict(common, nonce=uuid4().hex, confirm=True), denied=True)
        self.post("trust/pick", old | dict(ticket=pending["pick"]["ticket"]), denied=True)
        self.post("trust/switch", old, denied=True)
        offer = self.choice(self.destination, self.other)
        self.post("trust/pick", offer, denied=True)
        self.post("trust/switch", offer | dict(confirm=False), denied=True)
        self.original(before, parked=False)
        self.adapter.assert_not_called()

    def test_busy_source_window_blocks_switch_until_single_action_finishes(self):
        before = self.prepare()
        self.post("trust/switch", self.choice())
        row = self.wait(lambda d: d["lockReady"])
        stale = self.choice(self.destination, self.other)
        self.window.release.clear()
        self.addCleanup(self.window.release.set)
        self.call("desktop/steer", mobile=True, **self.action(row, text="正在核对原对话"))
        self.assertTrue(self.window.invoked.wait(3))
        self.assertFalse(self.rows(self.hub())[self.destination]["ticket"])
        self.post("trust/switch", stale, denied=True)
        self.assertFalse(self.window.closed.is_set())
        self.window.release.set()
        self.wait(lambda d: (d.get("receipt") or {}).get("state") == "confirmed")
        self.post("trust/switch", stale, denied=True)
        self.visit()
        self.original(before, parked=True)
        self.assertEqual(self.window.actions, [("steer", "正在核对原对话")])
        self.assertFalse(self.away.actions)

    def test_stored_rule_cannot_override_parked_permissions_or_force_automatic_return(self):
        before = self.prepare()
        rule = self.call("trust/save", device=self.peer.id, until=before["until"], days=30, confirm=True)[
            "trust"
        ]
        self.call("trust/auto", id=rule["id"], allowed=True, confirm=True)
        ready = self.call(mobile=True)
        self.assertTrue(ready["auto"]["ticket"])
        other = self.visit()
        parked = self.original(before, parked=True)
        self.assertFalse(parked["auto"]["ticket"] or (parked["pick"] or {}).get("ticket"))
        pending = dict(project=self.source, id=ready["trust"]["id"], ticket=ready["auto"]["ticket"])
        self.post("trust/return", pending, denied=True)
        plan = self.hub(False)["management"]
        grant = next(rule for rule in plan["rules"] if rule["project"] == self.source)
        self.assertTrue(grant["temporary"])
        self.assertFalse(grant["active"] or grant["canRenew"])
        self.post(
            "trust/manage",
            dict(
                ticket=plan["ticket"],
                projects=[self.source],
                device=self.peer.id,
                action="revoke",
                days=0,
                remove=[],
                confirm=True,
            ),
            mobile=False,
            denied=True,
        )
        old = self.choice()
        self.access(False)
        self.post("trust/switch", old, denied=True)
        self.assertFalse(self.rows(self.hub())[self.source]["ticket"])
        source = self.original(before, parked=True)
        self.assertFalse(source["trust"] or source["desktop"]["lockAccess"])
        self.assertTrue(source["desktop"]["selectable"])
        self.assertEqual(self.call(project=self.destination, mobile=True)["channel"], other["channel"])
        self.assertFalse(self.away.closed.is_set() or self.away.actions)
        self.adapter.assert_called_once()

    def test_occupied_target_rejects_old_offer_and_never_interrupts_queued_or_active_job(self):
        before = self.prepare()
        stale = self.choice(self.destination, self.other)
        self.call("pause", project=self.destination, paused=True)
        active = self.submit("持续检查目标", project=self.destination, queue=True, mobile=False)
        for state in ("queued", "running"):
            if state == "running":
                self.call("pause", project=self.destination, paused=False)
                self.project = self.destination
                try:
                    self.wait_for("running")
                finally:
                    self.project = self.source
            self.assertFalse(self.rows(self.hub())[self.destination]["ticket"])
            self.post("trust/switch", stale, denied=True)
            job = self.call(project=self.destination)["jobs"][0]
            self.assertEqual((job["id"], job["state"]), (active, state))
            self.original(before, parked=False)
        self.adapter.assert_not_called()

    def test_temporary_expiry_retires_the_original_channel_without_stopping_the_other_window(self):
        self.prepare()
        other = self.visit()
        stale = self.choice()
        with self.app.control.lock:
            self.app.control.parked.deadline = 0
        hub = self.hub()
        self.assertFalse(hub["temporaryProject"])
        self.assertNotIn(self.source, self.rows(hub))
        self.assertFalse(self.call(mobile=True)["enabled"])
        self.denied("pause", paused=True)
        self.post("trust/switch", stale, denied=True)
        current = self.call(project=self.destination, mobile=True)
        self.assertEqual(other["channel"], current["channel"])
        self.assertTrue(current["desktop"]["lockReady"])
        self.assertFalse(self.away.closed.is_set() or self.away.actions)

    def test_expired_target_restores_original_permissions_without_reconnecting_a_window(self):
        before = self.prepare()
        self.post("trust/switch", self.choice())
        self.wait(lambda d: d["lockReady"])
        self.visit()
        with self.app.control.lock:
            self.app.control.lease.deadline = 0
        source = self.original(before, parked=False)
        self.assertEqual(source["desktop"]["state"], "off")
        self.assertTrue(source["desktop"]["selectable"] and source["desktop"]["lockAccess"])
        self.assertFalse(self.hub()["activeTask"])
        self.assertTrue(self.away.closed.wait(3))
        self.assertFalse(self.window.actions or self.away.actions)
        self.assertEqual(self.adapter.call_count, 2)
        self.assertTrue(self.choice()["ticket"])

    def test_revoking_parked_control_invalidates_return_ticket_and_leaves_destination_in_place(self):
        self.prepare()
        other = self.visit()
        old = self.choice()
        self.call("disable", project=self.source)
        hub = self.hub()
        self.assertFalse(hub["temporaryProject"])
        self.assertEqual(hub["activeProject"], self.destination)
        self.assertNotIn(self.source, self.rows(hub))
        self.post("trust/switch", old, denied=True)
        self.denied("pause", paused=True)
        self.assertEqual(self.call(project=self.destination, mobile=True)["channel"], other["channel"])
        self.assertFalse(self.away.closed.is_set())

    def test_revoking_active_trust_restores_parked_control_without_affecting_its_work(self):
        before = self.prepare(desk=False)
        job = self.submit("持续检查旧任务")
        self.wait_for("running")
        self.visit()
        ticket = self.hub(False)["management"]["ticket"]
        result = self.post(
            "trust/manage",
            dict(
                ticket=ticket,
                projects=[self.destination],
                device=self.peer.id,
                action="revoke",
                days=0,
                remove=[],
                confirm=True,
            ),
            mobile=False,
        )
        self.assertEqual(result["activeProject"], self.source)
        self.assertTrue(self.away.closed.wait(3))
        current = self.original(before, parked=False)
        self.assertEqual((current["jobs"][0]["id"], current["jobs"][0]["state"]), (job, "running"))
        self.assertNotIn(self.destination, self.rows(self.hub()))
        self.assertFalse(self.window.actions or self.away.actions)

    def test_other_device_cannot_displace_or_inspect_the_temporary_project(self):
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.batch(projects=[self.destination], device=tablet.id)
        self.temporary()
        before = self.call(mobile=True)
        ticket = self.choice()["ticket"]
        self.assertNotIn(self.destination, self.rows(self.hub()))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        data = self.hub()
        self.assertFalse(data["temporaryProject"] or data["activeProject"] or data["activeTask"])
        self.assertNotIn(self.source, json.dumps(data))
        self.assertFalse(self.rows(data)[self.destination]["ticket"])
        self.post(
            "trust/switch",
            dict(project=self.destination, task=self.other, ticket=ticket, confirm=True),
            denied=True,
        )
        self.env.net.network = net
        self.reconnect()
        self.original(before, parked=False)
        self.adapter.assert_not_called()

    def test_device_revocation_ends_both_authorizations_and_never_revives_the_original_channel(self):
        self.prepare()
        self.submit("持续等待授权")
        self.wait_for("running")
        self.visit()
        self.ok("/api/remote/revoke", data={"device": self.peer.id})
        hub = self.hub(False)
        self.assertFalse(hub["temporaryProject"] or hub["activeProject"] or hub["activeTask"])
        self.assertTrue(self.away.closed.wait(3))
        self.wait_for("interrupted")
        self.ok(
            "/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=self.peer.id)
        )
        self.reconnect()
        self.assertFalse(self.hub()["projects"])
        self.denied("pause", paused=True)
        self.assertFalse(self.away.actions)

    def test_concurrent_confirmation_parks_exactly_one_original_grant(self):
        before = self.prepare()
        fields = self.choice(self.destination, self.other)
        barrier = threading.Barrier(2, timeout=4)

        def submit():
            barrier.wait()
            return self.request(BASE + "trust/switch", data=fields, headers=self.headers, **self.phone)[0]

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(submit) for _ in range(2)]
            codes = [f.result(timeout=8) for f in futures]
        self.assertEqual(codes.count(200), 1)
        self.assertIn(next(code for code in codes if code != 200), test_pick_http.REJECTED)
        self.original(before, parked=True)
        self.adapter.assert_called_once()
        self.assertFalse(self.away.actions)
