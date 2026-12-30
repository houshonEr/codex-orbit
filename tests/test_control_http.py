"""End-to-end control HTTP tests. Both listeners and the simulated Codex worker are local."""

import base64
import http.client
import io
import json
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from PIL import Image, PngImagePlugin

from server.control_target import prepare, validate
from tests import test_linked_http
from tests.archive_fixture import SKY, ArchiveDemo
from tests.control_fixture import DemoEngine

BASE = "/api/control/"


class ControlHTTPTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    login_phone = test_linked_http.LinkedAccessTests.login_phone
    approve = test_linked_http.LinkedAccessTests.approve

    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="orbit-control-"))).resolve()
        self.enterContext(patch("server.control.ControlEngine", DemoEngine))
        self.env = ArchiveDemo(folder)
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        self.env.refresh()
        self.env.change("seed")
        self.scope = self.app.accounts.current()
        self.view = self.app.board.account(self.scope)
        data = self.view.manifest
        self.headers = {"X-Orbit-View": self.scope.stamp}
        self.project = next(p["id"] for p in data["projects"] if p["name"] == SKY)
        self.image = next(
            i
            for i in data["archive"]["items"]
            if i["project"] == self.project and i["snapshot"]["version"] == 4
        )
        self.fields = dict(
            mode="new",
            task="",
            prompt="校对海报底图",
            image="",
            upload="",
            write=True,
            model="",
            effort="",
            queue=False,
        )
        self.phone = {"phone": True, "token": self.login_phone()}
        self.grant = dict(
            device=self.peer.id, minutes=30, confirm=True, rights=["execute", "interrupt", "approve"]
        )
        self.pc = self.call()["channel"]
        self.channel = ""

    def call(self, op="status", *, mobile=False, **fields):
        body = {} if op == "summary" else {"project": self.project}
        if op not in ("summary", "status", "enable", "disable"):
            body["channel"] = self.channel if mobile else self.pc
            if op not in ("preview", "send"):
                body["nonce"] = uuid4().hex
        return self.ok(BASE + op, data=body | fields, headers=self.headers, **(self.phone if mobile else {}))

    def enable(self):
        self.call("enable", **self.grant)
        self.channel = self.call(mobile=True)["channel"]
        self.assertTrue(self.channel)

    def wait_for(self, state):
        end = time.monotonic() + 6
        while time.monotonic() < end:
            jobs = self.call()["jobs"]
            if jobs and jobs[0]["state"] == state:
                return jobs[0]
            time.sleep(0.07)
        self.fail("Expected " + state)

    def test_project_binding_upload_and_metadata(self):
        fields = self.fields | {"project": self.project}
        snapshot = prepare(
            self.app,
            self.scope,
            self.view,
            fields | dict(mode="resume", task=self.image["task"], image=self.image["id"]),
        )
        self.assertEqual(snapshot["thread"], self.view.details[self.image["task"]]["thread"])
        self.assertIn("V04", snapshot["caption"])
        self.assertTrue(validate(self.app, self.scope, self.view, snapshot))
        self.assertFalse(validate(self.app, self.scope, self.view, snapshot | {"rootId": (0, 0)}))
        self.assertFalse(validate(self.app, self.scope, self.view, snapshot | {"latest": "other"}))
        copy = self.view.details[snapshot["latest"]] | {"id": "newest-turn", "number": 5000}
        self.view.manifest["tasks"].insert(0, copy)
        try:
            self.assertFalse(validate(self.app, self.scope, self.view, snapshot))
        finally:
            self.view.manifest["tasks"].pop(0)
        picture = io.BytesIO()
        metadata = PngImagePlugin.PngInfo()
        metadata.add_text("Comment", "private-camera-metadata")
        Image.new("RGB", (2600, 50)).save(picture, "PNG", pnginfo=metadata)
        url = "data:image/png;base64," + base64.b64encode(picture.getvalue()).decode()
        upload = prepare(self.app, self.scope, self.view, fields | dict(upload=url))
        self.assertNotIn(b"private-camera-metadata", upload["image"])
        with Image.open(io.BytesIO(upload["image"])) as clean:
            self.assertEqual(clean.width, 1800)
        other = next(i for i in self.view.manifest["archive"]["items"] if i["project"] != self.project)
        running = next(
            t for t in self.view.manifest["tasks"] if t["project"] == self.project and t["state"] == "running"
        )
        for patch_fields in [
            dict(mode="resume", task=other["task"]),
            dict(image=other["id"]),
            dict(mode="fork", task=running["id"]),
            dict(upload=url, image=self.image["id"]),
            dict(upload=url.replace("/png", "/jpeg")),
            dict(upload="file:///image.png"),
            dict(mode="resume"),
            dict(write=1),
            dict(model="invalid argument"),
            dict(effort="unknown"),
            dict(cwd="user path"),
            dict(prompt="  "),
            dict(prompt="a" * 6001),
        ]:
            with self.subTest(change=list(patch_fields)), self.assertRaises(ValueError):
                prepare(self.app, self.scope, self.view, fields | patch_fields)

    def test_control_is_separate_and_restricted(self):
        body = dict(project=self.project, channel=self.pc, **self.fields)
        for path in ("collab", "relay"):
            self.ok(
                "/api/" + path + "/enable",
                data=dict(project=self.project, device=self.peer.id, minutes=30, confirm=True),
                headers=self.headers,
            )
        self.assertFalse(self.call(mobile=True)["enabled"])
        self.assertEqual(
            self.request(BASE + "preview", data=body, headers=self.headers, **self.phone)[0], 403
        )
        self.assertEqual(
            self.request(
                BASE + "enable",
                data={"project": self.project, **self.grant},
                headers=self.headers,
                **self.phone,
            )[0],
            403,
        )
        self.assertEqual(
            self.request(
                "/api/computer/control/status", data={"project": self.project}, headers=self.headers
            )[0],
            404,
        )
        for h in (
            {},
            {"X-Orbit-View": "other"},
            self.headers | {"Origin": "https://example.invalid"},
            self.headers | {"X-Orbit": "0"},
        ):
            self.assertIn(self.request(BASE + "preview", data=body, headers=h)[0], (403, 409))
        self.enable()
        with patch.object(self.env.net, "verify", wraps=self.env.net.verify) as verify:
            self.call("preview", mobile=True, **self.fields)
            self.assertTrue(verify.call_args.kwargs["force"])
        self.call("disable")
        self.assertEqual(self.call("summary", mobile=True)["projects"], [])
        self.assertEqual(
            self.request(
                BASE + "preview", data=body | {"channel": self.channel}, headers=self.headers, **self.phone
            )[0],
            403,
        )
        self.assertTrue(
            self.ok("/api/relay/status", data={"project": self.project}, headers=self.headers, **self.phone)[
                "enabled"
            ]
        )

    def test_selected_source_for_preview(self):
        self.enable()
        task = self.view.details[self.image["task"]]
        latest = max(
            (t for t in self.view.manifest["tasks"] if t["thread"] == task["thread"]),
            key=lambda t: (t["number"], t["updated"]),
        )
        body = self.fields | dict(
            mode="resume",
            task=latest["id"],
            expectedThread=task["thread"],
        )
        for mode in ("resume", "fork"):
            result = self.call("preview", mobile=True, **(body | dict(mode=mode)))
            self.assertTrue(result["ticket"])
        count = len(self.app.control.drafts)
        for extra in (
            dict(expectedThread="other"),
            dict(expectedThread=None),
            dict(expectedThread=""),
            dict(mode="new", task=""),
        ):
            code, data, _ = self.request(
                BASE + "preview",
                data=body | extra | dict(project=self.project, channel=self.channel),
                headers=self.headers,
                **self.phone,
            )
            self.assertEqual(code, 400)
            self.assertNotIn("ticket", data)
        self.assertEqual(len(self.app.control.drafts), count)

    def test_later_turn_before_preview_cannot_silently_change_the_selection(self):
        task = self.view.details[self.image["task"]]
        rows = self.view.manifest["tasks"]
        latest = max(
            (t for t in rows if t["thread"] == task["thread"]), key=lambda t: (t["number"], t["updated"])
        )
        # Simulate a second client finishing a new turn after the form opened.
        rows.insert(0, latest | dict(id="newer-sample", number=latest["number"] + 1))
        try:
            for mode in ("resume", "fork"):
                fields = self.fields | dict(
                    mode=mode,
                    task=latest["id"],
                    expectedThread=task["thread"],
                    project=self.project,
                    channel=self.pc,
                )
                with self.assertRaisesRegex(ValueError, "原对话已更新"):
                    self.app.control.act("preview", fields, self.scope, self.view, None, lambda: True)
            self.assertFalse(self.app.control.drafts)
        finally:
            rows.pop(0)

    def test_approval_roundtrip_stale_request_and_replay(self):
        self.enable()
        draft = self.call(
            "preview",
            mobile=True,
            **(self.fields | dict(mode="fork", task=self.image["task"], image=self.image["id"])),
        )
        submission = dict(ticket=draft["ticket"], confirm=True)
        self.call("send", mobile=True, **submission)
        self.call("send", mobile=True, **submission)
        job = self.wait_for("waiting")
        self.assertEqual(job["id"], draft["id"])
        self.assertEqual(self.call("summary", mobile=True)["projects"][0]["waiting"], 1)
        self.assertNotIn(str(self.env.fixture.home), json.dumps(job))
        fields = dict(id=job["id"], request=job["question"]["id"], decision="accept", answer="")
        self.call("respond", **fields)
        retry = dict(project=self.project, channel=self.channel, nonce=uuid4().hex, **fields)
        self.assertEqual(
            self.request(BASE + "respond", data=retry, headers=self.headers, **self.phone)[0], 409
        )
        q = self.wait_for("waiting")["question"]
        self.assertEqual(q["kind"], "input")
        self.call(
            "respond", mobile=True, id=job["id"], request=q["id"], decision="answer", answer=q["options"][0]
        )
        self.assertIn(q["options"][0], self.wait_for("done")["text"])
        self.assertEqual(len(self.call()["jobs"]), 1)

    def test_queued_control_and_interruption(self):
        self.enable()
        self.call("pause", mobile=True, paused=True)
        ids = []
        for text in ("立即结束", "持续"):
            draft = self.call("preview", mobile=True, **(self.fields | dict(prompt=text, queue=True)))
            self.call("send", mobile=True, confirm=True, ticket=draft["ticket"])
            ids.append(draft["id"])
        self.assertTrue(all(i["state"] == "queued" for i in self.call()["jobs"]))
        self.call("move", mobile=True, id=ids[1], direction="up")
        self.assertEqual(self.call()["jobs"][0]["id"], ids[1])
        self.call("pause", mobile=True, paused=False)
        self.wait_for("running")
        self.call("steer", mobile=True, id=ids[1], text="优先手机")
        self.call("interrupt", mobile=True, id=ids[1])
        end = time.monotonic() + 4
        while time.monotonic() < end:
            if self.call()["paused"]:
                break
            time.sleep(0.05)
        self.assertTrue(self.call()["paused"])
        self.assertEqual(self.call()["jobs"][1]["state"], "interrupted")
        self.call("pause", mobile=True, paused=False)
        self.assertEqual(self.wait_for("done")["id"], ids[0])

    def test_lan_is_read_only(self):
        with (
            patch("server.httpd.addresses", return_value=["127.0.0.1"]),
            patch("server.httpd.allowed", return_value=True),
        ):
            pair = self.app.enable("127.0.0.1")

            def post(path, body, cookie=""):
                with closing(http.client.HTTPConnection(*self.app.lan.server_address, timeout=5)) as conn:
                    conn.request(
                        "POST",
                        path,
                        body=json.dumps(body),
                        headers={
                            **self.headers,
                            "Content-Type": "application/json",
                            "Cookie": cookie,
                            "X-Orbit": "1",
                        },
                    )
                    response = conn.getresponse()
                    response.read()
                    return response.status, response.getheader("Set-Cookie")

            code, session = post("/api/pair", dict(code=pair["pin"]))
            self.assertEqual(code, 200)
            for op in ("summary", "status", "enable", "preview", "send", "respond", "interrupt"):
                self.assertEqual(post(BASE + op, {"project": self.project}, session.split(";")[0])[0], 404)
            self.app.disable()
