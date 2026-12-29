"""Synthetic tests for attaching to an existing Codex CLI service."""

import os
import subprocess
import tempfile
import time
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from server import background as bg
from server import control_engine as ce
from server.codex import CodexError, Identity
from server.media import key
from tests import test_control_engine as fixture
from tests import test_live_host as live


class _Service(fixture.Script):
    """Report a pre-existing externally created turn, never a new one."""

    def __init__(self, root):
        super().__init__()
        self(root, root)
        self.loaded = ["other", fixture.THREAD]
        self.latest = "inProgress"
        self.thread = dict(
            id=fixture.THREAD,
            cwd=str(root),
            projectId=fixture.PROJ,
            source="vscode",
            ephemeral=False,
            modelProvider="openai",
            status=dict(type="active", activeFlags=[]),
            environments=[dict(environmentId="local", cwd=str(root), runtimeWorkspaceRoots=[str(root)])],
            canAcceptDirectInput=True,
        )

    def send(self, message):
        method = message.get("method")
        if method == "thread/loaded/list":
            result = dict(data=self.loaded)
        elif method == "thread/read":
            result = dict(thread=self.thread)
        elif method == "thread/resume":
            result = (
                dict(
                    thread=self.thread,
                    cwd=self.root,
                    runtimeWorkspaceRoots=[self.root],
                    modelProvider="openai",
                    sandbox=ce._policy(True),
                    approvalsReviewer="user",
                    approvalPolicy="on-request",
                )
                | self.overrides
            )
        else:
            return super().send(message)
        self.sent.append(message)
        self.events.put(dict(id=message["id"], result=result))


class BackgroundTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.spec = live.spec(self.root, self.root, fixture.PROJ)
        task = key(fixture.THREAD, "previous")
        self.spec.update(
            principal=Identity.read(fixture.ACCOUNT).principal,
            thread=key(fixture.THREAD),
            task=task,
            latest=task,
        )
        self.host = bg.BackgroundHost(self.spec)
        self.service = _Service(self.root)

    def test_no_daemon_start_or_proxy_for_missing_incompatible_or_stopped_cli(self):
        binary = self.root / "codex.exe"
        with (
            patch.object(bg.native, "locate_cli", return_value=None) as locate,
            patch.object(subprocess, "run") as run,
            patch.object(subprocess, "Popen") as start,
        ):
            with self.assertRaisesRegex(CodexError, "cliMissing"):
                self.host.probe()
            run.assert_not_called()
            locate.return_value = binary
            run.side_effect = [
                Mock(stdout=b'{"status":"stopped"}'),
                Mock(stdout=b'{"status":"unreachable"}'),
                Mock(stdout=b"not json"),
                Mock(stdout=b"[]"),
                subprocess.CalledProcessError(1, "unsupported"),
                subprocess.TimeoutExpired("slow", 3),
            ]
            for _ in range(6):
                with self.assertRaisesRegex(CodexError, "daemonUnavailable"):
                    self.host.probe()
                self.assertEqual(run.call_args.args[0], [str(binary), "app-server", "daemon", "version"])
                self.assertEqual(run.call_args.kwargs["env"]["CODEX_HOME"], str(self.root))
                self.assertLessEqual(run.call_args.kwargs["timeout"], 3)
            start.assert_not_called()

    def test_proxy_selection_is_left_to_the_cli(self):
        binary = self.root / "codex.exe"
        with (
            patch.object(bg.native, "locate_cli", return_value=binary),
            patch.object(
                subprocess, "run", return_value=Mock(stdout=b'{"status":"running","socketPath":"ignore"}')
            ),
            patch.object(subprocess, "Popen") as start,
            patch.object(bg, "unix_connect", side_effect=OSError("synthetic private details")),
            self.assertRaisesRegex(CodexError, "^daemonUnavailable$"),
        ):
            self.host.probe()
        self.assertEqual(start.call_args.args[0], [str(binary), "app-server", "proxy"])
        start.return_value.stdin.close.assert_called_once()
        start.return_value.stdout.close.assert_called_once()

    def test_binding_cannot_change_between_probe_and_connection(self):
        with patch.object(bg, "_Proxy") as proxy:
            for change in [
                dict(task="another", latest="another"),
                dict(thread="another"),
                dict(latest="newer"),
                dict(mode="resume"),
                dict(principal="another"),
                dict(project="another"),
                dict(rootId=(0, 0)),
            ]:
                with self.assertRaisesRegex(CodexError, "stale"), self.host.connection(self.spec | change):
                    self.fail("stale connection")
            proxy.assert_not_called()

    def test_only_requested_loaded_thread_is_read_without_subscribing(self):
        with patch.object(bg, "_Proxy", return_value=self.service):
            for flags, result in [
                ([], "running"),
                (["waitingOnApproval"], "approval"),
                (["waitingOnUserInput"], "input"),
            ]:
                self.service.thread["status"]["activeFlags"] = flags
                self.assertEqual(self.host.probe(), result)
            self.service.loaded = ["other"]
            with self.assertRaisesRegex(CodexError, "notHosted"):
                self.host.probe()
        self.assertTrue(self.service.closed)
        self.assertEqual(
            self.service.calls("thread/read"), [dict(threadId=fixture.THREAD, includeTurns=False)] * 3
        )
        self.assertTrue(all(p["currentAccountOnly"] for p in self.service.calls("thread/list")))
        self.assertTrue(all(p["refreshToken"] is False for p in self.service.calls("account/read")))
        self.assertFalse(self.service.calls("thread/resume"))
        self.assertFalse(self.service.calls("turn/start"))

    def test_changed_account_project_target_turn_or_disclosed_policy_rejected(self):
        for change, code in [
            (dict(approvalPolicy="never"), "protected"),
            (dict(approvalsReviewer="guardian_subagent"), "protected"),
            (dict(sandbox=dict(type="dangerFullAccess")), "protected"),
            (dict(environments=[]), "protected"),
            (dict(canAcceptDirectInput=False), "protected"),
            (dict(projectId="another"), "target"),
            (dict(agentRole="assistant"), "target"),
        ]:
            service = _Service(self.root)
            service.thread.update(change)
            with patch.object(bg, "_Proxy", return_value=service), self.assertRaisesRegex(CodexError, code):
                self.host.probe()
            self.assertFalse(service.calls("thread/resume"))
            self.assertTrue(service.closed)
        with patch.object(bg, "_Proxy", return_value=self.service):
            self.service.latest = "completed"
            with self.assertRaisesRegex(CodexError, "stale"):
                self.host.probe()
            self.service.account = fixture.ACCOUNT | dict(userId="another")
            with self.assertRaisesRegex(CodexError, "changed"):
                self.host.probe()

    def test_policy_not_visible_at_probe_still_checked_without_changing_it(self):
        self.service.overrides = dict(approvalPolicy="never")
        emit = Mock()
        with patch.object(bg, "_Proxy", return_value=self.service):
            self.assertEqual(self.host.probe(), "running")
            with self.assertRaisesRegex(CodexError, "protected"):
                self.host.engine().run(self.spec, emit, lambda: True)
        emit.assert_not_called()
        self.assertEqual(
            self.service.calls("thread/resume"), [dict(threadId=fixture.THREAD, excludeTurns=True)]
        )
        self.assertFalse(self.service.calls("turn/start"))
        self.assertFalse(self.service.calls("turn/interrupt"))
        self.assertFalse(self.service.replies())


