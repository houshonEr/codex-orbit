"""Project preferences, visibility and offline report checks, using synthetic projects only."""

import io
import json
import os
import tempfile
import unittest
import zipfile
from pathlib import Path

from tests import test_linked_http
from tests.archive_fixture import ArchiveDemo


class ProjectTests(unittest.TestCase):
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
        self.header = {"X-Orbit-View": self.board["view"]}
        self.image = self.board["archive"]["items"][0]
        self.pid = self.image["project"]
        self.tid = self.image["task"]
        self.other = next(t for t in self.board["tasks"] if t["project"] != self.pid)
        self.url = "/api/project/" + self.pid

    def profile(self):
        return next(p for p in self.ok("/api/board")["projects"] if p["id"] == self.pid).get("profile")

    def change(self, patch, **kwargs):
        return self.request(
            "/api/project/edit", headers=self.header, data={"project": self.pid, "patch": patch}, **kwargs
        )[0]

    def report(self, fmt="html", period="all", images=1, files=1):
        return (
            self.url
            + "/report?view="
            + self.board["view"]
            + f"&format={fmt}&range={period}&images={images}&files={files}"
        )

    def test_annotation_survives_restart_does_not_modify_images(self):
        self.assertEqual(
            self.change(dict(color="#36ab45", cover=self.image["id"], description="星光测试", pinned=True)),
            200,
        )
        self.assertEqual(self.change(dict(milestone=dict(task=self.tid, note="第一版"))), 200)
        first = self.profile()["milestones"][0]
        self.assertEqual(first["note"], "第一版")
        self.assertEqual(self.change(dict(milestone=dict(task=self.tid, note="修订说明"))), 200)
        self.assertEqual(self.change(dict(archived=True)), 200)
        self.app.board.forget_account()
        data = self.profile()
        self.assertTrue(data["pinned"] and data["archived"])
        self.assertEqual(data["cover"], self.image["id"])
        self.assertEqual(data["description"], "星光测试")
        self.assertEqual(data["milestones"], [dict(first, note="修订说明")])
        self.assertEqual(self.change(dict(milestone=dict(task=self.tid, note=None))), 200)
        self.assertEqual(self.profile()["milestones"], [])
        self.assertEqual(self.board["archive"]["items"], self.ok("/api/board")["archive"]["items"])
        self.ok("/api/archive/remove", headers=self.header, data={"image": self.image["id"]})
        self.assertEqual(self.profile()["cover"], "")

    def test_account_and_read_only_boundaries(self):
        self.assertEqual(self.change(dict(description="only-my-test-account")), 200)
        phone = dict(phone=True, token=self.login_phone())
        self.assertIn("only-my-test-account", str(self.ok("/api/board", **phone)))
        self.assertEqual(self.change(dict(pinned=True), **phone), 404)
        self.assertEqual(
            self.request("/api/archive/watch", data={"op": "status"}, headers=self.header, **phone)[0], 404
        )
        self.assertEqual(self.request(self.report("zip"), **phone)[0], 404)
        self.assertIn("only-my-test-account", self.ok(self.report(), **phone).decode())
        self.assertEqual(
            self.request("/api/project/edit", data={"project": self.pid, "patch": {"pinned": True}})[0], 409
        )
        self.assertNotIn("only-my-test-account", str(self.ok("/api/computer/board")))
        self.env.change("bob")
        self.assertNotIn("only-my-test-account", str(self.ok("/api/board")))
        self.assertNotEqual(self.request(self.report())[0], 200)
        self.assertNotEqual(self.request(self.report(), **phone)[0], 200)

    def test_fields_and_project_scope(self):
        foreign = next(im for im in self.board["archive"]["items"] if im["project"] != self.pid)
        for patch in (
            dict(cover=foreign["id"]),
            dict(color="bad"),
            dict(pinned=1),
            dict(description="a" * 241),
            dict(milestone=dict(task=self.tid, note="b" * 121)),
            dict(milestone=dict(task=self.other["id"], note="x")),
        ):
            self.assertEqual(self.change(patch), 400)
        self.assertIsNone(self.profile())
        for row in self.ok(self.url + "/files")["entries"]:
            self.assertIn(row["task"], {t["id"] for t in self.board["tasks"] if t["project"] == self.pid})
        self.assertEqual(self.request("/api/project/" + "0" * 24 + "/files")[0], 404)
        self.assertNotIn(str(self.env.fixture.work), str(self.board))

    def test_offline_and_milestone_reports(self):
        self.assertEqual(self.request(self.report(period="milestones"))[0], 400)
        self.assertEqual(self.change(dict(milestone=dict(task=self.tid, note="选中里程碑"))), 200)
        self.assertEqual(
            self.change(dict(description="<i>测试</i> ![图片](https://example.invalid/demo.png)")), 200
        )
        html = self.ok(self.report(period="milestones")).decode()
        self.assertIn("选中里程碑", html)
        self.assertIn("data:image/webp;base64,", html)
        self.assertNotIn("<i>测试", html)
        self.assertNotIn("<script", html)
        self.assertNotIn(self.other["title"], html)
        self.assertNotIn(self.tid, html)
        self.assertNotIn("data:image/webp;", self.ok(self.report(images=0)).decode())
        md = self.ok(self.report("md", files=0)).decode()
        self.assertNotIn("![图片]", md)
        self.assertNotIn("个文件，新增", md)
        bundle = self.ok(self.report("zip"))
        with zipfile.ZipFile(io.BytesIO(bundle)) as z:
            self.assertIsNone(z.testzip())
            self.assertTrue({"report.html", "report.md", "index.json"} <= set(z.namelist()))
            for im in json.loads(z.read("index.json")):
                self.assertTrue(z.read(im["file"]).startswith(b"\x89PNG"))
                self.assertNotIn(self.other["title"], im["turn"])

    def test_assistant_http_boundaries_and_export_selection(self):
        base = self.url + "/assistant"
        self.assertEqual(self.ok(base)["range"], "7")
        self.assertEqual(self.request(base + "?range=1&range=all")[0], 400)
        self.assertEqual(self.request(base + "?range=9")[0], 400)
        self.assertEqual(self.request("/api/project/" + "0" * 24 + "/assistant")[0], 404)
        note = "确认图注的字号"
        body = dict(project=self.pid, op="add", text=note, task=self.tid)
        self.assertEqual(self.request("/api/project/issue", data=body)[0], 409)
        self.ok("/api/project/issue", headers=self.header, data=body)
        phone = dict(phone=True, token=self.login_phone(), headers=self.header)
        self.assertIn(note, str(self.ok(base + "?range=1", **phone)["issues"]))
        self.assertNotIn(note, str(self.ok("/api/computer" + base[4:])))
        self.assertEqual(self.request("/api/project/issue", data=body, **phone)[0], 404)
        report = self.report("md", images=0)
        self.assertIn(note, self.ok(report + "&issues=1", **phone).decode())
        self.assertNotIn(note, self.ok(report + "&issues=0", **phone).decode())
        self.assertEqual(self.request(report + "&issues=2")[0], 400)
        self.env.change("bob")
        self.assertNotEqual(self.request(base, headers=self.header)[0], 200)

    @unittest.skipUnless(os.name == "nt", "uses Windows CJK fonts")
    def test_pdf_includes_no_local_path_and_has_multiple_pages(self):
        data = self.ok(self.report("pdf"))
        self.assertTrue(data.startswith(b"%PDF"))
        self.assertIn(b"%%EOF", data)
        self.assertNotIn(str(self.env.fixture.home).encode(), data)
        self.assertGreater(data.count(b"/Type /Page"), 1)
