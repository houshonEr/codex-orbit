"""Exercise device, grant and data boundaries over three isolated loopback listeners."""

import http.client
import io
import json
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from tests import test_linked_http, test_maintenance
from tests.archive_fixture import MOON, ArchiveDemo

BASE = "/api/collab/"


class CollabHTTPTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone
    preview = test_maintenance.MaintenanceTests.preview

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.env = ArchiveDemo(self.root)
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        board = self.env.refresh()
        self.headers = {"X-Orbit-View": board["view"]}
        self.image = board["archive"]["items"][0]
        self.project = self.image["project"]
        self.other = next(t for t in board["tasks"] if t["project"] != self.project)
        self.phone = {"phone": True, "token": self.login_phone()}

    def call(self, op="status", *, phone=False, **fields):
        body = {} if op == "summary" else {"project": self.project}
        return self.ok(BASE + op, headers=self.headers, data=body | fields, **(self.phone if phone else {}))

    def enable(self):
        result = self.call("enable", device=self.peer.id, confirm=True, minutes=30)
        self.assertTrue(result["enabled"])
        self.assertEqual(result["device"], self.peer.id)
        return result

    def test_grants_independent_of_dialogue_and_device_access(self):
        grant = dict(device=self.peer.id, confirm=True, minutes=30, project=self.project)
        self.ok("/api/relay/enable", headers=self.headers, data=grant)
        self.assertFalse(self.call(phone=True)["enabled"])
        action = dict(
            project=self.project, image=self.image["id"], kind="chosen", value=True, nonce=uuid4().hex
        )
        self.assertEqual(self.request(BASE + "mark", headers=self.headers, data=action, **self.phone)[0], 403)
        self.assertEqual(
            self.request(BASE + "enable", headers=self.headers, data=grant, **self.phone)[0], 403
        )
        self.enable()
        with patch.object(self.env.net, "verify", wraps=self.env.net.verify) as verify:
            self.assertTrue(self.call(phone=True)["enabled"])
            self.assertFalse(verify.call_args.kwargs["force"])
            marked = self.call("mark", phone=True, **action)
            self.assertTrue(verify.call_args.kwargs["force"])
        self.assertEqual(marked["remaining"], 29)
        self.assertEqual(self.call("mark", phone=True, **action), marked)
        self.assertEqual(self.call(project=self.other["project"])["other"], self.project)
        invalid = dict(action, project=self.other["project"], nonce=uuid4().hex)
        self.assertEqual(
            self.request(BASE + "mark", data=invalid, headers=self.headers, **self.phone)[0], 403
        )
        self.assertEqual(self.request(BASE + "mark", data=invalid, headers=self.headers)[0], 400)
        self.assertEqual(
            self.request(
                BASE + "disable", headers=self.headers, data={"project": self.project}, **self.phone
            )[0],
            403,
        )
        self.call("disable")
        self.assertFalse(self.call(phone=True)["enabled"])
        self.assertTrue(
            self.ok("/api/relay/status", data={"project": self.project}, headers=self.headers, **self.phone)[
                "enabled"
            ]
        )
        self.ok("/api/relay/disable", headers=self.headers, data={"project": self.project})
        self.enable()
        self.assertFalse(
            self.ok("/api/relay/status", data={"project": self.project}, headers=self.headers, **self.phone)[
                "enabled"
            ]
        )

    def test_http_origin_session_and_scope(self):
        self.enable()
        body = dict(project=self.project, task=self.image["task"], note="待验证", nonce=uuid4().hex)
        path = BASE + "milestone"
        for headers in (
            {},
            {"X-Orbit-View": "old"},
            {**self.headers, "Origin": "https://example.invalid"},
            {**self.headers, "X-Orbit": "0"},
            {**self.headers, "Sec-Fetch-Site": "cross-site"},
        ):
            self.assertIn(self.request(path, data=body, headers=headers, **self.phone)[0], (403, 409))
        self.assertEqual(self.request(path, phone=True, data=body, headers=self.headers)[0], 401)
        self.assertEqual(self.request(path, headers=self.headers)[0], 404)
        self.assertEqual(
            self.request("/api/computer/collab/milestone", data=body, headers=self.headers)[0], 404
        )
        self.assertEqual(self.call()["remaining"], 30)
        self.env.change("untrusted")
        self.assertEqual(self.request(path, headers=self.headers, data=body, **self.phone)[0], 403)
        self.env.change("trusted")
        self.assertEqual(self.call()["remaining"], 30)
        self.env.change("expire")
        self.assertEqual(self.request(path, headers=self.headers, data=body, **self.phone)[0], 401)
        self.assertEqual(self.call()["log"], [])
        self.env.remote.revoke(self.peer.id)
        self.assertFalse(self.call()["enabled"])

    def test_pairing_lan_has_no_collaboration_route(self):
        self.enable()
        with (
            patch("server.httpd.addresses", return_value=["127.0.0.1"]),
            patch("server.httpd.allowed", return_value=True),
        ):
            paired = self.app.enable("127.0.0.1")

            def exchange(path, data, session=""):
                headers = {
                    **self.headers,
                    "Content-Type": "application/json",
                    "X-Orbit": "1",
                    "Cookie": session,
                }
                with closing(
                    http.client.HTTPConnection(*self.app.lan.server_address, timeout=6)
                ) as connection:
                    connection.request("POST", path, body=json.dumps(data), headers=headers)
                    response = connection.getresponse()
                    response.read()
                    return response.status, response.getheader("Set-Cookie")

            status, cookie = exchange("/api/pair", {"code": paired["pin"]})
            self.assertEqual(status, 200)
            session = cookie.split(";")[0]
            for op in ("summary", "status", "note", "enable"):
                self.assertEqual(exchange(BASE + op, {"project": self.project}, session)[0], 404)
            self.app.disable()
        self.assertTrue(self.call()["enabled"])

    def test_notes_resolutions_and_visibility(self):
        self.enable()
        task = self.image["task"]
        body = dict(image=self.image["id"], task=task, rect=None, text="请把主标题上移。", nonce=uuid4().hex)
        note = self.call("note", phone=True, **body)["notes"][0]
        summary = self.call("summary")
        self.assertEqual(sum(p["open"] for p in summary["projects"]), 1)
        self.assertNotIn(note["text"], str(summary))
        data = dict(project=self.project, id=note["id"], done=True, nonce=uuid4().hex)
        self.assertEqual(
            self.request(BASE + "resolve", headers=self.headers, data=data, **self.phone)[0], 403
        )
        self.call("resolve", **data)
        self.assertTrue(self.call(phone=True)["notes"][0]["done"])
        self.call("issue", task=task, text="待校对", nonce=uuid4().hex, phone=True)
        self.call("milestone", task=task, note="校对版", nonce=uuid4().hex, phone=True)
        fresh = self.ok("/api/board", headers=self.headers)
        project = next(p for p in fresh["projects"] if p["id"] == self.project)
        self.assertIn(task, [m["task"] for m in project["profile"]["milestones"]])
        self.assertTrue(project["issueRev"])
        self.env.identity.projects -= {self.project}
        self.env.identity.api.check()
        self.assertNotIn(self.project, [p["project"] for p in self.call("summary")["projects"]])
        self.assertFalse(self.call(project=self.other["project"])["other"])

    def test_archive_v2_realistic_replay_and_private_roundtrip(self):
        self.env.change("seed")
        items = self.ok("/api/board", headers=self.headers)["archive"]["items"]
        images = [i for i in items if i["name"] == MOON]
        self.assertGreaterEqual(len(images), 4)
        newest, oldest = images[0], images[-1]
        self.project = newest["project"]
        self.enable()
        for image, kind in ((oldest, "liked"), (newest, "chosen")):
            self.call("mark", image=image["id"], kind=kind, value=True, nonce=uuid4().hex, phone=True)
        note = dict(
            task=newest["task"],
            image=newest["id"],
            rect={"x": 0.1, "y": 0.4, "w": 0.5, "h": 0.3},
            text="调整月面亮度",
            nonce=uuid4().hex,
        )
        self.call("note", phone=True, **note)
        original = self.call()
        self.call("disable")
        exported = self.ok("/api/maintenance/backup", headers=self.headers, data={})
        self.assertEqual(exported["version"], 2)
        self.assertEqual(exported["counts"]["versions"], len(items))
        self.assertEqual(exported["counts"]["marks"], 2)
        self.assertEqual(exported["counts"]["notes"], 1)
        link = f"/api/maintenance/file/{exported['ticket']}?view={self.headers['X-Orbit-View']}"
        raw = self.ok(link)
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            self.assertIsNone(z.testzip())
            index = z.read("index.json")
            for token in (
                self.peer.id,
                self.phone["token"],
                note["nonce"],
                str(self.root),
                original["log"][0]["id"],
            ):
                self.assertNotIn(token.encode(), index)
            self.assertEqual(json.loads(index)["notes"][0]["rect"], note["rect"])
        # Simulate a new project store without modifying the source Codex session or its images.
        with self.app.board.lock, self.app.board.profiles.connect() as db, db:
            db.execute("DELETE FROM review_marks")
            db.execute("DELETE FROM review_notes")
            db.execute("DELETE FROM review_log")
        self.assertEqual(self.call()["notes"], [])
        status, preview = self.preview(raw)
        self.assertEqual(status, 200, preview)
        self.assertEqual(preview["added"]["marks"], 2)
        self.assertEqual(preview["added"]["notes"], 1)
        self.assertEqual(preview["added"]["versions"], 0)
        self.ok(
            "/api/maintenance/restore",
            headers=self.headers,
            data={"ticket": preview["ticket"], "confirm": True},
        )
        after = self.call()
        self.assertEqual(after["marks"], original["marks"])
        self.assertEqual(after["notes"], original["notes"])
        self.assertEqual(after["log"], [])
        self.assertFalse(after["enabled"])
        self.assertFalse(self.call(phone=True)["notes"])
        self.assertFalse(any(self.preview(raw)[1]["added"].values()))
