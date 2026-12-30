"""Real loopback listeners, isolated synthetic projects and a deterministic app-server driver."""

import base64
import io
import secrets
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import copy
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from server.codex import CodexError
from server.control import Control
from server.media import key
from tests import test_linked_http
from tests.archive_fixture import REPLAY, ArchiveDemo
from tests.showcase import SKY


class Manual:
    """Remain live until the test simulates an explicit native completion."""

    def __init__(self):
        self.end = threading.Event()
        self.ready = threading.Event()
        self.stopping = threading.Event()
        self.answers = []
        self.steers = []
        self.state = "done"

    def run(self, spec, emit, valid):
        self.emit = emit
        self.valid = valid
        self.spec = spec
        self.thread = spec["thread"] if spec["mode"] == "resume" else key(secrets.token_hex(16))
        emit("thread", {"thread": self.thread})
        emit("running", {})
        self.ready.set()
        while not self.end.wait(0.02):
            if not valid():
                self.stopping.set()
                self.state = "interrupted"
                break
        emit("finished", {"state": self.state, "text": "测试已返回"})

    def ask(self, kind):
        token = secrets.token_hex(12)
        self.emit("question", dict(id=token, kind=kind, title="确认操作", detail="测试构建", options=[]))
        return token

    def respond(self, request, decision, answer):
        self.answers.append((request, decision, answer))

    def interrupt(self):
        self.stopping.set()

    def steer(self, text):
        self.steers.append(text)

    def finish(self, state="done"):
        self.state = state
        self.end.set()


class ControlTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone

    def setUp(self):
        self.engines = []
        self.enterContext(patch("server.control.ControlEngine", self.make_engine))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.env = ArchiveDemo(self.root)
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.center = self.app.control
        self.peer = self.env.net.network.peers[0]
        board = self.env.refresh()
        self.project = next(p["id"] for p in board["projects"] if p["name"] == SKY)
        self.other = next(p["id"] for p in board["projects"] if p["name"] != SKY)
        self.running = next(
            t["id"] for t in board["tasks"] if t["project"] == self.project and t["state"] == "running"
        )
        self.view = {"X-Orbit-View": board["view"]}
        self.phone = {"phone": True, "token": self.login_phone()}
        self.pc = self.call("status")["channel"]
        self.channel = ""

    def make_engine(self):
        engine = Manual()
        self.engines.append(engine)
        return engine

    def call(self, op, mobile=False, denied=False, **fields):
        if op != "summary":
            fields.setdefault("project", self.project)
        if op not in ("status", "enable", "disable", "summary"):
            fields.setdefault("channel", self.channel if mobile else self.pc)
            if op not in ("preview", "send"):
                fields.setdefault("nonce", secrets.token_hex(16))
        code, data, _ = self.request(
            "/api/control/" + op, headers=self.view, data=fields, **(self.phone if mobile else {})
        )
        self.assertNotIn(str(self.root), str(data))
        self.assertNotIn("DO_NOT_EXPORT", str(data))
        if denied:
            self.assertTrue(400 <= code < 500, (op, code, data))
        else:
            self.assertEqual(code, 200, (op, code, data.get("error")))
        return data

    def enable(self, *rights):
        result = self.call(
            "enable",
            device=self.peer.id,
            minutes=30,
            rights=list(rights) or ["execute", "interrupt", "approve"],
            confirm=True,
        )
        self.assertTrue(result["enabled"])
        self.channel = self.call("status", mobile=True)["channel"]
        self.assertTrue(self.channel and self.channel != self.pc)
        return result

    def preview(self, mobile=False, **kwargs):
        body = dict(
            mode="new",
            task="",
            prompt="核对首页",
            image="",
            upload="",
            write=False,
            model="",
            effort="",
            queue=False,
        )
        return self.call("preview", mobile=mobile, **(body | kwargs))

    def submit(self, mobile=False, **kwargs):
        preview = self.preview(mobile=mobile, **kwargs)
        self.call(
            "send",
            mobile=mobile,
            ticket=preview["ticket"],
            confirm=True,
            project=kwargs.get("project", self.project),
        )
        return preview["id"]

    def engine(self, index=0):
        self.assertTrue(self.engines[index].ready.wait(1))
        return self.engines[index]

    def join(self, project=None):
        with self.center.lock:
            job = self.center.active.get(project or self.project)
        if job:
            job.worker.join(1)
            self.assertFalse(job.worker.is_alive())

    def test_local_and_tailnet_only_scoped_views(self):
        for path in ("/api/control/status", "/api/computer/control/status"):
            self.assertNotEqual(self.request(path, data={"project": self.project})[0], 200)
            self.assertNotEqual(self.request(path, headers=self.view)[0], 200)
        self.assertNotEqual(
            self.request("/api/computer/control/status", headers=self.view, data={"project": self.project})[
                0
            ],
            200,
        )
        self.assertNotEqual(
            self.request(
                "/api/control/status", headers=self.view, phone=True, data={"project": self.project}
            )[0],
            200,
        )
        self.call("status", project="unassigned", denied=True)
        self.call("status", project=[], denied=True)
        self.call("status", known=False, denied=True)
        self.call("summary", project=self.project, denied=True)
        self.call(
            "enable",
            mobile=True,
            device=self.peer.id,
            minutes=30,
            rights=["execute"],
            confirm=True,
            denied=True,
        )
        self.preview(mobile=True, channel=self.pc, denied=True)
        self.call("disable", mobile=True, denied=True)
        self.submit()
        self.engine()
        status = self.call("status", mobile=True)
        self.assertFalse(any(status[f] for f in ("enabled", "channel", "devices", "log", "jobs", "rights")))
        self.assertEqual(self.call("summary", mobile=True)["projects"], [])
        self.assertTrue(self.call("summary")["projects"][0]["canExecute"])
        self.assertTrue(self.call("status", mobile=True, known=status["rev"])["same"])

    def test_confirm_project_rights_and_grant_generation(self):
        consent = dict(device=self.peer.id, minutes=30, rights=["execute"], confirm=True)
        for update in [
            dict(device=self.env.net.network.peers[1].id),
            dict(minutes=True),
            dict(minutes=45),
            dict(confirm=1),
            dict(rights=[]),
            dict(rights=["all"]),
            dict(rights=["execute", "execute"]),
            dict(rights=[{}]),
            dict(rights="approve"),
            dict(root="unexpected"),
        ]:
            self.call("enable", denied=True, **(consent | update))
        self.enable("interrupt")
        self.call("enable", project=self.other, denied=True, **consent)
        self.call("disable", project=self.other, denied=True)
        self.assertEqual(self.call("status", project=self.other)["other"], self.project)
        self.assertFalse(self.call("summary", mobile=True)["projects"][0]["canExecute"])
        self.preview(mobile=True, denied=True)
        self.call("pause", mobile=True, project=self.other, paused=True, denied=True)
        self.call("pause", mobile=True, channel=self.pc, paused=True, denied=True)
        self.call("pause", mobile=True, paused=True)
        self.call("disable")
        old = self.channel
        self.enable("interrupt")
        self.assertNotEqual(self.channel, old)
        self.call("pause", mobile=True, channel=old, paused=False, denied=True)
        self.assertTrue(self.call("status")["paused"])

    def test_mobile_draft_tied_to_device_grant_and_project(self):
        self.enable()
        peer = self.env.net.network.peers[1]
        self.env.remote.approve(peer.id, "device", self.view["X-Orbit-View"])
        draft = self.preview(mobile=True)
        ticket = dict(ticket=draft["ticket"], confirm=True)
        self.call("send", denied=True, **ticket)
        self.call("send", mobile=True, project=self.other, denied=True, **ticket)
        self.call("send", mobile=True, denied=True, **(ticket | {"confirm": 1}))
        self.call("disable")
        self.enable()
        self.call("send", mobile=True, denied=True, **ticket)
        stale = self.preview(mobile=True)["ticket"]
        self.center.drafts[stale].deadline = 0
        self.call("send", mobile=True, ticket=stale, confirm=True, denied=True)
        self.assertFalse(self.engines)

    def test_other_approved_device_cannot_use_this_projects_controls(self):
        tablet = self.env.net.network.peers[1]
        self.env.remote.approve(tablet.id, "device", self.view["X-Orbit-View"])
        self.call("enable", device=tablet.id, minutes=30, rights=["execute", "approve"], confirm=True)
        self.submit()
        self.engine().ask("network")
        self.assertEqual(self.call("summary", mobile=True)["projects"], [])
        self.assertFalse(self.call("status", mobile=True)["jobs"])
        self.preview(mobile=True, channel=self.center.lease.channel, denied=True)

    def test_project_root_change_revokes_device_but_busy_history_does_not(self):
        self.enable()
        self.submit(mobile=True)
        engine = self.engine()
        scope = self.app.accounts.current()
        view = copy(self.app.board.account(scope))
        view.manifest = dict(view.manifest, warning="busy")
        with patch.object(self.app.board, "account", return_value=view):
            self.center.tick()
        self.assertTrue(engine.valid())
        self.assertTrue(self.call("status", mobile=True)["enabled"])
        with patch("server.control.project_identity", return_value=(self.root, (1, 2))):
            self.center.tick()
            self.join()
        self.assertTrue(engine.stopping.is_set())
        self.assertFalse(self.call("status")["enabled"])
        self.assertFalse(self.call("status", mobile=True)["jobs"])
        self.assertTrue(self.env.remote.enabled())

    def test_revoke_while_preparing_an_attachment_discards_the_draft(self):
        from server.control_target import prepare

        self.enable()

        def revoke(*args):
            spec = prepare(*args)
            self.call("disable")
            return spec

        with patch("server.control.prepare", side_effect=revoke):
            self.preview(mobile=True, denied=True)
        self.assertFalse(self.center.drafts)
        self.assertFalse(self.engines)

    def test_resolved_request_and_racing_approvers(self):
        self.enable()
        ident = self.submit()
        engine = self.engine()
        request = engine.ask("file")
        engine.emit("resolved", dict(id=request))
        self.call(
            "respond", mobile=True, id=ident, request=request, decision="accept", answer="", denied=True
        )
        self.assertFalse(engine.answers)
        request = engine.ask("command")

        def decide(mobile):
            args = dict(
                id=ident,
                request=request,
                decision="decline" if mobile else "accept",
                answer="",
                channel=self.channel if mobile else self.pc,
                project=self.project,
                nonce=secrets.token_hex(16),
            )
            return self.request(
                "/api/control/respond", headers=self.view, data=args, **(self.phone if mobile else {})
            )[0]

        with ThreadPoolExecutor(2) as pool:
            statuses = list(pool.map(decide, [False, True]))
        self.assertEqual(sorted(statuses), [200, 409])
        self.assertEqual(len(engine.answers), 1)

    def test_concurrent_delivery_does_not_duplicate_actions(self):
        self.enable()
        draft = self.preview(mobile=True)

        def send(_):
            return self.call("send", mobile=True, ticket=draft["ticket"], confirm=True)

        with ThreadPoolExecutor(4) as pool:
            records = list(pool.map(send, range(4)))
        self.assertEqual(len(self.engines), 1)
        engine = self.engine()
        self.assertTrue(all(row["jobs"][0]["id"] == draft["id"] for row in records))
        self.assertEqual(self.call("summary", mobile=True)["projects"][0]["activeThread"], engine.thread)
        nonce = secrets.token_hex(16)
        action = dict(mobile=True, id=draft["id"], text="调整标题", nonce=nonce)
        self.call("steer", **action)
        self.call("steer", **action)
        self.call("steer", **(action | dict(text="换一个标题")), denied=True)
        self.call("steer", **(action | dict(nonce="bad")), denied=True)
        self.assertEqual(engine.steers, ["调整标题"])
        engine.emit("progress", {"text": "已核对标题"})
        self.assertEqual(self.call("status")["jobs"][0]["text"], "已核对标题")
        engine.finish()
        self.join()
        self.assertEqual(send(0)["jobs"][0]["state"], "done")
        self.assertEqual(len(self.engines), 1)

    def test_input_and_approval_rights_are_independent(self):
        ident = self.submit()
        engine = self.engine()
        self.enable("execute")
        request = engine.ask("command")
        pending = self.call("status", mobile=True)["jobs"][0]
        self.assertEqual(pending["question"]["id"], request)
        self.assertEqual(self.call("summary", mobile=True)["projects"][0]["waiting"], 1)
        body = dict(id=ident, request=request, answer="", decision="accept")
        self.call("respond", mobile=True, denied=True, **body)
        self.call("respond", mobile=True, denied=True, **(body | dict(decision="answer", answer="好")))
        self.call("interrupt", mobile=True, id=ident, denied=True)
        self.call("disable")
        self.assertTrue(engine.valid())
        self.enable("approve")
        self.call("respond", mobile=True, denied=True, **(body | dict(answer="yes")))
        self.call("respond", mobile=True, denied=True, **(body | dict(decision="acceptForSession")))
        self.call("respond", mobile=True, denied=True, **(body | dict(request="old")))
        self.assertFalse(engine.answers)
        nonce = secrets.token_hex(16)
        for _ in range(2):
            status = self.call("respond", mobile=True, nonce=nonce, **body)
            self.assertIsNone(status["jobs"][0]["question"])
        self.call("respond", denied=True, **body)
        self.assertEqual(engine.answers, [(request, "accept", "")])
        engine.emit("resolved", {"id": request})
        question = engine.ask("input")
        reply = dict(id=ident, decision="answer", answer="请用暖色", request=question)
        self.call("respond", mobile=True, denied=True, **reply)
        self.call("respond", mobile=True, denied=True, **(body | dict(request=question)))
        self.call("disable")
        self.enable("execute")
        self.call("respond", mobile=True, **reply)
        self.assertEqual(engine.answers[-1], (question, "answer", "请用暖色"))
        engine.emit("resolved", {"id": question})
        for kind in ("file", "network", "permissions"):
            token = engine.ask(kind)
            self.call("respond", **(body | dict(request=token, decision="decline")))
            engine.emit("resolved", {"id": token})
            self.assertEqual(engine.answers[-1], (token, "decline", ""))

    def test_one_project_at_a_time_and_interrupt_waits_for_receipt(self):
        self.enable()
        ident = self.submit(mobile=True)
        engine = self.engine()
        other = self.submit(project=self.other)
        self.engine(1)
        self.assertEqual(self.call("status", project=self.other)["jobs"][0]["id"], other)
        self.assertEqual(len(self.call("summary", mobile=True)["projects"]), 1)
        self.assertEqual(len(self.call("summary")["projects"]), 2)
        immediate = self.preview()
        self.call("send", ticket=immediate["ticket"], confirm=True, denied=True)
        self.submit(queue=True)
        status = self.call("interrupt", mobile=True, id=ident)
        self.assertTrue(engine.stopping.is_set())
        self.assertEqual(status["jobs"][0]["state"], "stopping")
        self.call("steer", id=ident, text="late", denied=True)
        self.center.tick()
        self.assertEqual(len(self.engines), 2)
        engine.finish("interrupted")
        self.join()
        status = self.call("status")
        self.assertEqual([x["state"] for x in status["jobs"]], ["queued", "interrupted"])
        self.assertTrue(status["paused"])
        self.call("pause", mobile=True, paused=False)
        self.engine(2)
        self.assertEqual(len(self.engines), 3)

    def test_reorder_then_resume_fifo(self):
        self.enable()
        self.call("pause", paused=True)
        order = [self.submit(prompt=text, queue=True) for text in ("甲", "乙", "丙", "丁")]
        self.assertFalse(self.engines)
        self.call("move", mobile=True, id=order[0], direction="up", denied=True)
        self.call("move", mobile=True, id=order[0], direction=order[2])
        status = self.call("move", mobile=True, id=order[3], direction="up")
        self.assertEqual([j["prompt"] for j in status["jobs"]], ["乙", "丙", "丁", "甲"])
        self.call("cancel", mobile=True, id=order[2])
        self.call("cancel", mobile=True, id=order[2], denied=True)
        self.call("pause", paused=False)
        for i, text in enumerate(("乙", "丁", "甲")):
            self.center.tick()
            engine = self.engine(i)
            self.assertEqual(engine.spec["prompt"], text)
            self.assertEqual(len(self.engines), i + 1)
            engine.finish()
            self.join()
        self.assertEqual(
            [r["state"] for r in self.call("status")["jobs"]], ["done", "done", "done", "cancelled"]
        )

    def test_authorization_expiry_revokes_only_mobile_work(self):
        self.enable()
        self.submit(mobile=True)
        engine = self.engine()
        self.submit(mobile=True, queue=True)
        ident = self.submit(queue=True)
        # tick() releases the lock while reading the board. By the time it
        # returns the queued PC job may already own the same project slot.
        with self.center.lock:
            mobile = self.center.active[self.project]
            self.assertTrue(mobile.item["mobile"])
            self.center.lease.until = 0
        self.center.tick()
        mobile.worker.join(1)
        self.assertFalse(mobile.worker.is_alive())
        self.assertTrue(engine.stopping.is_set())
        self.assertFalse(self.call("status", mobile=True)["jobs"])
        self.assertFalse(self.call("status")["enabled"])
        self.center.tick()
        self.assertEqual(self.call("status")["jobs"][0]["id"], ident)
        self.assertFalse(self.call("status")["jobs"][0]["mobile"])
        self.assertEqual(len(self.engines), 2)
        self.assertFalse(self.engine(1).stopping.is_set())
        with self.center.lock:
            active = self.center.active[self.project]
            self.assertEqual(active.item["id"], ident)
            self.assertTrue(active.worker.is_alive())

    def test_revoked_device_and_changed_identity_hide_stale_approvals(self):
        self.enable()
        self.submit(mobile=True)
        engine = self.engine()
        engine.ask("command")
        self.env.remote.revoke(self.peer.id)
        self.center.tick()
        self.join()
        self.assertFalse(engine.valid())
        self.assertFalse(engine.answers)
        self.call("status", mobile=True, denied=True)
        self.submit()
        desktop = self.engine(1)
        self.env.change("bob")
        self.center.tick()
        self.join()
        self.assertFalse(desktop.valid())
        self.assertFalse(self.center.history or self.center.log or self.center.receipts)
        self.env.change("alice")
        self.assertFalse(self.call("status")["jobs"])
        self.preview(denied=True)

    def test_stored_thread_and_snapshot_guard(self):
        self.env.release(*REPLAY[0])
        board = self.env.refresh()
        image = next(x for x in board["archive"]["items"] if x["project"] == self.project)
        item = next(x for x in board["tasks"] if x["id"] == image["task"])
        self.preview(task=self.running, mode="resume", denied=True)
        self.preview(task=item["id"], mode="resume", project=self.other, denied=True)
        self.preview(image=image["id"], project=self.other, denied=True)
        self.preview(mode="fork", task=item["id"], denied=False)
        self.preview(mode="resume", task=item["id"], denied=False)
        self.call("pause", paused=True)
        self.submit(mode="resume", task=item["id"], image=image["id"], queue=True)
        self.env.release(SKY, 1, "检查新任务", "正在整理", review=True)
        status = self.call("pause", paused=False)
        self.assertFalse(self.engines)
        self.assertEqual(status["jobs"][0]["state"], "failed")

    def test_upload_limits_release_memory_and_no_restart(self):
        photo = io.BytesIO()
        Image.new("RGB", (60, 60), "orange").save(photo, "PNG")
        upload = "data:image/png;base64," + base64.b64encode(photo.getvalue()).decode()
        self.preview(upload="data:image/png;base64,bad", denied=True)
        self.preview(root="unknown", denied=True)
        self.preview(upload=upload, write="false", denied=True)
        self.submit(upload=upload)
        engine = self.engine()
        self.assertTrue(engine.spec["image"])
        with patch("server.control.LIMIT_IMAGES", len(engine.spec["image"])):
            self.preview(upload=upload, queue=True, denied=True)
        self.assertNotIn(upload, str(self.call("status")))
        engine.finish()
        self.join()
        self.assertFalse(engine.spec["image"])
        self.enable()
        self.call("pause", paused=True)
        self.submit(mobile=True, queue=True)
        self.center.close()
        self.app.control = Control(self.app, self.root)
        status = self.call("status")
        self.assertNotEqual(status["channel"], self.pc)
        self.assertFalse(status["paused"] or status["jobs"] or status["enabled"])
        self.preview(denied=True)
        self.assertEqual(len(self.engines), 1)

    def test_error_categories_and_no_native_exception_text(self):
        with patch.object(Manual, "run", side_effect=RuntimeError("DO_NOT_EXPORT")):
            self.submit()
            self.join()
            status = self.call("status")
            self.assertEqual(status["jobs"][0]["state"], "failed")
        with patch.object(Manual, "run", side_effect=CodexError("foreign")):
            self.submit()
            self.join()
            self.assertIn("其他客户端", self.call("status")["jobs"][0]["text"])