@unittest.skipUnless(
    os.name == "nt" and os.getenv("ORBIT_CONTROL_TEST") == "1",
    "Optional Windows CLI app-server proxy test, isolated home and synthetic model only",
)
class NativeBackgroundTests(unittest.TestCase):
    wait_event = live.NativeLiveTests.wait_event
    begin = live.NativeLiveTests.begin

    def setUp(self):
        cli = bg.native.locate_cli()
        if not cli:
            self.skipTest("No Codex CLI")
        fixture.NativeTests.setUp(self)
        self.enterContext(patch.object(bg.native, "locate_cli", return_value=cli))
        # Foreground fixture scoped to a fresh home. No daemon install, launch
        # command, restart, real account or desktop interaction is involved.
        self.process = subprocess.Popen(
            [
                str(cli),
                "app-server",
                "--listen",
                "unix://",
                "-c",
                "analytics.enabled=false",
                "-c",
                "check_for_update_on_startup=false",
                "-c",
                "features.multi_agent=false",
                "-c",
                "features.default_mode_request_user_input=true",
            ],
            cwd=self.root,
            env=bg._environment(dict(home=self.home)),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=bg.native.HIDDEN,
        )
        self.addCleanup(bg._dispose, self.process)
        until = time.monotonic() + 12
        while True:
            try:
                self.raw = self.enterContext(closing(bg._Proxy(dict(home=self.home))))
                break
            except CodexError as exc:
                if (
                    exc.code != "daemonUnavailable"
                    or time.monotonic() > until
                    or self.process.poll() is not None
                ):
                    raise
                time.sleep(0.15)
        self.desktop = fixture.NativeTests.connect(self, self.raw)
        self.raw.send(
            dict(
                id="create",
                method="project/create",
                params=dict(name="Demo", idempotencyKey=str(uuid.uuid4()), roots=[dict(path=str(self.root))]),
            )
        )
        until = time.monotonic() + 12
        while time.monotonic() < until:
            event = self.raw.receive()
            if event and event.get("id") == "create":
                self.project = event["result"]["project"]["id"]
                break
        self.assertTrue(self.project)
        self.spec = live.spec(self.home, self.root, self.project)

        def account(payload):
            self.assertIsNone(payload["account"])
            return Identity("local-demo", "Demo", "", "")

        self.enterContext(patch.object(Identity, "read", side_effect=account))
        self.tid = self.desktop._call("thread/start", ephemeral=False, **ce._options(self.root, True))[
            "thread"
        ]["id"]
        self.spec["thread"] = key(self.tid)

    def test_other_client_retains_its_turn_and_pending_requests(self):
        self.server.actions.put("question")
        self.server.actions.put("approval")
        self.server.actions.put("finish")
        self.begin()
        self.wait_event(ce.INPUT)
        host = bg.BackgroundHost(self.spec)
        self.assertEqual(host.probe(), "input")
        with self.assertRaisesRegex(CodexError, "notHosted"):
            bg.BackgroundHost(self.spec | dict(thread=key("not-loaded"))).probe()
        observer = host.engine()

        def leave(kind, data):
            if kind == "question":
                observer.detach()

        with self.assertRaisesRegex(CodexError, "detached"):
            observer.run(self.spec, leave, lambda: True)
        self.assertEqual(host.probe(), "input")
        observer = host.engine()
        pages = []

        def answer(kind, data):
            if kind == "question":
                pages.append(data["kind"])
                if data["kind"] == "input":
                    observer.respond(data["id"], "answer", "Blue")
                else:
                    self.assertEqual(host.probe(), "approval")
                    observer.respond(data["id"], "decline", "")
            self.events.append((kind, data))

        observer.run(self.spec, answer, lambda: True)
        self.assertEqual(pages, ["input", "command"])
        self.wait_event("turn/completed")
        self.server.hold = True
        original = self.begin()
        host = bg.BackgroundHost(self.spec)
        self.assertEqual(host.probe(), "running")
        observer = host.engine()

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
        self.server.hold = False
        self.server.release.set()
        self.server.actions.put("finish")
        resume = self.spec | dict(mode="resume")
        host = bg.BackgroundHost(resume)
        self.assertEqual(host.probe(), "paused")
        host.engine().run(resume, answer, lambda: True)
        self.assertEqual(self.events[-1][1]["state"], "done")
        self.assertEqual(self.wait_event("turn/completed")["params"]["turn"]["status"], "completed")
        self.assertIsNone(self.process.poll())
        self.assertFalse((self.home / "auth.json").exists())


