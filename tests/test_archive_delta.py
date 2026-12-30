"""Archive transitions only reuse positions in a matching authorized account view."""

import gzip
import http.client
import json
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server.board import Snapshot
from server.media import key
from tests import test_linked_http
from tests.archive_fixture import ArchiveDemo
from tests.test_delta import apply, card

OPT_IN = "X-Orbit-Archive-Delta"
PROJECT = key("sample project")
TASK = dict(card(0), project=PROJECT)


def photo(i):
    when = 1_730_000_000_000 + i * 1000
    return dict(
        id=key("image", str(i)),
        project=PROJECT,
        task=TASK["id"],
        name=f"观测图 {i}.png",
        time=when,
        role="result",
        snapshot=dict(
            series=key("series", str(i % 10)),
            version=i // 10 + 1,
            captured=when + 250,
            width=1280,
            height=800,
            digest=key("digest", str(i)),
            origin="auto",
        ),
    )


def board(items, *, metadata=None, **extra):
    archive = dict(items=items, enabled=True, review=False, bytes=1024 * len(items), files=len(items))
    archive.update(metadata or {})
    data = dict(view="account", projects=[{"id": PROJECT}], tasks=[TASK], archive=archive)
    return Snapshot(data | extra, {}, {}, {})


def expand(before, change):
    result = apply(before, change)
    archive = change["archiveDelta"]
    items = apply({"tasks": before["archive"]["items"]}, archive)["tasks"]
    return dict(result, archive=dict(archive["fields"], items=items))


