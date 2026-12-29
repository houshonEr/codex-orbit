"""End-to-end live controls with a synthetic terminal, never the user's Codex."""

import time
import unittest
from unittest.mock import patch
from uuid import uuid4

from server.codex import CodexError
from tests import test_control_http as http
from tests.control_fixture import DemoHost, DemoLive, DemoQueue


class LiveTests(unittest.TestCase):
    request = http.ControlHTTPTests.request
    ok = http.ControlHTTPTests.ok
    login_phone = http.ControlHTTPTests.login_phone
    approve = http.ControlHTTPTests.approve
    call = http.ControlHTTPTests.call
    enable = http.ControlHTTPTests.enable
    wait_for = http.ControlHTTPTests.wait_for

    def setUp(self):
        http.ControlHTTPTests.setUp(self)
        self.host = DemoHost(self.env)
        self.app.control.links.supported = True
        self.enterContext(patch("server.live._host", return_value=self.host))
        self.enterContext(patch("server.live._engine", DemoLive))
        self.enterContext(patch("server.live._queue", DemoQueue))
        self.running = next(
            t for t in self.view.manifest["tasks"] if t["project"] == self.project and t["state"] == "running"
        )

    def poll(self, condition, mobile=False):
        end = time.monotonic() + 6
        while time.monotonic() < end:
            data = self.call(mobile=mobile)
            if condition(data):
                return data
            time.sleep(0.08)
        self.fail("expected state not observed")

    def denied(self, op, mobile=True, **fields):
        body = dict(project=self.project, channel=self.channel if mobile else self.pc, nonce=uuid4().hex)
        status, _, _ = self.request(
            http.BASE + op, data=body | fields, headers=self.headers, **(self.phone if mobile else {})
        )
        self.assertIn(status, (400, 401, 403, 409), op)

    def start(self):
        self.call("terminal/start", confirm=True)
        self.poll(lambda d: self.running["id"] in d["live"]["tasks"])

    def join(self):
        self.call("attach", mobile=True, task=self.running["id"], confirm=True)
        return self.wait_for("running")

    def permission(self):
        return dict(allowed=True, confirm=True, device=self.peer.id, until=self.call()["until"])

    def test_origin_permissions_and_tighter_expiry(self):
        until = int(time.time() * 1000) + 500000
        for bad in (True, until + 1800000, 1):
            status = self.request(
                http.BASE + "enable",
                data=dict(project=self.project, until=bad, **self.grant),
                headers=self.headers,
            )[0]
            self.assertEqual(status, 400)
        self.call("enable", until=until, **self.grant)
        phone = self.call(mobile=True)
        self.assertEqual(phone["until"], until)
        self.channel = phone["channel"]
        self.denied("terminal/start", confirm=True)
        self.denied("terminal/close", confirm=True)
        self.denied("native/allow", **self.permission())
        self.denied("terminal/start", mobile=False, confirm=False)
        self.denied("attach", task=self.running["id"], confirm=True)
        self.denied("preview", **(self.fields | dict(task=self.running["id"], mode="attach")))
        self.assertFalse(phone["live"]["nativeAllowed"])

    def test_join_steer_pause_recover_and_decide(self):
        self.enable()
        self.start()
        self.denied("attach", task=self.image["task"], confirm=True)
        self.denied("native/add", task=self.running["id"], text="不能混用", confirm=True)
        job = self.join()
        self.assertEqual(job["mode"], "attach")
        self.assertTrue(job["shared"])
        self.assertEqual(job["point"], self.running["id"])
        self.denied("terminal/close", mobile=False, confirm=True)
        self.call("steer", id=job["id"], text="只修改图标", mobile=True)
        self.poll(lambda d: "只修改图标" in d["jobs"][0]["text"])
        self.call("suspend", id=job["id"], mobile=True)
        held = self.wait_for("paused")
        self.assertTrue(held["recoverable"])
        self.assertTrue(self.call()["paused"])
        fields = dict(id=held["id"], text="从暂停点继续", write=True, confirm=True)
        self.denied("recover", **(fields | {"write": "yes"}))
        self.denied("recover", **(fields | {"confirm": False}))
        self.call("recover", mobile=True, **fields)
        review = self.wait_for("waiting")
        self.assertNotEqual(review["id"], job["id"])
        self.assertTrue(self.call()["paused"])
        self.denied("recover", **fields)
        args = dict(id=review["id"], request=review["question"]["id"], answer="", decision="decline")
        self.call("respond", **args)
        self.wait_for("done")
        self.denied("respond", **args)
        self.denied("recover", **fields)
        self.assertTrue(self.call()["jobs"][1]["recovered"])

    def test_stale_checkpoint_and_unjoined_approval_notification(self):
        self.enable()
        self.start()
        with self.app.control.lock:
            self.app.control.links.tasks[self.running["id"]] = "approval"
        notice = self.call("summary", mobile=True)["projects"][0]
        self.assertEqual((notice["waiting"], notice["inspect"]), (1, self.running["id"]))
        job = self.join()
        self.call("suspend", id=job["id"], mobile=True)
        held = self.wait_for("paused")
        self.assertTrue(held["recoverable"])
        self.env.fixture.update(True)
        self.env.refresh()
        self.assertFalse(self.call()["jobs"][0]["recoverable"])
        self.denied("recover", id=held["id"], text="已过期的恢复点", write=False, confirm=True)

    def test_attach_without_execute_revoke_detaches_not_interrupts(self):
        self.grant["rights"] = ["approve"]
        self.enable()
        self.start()
        job = self.join()
        self.denied("steer", id=job["id"], text="禁止")
        self.denied("suspend", id=job["id"])
        self.denied("native/allow", mobile=False, **self.permission())
        engine = self.app.control.active[self.project].engine
        self.call("disable")
        self.assertTrue(engine.detached)
        self.assertFalse(self.call(mobile=True)["live"]["tasks"])
        self.poll(lambda d: not d["jobs"])
        actual = next(t for t in self.env.refresh()["tasks"] if t["id"] == self.running["id"])
        self.assertEqual(actual["state"], "running")

    def test_queue_gate_duplicate_cancel_and_expiration(self):
        self.enable()
        fields = dict(task=self.running["id"], text="下一轮先复核", confirm=True)
        self.denied("native/add", **fields)
        self.denied("native/allow", mobile=False, **(self.permission() | {"until": 1}))
        self.denied("native/allow", mobile=False, **(self.permission() | {"device": "different"}))
        self.call("native/allow", **self.permission())
        self.denied("native/add", **(fields | {"confirm": False}))
        self.denied("native/add", **(fields | {"task": self.image["task"]}))
        self.denied("native/add", **(fields | {"text": "x" * 2001}))
        nonce = uuid4().hex
        for _ in range(2):
            self.call("native/add", mobile=True, nonce=nonce, **fields)
        self.denied("native/add", nonce=nonce, **(fields | {"text": "另一条"}))
        msgs = self.poll(lambda d: d["live"]["messages"][0]["state"] == "queued", True)["live"]["messages"]
        self.assertEqual(len(msgs), 1)
        mid = msgs[0]["id"]
        self.assertNotIn("handle", msgs[0])
        self.call("native/check", mobile=True, id=mid)
        self.poll(lambda d: d["live"]["messages"][0]["state"] == "queued")
        self.call("native/cancel", mobile=True, id=mid, confirm=True)
        self.poll(lambda d: d["live"]["messages"][0]["state"] == "gone")
        self.denied("native/cancel", id=mid, confirm=True)
        self.call("disable")
        self.enable()
        self.assertFalse(self.call(mobile=True)["live"]["messages"])
        self.assertFalse(self.call(mobile=True)["live"]["nativeAllowed"])

    def test_early_rejection_cannot_be_confused_with_a_queue_receipt(self):
        self.enable()
        self.call("native/allow", **self.permission())
        with patch.object(DemoQueue, "add", side_effect=CodexError("stale")):
            self.call("native/add", task=self.running["id"], text="原会话刚结束", mobile=True, confirm=True)
            row = self.poll(lambda d: d["live"]["messages"][0]["state"] == "failed")["live"]["messages"][0]
            self.assertFalse(row["checkable"])
        self.denied("native/check", id=row["id"])
