"""Only scripted turns. Optional native check initializes a fresh, unsigned-in temporary thread."""

import json
import os
import queue
import tempfile
import threading
import time
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from server import dispatch as d
from server.board import Snapshot
from server.codex import CodexError, Identity, Scope

ACCOUNT = {
    "account": {"type": "chatgpt"},
    "userId": "demo",
    "workspaceRouting": {"chatgptAccountId": "workshop"},
}
SCOPE = Scope(Identity.read(ACCOUNT), frozenset({"main"}), frozenset({"studio"}))
PROMPT = "帮我改写这段摘要。"


def question(mid=1, **changes):
    return {
        "method": "item/tool/call",
        "id": mid,
        "params": {
            "threadId": "temporary",
            "turnId": "turn",
            "tool": "orbit_question",
            "arguments": {"question": "需要什么风格？", "options": ["精简", "细致"]},
            **changes,
        },
    }


class Script:
    """Mock the stdio transport; require the same order and request ids as the native client."""

    def __init__(self):
        self.messages = queue.Queue()
        self.sent = []
        self.closed = False
        self.accounts = [ACCOUNT, ACCOUNT]
        self.changes = {}
        self.early = []
        self.error = None
        self.hang = False

    def __call__(self, home, cwd):
        self.home, self.cwd = home, cwd
        return self

    def send(self, msg):
        self.sent.append(msg)
        method = msg.get("method")
        if method == "initialize":
            result = {"codexHome": str(self.home)}
        elif method == "account/read":
            result = self.accounts.pop(0)
        elif method == "thread/start":
            result = {
                "isolatedDynamicTools": True,
                "sandbox": {"type": "readOnly", "networkAccess": False},
                "approvalPolicy": "never",
                "approvalsReviewer": "user",
                "cwd": str(self.cwd),
                "modelProvider": "openai",
                "runtimeWorkspaceRoots": [],
                "instructionSources": [],
                "thread": {
                    "id": "temporary",
                    "ephemeral": True,
                    "environments": [],
                    "cwd": str(self.cwd),
                    "status": {"type": "idle"},
                    "modelProvider": "openai",
                },
                **self.changes,
            }
        elif method == "turn/start":
            for event in self.early:
                self.messages.put(event)
            if self.hang:
                return
            if self.error:
                self.messages.put({"id": msg["id"], "error": self.error})
                return
            result = {"turn": {"id": "turn", "status": "inProgress"}}
        else:
            return
        self.messages.put({"id": msg["id"], "result": result})

    def receive(self):
        try:
            return self.messages.get(timeout=0.01)
        except queue.Empty:
            return None

    def finish(self, status="completed", items=None, thread="temporary", turn="turn"):
        self.messages.put(
            {
                "method": "turn/completed",
                "params": {
                    "threadId": thread,
                    "turn": {
                        "id": turn,
                        "status": status,
                        "items": items or [],
                    },
                },
            }
        )

    def calls(self, method):
        return [m["params"] for m in self.sent if m.get("method") == method]

    def close(self):
        self.closed = True


class DispatchTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.script = Script()
        self.enterContext(patch.object(d, "_Process", self.script))
        self.detail = {
            "id": "task",
            "thread": "main",
            "project": "studio",
            "state": "running",
            "requests": [{"text": "规划一个展亭"}],
            "result": "",
            "notes": [{"text": "草图已完成。"}],
        }
        self.snapshot = Snapshot(
            {"view": SCOPE.stamp, "projects": [{"id": "studio"}], "tasks": [self.detail]},
            {"task": self.detail},
            {},
            {},
        )
        self.granted = True

    def capture(self, project="studio", task="task"):
        return d.Target.capture(self.home, SCOPE, self.snapshot, project, task)

    def begin(self, task="task"):
        self.job = d.Dispatch(self.capture(task=task), PROMPT, lambda: self.granted)
        self.addCleanup(self.job.close)
        self.job.start()

    def wait(self, *states):
        until = time.monotonic() + 3
        while time.monotonic() < until:
            status = self.job.status()
            if status["state"] in states:
                return status
            time.sleep(0.01)
        self.fail(f"State {self.job.status()['state']} did not reach {states}")

    def test_preview_is_restricted_to_visible_excerpts(self):
        self.assertEqual(self.capture(task="").context, "")
        self.assertIn("草图已完成", self.capture().context)
        self.detail["requests"][0]["text"] = "绘制" * 800
        self.detail["result"] = "密码=examplevalue\n" + "整理" * 1500
        preview = self.capture().context
        self.assertLessEqual(len(preview), 4000)
        self.assertNotIn("examplevalue", preview)
        self.assertNotIn("草图已完成", preview)
        for project, task in (("other", "task"), ("studio", "hidden"), ("unassigned", "")):
            with self.assertRaisesRegex(CodexError, "target"):
                self.capture(project, task)
        self.detail["thread"] = "unapproved"
        with self.assertRaisesRegex(CodexError, "target"):
            self.capture()
        self.snapshot.manifest["view"] = "stale"
        with self.assertRaisesRegex(CodexError, "changed"):
            self.capture()

    def test_prompt_and_preview_limits(self):
        for value in ("   ", [], "a" * 4001, "a\0b", "\ud800"):
            with self.assertRaisesRegex(CodexError, "invalid"):
                d.Dispatch(self.capture(), value, lambda: True)
        with self.assertRaisesRegex(CodexError, "invalid"):
            d.Dispatch(replace(self.capture(), context="a" * 4001), PROMPT, lambda: True)

    def test_fresh_isolated_turn_with_preview(self):
        self.begin()
        self.wait("running")
        start = self.script.calls("thread/start")[0]
        self.assertTrue(start["isolatedDynamicTools"])
        self.assertTrue(start["ephemeral"])
        self.assertEqual(start["dynamicTools"], [d.QUESTION])
        self.assertFalse(start["environments"])
        self.assertNotIn(PROMPT, str(start))
        self.assertNotIn(self.capture().context, str(start))
        turn = self.script.calls("turn/start")[0]
        self.assertEqual(turn["sandboxPolicy"], {"type": "readOnly", "networkAccess": False})
        self.assertEqual(turn["approvalPolicy"], "never")
        self.assertEqual(turn["threadId"], "temporary")
        self.assertEqual(
            json.loads(turn["input"][0]["text"]), {"reference": self.capture().context, "prompt": PROMPT}
        )
        with self.assertRaisesRegex(CodexError, "busy"):
            self.job.start()
        self.script.finish(turn="another-turn")
        self.script.finish(thread="another-thread")
        for kind, phase, text in (
            ("agentMessage", "final_answer", "答复 密钥=examplevalue"),
            ("agentMessage", "analysis", "hidden"),
            ("reasoning", None, "private"),
        ):
            self.script.messages.put(
                {
                    "method": "item/completed",
                    "params": {
                        "threadId": "temporary",
                        "turnId": "turn",
                        "item": {"type": kind, "phase": phase, "text": text},
                    },
                }
            )
        self.script.finish()
        result = self.wait("done")
        self.assertEqual(result["result"], "答复 [已隐藏]")
        self.assertNotIn("temporary", str(result))
        self.job.close()
        self.assertTrue(self.script.closed)
        self.assertFalse(self.script.cwd.exists())
        self.assertEqual(self.job.status()["state"], "done")

    def test_new_prompt_does_not_include_previous_history(self):
        self.begin("")
        self.wait("running")
        self.assertEqual(self.script.calls("turn/start")[0]["input"], [{"type": "text", "text": PROMPT}])
        self.script.finish(items=[{"type": "agentMessage", "text": "星图" * 5000}])
        self.assertLessEqual(len(self.wait("done")["result"]), 8000)

    def test_unsupported_setup_never_receives_text(self):
        for name, value in (
            ("isolatedDynamicTools", False),
            ("isolatedDynamicTools", None),
            ("sandbox", {"type": "readOnly", "networkAccess": True}),
            ("approvalPolicy", "on-request"),
            ("approvalsReviewer", "auto_review"),
            ("modelProvider", "another"),
            ("cwd", "elsewhere"),
            ("instructionSources", ["foreign"]),
            ("runtimeWorkspaceRoots", ["foreign"]),
        ):
            with self.subTest(name=name):
                self.script.changes = {name: value}
                self.script.accounts = [ACCOUNT]
                self.begin()
                self.assertEqual(self.wait("failed")["error"], "unsupported")
                self.job.close()
                self.assertNotIn(PROMPT, str(self.script.sent))
                self.assertEqual(self.script.calls("turn/start"), [])

    def test_workspace_switch_prevents_submission(self):
        self.script.accounts[1] = {**ACCOUNT, "workspaceRouting": {"chatgptAccountId": "different"}}
        self.begin()
        self.assertEqual(self.wait("failed")["error"], "changed")
        self.assertEqual(self.script.calls("turn/start"), [])

    def test_credential_change_prevents_late_reply(self):
        self.script.early = [question()]
        self.begin()
        info = self.wait("waiting")
        with patch.object(d, "credential_revision", return_value=(1, 2, 3)):
            self.assertEqual(self.wait("failed")["error"], "changed")
        with self.assertRaisesRegex(CodexError, "stale"):
            self.job.answer(info["request"], ["精简"])
        self.assertFalse(any("result" in m for m in self.script.sent))

    def test_account_update_discards_pending_response(self):
        self.begin()
        self.wait("running")
        self.script.messages.put({"method": "account/updated", "params": {}})
        self.script.finish(items=[{"type": "agentMessage", "text": "not current"}])
        status = self.wait("failed")
        self.assertEqual(status["error"], "changed")
        self.assertEqual(status["result"], "")

    def test_only_scoped_question_can_receive_one_reply(self):
        self.script.early = [
            {**question(1), "method": "item/commandExecution/requestApproval"},
            {**question(2), "method": "item/tool/requestUserInput"},
            question(3, turnId="peer"),
            question(4, threadId="other"),
            question(5, tool="unknown"),
            question(6, namespace="other"),
            question(7, arguments={"question": "private", "isSecret": True}),
            question(8),
        ]
        self.begin()
        info = self.wait("waiting")
        denied = [m["id"] for m in self.script.sent if "error" in m]
        self.assertEqual(denied, list(range(1, 8)))
        self.assertEqual(info["questions"][0]["options"][0]["label"], "精简")
        with self.assertRaisesRegex(CodexError, "stale"):
            self.job.answer("8", ["精简"])
        for answers in ([], ["a", "b"], ["c" * 1001], ["  "], "no"):
            with self.assertRaisesRegex(CodexError, "invalid"):
                self.job.answer(info["request"], answers)
        self.job.answer(info["request"], ["更有趣"])
        with self.assertRaisesRegex(CodexError, "stale"):
            self.job.answer(info["request"], ["精简"])
        self.wait("running")
        until = time.monotonic() + 1
        while not any("result" in m for m in self.script.sent) and time.monotonic() < until:
            time.sleep(0.01)
        replies = [m for m in self.script.sent if "result" in m]
        self.assertEqual(
            replies,
            [
                {
                    "id": 8,
                    "result": {"success": True, "contentItems": [{"type": "inputText", "text": "更有趣"}]},
                }
            ],
        )
        self.script.finish(items=[{"type": "agentMessage", "text": "设想一颗星。"}])
        self.assertEqual(self.wait("done")["result"], "设想一颗星。")

    def test_withdrawn_question_and_cancellation(self):
        self.script.early = [question()]
        self.begin()
        before = self.wait("waiting")
        self.script.messages.put(
            {"method": "serverRequest/resolved", "params": {"threadId": "temporary", "requestId": 1}}
        )
        self.assertFalse(self.wait("running")["questions"])
        with self.assertRaisesRegex(CodexError, "stale"):
            self.job.answer(before["request"], ["精简"])
        self.job.cancel()
        self.job.close()
        self.assertEqual(self.job.status()["state"], "cancelled")
        self.assertEqual(self.script.calls("turn/interrupt"), [{"threadId": "temporary", "turnId": "turn"}])
        self.assertTrue(self.script.closed)

    def test_revocation_discards_question(self):
        self.script.early = [question()]
        self.begin()
        self.wait("waiting")
        self.granted = False
        status = self.wait("failed")
        self.assertEqual(status["error"], "changed")
        self.assertFalse(status["questions"])
        self.assertFalse(status["request"])
        self.assertTrue(self.script.calls("turn/interrupt"))

    def test_timeout_when_user_is_away(self):
        self.enterContext(patch.object(d, "ANSWER_TIMEOUT", 0.15))
        self.script.early = [question()]
        self.begin()
        self.wait("waiting")
        self.assertEqual(self.wait("failed")["error"], "timeout")
        self.assertFalse(any("result" in m for m in self.script.sent))

    def test_rpc_timeout_does_not_retry_a_turn(self):
        self.enterContext(patch.object(d, "RPC_TIMEOUT", 0.15))
        self.script.hang = True
        self.begin()
        self.assertEqual(self.wait("failed")["error"], "timeout")
        self.assertEqual(len(self.script.calls("turn/start")), 1)

    def test_protocol_error_never_echoed(self):
        self.script.error = {"code": -32602, "message": "internal diagnostic"}
        self.begin()
        status = self.wait("failed")
        self.assertNotIn("diagnostic", str(status))
        self.assertEqual(status["error"], "upgrade")


