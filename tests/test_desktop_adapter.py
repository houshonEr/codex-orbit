"""Projection and pipe tests use only synthetic local rows and a stub helper."""

import io
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

from server.codex import CodexError, account_key
from server.desktop_adapter import Adapter
from server.media import key


class AdapterTests(unittest.TestCase):
    def setUp(self):
        home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.tid = str(uuid4())
        self.sid = str(uuid4())
        self.db = self.connect(home / "state_1.sqlite")
        self.db.executescript("""
            CREATE TABLE threads(id,name,title,project_id,cwd,creator_user_id,creator_account_id,archived,rollout_path);
            CREATE TABLE projects(id,name);
            INSERT INTO projects VALUES('project','Example');
        """)
        self.db.execute(
            "INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?)",
            (
                self.tid,
                "示例分镜",
                "旧标题",
                "project",
                str(home),
                "user",
                "account",
                0,
                f"rollout-{self.tid}_{self.sid}.jsonl",
            ),
        )
        self.history = self.connect(home / "thread_history_1.sqlite")
        self.history.executescript("""
            CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal);
            CREATE TABLE thread_items(thread_id,turn_id,item_type,item_json,rollout_ordinal);
        """)
        self.history.execute("INSERT INTO thread_turns VALUES(?, 'one', 'interrupted', 1, 2, 1)", (self.tid,))
        self.history.execute(
            "INSERT INTO thread_turns VALUES(?, 'two', 'inProgress', 3, NULL, 2)", (self.sid,)
        )
        self.history.execute(
            "INSERT INTO thread_items VALUES(?, 'two', 'commandExecution', 'invalid',1)", (self.sid,)
        )
        self.message("校对示例")
        self.spec = dict(
            home=home,
            root=home,
            principal=account_key("user", "account"),
            thread=key(self.tid),
            project=key("project"),
        )
        self.adapter = Adapter(self.spec)

    def connect(self, path):
        db = sqlite3.connect(path, isolation_level=None)
        self.addCleanup(db.close)
        return db

    def message(self, text):
        parts = dict(content=[dict(type="text", text=text)])
        self.history.execute(
            "INSERT INTO thread_items VALUES(?, 'two', 'userMessage', ?,2)", (self.sid, json.dumps(parts))
        )

    def test_segment_and_visible_user_items_only(self):
        initial = self.adapter.read()
        self.assertEqual(
            initial,
            dict(
                task=key(self.tid, "two"),
                previous=key(self.tid, "one"),
                state="inProgress",
                messages=("校对示例",),
            ),
        )
        self.message("追加排版")
        self.assertEqual(self.adapter.read()["messages"], ("校对示例", "追加排版"))
        self.assertFalse(self.adapter.perform(initial, {}, "suspend", "", lambda: True))

    def test_target_ownership_project_and_ambiguity(self):
        for k, v in [("root", Path("other")), ("project", "another"), ("principal", "other")]:
            with self.assertRaises(CodexError):
                Adapter(self.spec | {k: v}).read()
        self.adapter.read()
        self.db.execute(
            "INSERT INTO threads VALUES(?, '示例分镜', '', 'other', '', 'other', 'other',0,'')",
            (str(uuid4()),),
        )
        with self.assertRaises(CodexError):
            self.adapter.read()
        self.db.execute("UPDATE threads SET name='新标题' WHERE id=?", (self.tid,))
        with self.assertRaises(CodexError):
            self.adapter.read()
        self.db.execute("UPDATE threads SET archived=1")
        with self.assertRaises(CodexError):
            Adapter(self.spec).read()

    def test_changed_selection_or_revocation_never_opens_link(self):
        head = self.adapter.read()
        target = {"code": "target"}
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "scan", return_value=target),
        ):
            self.assertFalse(self.adapter.perform(head, target, "locate", "", lambda: False))
            self.assertFalse(self.adapter.perform(head, {"code": "ok"}, "locate", "", lambda: True))
            launch.assert_not_called()
            self.assertTrue(self.adapter.perform(head, target, "locate", "", lambda: True))
            launch.assert_called_once_with("codex://threads/" + self.tid)

    def test_pipe_rechecks_lease_before_each_write(self):
        head = self.adapter.read()
        child = Mock(
            stdin=io.BytesIO(),
            stdout=io.BytesIO(b'{"code":"verify"}\n{"code":"verify"}\n{"code":"uncertain"}\n'),
        )
        self.adapter.child = child
        grant = Mock(side_effect=[True, True, True, False])
        screen = {"code": "ok", "anchor": "one"}
        with patch.object(self.adapter, "scan", return_value=screen), self.assertRaises(CodexError):
            self.adapter.perform(head, screen, "steer", "单行文本", grant)
        msg, first, last = map(json.loads, child.stdin.getvalue().splitlines())
        self.assertEqual(msg["text"], "单行文本")
        self.assertNotIn(self.tid, json.dumps(msg))
        self.assertEqual((first, last), ({"go": True}, {"go": False}))
        self.assertEqual(grant.call_count, 4)

    def test_minimized_restore_requires_exact_window_and_fresh_grant(self):
        head = self.adapter.read()
        window = {"code": "minimized", "anchor": "101:202:303:"}
        child = Mock(
            stdin=io.BytesIO(),
            stdout=io.BytesIO(b'{"code":"verify"}\n{"code":"blocked"}\n{"code":"verify"}\n{"code":"sent"}\n'),
        )
        self.adapter.child = child
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "scan", return_value=window) as scan,
        ):
            for state in (
                {"code": "locked"},
                {"code": "ok", "anchor": window["anchor"] + "doc"},
                dict(window, anchor="101:202:404:"),
            ):
                scan.return_value = state
                self.assertFalse(self.adapter.perform(head, window, "restore", "", lambda: True))
            scan.return_value = window
            self.assertFalse(self.adapter.perform(head, window, "suspend", "", lambda: True))
            self.assertFalse(self.adapter.perform(head, window, "locate", "", lambda: True))
            self.assertFalse(child.stdin.getvalue())
            expired = Mock(side_effect=[True, True, False])
            self.assertFalse(self.adapter.perform(head, window, "restore", "", expired))
            self.assertTrue(self.adapter.perform(head, window, "restore", "", lambda: True))
            launch.assert_not_called()
        first, refusal, second, confirmed = map(json.loads, child.stdin.getvalue().splitlines())
        self.assertEqual(first, second)
        self.assertEqual(first["anchor"], window["anchor"])
        self.assertEqual(first["op"], "restore")
        self.assertFalse(first.get("text"))
        self.assertEqual((refusal, confirmed), ({"go": False}, {"go": True}))

    def test_locked_pipe_requires_a_fresh_opt_in_and_the_same_lock_state(self):
        head = self.adapter.read()
        screen = dict(code="ok", locked=True, anchor="101:202:303:doc", suspend=True)
        child = Mock(
            stdin=io.BytesIO(),
            stdout=io.BytesIO(b'{"code":"verify"}\n{"code":"sent"}\n'),
        )
        self.adapter.child = child
        with patch.object(self.adapter, "scan", return_value=screen) as scan:
            self.assertFalse(self.adapter.perform(head, screen, "suspend", "", lambda: True))
            self.assertFalse(child.stdin.getvalue())
            self.adapter.allow_locked = True
            scan.return_value = dict(screen, locked=False)
            self.assertFalse(self.adapter.perform(head, screen, "suspend", "", lambda: True))
            self.assertFalse(child.stdin.getvalue())
            scan.return_value = screen
            self.assertTrue(self.adapter.perform(head, screen, "suspend", "", lambda: True))
        command, reply = map(json.loads, child.stdin.getvalue().splitlines())
        self.assertTrue(command["allowLocked"] and command["expectedLocked"])
        self.assertEqual(command["op"], "suspend")
        self.assertEqual(reply, {"go": True})

    def test_reveal_only_expands_the_expected_locked_window_without_opening_a_uri(self):
        head = self.adapter.read()
        screen = dict(code="minimized", locked=True, anchor="11:22:33:")
        child = Mock(stdin=io.BytesIO(), stdout=io.BytesIO(b'{"code":"verify"}\n{"code":"sent"}\n'))
        self.adapter.child = child
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "scan", return_value=screen) as scan,
        ):
            self.assertFalse(self.adapter.perform(head, screen, "reveal", "", lambda: True))
            self.adapter.allow_locked = True
            for change in [dict(locked=False), dict(anchor=""), dict(code="target"), dict(request="card")]:
                scan.return_value = screen | change
                self.assertFalse(self.adapter.perform(head, scan.return_value, "reveal", "", lambda: True))
            self.assertFalse(self.adapter.perform(head, screen, "reveal", "", lambda: True))
            scan.return_value = screen
            for action, text in [("locate", ""), ("restore", ""), ("reveal", "extra")]:
                self.assertFalse(self.adapter.perform(head, screen, action, text, lambda: True))
            self.assertFalse(self.adapter.perform(head, screen, "reveal", "", lambda: False))
            self.assertFalse(child.stdin.getvalue())
            self.assertTrue(self.adapter.perform(head, screen, "reveal", "", lambda: True))
            launch.assert_not_called()
        command, reply = map(json.loads, child.stdin.getvalue().splitlines())
        self.assertTrue(command["allowLocked"] and command["expectedLocked"])
        self.assertEqual(command["op"], "reveal")
        self.assertEqual(command["anchor"], screen["anchor"])
        self.assertEqual(reply, {"go": True})

    def test_locked_location_uses_only_verified_local_thread_and_never_restores(self):
        head = self.adapter.read()
        initial = dict(code="target", locked=True, anchor="11:22:33:")
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "scan", return_value=initial) as scan,
        ):
            self.assertFalse(self.adapter.perform(head, initial, "locate", "", lambda: True))
            self.adapter.allow_locked = True
            self.assertFalse(self.adapter.perform(head, initial, "restore", "", lambda: True))
            self.assertFalse(self.adapter.perform(head, initial, "locate", "extra", lambda: True))
            self.assertFalse(self.adapter.perform(head, initial, "locate", "", lambda: False))
            for change in [dict(locked=False), dict(anchor="11:22:44:"), dict(code="window")]:
                scan.return_value = initial | change
                self.assertFalse(self.adapter.perform(head, initial, "locate", "", lambda: True))
            launch.assert_not_called()
            scan.return_value = initial
            self.assertTrue(self.adapter.perform(head, initial, "locate", "", lambda: True))
            launch.assert_called_once_with("codex://threads/" + self.tid)

    def test_automatic_location_requires_complete_locked_source_proof(self):
        head = self.adapter.read()
        source = dict(code="target", locked=True, anchor="11:22:33:", canLocate=True, locateKey="a" * 32)
        with patch.object(self.adapter, "_call") as helper:
            helper.return_value = source.copy()
            self.assertNotIn("canLocate", self.adapter.scan(head))
            self.adapter.allow_locked = True
            helper.return_value = source.copy()
            self.assertEqual(self.adapter.scan(dict(head, state="interrupted")), source)
            self.assertEqual(self.adapter.scan(dict(head, state="completed")), {"code": "stale"})
            for change in (
                dict(code="minimized"),
                dict(code="ok"),
                dict(locked=False),
                dict(locked=1),
                dict(canLocate=1),
                dict(anchor="11:22:33:doc"),
                dict(anchor=":"),
                dict(anchor=None),
                dict(locateKey=""),
                dict(locateKey="invalid"),
                dict(locateKey=None),
                dict(approval="sample"),
                dict(request="sample"),
            ):
                for state in ("inProgress", "interrupted"):
                    with self.subTest(change=change, state=state):
                        helper.return_value = source | change
                        screen = self.adapter.scan(dict(head, state=state))
                        self.assertNotIn("canLocate", screen)
                        self.assertNotIn("locateKey", screen)
            helper.return_value = source.copy()
            self.assertEqual(self.adapter.scan(head), source)

    def test_locked_location_rechecks_page_draft_and_grant_before_link(self):
        head = self.adapter.read()
        self.adapter.allow_locked = True
        manual = dict(code="target", locked=True, anchor="11:22:33:")
        source = dict(manual, canLocate=True, locateKey="a" * 32)
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "_call") as helper,
        ):
            for next_screen in (
                manual,
                dict(source, locateKey="b" * 32),
                dict(source, anchor="11:22:44:"),
                dict(source, request="new approval"),
                dict(source, locked=False),
                dict(source, code="draft"),
            ):
                helper.return_value = next_screen.copy()
                self.assertFalse(self.adapter.perform(head, source, "locate", "", lambda: True))
            helper.return_value = source.copy()
            expired = Mock(side_effect=[True, True, False])
            self.assertFalse(self.adapter.perform(head, source, "locate", "", expired))
            self.assertFalse(self.adapter.perform(head, source, "locate", "extra", lambda: True))
            launch.assert_not_called()
            self.assertTrue(self.adapter.perform(head, source, "locate", "", lambda: True))
            launch.assert_called_once_with("codex://threads/" + self.tid)
            self.assertTrue(all(call.args == (head, "check") for call in helper.call_args_list))

    def interrupted(self):
        self.history.execute(
            "UPDATE thread_turns SET status='interrupted',completed_at=4 WHERE turn_id='two'"
        )
        head = self.adapter.read()
        self.assertEqual(head["state"], "interrupted")
        self.adapter.allow_locked = True
        return head

    def test_switching_to_an_interrupted_turn_never_sends_input(self):
        head = self.interrupted()
        source = dict(code="target", locked=True, anchor="11:22:33:", canLocate=True, locateKey="a" * 32)
        paused = dict(code="ok", locked=True, anchor="11:22:33:doc", recover=True)
        output = b"".join(json.dumps(row).encode() + b"\n" for row in (source, source, paused))
        self.adapter.child = Mock(stdin=io.BytesIO(), stdout=io.BytesIO(output))
        with patch("os.startfile", create=True) as launch:
            screen = self.adapter.scan(head)
            self.assertEqual(screen, source)
            self.assertTrue(self.adapter.perform(head, screen, "locate", "", lambda: True))
            launch.assert_called_once_with("codex://threads/" + self.tid)
            self.assertEqual(self.adapter.scan(head), paused)
        commands = [json.loads(line) for line in self.adapter.child.stdin.getvalue().splitlines()]
        self.assertEqual(
            commands,
            [dict(op="check", title="示例分镜", paused=True, allowLocked=True)] * 3,
        )

    def test_interrupted_switch_stops_on_changed_source_or_new_turn(self):
        head = self.interrupted()
        source = dict(code="target", locked=True, anchor="11:22:33:", canLocate=True, locateKey="a" * 32)
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "_call") as helper,
        ):
            for change in (dict(locateKey="b" * 32), dict(locked=False), dict(code="draft")):
                helper.return_value = source | change
                self.assertFalse(self.adapter.perform(head, source, "locate", "", lambda: True))

            def newer(*args):
                self.history.execute(
                    "INSERT INTO thread_turns VALUES(?, 'three', 'inProgress', 5, NULL, 3)", (self.sid,)
                )
                return source

            helper.side_effect = newer
            self.assertFalse(self.adapter.perform(head, source, "locate", "", lambda: True))
            self.assertNotEqual(self.adapter.read()["task"], head["task"])
            launch.assert_not_called()

    def test_interrupted_recovery_is_a_separate_explicit_action(self):
        head = self.interrupted()
        paused = dict(code="ok", locked=True, anchor="11:22:33:doc", recover=True)
        child = Mock(
            stdin=io.BytesIO(),
            stdout=io.BytesIO(b'{"code":"verify"}\n{"code":"verify"}\n{"code":"sent"}\n'),
        )
        self.adapter.child = child
        with (
            patch("os.startfile", create=True) as launch,
            patch.object(self.adapter, "scan", return_value=paused) as scan,
        ):
            for action in ("steer", "suspend", "accept", "decline", "locate"):
                self.assertFalse(self.adapter.perform(head, paused, action, "sample", lambda: True))
            for text in ("", "   ", None):
                self.assertFalse(self.adapter.perform(head, paused, "recover", text, lambda: True))
            for change in (dict(recover=False), dict(approval="question"), dict(request="one")):
                scan.return_value = paused | change
                self.assertFalse(
                    self.adapter.perform(head, scan.return_value, "recover", "sample", lambda: True)
                )
            self.assertFalse(child.stdin.getvalue())
            scan.return_value = paused
            self.assertTrue(self.adapter.perform(head, paused, "recover", "sample", lambda: True))
            launch.assert_not_called()
        command, first, second = map(json.loads, child.stdin.getvalue().splitlines())
        self.assertEqual((command["op"], command["text"]), ("recover", "sample"))
        self.assertTrue(command["paused"] and command["allowLocked"] and command["expectedLocked"])
        self.assertEqual((first, second), ({"go": True}, {"go": True}))
