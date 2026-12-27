"""Boundary tests: the browser sees a view, never a raw Codex identity or RPC surface."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from server.accounts import Accounts
from server.board import Board
from server.codex import CodexError, CodexProcess, Identity, Login, Scope, account_key
from server.media import key
from server.native import locate
from server.settings import Settings
from server.source import projected
from tests.accounts_fixture import ALICE, BOB, MockAccount
from tests.fixture import Fixture


class AccountTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)
        self.f = Fixture(self.tmp, 3)
        self.mock = MockAccount(self.f, path=self.tmp / "prefs" / "settings.json")
        self.api = self.mock.api
        self.addCleanup(self.api.close)
        self.board = Board(self.f.home)

    def test_scoped_snapshot_includes_only_creator_and_current_workspace(self):
        full = self.board.get()
        alice = self.board.account(self.api.current())
        self.assertEqual(len(full.details), 5)
        self.assertEqual(len(alice.details), 2)
        self.assertEqual(alice.manifest["threads"], 1)
        self.assertEqual(len(alice.manifest["projects"]), 1)
        self.assertEqual(len(alice.photos), 5)
        self.assertEqual(len(alice.locations), 1)
        self.assertTrue(alice.search("雪松坐标"))
        self.assertEqual(alice.search("图像实验室"), [])
        self.mock.who = BOB
        self.api.check()
        bob = self.board.account(self.api.current())
        self.assertEqual(len(bob.details), 3)
        self.assertFalse(bob.locations)
        self.assertFalse(bob.photos)
        self.assertFalse(bob.search("雪松坐标"))
        self.assertFalse(set(bob.details) & set(alice.details))
        self.assertNotEqual(bob.etag, alice.etag)
        self.assertNotIn(b"user-b", bob.encoded)
        self.assertNotIn(BOB.principal, json.dumps(self.api.info()))
        self.assertNotIn("workspace-b", json.dumps(bob.details))
        self.assertFalse(self.board.account(Scope(ALICE, frozenset())).details)
        other = Identity(account_key("user-a", "other"), "a", "plus", "other")
        self.assertFalse(self.board.account(Scope(other, self.mock.visible)).details)
        self.assertFalse(self.board.account(Scope(ALICE, self.mock.visible, frozenset())).details)

    def test_owner_change_invalidates_unchanged_tasks(self):
        a = self.api.current()
        s = self.board.account(a)
        self.assertTrue(s.photos)
        c = sqlite3.connect(self.f.db)
        c.execute("UPDATE threads SET creator_account_id=NULL")
        c.commit()
        c.close()
        self.board.checked = -100
        self.assertFalse(self.board.account(a).photos)
        self.assertEqual(len(self.board.get().details), 5)

    def test_unrelated_messages_are_never_projected_for_a_linked_view(self):
        with patch("server.source.projected", wraps=projected) as read:
            guest = self.board.account(self.api.current())
            self.assertEqual(len(guest.details), 2)
            loaded = {call.args[1] for call in read.call_args_list}
            self.assertIn(self.f.main, loaded)
            self.assertNotIn(self.f.aux, loaded)
        with patch.object(self.board.reader, "load", side_effect=sqlite3.OperationalError("busy")):
            empty = self.board.account(Scope(BOB, self.mock.visible))
            self.assertEqual(empty.manifest["warning"], "busy")
            self.assertFalse(empty.details)
            self.assertFalse(empty.photos)
        self.assertEqual(len(self.board.get().details), 5)

    def test_session_freshness_and_changed_credentials(self):
        self.assertIsNotNone(self.api.current())
        with patch("server.accounts.time.monotonic", return_value=time.monotonic() + 40):
            self.assertIsNone(self.api.current())
        self.api.check()
        self.assertIsNotNone(self.api.current())
        (self.f.home / "auth.json").write_text("changed-in-test-only", encoding="utf8")
        self.assertIsNone(self.api.current())
        self.assertEqual(self.api.info()["state"], "checking")
        self.api.check()
        self.api._client.alive = False
        self.assertIsNone(self.api.current())
        self.api.check()
        self.api._client.updated.set()
        self.assertIsNone(self.api.current())
        self.api.check()
        self.mock.error = "unavailable"
        self.api.check()
        self.assertIsNone(self.api.current())
        self.mock.error = ""
        self.api.check()
        self.assertEqual(self.api.current().identity, ALICE)

    def test_detach_does_not_change_local_login(self):
        self.api.settings.grant(ALICE.principal, key("test-phone"), "device")
        self.api.connect(False)
        self.assertFalse(self.api.current())
        self.assertEqual(self.api.info()["state"], "unlinked")
        self.assertFalse(Settings(self.api.settings.path).linked)
        self.assertEqual(self.mock.who, ALICE)
        self.api.connect(True)
        self.api.check()
        self.assertEqual(self.api.info()["state"], "ready")
        self.assertFalse(self.api.settings.devices(ALICE.principal))

    def test_login_cancel_and_change(self):
        with self.assertRaisesRegex(CodexError, "confirmation"):
            self.api.begin(False)
        self.assertIsNotNone(self.api.current())
        signed = self.api.begin(False, replace=True)
        self.assertTrue(signed["url"].startswith("https://auth.openai.com/"))
        self.assertFalse(self.api.current())
        self.assertNotIn("url", str(self.api.info()))
        self.assertEqual(self.api.info()["state"], "login")
        with self.assertRaisesRegex(CodexError, "busy"):
            self.api.begin(True)
        cli = self.api._client
        self.api.cancel()
        self.assertTrue(cli.cancelled)
        self.api.check()
        self.assertEqual(self.api.info()["state"], "ready")
        self.mock.who = None
        self.api.check()
        self.assertEqual(self.api.info()["state"], "signedOut")
        response = self.api.begin(True)
        self.assertIn("code", response)
        self.assertNotIn(response["code"], json.dumps(self.api.info()))
        self.mock.who = BOB
        self.mock.verdict = True
        self.api.check()
        self.assertEqual(self.api.current().identity, BOB)
        self.assertEqual(self.api.info()["notice"], "loginComplete")
        self.api.begin(True, replace=True)
        self.api._expires = 0
        self.api.check()
        self.assertEqual(self.api.info()["notice"], "loginExpired")

    def test_settings_only_persist_ids_switches_clear_grants(self):
        s = self.api.settings
        peer = key("synthetic peer")
        s.grant(ALICE.principal, peer, "chatgpt")
        self.assertEqual(Settings(s.path).devices(ALICE.principal), {peer: "chatgpt"})
        self.assertEqual(Settings(s.path).devices(BOB.principal), {})
        self.assertNotIn("synthetic", s.path.read_text())
        self.assertNotIn("@", s.path.read_text())
        self.mock.who = BOB
        self.api.check()
        self.assertFalse(Settings(s.path).devices(ALICE.principal))
        self.api.settings.grant(BOB.principal, peer, "device")
        self.mock.who = None
        self.api.check()
        self.assertFalse(Settings(s.path).devices(BOB.principal))
        s.path.write_text("not JSON", encoding="utf8")
        damaged = Settings(s.path)
        self.assertTrue(damaged.failed)
        self.assertFalse(damaged.linked)
        self.assertFalse(damaged.devices(ALICE.principal))
        damaged.link(True)
        self.assertTrue(Settings(s.path).linked)

    def test_no_program_and_no_home(self):
        path = self.tmp / "no-sessions"
        a = Accounts(path, Settings())
        with patch("server.accounts.locate", return_value=None):
            a.check()
            self.assertEqual(a.info()["state"], "missing")
        with patch("server.accounts.locate", return_value=Path(sys.executable)):
            a.check()
            self.assertEqual(a.info()["state"], "signedOut")
        self.assertFalse(path.exists())
        a.close()

    def test_worker_start_stop(self):
        self.api.start()
        self.assertTrue(self.api._worker.is_alive())
        self.api.close()
        self.assertFalse(self.api._worker.is_alive())
        self.assertIsNone(self.api._client)


class ProtocolTests(unittest.TestCase):
    def test_origins_and_identity(self):
        basic = {"type": "chatgpt", "loginId": "L1"}
        for url in [
            "http://auth.openai.com/",
            "https://auth.openai.com.bad.invalid/",
            "https://name@chatgpt.com/",
            "https://chatgpt.com:456/a",
            "file:///somewhere",
            "https://auth.openai.com/?redirect_uri=https://wrong.invalid/",
            "https://auth.openai.com/redirect\\@invalid.example",
            "https://auth.openai.com/ unsafe",
        ]:
            with self.subTest(url=url), self.assertRaises(CodexError):
                Login.validate({**basic, "authUrl": url}, False)
        actual = Login.validate(
            {
                **basic,
                "authUrl": "https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback",
            },
            False,
        )
        self.assertEqual(actual.mode, "browser")
        self.assertNotIn("auth.openai.com", repr(actual))
        with self.assertRaises(CodexError):
            Login.validate(
                {
                    "type": "chatgptDeviceCode",
                    "loginId": "L2",
                    "verificationUrl": "https://auth.openai.com/codex/device",
                    "userCode": "not safe!",
                },
                True,
            )
        for a, category in [
            (None, "signedOut"),
            ({"type": "apiKey"}, "otherAuth"),
            ({"type": "chatgpt"}, "upgrade"),
        ]:
            with self.assertRaisesRegex(CodexError, category):
                Identity.read({"account": a})
        self.assertFalse(account_key("a", ""))
        self.assertFalse(account_key("", "b"))

    def test_app_server_uses_current_only_and_paginates(self):
        proc = CodexProcess.__new__(CodexProcess)
        proc.ephemeral = False
        proc.closing = threading.Event()
        proc.updated = threading.Event()
        calls = []

        def send(method, params, **_):
            calls.append((method, params))
            if method == "account/read":
                return {
                    "userId": "test-user",
                    "workspaceRouting": {"chatgptAccountId": "test-workspace"},
                    "account": {"type": "chatgpt", "email": "demo@example.test", "planType": "plus"},
                }
            if method == "project/list":
                return {"data": [{"id": "A"}], "nextCursor": None}
            self.assertEqual(method, "thread/list")
            self.assertTrue(params["currentAccountOnly"] and params["useStateDbOnly"])
            suffix = "-archived" if params["archived"] else ""
            if params.get("cursor"):
                return {
                    "data": [{"id": "two" + suffix}, {"id": "child", "agentRole": "reviewer"}],
                    "nextCursor": None,
                }
            return {
                "data": [{"id": "one" + suffix}, {"id": "temporary", "ephemeral": True}],
                "nextCursor": "more",
            }

        proc._request = send
        s = proc.scope()
        self.assertEqual(len(s.threads), 4)
        self.assertEqual(s.projects, frozenset({key("A")}))
        self.assertEqual(s.identity.label, "d•••@example.test")
        self.assertEqual(len([m for m, p in calls if m == "account/read"]), 2)
        self.assertTrue(all(not p.get("refreshToken", False) for m, p in calls))
        proc._request = lambda *_: {"data": [], "nextCursor": "loop"}
        with self.assertRaises(CodexError):
            proc._ids("thread/list", {})
        with self.assertRaises(CodexError):
            CodexProcess._request(proc, "command/exec", {})

    def test_real_stdio_framing_using_isolated_child(self):
        # Use a synthetic helper connected with real pipes to exercise framing,
        # asynchronous notification routing, environment and child shutdown.
        source = r"""
