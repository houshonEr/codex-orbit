"""Backup round trips use isolated synthetic boards and accounts, never a local Codex installation."""

import json
import tempfile
import unittest
import zipfile
from contextlib import closing
from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image, PngImagePlugin

from server import backup, backup_bundle
from server.assistant import change_issue
from server.board import Board, Snapshot
from server.codex import Scope
from server.media import key
from server.relay import History
from tests.accounts_fixture import ALICE, BOB

PROJECT = key("art")
THREAD = key("thread")
FIRST, SECOND = key("first"), key("second")
SCOPE = Scope(ALICE, frozenset({THREAD}))
HIDDEN = replace(SCOPE, threads=frozenset())


def paint(color):
    out = BytesIO()
    note = PngImagePlugin.PngInfo()
    note.add_text("description", "PRIVATE_EXIF")
    Image.new("RGBA", (12, 16), color).save(out, "PNG", pnginfo=note)
    return out.getvalue()


def picture(board, color, task=FIRST):
    board.archive.change(
        board.account(SCOPE), "import", {"task": task, "name": "天空.png", "raw": paint(color)}
    )
    return board.account(SCOPE).manifest["archive"]["items"][0]["id"]


def make_board(path, scope=SCOPE):
    board = Board(path / "home", path / "inventory")
    tasks = [
        dict(id=tid, project=PROJECT, thread=THREAD, rev=tid, state="done", title="PRIVATE_RAW_THREAD")
        for tid in (SECOND, FIRST)
    ]
    raw = Snapshot(
        dict(projects=[dict(id=PROJECT, name="PRIVATE_PROJECT_NAME")], tasks=tasks),
        {r["id"]: dict(r, images=[], artifacts=[]) for r in tasks},
        {},
        {r["id"]: "" for r in tasks},
        owners={THREAD: scope.principal},
    )
    board._build = lambda force: raw
    board.account(scope)
    return board


def history(board):
    return History(board.archive.path.parent, SCOPE.principal)


def profile(board, **values):
    board.profiles.change(board.account(SCOPE), {"project": PROJECT, "patch": values})


def saved(board, scope=SCOPE):
    return board.account(scope).manifest["archive"]["items"]


def rebuild(archive, *, mutate=None, corrupt=False, extra=None, compression=zipfile.ZIP_STORED):
    with zipfile.ZipFile(archive) as source:
        entries = {n: source.read(n) for n in source.namelist()}
    if mutate:
        index = json.loads(entries["index.json"])
        mutate(index)
        entries["index.json"] = json.dumps(index).encode()
        entries["index.sha256"] = sha256(entries["index.json"]).hexdigest().encode()
    if corrupt:
        entries[sorted(entries)[-1]] = b"invalid png"
    if extra:
        entries.update(extra)
    result = BytesIO()
    with zipfile.ZipFile(result, "w", compression=compression) as dest:
        for name, data in entries.items():
            dest.writestr(name, data)
    return result


class BackupTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.src = make_board(self.root / "old")
        self.dest = make_board(self.root / "new")
        picture(self.src, "orange")
        self.cover = picture(self.src, "teal")
        picture(self.src, "orange", SECOND)
        profile(self.src, pinned=True, description="拂晓", color="#6699CC", cover=self.cover)
        profile(self.src, milestone={"task": FIRST, "note": "第一版"})
        change_issue(
            self.src.profiles,
            self.src.account(SCOPE),
            {"project": PROJECT, "op": "add", "task": SECOND, "text": "调整亮度"},
        )
        with self.src.archive.connect() as db, db:
            db.execute("INSERT INTO watch_folders VALUES ('watch',?,'PRIVATE_FOLDER','root')", (PROJECT,))
        self.dialogue = dict(
            id=key("chat"),
            task=FIRST,
            created=1000,
            source="",
            prompt="总结一下",
            exchanges=[dict(question="什么语言？", answer="中文")],
            mobile=True,
            state="done",
            result="已完成",
            error="",
            request="",
            questions=[],
        )
        history(self.src).store(PROJECT, "PRIVATE_DEVICE", dict(self.dialogue, ticket="PRIVATE_TOKEN"))
        history(self.src).store(
            key("other"), "", dict(self.dialogue, id=key("hidden"), prompt="PRIVATE_OTHER")
        )
        history(self.src).store(
            PROJECT, "", dict(self.dialogue, id=key("other"), task=key("hidden"), prompt="PRIVATE_TASK")
        )
        self.file = BytesIO()
        self.report = backup.export(self.src, SCOPE, self.src.account(SCOPE), self.file)

    def test_private_roundtrip_and_second_restore(self):
        self.assertEqual(self.report["version"], 1)
        counts = dict(photos=2, versions=3, profiles=1, milestones=1, issues=1, dialogues=1, marks=0, notes=0)
        self.assertEqual(self.report["counts"], counts)
        self.assertEqual(self.report["bytes"], len(self.file.getvalue()))
        self.assertEqual(self.file.tell(), 0)
        for secret in (b"PRIVATE_", SCOPE.principal.encode(), str(self.root).encode(), b".sqlite"):
            self.assertNotIn(secret, self.file.getvalue())
        view = self.dest.account(SCOPE)
        preview = backup.inspect(self.dest, SCOPE, view, self.file)
        self.assertEqual(preview["added"], counts)
        self.assertFalse(self.dest.profiles.path.exists())
        self.assertFalse(history(self.dest).path.exists())
        self.assertEqual(backup.restore(self.dest, SCOPE, view, self.file, expected=preview), preview)
        after = self.dest.account(SCOPE)
        self.assertEqual(saved(self.src), saved(self.dest))
        self.assertEqual(after.manifest["projects"], self.src.account(SCOPE).manifest["projects"])
        self.assertEqual(after.issues, self.src.account(SCOPE).issues)
        for item in saved(self.src):
            token = item["id"]
            self.assertEqual(self.src.account(SCOPE).photos[token].full(), after.photos[token].full())
        self.assertEqual(history(self.dest).load(PROJECT, "", after), [self.dialogue])
        self.assertEqual(history(self.dest).load(PROJECT, "PRIVATE_DEVICE", after), [])
        with self.dest.archive.connect() as db:
            self.assertFalse(db.execute("SELECT * FROM watch_folders").fetchall())
        again = backup.restore(self.dest, SCOPE, after, self.file)
        self.assertFalse(any(again["added"].values()))
        self.assertEqual(again["skipped"], sum(counts.values()))
        picture(self.dest, "purple", SECOND)
        self.assertEqual(saved(self.dest)[0]["snapshot"]["version"], 4)

    def test_missing_tasks_stay_hidden_and_cannot_be_reexported(self):
        hidden = self.dest.account(HIDDEN)
        preview = backup.restore(self.dest, HIDDEN, hidden, self.file)
        self.assertEqual(preview["hidden"], 3)
        self.assertFalse(saved(self.dest, HIDDEN))
        hidden = self.dest.account(HIDDEN)
        self.assertFalse(hidden.issues)
        self.assertFalse(hidden.photos)
        self.assertFalse(history(self.dest).load(PROJECT, "", hidden))
        empty = self.root / "empty.zip"
        self.assertFalse(any(backup.export(self.dest, HIDDEN, hidden, empty)["counts"].values()))
        self.assertFalse(any(backup.inspect(self.dest, HIDDEN, hidden, empty)["counts"].values()))
        self.assertEqual(saved(self.dest), saved(self.src))

    def test_account_and_view_changes_fail_closed(self):
        other = replace(SCOPE, identity=BOB)
        with self.assertRaisesRegex(backup.BackupError, "其他账号"):
            backup.restore(self.dest, other, self.dest.account(other), self.file)
        stale = self.dest.account(SCOPE)
        self.dest.account(HIDDEN)
        with self.assertRaises(backup.BackupError):
            backup.export(self.dest, SCOPE, stale, BytesIO())
        checks = iter([True, True, True, False])
        with self.assertRaisesRegex(backup.BackupError, "账号"):
            backup.restore(
                self.dest, SCOPE, self.dest.account(SCOPE), self.file, current=lambda: next(checks)
            )
        self.assertFalse(saved(self.dest))

    def test_conflicts_preserve_local_data_and_both_images(self):
        local = picture(self.dest, "navy")
        picture(self.dest, "violet")
        profile(self.dest, milestone={"task": FIRST, "note": "本机"})
        view = self.dest.account(SCOPE)
        preview = backup.inspect(self.dest, SCOPE, view, self.file)
        self.assertEqual(preview["added"]["milestones"], 0)
        backup.restore(self.dest, SCOPE, view, self.file, expected=preview)
        after = self.dest.account(SCOPE)
        versions = saved(self.dest)
        self.assertEqual(len(versions), 5)
        self.assertEqual(versions[1]["id"], local)
        self.assertEqual({v["snapshot"]["version"] for v in versions}, set(range(1, 6)))
        meta = after.manifest["projects"][0]["profile"]
        self.assertEqual(meta["milestones"][0]["note"], "本机")
        self.assertNotEqual(meta["cover"], self.cover)
        self.assertEqual(
            after.photos[meta["cover"]].full(), self.src.account(SCOPE).photos[self.cover].full()
        )
        self.assertFalse(any(backup.restore(self.dest, SCOPE, after, self.file)["added"].values()))
        merged = BytesIO()
        backup.export(self.dest, SCOPE, self.dest.account(SCOPE), merged)
        returning = backup.restore(self.src, SCOPE, self.src.account(SCOPE), merged)
        self.assertEqual(returning["added"]["versions"], 2)
        self.assertEqual(len(saved(self.src)), 5)
        self.assertFalse(
            any(backup.inspect(self.src, SCOPE, self.src.account(SCOPE), merged)["added"].values())
        )
        picture(self.dest, "blue")
        self.assertEqual(saved(self.dest)[0]["snapshot"]["version"], 6)

    def test_low_space_leaves_local_settings_and_photos_intact(self):
        picture(self.dest, "green")
        profile(self.dest, description="不覆盖")
        view = self.dest.account(SCOPE)
        with patch("server.backup.shutil.disk_usage") as space:
            space.return_value.free = 1024
            with self.assertRaisesRegex(backup.BackupError, "空间不足"):
                backup.restore(self.dest, SCOPE, view, self.file)
        self.assertEqual(len(saved(self.dest)), 1)
        backup.restore(self.dest, SCOPE, self.dest.account(SCOPE), self.file)
        after = self.dest.account(SCOPE)
        self.assertEqual(after.manifest["projects"][0]["profile"]["description"], "不覆盖")
        self.assertEqual(len(saved(self.dest)), 4)

    def test_damaged_local_duplicate_stops_merge_without_replacing_bytes(self):
        view = self.src.account(SCOPE)
        preview = backup.inspect(self.src, SCOPE, view, self.file)
        with self.src.archive.connect() as db, db:
            digest = db.execute("SELECT min(digest) FROM pictures").fetchone()[0]
            db.execute("UPDATE pictures SET png=? WHERE digest=?", (b"damaged", digest))
        with self.assertRaisesRegex(backup.BackupError, "保留原始资料"):
            backup.inspect(self.src, SCOPE, view, self.file)
        with self.assertRaisesRegex(backup.BackupError, "保留原始资料"):
            backup.restore(self.src, SCOPE, view, self.file, expected=preview)
        with self.src.archive.connect() as db:
            saved_png = db.execute("SELECT png FROM pictures WHERE digest=?", (digest,)).fetchone()[0]
            self.assertEqual(saved_png, b"damaged")

    def test_changed_preview_or_failed_writes_roll_everything_back(self):
        expected = backup.inspect(self.dest, SCOPE, self.dest.account(SCOPE), self.file)
        profile(self.dest, description="本机")
        view = self.dest.account(SCOPE)
        with self.assertRaisesRegex(backup.BackupError, "重新校验"):
            backup.restore(self.dest, SCOPE, view, self.file, expected=expected)
        with closing(history(self.dest).connect()) as db, db:
            db.execute("""CREATE TRIGGER no_write BEFORE INSERT ON dialogue
                         BEGIN SELECT RAISE(ABORT,'PRIVATE_ERROR'); END""")
        with self.assertRaisesRegex(backup.BackupError, "无法读写"):
            backup.restore(self.dest, SCOPE, view, self.file)
        with self.dest.archive.connect() as db:
            for table in ("versions", "pictures", "sources"):
                self.assertEqual(db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0)
        with self.dest.profiles.connect() as db:
            self.assertEqual(db.execute("SELECT description FROM projects").fetchone()[0], "本机")
            self.assertFalse(db.execute("SELECT * FROM milestones").fetchall())
            self.assertFalse(db.execute("SELECT * FROM issues").fetchall())
        self.assertFalse(history(self.dest).load(PROJECT, "", view))

    def test_rejects_noncanonical_or_damaged_archives(self):
        view = self.dest.account(SCOPE)
        for invalid in (
            BytesIO(b"SQLite format 3"),
            BytesIO(self.file.getvalue()[:-1]),
            rebuild(self.file, extra={"../escape.txt": b""}),
            rebuild(self.file, extra={"index.sha256": b"1" * 64}),
            rebuild(self.file, compression=zipfile.ZIP_DEFLATED),
            rebuild(self.file, corrupt=True),
            rebuild(self.file, mutate=lambda d: d.update(version=2)),
            rebuild(self.file, mutate=lambda d: d["versions"][0].update(name="../private.png")),
            rebuild(self.file, mutate=lambda d: d["profiles"][0].update(cover=key("wrong"))),
            rebuild(self.file, mutate=lambda d: d["issues"][0].update(resolved=1)),
            rebuild(self.file, mutate=lambda d: d["dialogues"][0].update(device="private")),
            rebuild(self.file, mutate=lambda d: d["milestones"].append(d["milestones"][0])),
        ):
            with self.subTest(size=len(invalid.getvalue())), self.assertRaises(backup.BackupError):
                backup.inspect(self.dest, SCOPE, view, invalid)
        with patch.object(backup_bundle, "MAX_BYTES", 1024), self.assertRaises(backup.BackupError):
            backup.inspect(self.dest, SCOPE, view, self.file)
        with self.assertRaises(backup.BackupError):
            backup.restore(self.dest, SCOPE, view, rebuild(self.file, corrupt=True))
        with self.dest.archive.connect() as db:
            self.assertFalse(db.execute("SELECT digest FROM pictures").fetchall())
        self.assertFalse(saved(self.dest))
