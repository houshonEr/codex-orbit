"""The official next-turn queue belongs to Codex, not to the Orbit scheduler."""

import os
import sqlite3
import tempfile
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server import native_queue as nq
from server.codex import CodexError, Identity
from server.media import key
from tests import test_control_engine as engine_cases

from .test_control_engine import ACCOUNT, PROJ, THREAD, TURN, Script


def _spec(home, root, project=PROJ, thread=THREAD, turn=TURN):
    stat = root.stat()
    return dict(
        mode="attach",
        home=home,
        root=root,
        rootId=(stat.st_dev, stat.st_ino),
        principal=Identity.read(ACCOUNT).principal,
        project=key(project),
        thread=key(thread),
        task=key(thread, turn),
        latest=key(thread, turn),
        revision=(),
    )


class _QueueServer(Script):
    def __init__(self):
        super().__init__()
        self.entries = []
        self.after = lambda _: None
        self.deletion = True
        self.reject = False

    def send(self, message):
        method = message.get("method")
        if method not in ("thread/queue/list", "thread/queue/add", "thread/queue/delete"):
            return super().send(message)
        self.sent.append(message)
        args = message["params"]
        if args["threadId"] != THREAD:
            raise AssertionError("Wrong thread")
        if self.reject:
            self.events.put(dict(id=message["id"], error=dict(code=-32601)))
            return
        if method.endswith("/list"):
            page = int(args.get("cursor") or 0)
            more = str(page + 1) if len(self.entries) > page + 1 else None
            reply = dict(data=self.entries[page : page + 1], nextCursor=more)
        elif method.endswith("/add"):
            entry = dict(
                id=str(uuid.uuid4()),
                input=args["input"],
                clientUserMessageId=args["clientUserMessageId"],
            )
            self.entries.append(entry)
            reply = dict(queuedSubmission=entry)
        else:
            sid = args["queuedSubmissionId"]
            if self.deletion:
                self.entries = [r for r in self.entries if r["id"] != sid]
            reply = dict(deleted=self.deletion)
        self.after(method)
        self.events.put(dict(id=message["id"], result=reply))