import sys,json,os
assert "GH_TOKEN" not in os.environ
for line in sys.stdin:
    req=json.loads(line)
    if "id" not in req: continue
    if req.get("method")=="initialize":
        result={"codexHome":os.environ["CODEX_HOME"]}
    elif req.get("method")=="account/read":
        result={"account":{"type":"chatgpt","email":"never-show@example.test"},"userId":"anon","workspaceRouting":{"chatgptAccountId":"one"}}
    elif req.get("method")=="account/login/start":
        print(json.dumps({"method":"account/login/completed","params":{"loginId":"ok","success":True,"error":"PRIVATE"}}),flush=True)
        result={"type":"chatgpt","loginId":"ok","authUrl":"https://auth.openai.com/oauth/authorize"}
    else:
        result={"data":[]}
    print(json.dumps({"id":req["id"],"result":result}),flush=True)
"""
        real = subprocess.Popen
        with tempfile.TemporaryDirectory() as folder:

            def spawn(*args, **kwargs):
                return real([sys.executable, "-I", "-u", "-c", source], **kwargs)

            with (
                patch("server.codex.subprocess.Popen", side_effect=spawn),
                patch.dict(os.environ, {"GH_TOKEN": "test"}),
                CodexProcess(Path(sys.executable), Path(folder)) as proc,
            ):
                self.assertEqual(proc.identity().label, "n•••@example.test")
                self.assertEqual(len(proc.scope().threads), 0)
                self.assertTrue(proc.login_result(proc.begin_login()))
                self.assertFalse(proc.login_result(Login("never", "browser", "unused")))
                self.assertTrue(proc.alive)
            self.assertFalse(proc.alive)
            self.assertEqual(proc.process.returncode, 0)

    def test_unsafe_native_command_is_not_selected(self):
        with patch.dict(os.environ, {"ORBIT_CODEX_PATH": "relative-wrapper.cmd"}):
            self.assertIsNone(locate("codex"))
