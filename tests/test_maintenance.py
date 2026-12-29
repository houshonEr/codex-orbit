"""Maintenance requests exercise real sockets and disposable archives only."""

import http.client
import io
import json
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server import VERSION, maintenance
from tests import test_linked_http
from tests.archive_fixture import ArchiveDemo

BASE = "/api/maintenance/"


class MaintenanceTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.env = ArchiveDemo(Path(folder.name))
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        self.env.refresh()
        self.board = self.ok("/api/board")
        self.headers = {"X-Orbit-View": self.board["view"]}

    def action(self, op, **fields):
        return self.ok(BASE + op, headers=self.headers, data=fields)

    def preview(self, data, **extra):
        headers = {"X-Orbit": "1", "Content-Type": "application/octet-stream", **self.headers, **extra}
        c = http.client.HTTPConnection(*self.app.local.server_address, timeout=10)
        with closing(c):
            c.request("POST", BASE + "preview", data, headers)
            r = c.getresponse()
            return r.status, json.loads(r.read())

    def link(self, result):
        return BASE + "file/" + result["ticket"] + "?view=" + self.board["view"]

    def test_status_and_check(self):
        status = self.ok(BASE + "info", headers=self.headers)
        self.assertEqual(status["version"], VERSION)
        self.assertEqual(status["photos"], self.board["archive"]["files"])
        self.assertGreater(status["bytes"], 0)
        self.assertEqual(status["devices"], 0)
        audit = self.action("check")
        self.assertTrue(audit["healthy"])
        self.assertEqual(audit["verified"], status["photos"])
        with closing(sqlite3.connect(self.app.board.archive.path)) as db, db:
            db.execute("UPDATE pictures SET png=x'01' WHERE rowid=(SELECT min(rowid) FROM pictures)")
        audit = self.action("check")
        self.assertFalse(audit["healthy"])
        self.assertEqual(audit["missing"], 1)

    def test_roundtrip_confirm_and_discard(self):
        saved = self.action("backup")
        code, content, headers = self.request(self.link(saved))
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("attachment", headers["Content-Disposition"])
        self.assertEqual(len(content), saved["size"])
        with zipfile.ZipFile(io.BytesIO(content)) as data:
            self.assertIsNone(data.testzip())
        self.assertEqual(
            self.request(
                BASE + "restore", headers=self.headers, data=dict(ticket=saved["ticket"], confirm=True)
            )[0],
            400,
        )
        code, plan = self.preview(content)
        self.assertEqual(code, 200, plan)
        self.assertEqual(plan["counts"], saved["counts"])
        self.assertFalse(any(plan["added"].values()))
        self.assertEqual(self.request(self.link(plan))[0], 404)
        fields = {"ticket": plan["ticket"]}
        self.assertEqual(self.request(BASE + "restore", headers=self.headers, data=fields)[0], 400)
        self.assertFalse(any(self.action("restore", confirm=True, **fields)["added"].values()))
        self.assertEqual(
            self.request(BASE + "restore", headers=self.headers, data={**fields, "confirm": True})[0], 410
        )
        self.action("discard", ticket=saved["ticket"])
        self.assertEqual(self.request(self.link(saved))[0], 410)
        self.assertFalse(self.app.maintenance.files)

    def test_phone_account_and_expiry(self):
        phone = dict(phone=True, token=self.login_phone(), headers=self.headers)
        self.assertEqual(self.request(BASE + "info", **phone)[0], 404)
        self.assertEqual(self.request(BASE + "backup", data={}, **phone)[0], 404)
        self.assertEqual(self.request("/api/computer/maintenance/info", headers=self.headers)[0], 404)
        self.assertEqual(self.request(BASE + "backup", data={})[0], 409)
        saved = self.action("backup")
        self.assertEqual(self.request(self.link(saved), **phone)[0], 404)
        self.assertEqual(self.request(self.link(saved) + "invalid")[0], 409)
        jobs = self.app.maintenance
        transfer = jobs.get(saved["ticket"])
        transfer.deadline = 0
        jobs.tick()
        self.assertTrue(transfer.file.closed)
        self.assertEqual(self.request(self.link(saved))[0], 410)
        saved = self.action("backup")
        self.env.change("bob")
        self.assertEqual(self.request(self.link(saved))[0], 409)
        self.assertFalse(jobs.files)

    def test_upload_limits(self):
        self.assertEqual(self.preview(b"bad archive")[0], 400)
        self.assertEqual(self.preview(b"")[0], 413)
        self.assertEqual(self.preview(b"zip", **{"Content-Length": str(2**31 + 1)})[0], 413)
        self.assertEqual(self.preview(b"zip", **{"X-Orbit": "0"})[0], 403)
        self.assertEqual(self.preview(b"zip", **{"X-Orbit-View": "stale"})[0], 409)
        self.assertEqual(self.preview(b"zip", Origin="https://example.invalid")[0], 403)
        self.assertFalse(self.app.maintenance.files)

    def test_update_is_opt_in(self):
        with patch.object(maintenance, "_latest", return_value="v10.2.3") as fetch:
            self.ok(BASE + "info", headers=self.headers)
            fetch.assert_not_called()
            result = self.action("update")
            self.assertTrue(result["newer"])
            self.assertEqual(result["url"], maintenance.RELEASES + "/tag/v10.2.3")
            fetch.return_value = "v" + VERSION
            self.assertFalse(self.action("update")["newer"])
            for tag in ("v1.0.0-preview", "v1.0.1/other", None):
                fetch.return_value = tag
                self.assertEqual(self.request(BASE + "update", headers=self.headers, data={})[0], 503)