class NativeQueueTests(unittest.TestCase):
    def setUp(self):
        temp = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        home, root = temp / "home", temp / "demo"
        home.mkdir()
        root.mkdir()
        self.db = self.enterContext(closing(sqlite3.connect(home / "thread_history_1.sqlite")))
        with self.db:
            self.db.execute(
                "CREATE TABLE thread_turns(thread_id TEXT,rollout_ordinal INTEGER,"
                "turn_id TEXT,status TEXT,started_at INTEGER,completed_at INTEGER)"
            )
            self.db.execute("INSERT INTO thread_turns VALUES (?,1,?,'inProgress',1,NULL)", (THREAD, TURN))
        self.client = nq.NativeQueue()
        self.spec = _spec(home, root)
        self.valid = lambda: True
        self.rpc = _QueueServer()
        self.enterContext(patch.object(nq, "_ControlProcess", self.rpc))

    def add(self, text="继续修改标题"):
        return self.client.add(self.spec, text, self.valid)

    def test_add_reads_only_own_receipt_and_allows_withdrawal_after_interruption(self):
        self.rpc.source = {"projectId": None}
        self.rpc.entries.append(dict(id="elsewhere", clientUserMessageId="foreign", input=[]))
        handle = self.add()
        self.assertTrue(self.client.pending(self.spec, handle, self.valid))
        self.assertNotIn("继续修改标题", repr(handle))
        with self.assertRaisesRegex(CodexError, "busy"):
            self.add()
        self.assertEqual(len(self.rpc.calls("thread/queue/add")), 1)
        with self.db:
            self.db.execute("UPDATE thread_turns SET status='interrupted',completed_at=2")
        self.assertTrue(self.client.pending(self.spec, handle, self.valid))
        self.client.cancel(self.spec, handle, self.valid)
        self.assertFalse(self.client.pending(self.spec, handle, self.valid))
        self.assertEqual([i["id"] for i in self.rpc.entries], ["elsewhere"])
        with self.assertRaisesRegex(CodexError, "stale"):
            self.client.cancel(self.spec, handle, self.valid)
        self.assertEqual(len(self.rpc.calls("thread/queue/delete")), 1)
        self.assertTrue(self.rpc.closed)
        self.assertLessEqual(
            {m["method"] for m in self.rpc.sent},
            {
                "initialize",
                "initialized",
                "account/read",
                "project/list",
                "thread/list",
                "thread/queue/list",
                "thread/queue/add",
                "thread/queue/delete",
            },
        )

    def test_projects_and_principals_are_not_interchangeable(self):
        for change in (
            {"principal": "other"},
            {"rootId": (0, 0)},
            {"task": "past"},
            {"thread": "unknown"},
            {"project": "other"},
            {"mode": "resume"},
        ):
            with self.subTest(change), self.assertRaises(CodexError):
                self.client.add(self.spec | change, "Hello", self.valid)
        for row in (
            {"source": "subagent"},
            {"ephemeral": True},
            {"projectId": "other"},
            {"cwd": "unknown"},
            {"modelProvider": "other"},
            {"parentThreadId": "foreign"},
            {"canAcceptDirectInput": False},
        ):
            self.rpc.source = row
            with self.subTest(row), self.assertRaises(CodexError):
                self.add()
        self.assertFalse(self.rpc.calls("thread/queue/add"))

    def test_stale_edited_replaced_and_already_consumed_entries(self):
        handle = self.add()
        item = self.rpc.entries[0]
        for change in (
            {"input": [dict(type="text", text="Edited elsewhere")]},
            {"clientUserMessageId": "someone-else"},
            {"id": "another-item"},
        ):
            self.rpc.entries[0] = item | change
            self.assertFalse(self.client.pending(self.spec, handle, self.valid))
            with self.assertRaisesRegex(CodexError, "stale"):
                self.client.cancel(self.spec, handle, self.valid)
        self.rpc.entries[0] = item
        self.assertFalse(self.rpc.calls("thread/queue/delete"))
        self.rpc.deletion = False
        with self.assertRaisesRegex(CodexError, "stale"):
            self.client.cancel(self.spec, handle, self.valid)
        with self.assertRaisesRegex(CodexError, "target"):
            self.client.cancel(self.spec | {"thread": "other"}, handle, self.valid)

    def test_stale_turn_and_revocation_immediately_before_write(self):
        for sql in (
            "UPDATE thread_turns SET status='completed',completed_at=2",
            "UPDATE thread_turns SET status='inProgress',completed_at=NULL,turn_id='other'",
            "DELETE FROM thread_turns",
        ):
            with self.db:
                self.db.execute(sql)
            with self.assertRaisesRegex(CodexError, "stale"):
                self.add()
        self.valid = lambda: False
        with self.assertRaisesRegex(CodexError, "changed"):
            self.add()
        self.assertFalse(self.rpc.calls("thread/queue/add"))

    def test_cannot_submit_text_that_differs_from_preview(self):
        for value in (None, False, "", " ", " First", "x" * 2001):
            with self.subTest(text_type=type(value)), self.assertRaisesRegex(CodexError, "invalid"):
                self.add(value)
        self.assertFalse(self.rpc.sent)

    def test_revoked_while_checking_duplicate_and_unsupported_client(self):
        self.rpc.reject = True
        with self.assertRaisesRegex(CodexError, "unsupported"):
            self.add()
        self.rpc.reject = False
        self.valid = lambda: not self.rpc.calls("thread/queue/list")[1:]
        with self.assertRaisesRegex(CodexError, "changed"):
            self.add()
        self.assertFalse(self.rpc.calls("thread/queue/add"))

    def test_uncertain_ack_recovers_by_client_id_without_replay(self):
        def drop_write(method):
            if not method.endswith("/list"):
                raise OSError("simulated disconnect")

        self.rpc.after = drop_write
        with self.assertRaises(nq.NativeQueueUncertain) as lost:
            self.add()
        self.assertEqual(lost.exception.code, "detached")
        handle = lost.exception.handle
        self.assertTrue(self.client.pending(self.spec, handle, self.valid))
        with self.assertRaises(nq.NativeQueueUncertain):
            self.client.cancel(self.spec, handle, self.valid)
        self.assertFalse(self.client.pending(self.spec, handle, self.valid))
        self.assertEqual(len(self.rpc.calls("thread/queue/add")), 1)
        self.assertEqual(len(self.rpc.calls("thread/queue/delete")), 1)


