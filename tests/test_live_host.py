"""The second client must control just one active turn. No real terminal or account in tests."""

import io
import os
import queue
import subprocess
import tempfile
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from server import control_engine as ce
from server import live_host as host
from server.codex import CodexError, Identity
from server.live_engine import LiveEngine, _scope
from server.media import key
from tests import test_control_engine as fixture


def spec(home, root, project="example"):
    stat = root.stat()
    return dict(
        home=home,
        root=root,
        rootId=(stat.st_dev, stat.st_ino),
        revision=(),
        project=key(project),
        principal="local-demo",
        mode="attach",
        thread=key("thread"),
        task="task",
        latest="task",
        image=b"",
        prompt="Example",
        write=True,
        effort="",
        model="",
    )


class LiveTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.spec = spec(self.root, self.root)
        self.host = host.LiveHost()
        self.addCleanup(self.host.close, True)

    def test_address_from_own_startup_only(self):
        for notice, expected in (
            (b"listening on: ws://127.0.0.1:4511", 4511),
            (b"readyz: http://127.0.0.1:3131", 0),
            (b"listening on: ws://localhost:3121", 0),
            (b"log listening on: ws://127.0.0.1:3121", 0),
        ):
            port = queue.Queue(maxsize=1)
            host._read_port(io.BytesIO(notice), port)
            self.assertEqual(port.get_nowait(), expected)

    def test_cli_and_host_arguments_are_isolated(self):
        with (
            patch.object(subprocess, "Popen") as popen,
            patch.object(subprocess, "CREATE_NEW_CONSOLE", 16, create=True),
        ):
            popen.return_value.stderr = io.BytesIO(b"")
            entry = self.root / "codex.exe"
            token = uuid.uuid4().hex
            host._run_server(entry, self.spec, token, queue.Queue())
            args = popen.call_args.args[0]
            self.assertNotIn(token, str(args))
            self.assertNotIn("--session-source", args)
            self.assertIn("ws://127.0.0.1:0", args)
            self.assertIn("--ws-token-sha256", args)
            self.assertFalse(host._AUTH_ENV in popen.call_args.kwargs["env"])
            host._terminal(entry, self.spec, "ws://127.0.0.1:4500", token)
            args = popen.call_args.args[0]
            self.assertNotIn(token, str(args))
            self.assertIn("--remote-auth-token-env", args)
            self.assertEqual(popen.call_args.kwargs["env"][host._AUTH_ENV], token)
            self.assertEqual(popen.call_args.kwargs["creationflags"], 16)

    def test_foreign_connections_rejected_before_transport(self):
        self.host._spec = dict(self.spec)
        self.host._server = Mock()
        self.host._server.poll.return_value = None
        with patch.object(host, "_Socket") as conn:
            for delta in (
                dict(rootId=(0, 0)),
                dict(project="different"),
                dict(revision=(1,)),
                dict(principal="other"),
            ):
                with self.assertRaises(CodexError), self.host.connection(self.spec | delta):
                    self.fail("not bound")
            conn.assert_not_called()
            with self.host.connection(self.spec):
                with self.assertRaisesRegex(CodexError, "busy"):
                    self.host.close()
            self.assertEqual(self.host.project, self.spec["project"])
        self.host.close(force=True)
        self.assertEqual(self.host.project, "")

    def test_dead_server_or_closed_terminal_not_reported_as_available(self):
        self.host._spec = dict(self.spec)
        self.host._server = Mock()
        self.host._server.poll.return_value = None
        self.host._terminal = Mock()
        self.host._terminal.poll.return_value = 0
        with self.assertRaisesRegex(CodexError, "hostDisconnected"):
            self.host.scan()
        self.host._server.poll.return_value = 0
        with self.assertRaisesRegex(CodexError, "hostDisconnected"):
            self.host.scan()
        self.assertEqual(self.host.project, "")

    def test_unsafe_policies_are_not_joined(self):
        settings = dict(cwd=str(self.root), runtimeWorkspaceRoots=[str(self.root)])
        row = dict(
            id="thread",
            source="cli",
            projectId="p",
            modelProvider="openai",
            ephemeral=False,
            status={"type": "active"},
            canAcceptDirectInput=True,
            cwd=str(self.root),
            environments=[dict(environmentId="local", **settings)],
        )
        response = dict(
            **settings,
            thread=row,
            sandbox=ce._policy(True),
            modelProvider="openai",
            approvalPolicy="on-request",
            approvalsReviewer="user",
        )
        self.assertTrue(_scope(response, "thread", self.root, "p", True))
        for delta in (
            dict(sandbox={"type": "dangerFullAccess"}),
            dict(sandbox=ce._policy(True) | {"networkAccess": True}),
            dict(approvalPolicy="never"),
            dict(approvalsReviewer="auto_review"),
            dict(runtimeWorkspaceRoots=[]),
            dict(thread=row | dict(id="mismatch")),
            dict(thread=row | dict(status={"type": "idle"})),
            dict(thread=row | dict(projectId="foreign")),
        ):
            with self.assertRaises(CodexError):
                _scope(response | delta, "thread", self.root, "p", True)

    def test_observer_never_denies_unrelated_or_unsupported_requests(self):
        client = LiveEngine(self.host)
        client._thread, client._turn = "mine", "current"
        client.proc = Mock()
        client.spec = self.spec
        client.root = self.root
        client._emit = Mock()
        for i, (method, thread, turn) in enumerate(
            [
                (ce.COMMAND, "another", "current"),
                (ce.FILE, "mine", "previous"),
                (ce.PERMISSIONS, "mine", "current"),
                (ce.COMMAND, "mine", "current"),
            ]
        ):
            params = {"threadId": thread, "turnId": turn, "itemId": "item"}
            client._event(dict(id=i, method=method, params=params))
        client.proc.send.assert_not_called()
        self.assertFalse(client._pending)
        client.detach()
        with self.assertRaisesRegex(CodexError, "detached"):
            client._check()
        self.assertFalse(client._stop.is_set())