class ArchiveDeltaTests(unittest.TestCase):
    def test_one_changed_snapshot_in_a_large_catalogue(self):
        items = [photo(i) for i in range(1500)]
        old = board(items)
        changed = dict(items[750], name="新版观测图.png")
        new = board([*items[:750], changed, *items[751:]])
        new.compare_to(old)
        self.assertIsNone(new.patch)  # Retransmitting the catalogue costs nearly the full board.
        delta = new.archive_patch
        self.assertEqual(delta.base, old.etag)
        self.assertEqual(gzip.decompress(delta.zipped), delta.encoded)
        self.assertLess(len(delta.encoded), len(new.encoded) // 100)
        self.assertLess(len(delta.zipped), len(new.zipped) // 100)
        change = json.loads(delta.encoded)
        self.assertNotIn("archive", change["fields"])
        self.assertNotIn("keepArchive", change)
        self.assertNotIn("items", change["archiveDelta"]["fields"])
        self.assertEqual(change["archiveDelta"]["size"], len(items))
        self.assertEqual(change["archiveDelta"]["pieces"], [[0, 750], changed, [751, 749]])
        self.assertEqual(expand(old.manifest, change), new.manifest)

    def test_reorder_insert_remove_update_and_metadata(self):
        items = [photo(i) for i in range(100)]
        old = board(items)
        edited = dict(items[2], snapshot=dict(items[2]["snapshot"], width=900))
        after = [*items[20:], photo(102), edited, *items[4:20]]
        new = board(
            after,
            tasks=[dict(TASK, updated=8), dict(card(2), project=PROJECT)],
            metadata=dict(review=True, extra="当前清单"),
        )
        new.compare_to(old)
        delta = new.archive_patch
        change = json.loads(delta.encoded)
        self.assertEqual(change["archiveDelta"]["pieces"], [[20, 80], photo(102), edited, [4, 16]])
        for item in items[:2]:
            self.assertNotIn(item["id"].encode(), delta.encoded)
            self.assertNotIn(item["name"].encode(), delta.encoded)
        self.assertEqual(expand(old.manifest, change), new.manifest)

    def test_unrelated_task_update_keeps_existing_protocol(self):
        items = [photo(i) for i in range(30)]
        old = board(items)
        new = board(items, tasks=[dict(TASK, updated=2)])
        new.compare_to(old)
        self.assertIsNone(new.archive_patch)
        change = json.loads(new.patch.encoded)
        self.assertTrue(change["keepArchive"])
        self.assertNotIn("archive", change["fields"])

    def test_repeated_names_save_raw_bytes_but_too_little_after_compression(self):
        items = [dict(photo(i), name="观测图" * 55 + ".png") for i in range(10)]
        old = board(items)
        new = board(
            [*items[:-1], photo(11)],
            tasks=[dict(card(i), project=PROJECT) for i in range(240)],
        )
        new.compare_to(old)
        self.assertIsNone(new.archive_patch)

    def test_scope_warning_or_ambiguous_rows_prevent_archive_reuse(self):
        items = [photo(i) for i in range(24)]
        good = board(items)
        archive = good.manifest["archive"]
        for bad in (
            board(items, view="other"),
            board(items, warning="busy"),
            board(items, profileWarning=True),
            board(items, archive=None),
            board(items, archive=dict(archive, warning="busy")),
            board(items, archive=dict(archive, items={})),
            board(items, archive=dict(archive, files=-1)),
            board(items, tasks=[TASK, TASK]),
            board([*items, items[0]]),
            board([*items, dict(photo(25), id="")]),
            board([*items, dict(photo(25), project="other")]),
            board([*items, dict(photo(25), task="unknown")]),
            board([*items, dict(photo(25), snapshot=None)]),
            board([*items, dict(photo(25), snapshot={})]),
            board([*items, None]),
        ):
            current = board([*items, photo(30)])
            current.compare_to(good)
            self.assertIsNotNone(current.archive_patch)
            current.compare_to(bad)
            self.assertIsNone(current.archive_patch)
            bad.compare_to(current)
            self.assertIsNone(bad.archive_patch)
        anonymous = board(items, view="")
        anonymous.compare_to(board(items[1:], view=""))
        self.assertIsNone(anonymous.archive_patch)


class ArchiveHTTPTests(unittest.TestCase):
    request = test_linked_http.LinkedAccessTests.request
    ok = test_linked_http.LinkedAccessTests.ok
    approve = test_linked_http.LinkedAccessTests.approve
    login_phone = test_linked_http.LinkedAccessTests.login_phone

    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory(prefix="orbit-delta-"))
        self.enterContext(patch("server.httpd.addresses", return_value=[]))
        self.env = ArchiveDemo(Path(root).resolve())
        self.addCleanup(self.env.close)
        self.app = self.env.app
        self.peer = self.env.net.network.peers[0]
        self.env.refresh()
        self.env.change("seed")
        self.token = self.login_phone()
        code, self.original, headers = self.get({})
        self.assertEqual(code, 200)
        self.known = {
            "If-None-Match": headers["ETag"],
            "X-Orbit-View": self.original["view"],
            "X-Orbit-Delta": "1",
            OPT_IN: "1",
        }

    def get(self, headers):
        host, port = self.app.outside.server_address
        self.assertEqual(host, "127.0.0.1")
        with closing(http.client.HTTPConnection(host, port, timeout=6)) as conn:
            conn.request("GET", "/api/board", headers={"Cookie": self.token.split(";")[0]} | headers)
            response = conn.getresponse()
            body = response.read()
            if response.getheader("Content-Encoding") == "gzip":
                body = gzip.decompress(body)
            return response.status, json.loads(body) if body else None, dict(response.headers)

    def test_new_and_legacy_phone_readers_gzip_fallback_and_not_modified(self):
        self.env.change("extra")
        _, full, headers = self.get({})
        _, change, reply = self.get(self.known)
        self.assertEqual(reply.get("X-Orbit-Delta"), "1")
        self.assertEqual(reply.get(OPT_IN), "1")
        self.assertEqual(reply["ETag"], headers["ETag"])
        self.assertEqual(reply["Cache-Control"], "no-store")
        self.assertEqual(change["base"], self.known["If-None-Match"])
        self.assertEqual(expand(self.original, change), full)
        for encoding in ("gzip", "gzip;q=0"):
            code, result, reply = self.get(self.known | {"Accept-Encoding": encoding})
            self.assertEqual(code, 200)
            self.assertEqual(reply.get("Content-Encoding") == "gzip", encoding == "gzip")
            self.assertEqual(result, change)
        for value in (None, "0", "2"):
            legacy = self.known.copy()
            if value is None:
                del legacy[OPT_IN]
            else:
                legacy[OPT_IN] = value
            _, task_delta, reply = self.get(legacy)
            self.assertNotIn(OPT_IN, reply)
            self.assertIn(OPT_IN, reply["Vary"])
            self.assertEqual(reply.get("X-Orbit-Delta"), "1")
            self.assertEqual(apply(self.original, task_delta), full)
        for missing in ("If-None-Match", "X-Orbit-View", "X-Orbit-Delta"):
            _, result, reply = self.get({k: v for k, v in self.known.items() if k != missing})
            self.assertNotIn(OPT_IN, reply)
            self.assertEqual(result, full)
        self.assertEqual(self.get(self.known | {"If-None-Match": "stale"})[1], full)
        code, result, reply = self.get(self.known | {"If-None-Match": headers["ETag"]})
        self.assertEqual(code, 304)
        self.assertIsNone(result)
        self.assertIn(OPT_IN, reply["Vary"])
        self.assertNotIn(OPT_IN, reply)
        self.assertEqual(self.get(self.known | {"X-Orbit-View": "other"})[0], 409)
        self.assertEqual(self.request("/api/board", phone=True, headers=self.known)[0], 401)

    def test_changed_project_scope_with_the_same_view_must_start_over(self):
        removed = self.original["archive"]["items"][0]["project"]
        self.env.identity.projects -= {removed}
        self.env.identity.api.check()
        code, current, reply = self.get(self.known)
        self.assertEqual(code, 200)
        self.assertEqual(current["view"], self.original["view"])
        self.assertNotIn(OPT_IN, reply)
        self.assertNotIn("X-Orbit-Delta", reply)
        self.assertNotIn(removed, json.dumps(current))
        self.assertTrue(current["archive"]["items"])