@unittest.skipUnless(os.getenv("ORBIT_CONTROL_TEST") == "1", "optional loopback model test")
class NativeQueueIntegrationTests(unittest.TestCase):
    def test_live_second_process_queue_add_delete_and_original_process_consumption(self):
        fixture = engine_cases.NativeTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        proc = self.enterContext(closing(nq._ControlProcess(fixture.home, fixture.root)))
        engine = fixture.connect(proc)
        proc.send(
            dict(
                method="project/create",
                id="project",
                params=dict(
                    name="Demo", idempotencyKey=str(uuid.uuid4()), roots=[dict(path=str(fixture.root))]
                ),
            )
        )
        while time.monotonic() < engine._deadline:
            event = proc.receive()
            if event and event.get("id") == "project":
                fixture.project = event["result"]["project"]["id"]
                break
        self.assertTrue(fixture.project)
        engine.spec["project"] = key(fixture.project)
        # Exercise an existing desktop conversation assigned by its project
        # root, including older records without an explicit project id.
        thread = engine._call(
            "thread/start", ephemeral=False, **engine_cases.ce._options(fixture.root, True)
        )["thread"]
        self.assertIsNone(thread["projectId"])
        engine._thread = thread["id"]
        for action in ("question", "finish", "finish"):
            fixture.server.actions.put(action)
        client = nq.NativeQueue()
        receipts = []

        def on_event(kind, data):
            if kind != "question":
                return
            self.assertEqual(data["kind"], "input")
            spec = _spec(fixture.home, fixture.root, fixture.project, engine._thread, engine._turn)

            def valid():
                return not (fixture.home / "auth.json").exists()

            # The two official processes must stay anonymous. Stand in only
            # for the identity decoder, never for queue or turn handling.
            identity = Identity.read(ACCOUNT)

            def anonymous(reply):
                self.assertIsNone(reply["account"])
                return identity

            with patch.object(Identity, "read", side_effect=anonymous):
                first = client.add(spec, "First synthetic message", valid)
                self.assertTrue(client.pending(spec, first, valid))
                client.cancel(spec, first, valid)
                self.assertFalse(client.pending(spec, first, valid))
                receipts.append(client.add(spec, "Second synthetic message", valid))
            engine.respond(data["id"], "answer", "Blue")

        engine._emit = on_event
        engine._begin()
        engine._stream()
        self.assertEqual(len(receipts), 1)
        while time.monotonic() < engine._deadline:
            event = proc.receive()
            if event and event.get("method") == "turn/completed":
                self.assertEqual(event["params"]["threadId"], engine._thread)
                self.assertNotEqual(event["params"]["turn"]["id"], engine._turn)
                self.assertEqual(event["params"]["turn"]["status"], "completed")
                break
        else:
            self.fail("Original process did not consume the queued message")
        # Read back *only* this synthetic conversation. Verify the original
        # client consumed the exact second message, not the withdrawn one.
        recent = engine._call(
            "thread/turns/list", threadId=engine._thread, limit=1, sortDirection="desc", itemsView="full"
        )["data"][0]
        self.assertEqual(recent["id"], event["params"]["turn"]["id"])
        messages = [item for item in recent["items"] if item["type"] == "userMessage"]
        self.assertEqual(len(messages), 1)
        self.assertEqual(messages[0]["clientId"], receipts[0].client)
        self.assertEqual([part["text"] for part in messages[0]["content"]], ["Second synthetic message"])
        self.assertTrue(fixture.server.actions.empty())
        self.assertFalse((fixture.home / "auth.json").exists())