@unittest.skipUnless(
    os.name == "nt" and os.getenv("ORBIT_CONTROL_TEST") == "1", "Optional isolated handoff test"
)
class NativeHandoff(unittest.TestCase):
    setUp = fixture.NativeTests.setUp
    connect = fixture.NativeTests.connect

    def test_interrupted_desktop_to_new_read_only_engine(self):
        with closing(ce._ControlProcess(self.home, self.root)) as owner:
            desktop = self.connect(owner)
            owner.send(
                dict(
                    id="new",
                    method="project/create",
                    params=dict(
                        name="Synthetic", idempotencyKey=str(uuid.uuid4()), roots=[dict(path=str(self.root))]
                    ),
                )
            )
            while time.monotonic() < desktop._deadline:
                e = owner.receive()
                if e and e.get("id") == "new":
                    self.project = e["result"]["project"]["id"]
                    break
            self.assertTrue(self.project)
            thread = desktop._call("thread/start", ephemeral=False, **ce._options(self.root, True))["thread"]
            self.thread = desktop._thread = thread["id"]
            self.server.hold = True

            desktop._emit = lambda k, d: self.events.append((k, d))
            desktop._begin()
            # The turn/start reply can precede the synthetic model request. Exercise
            # handoff of an executing turn, independent of process startup latency.
            self.assertTrue(self.server.received.wait(timeout=15), "model never received the turn")
            desktop.interrupt()
            desktop._stream()
            self.assertEqual(self.events[-1][1]["state"], "interrupted")
            self.server.hold = False
            self.server.release.set()
            self.server.actions.put("finish")
            with closing(ce._ControlProcess(self.home, self.root)) as conflict:
                busy = self.connect(conflict, "resume")
                busy.spec.update(handoff=True, write=False, latest=key(self.thread, desktop._turn))
                with self.assertRaisesRegex(CodexError, "writerBusy"):
                    busy._open()
                self.assertFalse(busy._submitted)
            with closing(ce._ControlProcess(self.home, self.root)) as second:
                engine = self.connect(second, "fork")
                engine.spec.update(handoff=True, write=False, latest=key(self.thread, desktop._turn))
                engine._emit = lambda k, d: self.events.append((k, d))
                engine._open()
                self.assertNotEqual(engine._thread, self.thread)
                engine._begin()
                self.assertNotEqual(engine._turn, desktop._turn)
                engine._stream()
                self.assertEqual(self.events[-1][1]["state"], "done")
            source, self.thread = self.thread, engine._thread
            with closing(ce._ControlProcess(self.home, self.root)) as third:
                other = self.connect(third, "resume")
                other.spec.update(handoff=True, write=False, latest=key(self.thread, engine._turn))
                with self.assertRaisesRegex(CodexError, "stale"):
                    other._open()
            self.assertFalse((self.home / "auth.json").exists())
        # Releasing the original writer allows explicit continuation on that same thread.
        self.thread = source
        with closing(ce._ControlProcess(self.home, self.root)) as resumed:
            next_engine = self.connect(resumed, "resume")
            next_engine.spec.update(handoff=True, write=False, latest=key(self.thread, desktop._turn))
            next_engine._open()
            self.assertEqual(next_engine._thread, self.thread)
            self.server.actions.put("finish")
            next_engine._emit = lambda k, d: self.events.append((k, d))
            next_engine._begin()
            next_engine._stream()
            self.assertEqual(self.events[-1][1]["state"], "done")
        self.assertFalse((self.home / "auth.json").exists())