class TransportTests(unittest.TestCase):
    def test_stalled_input_is_bounded(self):
        aborted = threading.Event()

        def stalled(_):
            if not aborted.wait(2):
                self.fail("write timeout not enforced")
            raise BrokenPipeError

        transport = object.__new__(d._Process)
        transport.proc = SimpleNamespace(stdin=SimpleNamespace(write=stalled), kill=aborted.set)
        with patch.object(d, "WRITE_TIMEOUT", 0.05), self.assertRaisesRegex(CodexError, "timeout"):
            transport.send({"id": 1, "method": "initialize"})
        self.assertTrue(aborted.is_set())


@unittest.skipUnless(os.environ.get("ORBIT_ISOLATION_TEST") == "1", "optional native initialization")
class NativeSetupTests(unittest.TestCase):
    def test_anonymous_isolated_start_without_turn(self):
        home = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        cwd = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        self.enterContext(
            patch.dict(
                os.environ,
                {k: str(home) for k in ("CODEX_HOME", "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA")},
            )
        )
        proc = self.enterContext(closing(d._Process(home, cwd)))
        job = d.Dispatch(d.Target(home, "anonymous", ()), "unused", lambda: True)
        job._deadline = time.monotonic() + 45
        job._initialize(proc)
        self.assertIsNone(job._call(proc, "account/read", {"refreshToken": False}).get("account"))
        job._open(proc, cwd)
        self.assertTrue(job._thread)