@unittest.skipUnless(
    os.name == "nt" and os.getenv("ORBIT_CONTROL_TEST") == "1",
    "Optional Windows native multi-client loopback test",
)
class NativeLiveTests(unittest.TestCase):
    def setUp(self):
        fixture.NativeTests.setUp(self)
        with closing(ce._ControlProcess(self.home, self.root)) as proc:
            fixture.NativeTests.connect(self, proc)
            proc.send(
                {
                    "method": "project/create",
                    "id": "create",
                    "params": dict(
                        name="Demo", idempotencyKey=str(uuid.uuid4()), roots=[dict(path=str(self.root))]
                    ),
                }
            )
            until = time.monotonic() + 15
            while time.monotonic() < until:
                event = proc.receive()
                if event and event.get("id") == "create":
                    self.project = event["result"]["project"]["id"]
                    break
            self.assertTrue(self.project)
        self.spec = spec(self.home, self.root, self.project)
        self.live = host.LiveHost()
        self.addCleanup(self.live.close, True)
        term = Mock()
        term.wait.side_effect = subprocess.TimeoutExpired("demo", 1)
        term.poll.return_value = None
        self.enterContext(patch.object(host, "_terminal", return_value=term))
        self.enterContext(patch.object(host.native, "locate_cli", return_value=self.root / "codex.exe"))

        def account(payload):
            self.assertIsNone(payload["account"])
            return Identity("local-demo", "Demo", "", "")

        self.enterContext(patch.object(Identity, "read", side_effect=account))
        self.live.start(self.spec)
        # This client represents a separate terminal and is deliberately not an observer.
        self.raw = self.enterContext(
            closing(host._Socket(self.live._server, self.live._url, self.live._token))
        )
        self.desktop = host._Inspector()
        self.desktop.inspect(self.spec, self.raw, startup=True)
        self.tid = self.desktop._call("thread/start", ephemeral=False, **ce._options(self.root, True))[
            "thread"
        ]["id"]
        self.spec["thread"] = key(self.tid)

    def wait_event(self, method):
        until = time.monotonic() + 20
        while time.monotonic() < until:
            event = self.desktop._early.popleft() if self.desktop._early else self.raw.receive()
            if event and event.get("method") == method:
                return event
        self.fail("missing " + method)

    def begin(self):
        self.desktop._deadline = time.monotonic() + 40
        turn = self.desktop._call(
            "turn/start",
            threadId=self.tid,
            input=[dict(type="text", text="Synthetic fixture")],
            cwd=str(self.root),
            runtimeWorkspaceRoots=[str(self.root)],
            approvalPolicy="on-request",
            approvalsReviewer="user",
            sandboxPolicy=ce._policy(True),
        )["turn"]
        self.spec["task"] = self.spec["latest"] = key(self.tid, turn["id"])
        return turn["id"]

    def test_second_client_adopts_pending_requests_then_interrupts_and_continues(self):
        self.server.actions.put("question")
        self.server.actions.put("approval")
        self.server.actions.put("finish")
        self.begin()
        self.wait_event(ce.INPUT)
        self.assertEqual(self.live.scan(), {self.spec["task"]: "input"})
        with self.assertRaisesRegex(CodexError, "busy"):
            self.live.close()
        with self.assertRaisesRegex(CodexError, "stale"):
            LiveEngine(self.live).run(self.spec | {"task": "previous"}, lambda *_: None, lambda: True)
        observer = LiveEngine(self.live)

        def leave(kind, data):
            if kind == "question":
                observer.detach()

        with self.assertRaisesRegex(CodexError, "detached"):
            observer.run(self.spec, leave, lambda: True)
        self.assertEqual(self.live.scan(), {self.spec["task"]: "input"})
        observer = LiveEngine(self.live)
        pages = []

        def answer(kind, data):
            if kind == "question":
                pages.append(data["kind"])
                if data["kind"] == "input":
                    observer.respond(data["id"], "answer", "Blue")
                else:
                    self.assertEqual(self.live.scan(), {self.spec["task"]: "approval"})
                    observer.respond(data["id"], "decline", "")
            self.events.append((kind, data))

        observer.run(self.spec, answer, lambda: True)
        self.assertEqual(pages, ["input", "command"])
        self.assertIn(self.events[-1][1]["state"], ("done", "interrupted"))
        self.wait_event("turn/completed")
        self.assertEqual(self.live.scan(), {})
        self.server.hold = True
        original = self.begin()
        until = time.monotonic() + 3
        while not self.live.scan() and time.monotonic() < until:
            time.sleep(0.08)
        self.assertEqual(self.live.scan(), {self.spec["task"]: "running"})
        observer = LiveEngine(self.live)

        def steer(kind, data):
            if kind == "running":
                self.assertEqual(data["task"], key(self.tid, original))
                observer.steer("Please review")
            if kind == "progress":
                self.assertIn("已送达", data["text"])
                observer.interrupt()
            self.events.append((kind, data))

        observer.run(self.spec, steer, lambda: True)
        self.assertEqual(self.events[-1][1]["state"], "interrupted")
        self.assertEqual(self.wait_event("turn/completed")["params"]["turn"]["status"], "interrupted")
        # A continuation belongs to Orbit. If its temporary grant lapses now,
        # the new turn must stop, without interrupting some other CLI turn.
        grant = True

        def revoke(kind, data):
            nonlocal grant
            if kind == "running":
                self.assertNotEqual(data["task"], self.spec["task"])
                self.spec["task"] = self.spec["latest"] = data["task"]
                grant = False

        LiveEngine(self.live).run(self.spec | {"mode": "resume"}, revoke, lambda: grant)
        self.assertFalse(grant)
        self.assertEqual(self.wait_event("turn/completed")["params"]["turn"]["status"], "interrupted")
        self.server.hold = False
        self.server.release.set()
        self.server.actions.put("finish")
        LiveEngine(self.live).run(self.spec | {"mode": "resume"}, answer, lambda: True)
        self.assertEqual(self.events[-1][1]["state"], "done")
        self.assertEqual(self.wait_event("turn/completed")["params"]["turn"]["status"], "completed")
        self.live.close()
        self.assertFalse(self.live.project)
        self.assertFalse((self.home / "auth.json").exists())
