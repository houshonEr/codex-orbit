"""Turn identity, ownership and recovery checks. No real account, browser or personal files."""

import io
import json
import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path

from PIL import Image, PngImagePlugin

from server.archive import normalized
from server.board import Board
from server.codex import Scope
from tests import test_linked_http
from tests.accounts_fixture import ALICE, BOB, MockAccount
from tests.fixture import Fixture, uid
from tests.linked_fixture import Linked


def paint(path: Path, color="orange", note=""):
    info = PngImagePlugin.PngInfo()
    info.add_text("note", note)
    Image.new("RGBA", (160, 96), color).save(path, pnginfo=info)


def append(f: Fixture, number: int, photo: str):
    with closing(sqlite3.connect(f.history)) as db, db:
        f._turn(db, f.main, uid(), number, f.clock - 160 + number, "绘制预览", "![预览](" + photo + ")")
        db.execute(
            "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?", (uid(), f.main)
        )


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.dir = self.root / "storage"
        self.f = Fixture(self.root, 3)
        self.mock = MockAccount(self.f)
        self.addCleanup(self.mock.api.close)
        self.scope = self.mock.api.current()
        self.target = self.f.work / "preview.png"
        self.board = Board(self.f.home, self.dir)
        self.initial = self.read()

    def read(self):
        self.board.checked = -100
        return self.board.account(self.scope, True)

    def items(self, view):
        return [im for im in view.manifest["archive"]["items"] if im["name"] == self.target.name]

    def test_overwrite_delete_and_restart_preserve_each_turn(self):
        pixels = []
        for i, color in enumerate(["orange", "blue", "teal"], 3):
            paint(self.target, color)
            append(self.f, i, self.target.name)
            view = self.read()
            versions = self.items(view)
            snap = versions[0]
            png = view.photos[snap["id"]].full()
            with Image.open(io.BytesIO(png)) as pic:
                self.assertEqual(pic.getpixel((0, 0)), Image.new("RGBA", (1, 1), color).getpixel((0, 0)))
            pixels.insert(0, png)
            self.assertEqual(snap["snapshot"]["version"], i - 2)
            self.assertEqual(view.details[snap["task"]]["cover"]["id"], snap["id"])
        paint(self.target, "gold")
        self.assertEqual(self.items(self.read()), versions)
        self.target.unlink()
        self.board = Board(self.f.home, self.dir)
        view = self.read()
        self.assertEqual(self.items(view), versions)
        for image, data in zip(versions, pixels, strict=True):
            photo = view.photos[image["id"]]
            self.assertEqual(photo.full(), data)
            self.assertIn(b"WEBP", photo.read(False, "tile")[:16])
            self.assertEqual(view.details[image["task"]]["images"][0]["id"], image["id"])

    def test_current_file_is_not_backdated_to_unobserved_turns(self):
        for i in range(3, 7):
            paint(self.target)
            append(self.f, i, self.target.name)
        self.board = Board(self.f.home, self.dir)
        view = self.read()
        (version,) = self.items(view)
        self.assertEqual(version["snapshot"]["origin"], "baseline")
        self.assertEqual(view.details[version["task"]]["number"], 6)

    def test_partial_write_and_late_file_recover(self):
        append(self.f, 3, self.target.name)
        self.assertFalse(self.items(self.read()))
        self.target.write_bytes(b"\x89PNG\r\n")
        self.assertTrue(self.read().manifest["archive"]["warning"])
        paint(self.target)
        view = self.read()
        self.assertEqual(len(self.items(view)), 1)
        self.assertNotIn("warning", view.manifest["archive"])

    def test_newer_preview_does_not_backfill_an_older_result(self):
        paint(self.target, "gold")
        append(self.f, 3, self.target.name)
        paint(self.target, "purple")
        self.f.update(message="![过程图](preview.png)")
        self.board = Board(self.f.home, self.dir)
        view = self.read()
        self.assertFalse(self.items(view))
        self.board.archive.change(view, "settings", {"enabled": True, "review": True})
        (preview,) = self.items(self.read())
        self.assertEqual(preview["role"], "review")

    def test_saved_draft_does_not_hide_unsaved_result(self):
        self.board.archive.change(self.initial, "settings", {"enabled": False, "review": False})
        paint(self.target)
        self.f.update(message="![过程图](preview.png)")
        view = self.read()
        tid = next(t for t, d in view.details.items() if d["state"] == "running")
        draft = view.details[tid]["images"][0]
        self.board.archive.change(view, "save", {"task": tid, "image": draft["id"]})
        paint(self.target, "teal")
        with closing(sqlite3.connect(self.f.history)) as db, db:
            self.f._item(
                db,
                self.f.segment,
                self.f.running,
                self.f.clock + 1,
                "imageGeneration",
                savedPath=self.target.name,
            )
        self.f.update(True)
        view = self.read()
        result, preview = view.details[tid]["images"]
        self.assertNotIn("snapshot", result)
        self.assertEqual(preview["snapshot"]["version"], 1)
        self.board.archive.change(view, "save", {"task": tid, "image": result["id"]})
        self.assertEqual(len(self.items(self.read())), 2)

    def test_deleting_running_snapshot_does_not_stop_future_captures(self):
        with closing(sqlite3.connect(self.f.history)) as db, db:
            self.f._item(
                db,
                self.f.segment,
                self.f.running,
                self.f.clock,
                "imageGeneration",
                savedPath=self.target.name,
            )
        paint(self.target, "green")
        self.read()
        paint(self.target, "blue")
        view = self.read()
        old = self.items(view)[-1]
        self.board.archive.change(view, "remove", {"image": old["id"]})
        paint(self.target, "red")
        view = self.read()
        current, _ = self.items(view)
        self.assertEqual(current["snapshot"]["version"], 3)
        self.board.archive.change(view, "remove", {"image": current["id"]})
        self.board = Board(self.f.home, self.dir)
        self.assertEqual(len(self.items(self.read())), 1)
        paint(self.target, "purple")
        new, _ = self.items(self.read())
        self.assertEqual(new["snapshot"]["version"], 4)

    def test_same_content_multiple_turns_deduplicate_without_losing_associations(self):
        for n in [3, 4]:
            paint(self.target, "teal", note="do-not-store-" + str(n))
            append(self.f, n, self.target.name)
            view = self.read()
        a, b = self.items(view)
        self.assertNotEqual(a["task"], b["task"])
        self.assertNotEqual(a["id"], b["id"])
        self.assertEqual(a["snapshot"]["digest"], b["snapshot"]["digest"])
        self.assertEqual(view.manifest["archive"]["files"], 2)
        self.assertNotIn(b"do-not-store", view.photos[a["id"]].full())
        self.board.archive.change(view, "remove", {"image": a["id"]})
        view = self.read()
        self.assertEqual(self.items(view), [b])
        self.assertTrue(view.photos[b["id"]].full())
        self.board.archive.change(view, "remove", {"image": b["id"]})
        self.assertEqual(self.items(self.read()), [])
        self.assertIsNone(view.photos[b["id"]].read(True))
        self.assertIsNone(view.photos[b["id"]].full())
        self.board = Board(self.f.home, self.dir)
        self.assertFalse(self.items(self.read()))
        self.assertTrue(self.target.exists())
        append(self.f, 5, self.target.name)
        self.assertEqual(self.items(self.read())[0]["snapshot"]["version"], 3)

    def test_observed_running_images_are_retained_before_completion(self):
        paint(self.target, "gold")
        with closing(sqlite3.connect(self.f.history)) as db, db:
            self.f._item(
                db,
                self.f.segment,
                self.f.running,
                self.f.clock,
                "fileChange",
                changes=[{"path": "preview.png", "kind": "add"}],
            )
        first = self.items(self.read())[0]
        paint(self.target, "purple")
        second, original = self.items(self.read())
        self.assertEqual(first, original)
        self.assertNotEqual(first["snapshot"]["digest"], second["snapshot"]["digest"])
        self.assertEqual(first["task"], second["task"])
        self.f.update(True)
        view = self.read()
        self.assertEqual(len(self.items(view)), 2)
        paint(self.target, "green")
        self.assertEqual(self.items(self.read()), [second, first])

    def test_unchanged_library_not_retransmitted_by_delta(self):
        self.f.update(message="新进度")
        after = self.read()
        self.assertIsNotNone(after.patch)
        delta = json.loads(after.patch.encoded)
        self.assertTrue(delta["keepArchive"])
        self.assertNotIn("archive", delta["fields"])
        self.assertEqual(self.initial.manifest["archive"], after.manifest["archive"])

    def test_generated_image_must_be_in_the_workspace(self):
        paint(self.target)
        paint(self.root / "outside.png")
        with closing(sqlite3.connect(self.f.history)) as db, db:
            for name in ("preview.png", str(self.root / "outside.png"), "../outside.png"):
                self.f._item(
                    db, self.f.segment, self.f.running, self.f.clock, "imageGeneration", savedPath=name
                )
        view = self.read()
        self.assertEqual(len(self.items(view)), 1)
        self.assertNotIn("outside.png", str(view.manifest))

    def test_scope_reduction_and_other_accounts_cannot_access_images(self):
        initial_id = self.initial.manifest["archive"]["items"][0]["id"]
        restricted = (
            replace(self.scope, threads=frozenset()),
            replace(self.scope, projects=frozenset()),
            Scope(BOB, self.scope.threads),
        )
        for scope in restricted:
            view = self.board.account(scope)
            self.assertFalse(view.manifest["archive"]["items"])
            self.assertNotIn(initial_id, view.photos)
            self.assertNotIn(initial_id, str(view.manifest))
        self.assertIn(initial_id, self.read().photos)
        self.assertNotIn("archive", self.board.get(True).manifest)

    def test_name_and_sensitive_metadata_never_appear_in_database(self):
        paint(self.target, "#00878066", "do-not-store-metadata")
        result = normalized(self.target.read_bytes())
        with Image.open(io.BytesIO(result[-1])) as im:
            self.assertEqual(im.getpixel((1, 1)), (0, 135, 128, 102))
        append(self.f, 3, self.target.name)
        self.read()
        saved = self.board.archive.path.read_bytes()
        for value in (str(self.f.work), ALICE.label, ALICE.principal, "绘制预览", "do-not-store-metadata"):
            self.assertNotIn(value.encode(), saved)

    def test_storage_unavailable_keeps_tasks_visible(self):
        path = self.root / "unavailable"
        path.write_text("regular file", encoding="utf-8")
        board = Board(self.f.home, path)
        view = board.account(self.scope)
        self.assertTrue(view.manifest["archive"]["warning"])
        self.assertTrue(view.details)

    def test_settings_survive_restart_independent_of_account_grants(self):
        self.board.archive.change(self.initial, "settings", {"enabled": False, "review": False})
        paint(self.target)
        append(self.f, 3, self.target.name)
        self.board = Board(self.f.home, self.dir)
        view = self.read()
        self.assertFalse(view.manifest["archive"]["enabled"])
        self.assertFalse(self.items(view))
        self.assertTrue(self.board.account(Scope(BOB, self.scope.threads)).manifest["archive"]["enabled"])
        self.assertFalse(self.read().manifest["archive"]["enabled"])


class ArchiveHostTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    login_phone = test_linked_http.LinkedAccessTests.login_phone
    approve = test_linked_http.LinkedAccessTests.approve

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = Linked(self.root, archive_dir=self.root / "archive")
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]

    def test_worker_captures_without_browser_or_http_requests(self):
        f = self.env.fixture
        for i, color in enumerate(["red", "blue"], 3):
            path = f.work / "tracked.png"
            paint(path, color)
            os.utime(path, (f.clock - 150, f.clock - 150))
            append(f, i, path.name)
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                dbpath = next((self.root / "archive").glob("*.sqlite"), None)
                if dbpath and dbpath.stat().st_size:
                    with closing(sqlite3.connect(dbpath)) as db:
                        if (
                            db.execute("SELECT count(*) FROM versions WHERE name='tracked.png'").fetchone()[0]
                            == i - 2
                        ):
                            break
                time.sleep(0.08)
            else:
                self.fail("No background capture")
        path.unlink()
        images = self.ok("/api/board")["archive"]["items"]
        self.assertEqual(len({p["snapshot"]["digest"] for p in images if p["name"] == "tracked.png"}), 2)

    def test_phone_can_read_visible_images_but_never_manage_or_export(self):
        b = self.ok("/api/board")
        im = b["archive"]["items"][0]
        token = self.login_phone()
        png = "/api/archive/file/" + im["id"]
        phone = dict(phone=True, token=token)
        self.assertEqual(self.ok(png, **phone), self.ok(png))
        self.assertEqual(self.request("/api/archive/export?view=" + b["view"], **phone)[0], 404)
        for route in ["save", "settings", "remove", "import"]:
            status = self.request(
                "/api/archive/" + route,
                headers={"X-Orbit-View": b["view"]},
                data={"image": im["id"]},
                **phone,
            )[0]
            self.assertEqual(status, 404)
        self.assertEqual(self.request("/api/archive/remove", data={"image": im["id"]})[0], 409)
        self.assertEqual(self.request("/api/computer/archive/file/" + im["id"])[0], 404)
        self.env.change("bob")
        self.assertEqual(self.request(png)[0], 404)
        self.assertNotIn(im["id"], str(self.ok("/api/board")))
        self.assertNotEqual(self.request(png, **phone)[0], 200)
