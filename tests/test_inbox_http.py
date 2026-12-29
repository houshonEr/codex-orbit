"""Decision index over synthetic desktop, control, shared terminal and background sessions."""

import json
import unittest
from collections import Counter
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

from tests import test_hub_http as suite
from tests import test_live_http as live
from tests import test_locked_http as locked
from tests.control_fixture import DemoEngine, DemoLive


class AskingSession(DemoLive):
    # Use the ordinary two-question simulation instead of DemoLive's quiet attachment.
    run = DemoEngine.run


class InboxHTTPTests(unittest.TestCase):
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
    wait = suite.HubHTTPTests.wait
    action = suite.HubHTTPTests.action
    expire = suite.HubHTTPTests.expire
    next_window = suite.HubHTTPTests.next_window
    reconnect = suite.HubHTTPTests.reconnect
    post = suite.HubHTTPTests.post
    hub = suite.HubHTTPTests.hub
    rows = staticmethod(suite.HubHTTPTests.rows)
    turns = staticmethod(suite.HubHTTPTests.turns)
    batch = suite.HubHTTPTests.batch
    setup_fields = suite.HubHTTPTests.setup_fields
    choice = suite.HubHTTPTests.choice
    switch = suite.HubHTTPTests.switch
    change = locked.LockedHTTPTests.change
    start = live.LiveTests.start
    wait_for = live.LiveTests.wait_for

    def inbox(self, mobile=True):
        entries = self.hub(mobile)["inbox"]
        summary = self.call("summary", mobile=mobile)["inbox"]
        counts = Counter(e["action"] for e in entries)
        self.assertEqual(summary, {key: counts[key] for key in ("approve", "answer", "join")})
        self.assertEqual(len({e["id"] for e in entries}), len(entries))
        for entry in entries:
            self.assertEqual(set(entry), {"id", "project", "task", "source", "kind", "action", "created"})
            self.assertTrue(entry["id"])
            self.assertIs(type(entry["created"]), int)
            self.assertGreaterEqual(entry["created"], 0)
        status = self.call(mobile=mobile)
        expected = [e for e in entries if e["project"] == self.project]
        self.assertCountEqual(status["inbox"], expected)
        return entries

    def one(self, source, kind, action, *, task="", mobile=True):
        entries = self.inbox(mobile)
        self.assertEqual(len(entries), 1)
        item = entries[0]
        self.assertEqual(
            (item["project"], item["task"], item["source"], item["kind"], item["action"]),
            (self.project, task, source, kind, action),
        )
        return item

    def ask(self, *, mobile=False, **changes):
        draft = self.call("preview", mobile=mobile, **(self.fields | changes))
        self.call("send", mobile=mobile, ticket=draft["ticket"], confirm=True)
        return self.wait_for("waiting")

    @staticmethod
    def decision(job, decision="accept", answer=""):
        return dict(id=job["id"], request=job["question"]["id"], decision=decision, answer=answer)

    def terminal(self, signal="approval"):
        self.enterContext(patch.object(self.host, "scan", return_value={self.task: signal}))
        self.enterContext(patch("server.live._engine", AskingSession))
        self.start()

    def background(self, signal="approval"):
        self.enterContext(patch("server.desktop.probe_background", return_value=signal))
        factory = self.enterContext(patch("server.control.BackgroundHost"))
        factory.return_value.engine.side_effect = lambda: AskingSession(self.host)
        self.window.screen = {"code": "locked"}
        self.call("desktop/connect", **self.binding())
        row = self.wait(lambda d: "join" in d["capabilities"])
        return row, factory

    def test_control_approval_answer_replacement_and_one_time_resolution(self):
        self.enable()
        self.assertFalse(self.inbox())
        job = self.ask(mobile=True)
        approval = self.one("control", "approval", "approve")
        pc = self.one("control", "approval", "approve", mobile=False)
        self.assertNotEqual(approval["id"], pc["id"])
        decision = self.decision(job)
        self.assertNotIn(approval["id"], (job["id"], decision["request"], self.channel))
        for invalid in (dict(id=approval["id"]), dict(request=approval["id"]), dict(request=pc["id"])):
            self.denied("respond", **(decision | invalid))
        self.assertEqual(self.inbox(), [approval])
        approved = decision | dict(nonce=uuid4().hex)
        for _ in range(2):
            self.call("respond", mobile=True, **approved)
        question = self.wait_for("waiting")
        answer = self.one("control", "input", "answer")
        self.assertNotEqual(approval["id"], answer["id"])
        self.denied("respond", **decision)
        fields = self.decision(question, "answer", question["question"]["options"][0])
        self.denied("respond", **(fields | dict(request=answer["id"])))
        self.call("respond", mobile=True, **fields)
        self.wait_for("done")
        self.denied("respond", **fields)
        self.assertFalse(self.inbox())
        self.assertFalse(self.inbox(mobile=False))

    def test_execute_without_approval_only_receives_the_input_question(self):
        self.grant["rights"] = ["execute"]
        self.enable()
        job = self.ask(mobile=True, mode="fork", task=self.image["task"])
        self.assertFalse(self.inbox())
        # A fork's source is a completed turn. It must not become a link to the pending request.
        self.one("control", "approval", "approve", mobile=False)
        self.denied("respond", **self.decision(job))
        self.call("respond", **self.decision(job))
        pending = self.wait_for("waiting")
        self.one("control", "input", "answer")
        self.call("respond", mobile=True, **self.decision(pending, "answer", "竖版海报"))
        self.wait_for("done")
        self.assertFalse(self.inbox())

    def test_approval_only_does_not_expose_or_answer_input_after_acceptance(self):
        self.grant["rights"] = ["approve"]
        self.enable()
        job = self.ask()
        self.one("control", "approval", "approve")
        self.call("respond", mobile=True, **self.decision(job))
        pending = self.wait_for("waiting")
        self.assertFalse(self.inbox())
        self.one("control", "input", "answer", mobile=False)
        self.denied("respond", **self.decision(pending, "answer", "不应采用"))

    def test_supported_approvals_have_distinct_references_and_no_request_text_in_index(self):
        self.enable()
        job = self.ask()
        original = job["question"]
        ids = {self.one("control", "approval", "approve")["id"]}
        for kind in ("file", "network", "permissions"):
            question = original | dict(kind=kind, detail="模拟审批内容，仅详情可见")
            with self.app.control.lock:
                active = self.app.control.active[self.source]
                self.app.control._event(active, "question", question)
            if kind == "permissions":
                self.assertFalse(self.inbox())
                continue
            entry = self.one("control", "approval", "approve")
            self.assertNotIn(entry["id"], ids)
            self.assertNotIn(question["detail"], json.dumps(entry, ensure_ascii=False))
            ids.add(entry["id"])

    def test_trust_and_desktop_only_lease_never_expose_pc_control_jobs(self):
        self.batch()
        self.ask()
        self.one("control", "approval", "approve", mobile=False)
        self.assertFalse(self.inbox())
        self.next_window(self.other)
        self.switch(self.choice(self.destination, self.other))
        self.wait(lambda row: row["lockReady"])
        self.assertFalse(self.inbox())
        self.assertFalse(self.call(project=self.source, mobile=True)["inbox"])
        self.assertEqual(len(self.inbox(mobile=False)), 1)

    def test_pc_combines_multiple_projects_but_mobile_only_reports_its_grant(self):
        self.enable()
        self.ask()
        self.project = self.destination
        other = self.ask()
        self.call("respond", **self.decision(other))
        self.wait_for("waiting")
        pc = self.inbox(mobile=False)
        self.assertEqual(
            {row["project"]: row["action"] for row in pc},
            {self.source: "approve", self.destination: "answer"},
        )
        self.assertFalse(self.call(mobile=True)["inbox"])
        self.project = self.source
        self.one("control", "approval", "approve")
        self.assertNotIn(self.destination, json.dumps(self.inbox()))

    def test_desktop_approval_uses_a_distinct_reference_and_disappears_after_decision(self):
        self.window.screen.update(approval="模拟校对卡片一", request="original", steer=False)
        self.batch()
        self.switch(self.choice())
        initial = self.wait(lambda row: row.get("approval"))
        first = self.one("desktop", "approval", "approve", task=self.task)
        self.assertNotEqual(first["id"], initial["token"])
        self.assertNotIn("模拟校对卡片一", json.dumps(first, ensure_ascii=False))
        old = self.action(initial, request=initial["approval"]["id"], decision="accept")
        self.denied("desktop/decide", **(old | dict(request=first["id"])))
        self.change(**dict(self.window.screen, approval="模拟校对卡片二", request="replacement"))
        changed = self.wait(lambda d: d.get("approval") and d["token"] != initial["token"])
        second = self.one("desktop", "approval", "approve", task=self.task)
        self.assertNotEqual(second["id"], first["id"])
        self.denied("desktop/decide", **old)
        self.denied("desktop/decide", **(old | dict(token=changed["token"])))
        fields = self.action(
            changed, request=changed["approval"]["id"], decision="decline", nonce=uuid4().hex
        )
        for _ in range(2):
            self.call("desktop/decide", mobile=True, **fields)
        self.wait(lambda d: d["state"] == "ready" and not d.get("approval"))
        self.assertFalse(self.inbox())
        self.assertEqual(self.window.actions, [("decline", "")])

    def test_switching_projects_removes_old_card_and_rejects_pending_decision(self):
        self.window.screen.update(approval="待核对", request="only-on-first", steer=False)
        self.batch()
        self.switch(self.choice())
        current = self.wait(lambda d: d.get("approval"))
        old = self.action(current, request=current["approval"]["id"], decision="accept")
        first = self.one("desktop", "approval", "approve", task=self.task)
        other = self.next_window(self.other)
        self.switch(self.choice(self.destination, self.other))
        self.wait(lambda d: d["lockReady"])
        self.assertFalse(self.inbox())
        self.denied("desktop/decide", project=self.source, **old)
        self.adapter.return_value = self.window
        self.switch(self.choice())
        self.wait(lambda d: d.get("approval"))
        latest = self.one("desktop", "approval", "approve", task=self.task)
        self.assertNotEqual(first["id"], latest["id"])
        self.denied("desktop/decide", **old)
        self.assertFalse(self.window.actions or other.actions)

    def test_inflight_approval_and_revocation_never_leave_an_actionable_card(self):
        self.window.screen.update(approval="确认测试改动", request="pending", steer=False)
        self.batch()
        self.switch(self.choice())
        current = self.wait(lambda d: d.get("approval"))
        self.one("desktop", "approval", "approve", task=self.task)
        self.window.release.clear()
        fields = self.action(current, request=current["approval"]["id"], decision="accept")
        self.call("desktop/decide", mobile=True, **fields)
        self.assertTrue(self.window.invoked.wait(3))
        self.assertFalse(self.inbox())
        self.call("trust/forget", id=self.call()["trust"]["id"], confirm=True)
        self.window.release.set()
        self.assertTrue(self.window.closed.wait(3))
        self.denied("desktop/decide", **fields)
        self.assertFalse(self.inbox())
        self.assertFalse(self.window.actions)

    def test_expired_grant_and_different_approved_phone_lose_the_previous_reference(self):
        self.enable()
        self.ask()
        first = self.one("control", "approval", "approve")
        self.expire()
        self.assertFalse(self.inbox())
        self.enable()
        second = self.one("control", "approval", "approve")
        self.assertNotEqual(first["id"], second["id"])
        net = self.env.net.network
        tablet = net.peers[1]
        self.ok("/api/remote/approve", data=dict(account=self.scope.stamp, mode="device", device=tablet.id))
        self.env.net.network = replace(
            net, peers=(replace(self.peer, ip=tablet.ip), replace(tablet, ip=self.peer.ip))
        )
        self.reconnect()
        self.assertFalse(self.inbox())
        self.one("control", "approval", "approve", mobile=False)

    def test_unattached_terminal_prompts_for_join_then_only_the_attached_question(self):
        self.enable()
        self.terminal()
        item = self.one("terminal", "approval", "join", task=self.task)
        self.assertFalse(self.call()["jobs"])
        self.denied("respond", id=item["id"], request=item["id"], decision="accept", answer="")
        self.call("attach", mobile=True, task=self.task, confirm=True)
        job = self.wait_for("waiting")
        attached = self.one("terminal", "approval", "approve", task=self.task)
        self.assertNotEqual(item["id"], attached["id"])
        self.call("respond", mobile=True, **self.decision(job))
        self.wait_for("waiting")
        self.one("terminal", "input", "answer", task=self.task)

    def test_terminal_join_is_filtered_by_rights_and_remains_read_only(self):
        self.grant["rights"] = ["approve"]
        self.enable()
        self.terminal("input")
        self.assertFalse(self.inbox())
        self.one("terminal", "input", "join", mobile=False, task=self.task)
        self.call("disable")
        self.grant["rights"] = ["execute"]
        self.enable()
        self.one("terminal", "input", "join", task=self.task)
        self.assertFalse(self.call()["jobs"])
        self.env.change("finish")
        self.env.refresh()
        self.assertFalse(self.inbox())

    def test_background_join_notice_is_not_an_approval_and_is_replaced_after_attachment(self):
        self.enable()
        row, factory = self.background()
        pending = self.one("background", "approval", "join", task=self.task)
        factory.assert_not_called()
        self.denied("desktop/decide", **self.action(row, request=pending["id"], decision="accept"))
        self.denied("desktop/join", **self.action(row, token=pending["id"]))
        self.call("desktop/join", mobile=True, **self.action(row))
        self.wait_for("waiting")
        attached = self.one("background", "approval", "approve", task=self.task)
        self.assertNotEqual(pending["id"], attached["id"])
        self.assertFalse(self.window.actions)

    def test_background_approval_requires_approval_permission_even_if_join_is_available(self):
        self.grant["rights"] = ["execute"]
        self.enable()
        _, factory = self.background()
        self.assertFalse(self.inbox())
        self.one("background", "approval", "join", mobile=False, task=self.task)
        factory.assert_not_called()

    def test_background_input_is_a_join_hint_only(self):
        self.grant["rights"] = ["execute"]
        self.enable()
        _, factory = self.background("input")
        self.one("background", "input", "join", task=self.task)
        self.assertFalse(self.call()["jobs"])
        self.assertFalse(self.window.actions)
        factory.assert_not_called()

    def test_terminal_approval_only_device_can_join_but_not_answer(self):
        self.grant["rights"] = ["approve"]
        self.enable()
        self.terminal()
        self.one("terminal", "approval", "join", task=self.task)
        self.call("attach", mobile=True, task=self.task, confirm=True)
        job = self.wait_for("waiting")
        self.one("terminal", "approval", "approve", task=self.task)
        self.call("respond", mobile=True, **self.decision(job))
        pending = self.wait_for("waiting")
        self.assertFalse(self.inbox())
        self.one("terminal", "input", "answer", mobile=False, task=self.task)
        self.denied("respond", **self.decision(pending, "answer", "无权答复"))
