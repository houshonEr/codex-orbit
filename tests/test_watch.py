"""Synthetic projects only. No interaction with the user's Codex data, phone or output folders."""

import os
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from server.board import Board
from server.codex import Scope
from server.media import key
from server.watch import LOW_SPACE, MOVED, OVERFLOW
from tests import test_linked_http
from tests.accounts_fixture import BOB, MockAccount
from tests.fixture import Fixture
from tests.linked_fixture import Linked
from tests.test_archive import append, paint


class WatchTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.fixture = Fixture(self.root, 3)
        self.mock = MockAccount(self.fixture)
        self.addCleanup(self.mock.api.close)
        self.scope = self.mock.api.current()
        self.project = key("a")
        self.path = self.fixture.work / "render-output"
        self.path.mkdir()
        self.file = self.path / "sample.png"
        self.restart()

    def restart(self):
        self.board = Board(self.fixture.home, self.root / "store")
        self.collect()

    def collect(self):
        self.board.checked = -100
        self.view = self.board.account(self.scope, True)
        return [im for im in self.view.manifest["archive"]["items"] if im["snapshot"]["origin"] == "watch"]

    def control(self, op="status", **kw):
        return self.board.archive.change(self.view, "watch", {"op": op, **kw})

    def add(self, **kw):
        return self.control("add", project=self.project, folder=self.path.name, **kw)["folders"][0]["id"]

    def test_opt_in_overwrite_restart_and_stop_keep_old_versions(self):
        old = self.view.manifest["archive"]["items"]
        paint(self.file)
        self.assertFalse(self.collect())
        wid = self.add()
        self.assertFalse(self.collect(), "unchanged files are not imported by default")
        paint(self.file, "blue")
        (first,) = self.collect()
        self.assertEqual(first["task"], self.view.manifest["tasks"][0]["id"])
        self.assertIn(first["id"], [p["id"] for p in self.view.details[first["task"]]["images"]])
        raw = self.view.photos[first["id"]].full()
        self.restart()
        self.assertEqual(self.collect(), [first])
        paint(self.file, "red")
        newest, earlier = self.collect()
        self.assertEqual(earlier, first)
        self.assertEqual(newest["snapshot"]["version"], 2)
        self.assertEqual(self.view.photos[first["id"]].full(), raw)
        self.assertNotEqual(self.view.photos[newest["id"]].full(), raw)
        self.file.unlink()
        self.collect()
        self.assertEqual(self.control()["folders"][0]["missing"], 1)
        self.control("remove", id=wid)
        paint(self.file, "green")
        self.assertEqual(self.collect(), [newest, first])
        for item in old:
            self.assertIn(item, self.view.manifest["archive"]["items"])
        self.assertTrue(self.file.exists())

    def test_recent_project_turn_receives_only_changed_images(self):
        paint(self.file)
        self.add(includeExisting=True)
        (old,) = self.collect()
        append(self.fixture, 9, "unrelated.png")
        self.assertEqual(self.collect(), [old])
        paint(self.file, "lightblue")
        new, old_again = self.collect()
        self.assertEqual(old, old_again)
        self.assertNotEqual(new["task"], old["task"])
        self.assertEqual(new["snapshot"]["series"], old["snapshot"]["series"])
        self.board.archive.change(self.view, "remove", {"image": new["id"]})
        self.restart()
        self.assertEqual(self.collect(), [old])
        paint(self.file, "lime")
        self.assertEqual(self.collect()[0]["snapshot"]["version"], 3)

    def test_hidden_linked_and_unselected_inputs_excluded(self):
        for directory in (".private", "node_modules", "private", ".ssh", "Documents"):
            (self.fixture.work / directory).mkdir()
        for name in (
            "",
            ".",
            "..",
            "../render-output",
            "a/..",
            "a//b",
            "/render-output",
            r"D:\pictures",
            r"\\other\output",
            "output:backup",
            "a%2fb",
            ".private",
            "node_modules",
            ".ssh",
            "private",
            "Documents",
            str(self.path),
            "missing",
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.control("add", project=self.project, folder=name)
        with self.assertRaises(ValueError):
            self.control("add", project=key("b"), folder=self.path.name)
        self.add()
        (self.path / "child").mkdir()
        paint(self.path / "child" / "hidden.png")
        paint(self.path / ".hidden.png")
        out = self.root / "outside.png"
        paint(out)
        os.link(out, self.path / "alias.png")
        self.assertFalse(self.collect())
        self.assertNotIn(b"render-output", self.view.encoded)
        self.assertNotIn(str(self.root).encode(), self.board.archive.path.read_bytes())

    def test_symbolic_link_or_windows_junction_is_never_scanned(self):
        shortcut = self.fixture.work / "shortcut"
        if os.name == "nt":
            import _winapi

            _winapi.CreateJunction(str(self.path), str(shortcut))
            self.addCleanup(shortcut.rmdir)
        else:
            shortcut.symlink_to(self.path, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.control("add", project=self.project, folder="shortcut")
        self.add()
        if os.name != "nt":
            outside = self.root / "outside.png"
            paint(outside)
            self.file.symlink_to(outside)
        self.assertFalse(self.collect())

    def test_upgrading_a_database_without_watch_tables_keeps_archive(self):
        original = self.view.manifest["archive"]
        with closing(sqlite3.connect(self.board.archive.path)) as db:
            db.executescript("DROP TABLE watch_files; DROP TABLE watch_folders;")
        self.restart()
        self.assertEqual(self.view.manifest["archive"], original)
        self.assertEqual(self.control()["folders"], [])
        self.add()
        paint(self.file)
        self.assertEqual(len(self.collect()), 1)
        self.assertIn(original["items"][0], self.view.manifest["archive"]["items"])

    def test_cannot_rebind_to_named_directory_in_another_workspace(self):
        self.add()
        other = self.fixture.extra / self.path.name
        other.mkdir()
        paint(other / "other.png")
        raw = self.board._restricted[3]
        moved = replace(raw, roots={self.project: self.fixture.extra})
        self.board.archive.project(moved, True)
        self.assertEqual(self.control()["folders"][0]["error"], MOVED)
        self.assertFalse(self.collect())

    def test_respects_scope_reduction_account_and_autosave_switch(self):
        self.add()
        paint(self.file)
        self.board.archive.change(self.view, "settings", {"enabled": False, "review": False})
        self.assertFalse(self.collect())
        self.board.archive.change(self.view, "settings", {"enabled": True, "review": False})
        empty = self.board.account(replace(self.scope, projects=frozenset()), True)
        self.assertFalse(self.board.archive.change(empty, "watch", {"op": "status"})["folders"])
        (item,) = self.collect()
        other = self.board.account(Scope(BOB, self.scope.threads), True)
        self.assertNotIn(item["id"], other.photos)
        self.assertFalse(self.board.archive.change(other, "watch", {"op": "status"})["folders"])
        self.assertEqual(self.collect(), [item])

    def test_bad_image_does_not_starve_others_and_retry_works(self):
        self.add()
        self.file.write_bytes(b"not yet a PNG")
        paint(self.path / "valid.png")
        self.assertEqual(len(self.collect()), 1)
        self.assertEqual(self.control()["folders"][0]["failed"], 1)
        paint(self.file)
        self.control("retry")
        self.assertEqual(len(self.collect()), 2)
        self.assertEqual(self.control()["folders"][0]["failed"], 0)
        self.file.unlink()
        (self.path / "valid.png").unlink()
        self.path.rmdir()
        self.collect()
        self.assertIn("error", self.control()["folders"][0])
        self.path.mkdir()
        self.collect()
        self.assertNotIn("error", self.control()["folders"][0])

    def test_overflow_and_low_space_pause_without_dropping_old_data(self):
        self.add()
        paint(self.file)
        with patch("server.watch.MAX_ENTRIES", 0):
            self.assertFalse(self.collect())
            self.assertEqual(self.control()["folders"][0]["error"], OVERFLOW)
        with patch("server.watch.disk_free", return_value=1):
            self.assertFalse(self.collect())
            self.assertEqual(self.control()["folders"][0]["error"], LOW_SPACE)
        self.assertEqual(len(self.collect()), 1)


class WatchHostTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    login_phone = test_linked_http.LinkedAccessTests.login_phone
    approve = test_linked_http.LinkedAccessTests.approve

    def test_worker_without_browser_and_read_only_phone(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.env = Linked(root, archive_dir=root / "store")
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        board = self.ok("/api/board")
        path = self.env.fixture.work / "output-sample"
        path.mkdir()
        headers = {"X-Orbit-View": board["view"]}
        route = "/api/archive/watch"
        data = {"op": "add", "project": key("a"), "folder": path.name}
        self.assertEqual(self.request(route, data=data)[0], 409)
        status = self.ok(route, data=data, headers=headers)
        self.assertEqual(status["folders"][0]["folder"], path.name)
        for count, color in enumerate(["green", "purple"], 1):
            paint(path / "new.png", color)
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                with closing(sqlite3.connect(self.app.board.archive.path)) as db:
                    if (
                        db.execute("SELECT count(*) FROM versions WHERE origin='watch'").fetchone()[0]
                        == count
                    ):
                        break
                time.sleep(0.1)
            else:
                self.fail("Expected background capture")
        phone = dict(phone=True, token=self.login_phone())
        visible = self.ok("/api/board", **phone)
        self.assertNotIn(path.name, str(visible))
        watched = [im for im in visible["archive"]["items"] if im["snapshot"]["origin"] == "watch"]
        self.assertEqual(len(watched), 2)
        self.assertTrue(self.ok("/api/archive/file/" + watched[0]["id"], **phone))
        self.assertEqual(self.request(route, data={"op": "status"}, headers=headers, **phone)[0], 404)
        self.assertEqual(self.request(route, data=data, headers=headers, **phone)[0], 404)
