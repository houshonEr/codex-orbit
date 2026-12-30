"""HTTP-level tests for the isolated conversation panel. Two loopback listeners, no CLI."""

import sqlite3
import tempfile
import time
import unittest
from copy import copy
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from server.relay import History, Relay
from tests import test_linked_http
from tests.archive_fixture import ArchiveDemo
from tests.relay_fixture import ANSWER, QUESTION, RESULT, DemoDispatch, synthetic_dispatch
from tests.showcase import SKY


class RelayHTTPTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone

    def setUp(self):
        self.enterContext(synthetic_dispatch())
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.env = ArchiveDemo(self.root)
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        board = self.env.refresh()
        self.view = {"X-Orbit-View": board["view"]}
        self.project = next(p["id"] for p in board["projects"] if p["name"] == SKY)
        self.task = next(t for t in board["tasks"] if t["project"] == self.project and t["state"] == "done")
        self.other = next(t for t in board["tasks"] if t["project"] != self.project)
        self.phone = {"phone": True, "token": self.login_phone()}

    def call(self, op, mobile=False, denied=False, **data):
        status, item, _ = self.request(
            "/api/relay/" + op,
            data={"project": self.project, **data},
            headers=self.view,
            **(self.phone if mobile else {}),
        )
        if denied:
            self.assertTrue(400 <= status < 500, (op, status))
            self.assertNotIn(str(self.root), str(item))
        else:
            self.assertEqual(status, 200, (op, status, item.get("error")))
        return item

    def enable(self):
        state = self.call("enable", device=self.peer.id, minutes=30, confirm=True)
        self.assertTrue(state["enabled"])
        self.assertEqual(state["remaining"], 10)
        return state

    def preview(self, prompt="检查星图", *, mobile=False, task="", source="", **kwargs):
        return self.call(
            "preview",
            mobile=mobile,
            prompt=prompt,
            task=task,
            source=source,
            **kwargs,
        )

    def send(self, prompt="检查星图", *, mobile=False, project=None, **kwargs):
        project = project or self.project
        preview = self.preview(prompt, mobile=mobile, project=project, **kwargs)
        return self.call("send", mobile=mobile, project=project, ticket=preview["ticket"], confirm=True)

    def wait(self, state, *, mobile=False):
        end = time.monotonic() + 4
        while time.monotonic() < end:
            status = self.call("status", mobile=mobile)
            active = status["active"]
            if active and active["state"] == state:
                return active
            if not active and status["history"] and status["history"][0]["state"] == state:
                return status["history"][0]
            time.sleep(0.05)
        self.fail(f"Missing {state} in synthetic conversation")

    def test_history_pages_and_lightweight_status(self):
        scope = self.app.accounts.current()
        history = History(self.app.relay.folder, scope.principal)
        for i in range(31):
            history.store(self.project, "", dict(task="", created=i, id=str(i), state="done", prompt="示例"))
        first = self.call("status")
        self.assertTrue(first["more"])
        self.assertEqual(len(first["history"]), 30)
        self.assertEqual(self.call("status", known=first["rev"]), {"same": True})
        older = self.call("status", known=first["rev"], page=1)
        self.assertEqual(older["page"], 1)
        self.assertFalse(older["more"])
        self.assertEqual([i["id"] for i in older["history"]], ["0"])
        self.assertEqual(self.call("delete", page=1, id="0")["page"], 0)
        self.assertFalse(self.call("status", known=first["rev"])["more"])
        self.call("status", page=-1, denied=True)
        self.call("status", page=True, denied=True)
        self.call("status", known={}, denied=True)

    def test_current_view_required_and_read_only_phone_by_default(self):
        path = "/api/relay/status"
        body = {"project": self.project}
        self.assertNotEqual(self.request(path, data=body)[0], 200)
        self.assertNotEqual(self.request(path, data=body, headers={"X-Orbit-View": "old"})[0], 200)
        self.assertNotEqual(self.request(path, headers=self.view)[0], 200)
        self.assertNotEqual(self.request("/api/computer/relay/status", data=body, headers=self.view)[0], 200)
        self.call("status", project="unassigned", denied=True)
        self.call("status", project="a" * 24, denied=True)
        self.assertFalse(self.call("status")["enabled"])
        phone = self.call("status", mobile=True)
        self.assertFalse(phone["enabled"])
        self.assertFalse(phone["local"])
        self.assertEqual(phone["devices"], [])
        self.preview(mobile=True, denied=True)
        self.call("enable", mobile=True, device=self.peer.id, minutes=30, confirm=True, denied=True)

    def test_enable_restricted_to_one_approved_project_device_and_duration(self):
        local = self.call("status")
        self.assertTrue(local["local"])
        self.assertEqual([d["id"] for d in local["devices"]], [self.peer.id])
        invalid = dict(device=self.peer.id, minutes=30, confirm=True)
        for fields in [
            dict(confirm=False),
            dict(confirm=1),
            dict(minutes=True),
            dict(minutes=720),
            dict(device=self.env.net.network.peers[1].id),
        ]:
            self.call("enable", denied=True, **(invalid | fields))
        self.enable()
        phone = self.call("status", mobile=True)
        self.assertTrue(phone["enabled"])
        self.assertFalse(phone["device"])
        self.assertFalse(phone["devices"])
        self.assertGreater(phone["until"], int(time.time() * 1000))
        self.assertFalse(self.call("status", mobile=True, project=self.other["project"])["enabled"])
        self.assertEqual(self.call("status", project=self.other["project"])["other"], self.project)
        self.call("enable", project=self.other["project"], denied=True, **invalid)
        self.preview(mobile=True, project=self.other["project"], denied=True)
        self.call("disable", mobile=True, denied=True)

    def test_same_device_title_across_local_picker_lists_only(self):
        network = self.env.net.network
        self.assertGreaterEqual(len(network.peers), 2)
        self.env.net.network = replace(
            network, peers=tuple(replace(p, name="观测平板") for p in network.peers)
        )
        inventory = self.app.remote.info()["devices"]
        expected = next(row["label"] for row in inventory if row["id"] == self.peer.id)
        for feature in ("control", "collab", "relay"):
            url = "/api/" + feature + "/status"
            for mobile in (False, True):
                code, data, _ = self.request(
                    url, data={"project": self.project}, headers=self.view, **(self.phone if mobile else {})
                )
                self.assertEqual(code, 200, (feature, mobile))
                if mobile:
                    self.assertFalse(data["devices"])
                    self.assertNotIn("观测平板", str(data))
                    self.assertNotIn(self.peer.id, str(data))
                else:
                    self.assertEqual(
                        [(d["id"], d["label"]) for d in data["devices"]], [(self.peer.id, expected)]
                    )

    def test_close_requires_the_reviewed_conversation_if_supplied(self):
        old = self.enable()
        check = dict(expectedDevice=old["device"], expectedUntil=old["until"])
        for bad in [
            dict(expectedDevice=old["device"]),
            dict(expectedUntil=old["until"]),
            check | dict(expectedDevice="different"),
            check | dict(expectedUntil=True),
        ]:
            self.call("disable", denied=True, **bad)
        self.call("disable", mobile=True, denied=True, **check)
        self.assertTrue(self.call("status")["enabled"])
        self.call("disable", **check)
        new = self.call("enable", device=self.peer.id, minutes=120, confirm=True)
        self.call("disable", denied=True, **check)
        self.assertEqual(self.call("status")["until"], new["until"])

    def test_explicit_local_reissue_caps_never_expand_access(self):
        fields = dict(device=self.peer.id, minutes=30, confirm=True)
        deadline = int(time.time() * 1000) + 300000
        caps = dict(until=deadline, remaining=3)
        for bad in (
            None,
            {},
            caps | dict(until=1),
            caps | dict(until=deadline + 1800000),
            caps | dict(remaining=-1),
            caps | dict(remaining=True),
            caps | dict(remaining=11),
        ):
            self.call("enable", denied=True, caps=bad, **fields)
        self.call("enable", denied=True, mobile=True, caps=caps, **fields)
        self.call("enable", denied=True, caps=caps, **(fields | {"confirm": False}))
        self.assertFalse(self.call("status")["enabled"])
        self.call("enable", caps=caps, **fields)
        phone = self.call("status", mobile=True)
        self.assertEqual((phone["until"], phone["remaining"]), (deadline, 3))
        self.assertLessEqual(self.app.relay.lease.deadline, time.monotonic() + 300)
        self.call("enable", denied=True, caps=caps, **fields)
        self.call("disable")
        self.call("enable", caps=caps | {"remaining": 0}, **fields)
        self.preview(mobile=True, denied=True)

    def test_removed_project_releases_permission_for_next_project(self):
        self.enable()
        self.send(mobile=True)
        self.wait("waiting", mobile=True)
        self.env.identity.projects -= {self.project}
        self.env.identity.api.check()
        board = self.ok("/api/board")
        self.assertNotIn(self.project, [p["id"] for p in board["projects"]])
        other = self.other["project"]
        self.assertFalse(self.call("status", project=other)["other"])
        self.assertFalse(self.call("status", project=other)["busy"])
        result = self.call("enable", project=other, device=self.peer.id, minutes=30, confirm=True)
        self.assertTrue(result["enabled"])
        self.assertTrue(self.call("status", project=other, mobile=True)["enabled"])

    def test_dialogue_state_on_unchanged_board_without_content(self):
        code, _, headers = self.request("/api/board", **self.phone)
        self.assertEqual(code, 200)
        self.assertNotIn("X-Orbit-Dialogue", headers)
        known = dict(self.view, **{"If-None-Match": headers["ETag"], "X-Orbit-Delta": "1"})

        def check(mode, mobile=True):
            response, data, sent = self.request("/api/board", headers=known, **(self.phone if mobile else {}))
            self.assertEqual(response, 304)
            self.assertFalse(data)
            self.assertEqual(sent.get("X-Orbit-Dialogue"), self.project + "-" + mode if mode else None)

        self.enable()
        check("enabled")
        self.send(mobile=True)
        active = self.wait("waiting")
        check("waiting")
        check("waiting", mobile=False)
        full = self.request("/api/board", **self.phone)[2]
        self.assertEqual(full["X-Orbit-Dialogue"], self.project + "-waiting")
        self.assertNotIn("X-Orbit-Dialogue", self.request("/api/computer/board")[2])
        self.assertNotIn("X-Orbit-Dialogue", self.request("/api/board", phone=True)[2])
        with patch.object(DemoDispatch, "duration", 30):
            self.call(
                "answer", mobile=True, id=active["id"], request=active["request"], answer=ANSWER, confirm=True
            )
            check("active")
        self.call("disable")
        check("")

    def test_dialogue_header_only_for_authorized_device_and_its_own_work(self):
        tablet = self.env.net.network.peers[1]
        self.env.remote.approve(tablet.id, "device", self.view["X-Orbit-View"])
        self.call("enable", device=tablet.id, minutes=30, confirm=True)
        local = self.request("/api/board")[2]
        self.assertEqual(local["X-Orbit-Dialogue"], self.project + "-enabled")
        phone = self.request("/api/board", **self.phone)
        self.assertEqual(phone[0], 200)
        self.assertNotIn("X-Orbit-Dialogue", phone[2])
        self.call("disable")
        self.send(project=self.other["project"])
        self.enable()
        desktop = self.request("/api/board")[2]
        self.assertEqual(desktop["X-Orbit-Dialogue"], self.other["project"] + "-waiting")
        phone = self.request("/api/board", **self.phone)[2]
        self.assertEqual(phone["X-Orbit-Dialogue"], self.project + "-enabled")

    def test_preview_matches_visible_task_and_validates_sources(self):
        for prompt in ("  ", ["文字"], "字" * 2001):
            self.preview(prompt, denied=True)
        self.preview(task=self.other["id"], denied=True)
        self.preview(task=self.task["id"], source="a" * 24, denied=True)
        self.preview(source="b" * 24, denied=True)
        preview = self.preview("建议怎么优化？", task=self.task["id"])
        self.assertEqual(preview["prompt"], "建议怎么优化？")
        self.assertIn("原请求", preview["context"])
        self.assertIn("答复", preview["context"])
        self.assertNotIn(str(self.root), str(preview))
        self.assertFalse(self.call("status")["busy"])
        self.call("send", ticket=preview["ticket"], confirm=False, denied=True)
        self.assertIsNone(self.call("status")["active"])

    def test_single_use_confirmation_and_global_busy(self):
        self.enable()
        preview = self.preview()
        ticket = preview["ticket"]
        self.assertEqual(preview["context"], "")
        self.call("send", ticket=ticket, confirm=True)
        active = self.wait("waiting")
        self.assertTrue(self.call("status", project=self.other["project"])["busy"])
        self.assertIsNone(self.call("status", mobile=True)["active"])
        self.call("cancel", mobile=True, id=active["id"], denied=True)
        self.call("cancel", id=active["id"])
        record = self.wait("cancelled")
        self.assertEqual(record["id"], active["id"])
        self.assertEqual(self.call("status", mobile=True)["history"], [])
        self.call("send", ticket=ticket, confirm=True, denied=True)
        self.assertFalse(self.call("status")["busy"])

    def test_verify_after_interruption_cannot_replay_or_cross_devices(self):
        self.enable()
        phone = self.call("status", mobile=True)
        channel = phone["channel"]
        preview = self.preview(mobile=True)
        check = dict(channel=channel, receipt=preview["receipt"])
        self.assertRegex(check["receipt"], r"^[0-9a-f]{24}$")
        self.assertNotEqual(check["receipt"], preview["ticket"])
        self.call("verify", denied=True, **check)
        self.call("verify", mobile=True, denied=True, channel=channel, receipt="")
        self.call("verify", mobile=True, denied=True, project=self.other["project"], **check)
        # A status check can beat a delayed send. The old preview can no longer be used.
        unsent = self.call("verify", mobile=True, **check)
        self.assertEqual(unsent["delivery"], "unsent")
        self.assertEqual(self.call("verify", mobile=True, **check)["delivery"], "unsent")
        self.call("send", mobile=True, ticket=preview["ticket"], confirm=True, denied=True)
        self.assertEqual(self.call("status")["remaining"], 10)
        self.assertFalse(self.call("status")["busy"])

        sent = self.preview(mobile=True)
        check["receipt"] = sent["receipt"]
        self.call("send", mobile=True, ticket=sent["ticket"], confirm=True)
        delivered = self.call("verify", mobile=True, **check)
        active = delivered["active"]
        self.assertEqual(active["id"], sent["receipt"])
        self.assertEqual(delivered["delivery"], "received")
        self.assertNotIn(sent["ticket"], str(delivered))
        self.assertEqual(self.call("status", mobile=True, known=delivered["rev"]), {"same": True})
        self.call("cancel", id=active["id"])
        for _ in range(2):
            again = self.call("verify", mobile=True, **check)
            self.assertEqual(again["delivery"], "received")
            self.assertEqual(again["remaining"], 9)
            self.assertEqual(len(again["history"]), 1)
        self.call("delete", id=active["id"])
        self.assertEqual(self.call("verify", mobile=True, **check)["delivery"], "unknown")
        self.call("disable")
        self.call("verify", mobile=True, denied=True, **check)
        self.assertFalse(self.call("status", mobile=True)["channel"])
        self.enable()
        self.assertNotEqual(self.call("status", mobile=True)["channel"], channel)
        self.call("verify", mobile=True, denied=True, **check)

    def test_question_duration_is_capped_by_phone_lease_and_never_archived(self):
        self.enable()
        relay = self.app.relay
        with relay.lock:
            relay.lease.until = until = int(time.time() * 1000) + 20000
            relay.lease.deadline = time.monotonic() + 20
        status = self.send(mobile=True)
        question = status["active"]
        self.assertLess(status["serverTime"], until)
        self.assertEqual(question["answerUntil"], until)
        self.assertEqual(self.call("status")["active"]["answerUntil"], until)
        self.assertNotIn("answerUntil", self.call("cancel", id=question["id"])["history"][0])

    def test_answer_and_follow_up_use_only_intended_history(self):
        self.enable()
        self.send(mobile=True, task=self.task["id"])
        first = self.wait("waiting", mobile=True)
        self.assertTrue(first["mobile"])
        self.assertEqual(first["questions"][0]["question"], QUESTION)
        self.assertEqual(self.call("status")["active"]["id"], first["id"])
        answer = dict(id=first["id"], request=first["request"], answer=ANSWER, confirm=True)
        for wrong in (dict(request="old"), dict(confirm=False), dict(answer=" "), dict(answer="字" * 1001)):
            self.call("answer", mobile=True, denied=True, **(answer | wrong))
        self.call("answer", mobile=True, **answer)
        result = self.wait("done", mobile=True)
        self.assertEqual(result["result"], RESULT)
        self.assertEqual(result["exchanges"], [dict(question=QUESTION, answer=ANSWER)])
        self.assertEqual(self.call("status")["remaining"], 9)
        self.call("answer", mobile=True, denied=True, **answer)
        again = self.preview("换个角度", mobile=True, source=result["id"])
        self.assertIn(RESULT, again["context"])
        self.assertIn(ANSWER, again["context"])
        self.call("send", mobile=True, ticket=again["ticket"], confirm=True)
        second = self.wait("waiting")
        self.assertEqual(second["task"], self.task["id"])
        self.assertEqual(second["source"], result["id"])
        self.call("answer", id=second["id"], request=second["request"], answer="电脑宽屏", confirm=True)
        self.wait("done")
        self.assertEqual(self.call("status")["remaining"], 8)
        self.call("delete", mobile=True, id=first["id"], denied=True)
        self.call("delete", id=first["id"])
        self.assertEqual([r["id"] for r in self.call("status")["history"]], [second["id"]])
        self.preview(source=first["id"], denied=True)

    def test_disable_ends_active_turn_and_hides_private_history(self):
        self.enable()
        self.send("只在授权时可见", mobile=True)
        self.wait("waiting", mobile=True)
        state = self.call("disable")
        self.assertFalse(state["enabled"])
        self.wait("cancelled")
        phone = self.call("status", mobile=True)
        self.assertFalse(phone["enabled"])
        self.assertNotIn("只在授权时可见", str(phone))
        self.assertFalse(phone["history"])
        self.assertFalse(phone["active"])
        self.assertTrue(self.call("status")["history"])

    def test_disable_invalidates_unsent_preview(self):
        self.enable()
        ticket = self.preview(mobile=True)["ticket"]
        self.call("disable")
        self.enable()
        self.call("send", mobile=True, ticket=ticket, confirm=True, denied=True)
        self.assertFalse(self.call("status")["busy"])

    def test_expired_preview_and_expired_mobile_permission(self):
        self.enable()
        ticket = self.preview(mobile=True)["ticket"]
        relay = self.app.relay
        with relay.lock:
            relay.drafts[ticket].deadline = time.monotonic() - 1
        self.call("send", mobile=True, ticket=ticket, confirm=True, denied=True)
        self.assertEqual(self.call("status")["remaining"], 10)
        self.send(mobile=True)
        self.wait("waiting", mobile=True)
        with relay.lock:
            relay.lease.deadline = time.monotonic() - 1
        self.assertFalse(self.call("status")["enabled"])
        self.wait("cancelled")
        self.preview(mobile=True, denied=True)

    def test_history_survives_restart_grants_do_not(self):
        self.enable()
        self.send("查看图例并直接总结", mobile=True, task=self.task["id"])
        item = self.wait("done")
        scope = self.app.accounts.current()
        view = self.app.board.account(scope)
        before = self.app.relay
        fresh = Relay(self.app, before.folder)
        try:
            state = fresh.act("status", {"project": self.project}, scope, view, None, lambda: True)
            self.assertFalse(state["enabled"])
            self.assertEqual(state["history"], [item])
            filtered = copy(view)
            filtered.details = {tid: task for tid, task in view.details.items() if tid != self.task["id"]}
            history = History(before.folder, scope.principal)
            self.assertEqual(history.load(self.project, "", filtered), [])
            self.assertEqual(History(before.folder, "different-sample").load(self.project, "", view), [])
            self.assertNotIn(self.peer.id.encode(), history.path.read_bytes())
            self.assertNotIn(self.phone["token"].split(";")[0].encode(), history.path.read_bytes())
        finally:
            fresh.close()

    def test_history_write_error_retries_storage_without_another_send(self):
        self.enable()
        private = "请只在对话页展示这条内容并直接总结"
        preview = self.preview(private, mobile=True)
        with (
            patch.object(DemoDispatch, "duration", 0),
            patch.object(History, "store", side_effect=sqlite3.OperationalError("disk error")),
        ):
            status, response, _ = self.request(
                "/api/relay/send",
                data=dict(project=self.project, ticket=preview["ticket"], confirm=True),
                headers=self.view,
                **self.phone,
            )
            self.assertEqual(status, 503)
            self.assertNotIn(private, str(response))
        finished = self.wait("done", mobile=True)
        self.assertEqual(finished["prompt"], private)
        self.assertEqual(self.call("status")["remaining"], 9)
        self.call("send", mobile=True, ticket=preview["ticket"], confirm=True, denied=True)
        self.assertEqual(self.call("status")["history"], [finished])
        self.assertNotIn(private, str(self.ok("/api/board")))
        self.assertNotIn(private, str(self.ok("/api/project/" + self.project + "/assistant")))
        report = self.ok(
            "/api/project/"
            + self.project
            + "/report?view="
            + self.view["X-Orbit-View"]
            + "&format=md&range=all&images=0&files=0"
        )
        self.assertNotIn(private, report.decode())

    def test_cancel_from_phone_and_desktop_can_handle_a_new_request(self):
        self.enable()
        self.send(mobile=True)
        waiting = self.wait("waiting", mobile=True)
        self.call("cancel", mobile=True, id=waiting["id"])
        result = self.wait("cancelled", mobile=True)
        self.assertFalse(result["questions"])
        self.assertFalse(result["request"])
        self.assertEqual(self.call("status")["remaining"], 9)
        self.send("直接总结")
        self.wait("done")
        self.assertEqual(self.call("status", mobile=True)["history"], [result])

    def test_account_and_device_changes_drop_grants(self):
        self.enable()
        self.send("测试账号里的任务", mobile=True)
        self.wait("waiting", mobile=True)
        self.env.remote.revoke(self.peer.id)
        self.assertFalse(self.call("status")["enabled"])
        self.wait("cancelled")
        self.env.change("bob")
        self.call("status", denied=True)
        self.env.change("alice")
        board = self.ok("/api/board")
        self.view = {"X-Orbit-View": board["view"]}
        self.assertFalse(self.call("status")["enabled"])

    def test_error_is_user_facing_and_scoped(self):
        self.send("模拟失败")
        failed = self.wait("failed")
        self.assertTrue(failed["error"])
        self.assertNotIn(str(self.root), str(failed))
        self.assertNotIn("DO_NOT_EXPORT_AUTH_VALUE", str(failed))
        self.assertFalse(self.call("status", project=self.other["project"])["history"])
        self.assertFalse(self.call("status")["busy"])

    def test_quota_counts_only_confirmed_sends(self):
        self.enable()
        with patch.object(DemoDispatch, "duration", 0):
            for i in range(10):
                self.send(f"第 {i + 1} 轮直接总结", mobile=True)
                self.wait("done")
                self.assertEqual(self.call("status")["remaining"], 9 - i)
        self.preview(mobile=True, denied=True)
        self.assertEqual(len(self.call("status")["history"]), 10)
        self.send("本机仍可对话")
        self.wait("waiting")
