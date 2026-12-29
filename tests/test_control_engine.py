"""Scripted Codex RPCs and optional native tests using an anonymous loopback model."""

import base64
import json
import os
import queue
import sqlite3
import tempfile
import threading
import time
import unittest
import uuid
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from server import control_engine as ce
from server.codex import CodexError, Identity
from server.media import key

ACCOUNT = {
    "account": {"type": "chatgpt"},
    "userId": "artist",
    "workspaceRouting": {"chatgptAccountId": "gallery"},
}
PROJ = "demo-space"
THREAD = "sample-conversation"
TURN = "initial-turn"


def request(mid, method=ce.COMMAND, **fields):
    return {
        "id": mid,
        "method": method,
        "params": dict(threadId=THREAD, turnId=TURN, itemId=f"item-{mid}") | fields,
    }


def resolved(mid):
    return {"method": "serverRequest/resolved", "params": {"threadId": THREAD, "requestId": mid}}


def item(topic, kind, **fields):
    return {"method": topic, "params": dict(threadId=THREAD, turnId=TURN, item=dict(type=kind, **fields))}


def finish(status="completed", turn=TURN, thread=THREAD):
    return {
        "method": "turn/completed",
        "params": {"threadId": thread, "turn": {"id": turn, "status": status}},
    }


class Script:
    def __init__(self):
        self.sent = []
        self.events = queue.Queue()
        self.before = []
        self.account = ACCOUNT
        self.thread = {}
        self.source = {}
        self.overrides = {}
        self.latest = "completed"
        self.hang = False
        self.resolve_replies = False
        self.on_steer = None
        self.project_id = PROJ
        self.closed = False

    def __call__(self, home, root):
        self.home = str(home)
        self.root = str(root)
        return self

    def close(self):
        self.closed = True

    def receive(self):
        try:
            return self.events.get(timeout=0.005)
        except queue.Empty:
            return None

    def send(self, message):
        self.sent.append(message)
        method = message.get("method")
        p = message.get("params", {})
        row = {
            "id": THREAD,
            "cwd": self.root,
            "projectId": self.project_id,
            "source": "vscode",
            "ephemeral": False,
            "modelProvider": "openai",
            "status": {"type": "notLoaded"},
        }
        if self.resolve_replies and "result" in message:
            self.events.put(resolved(message["id"]))
            if message["id"] == 2:
                self.events.put(finish())
            return
        if method == "initialize":
            result = dict(codexHome=self.home)
        elif method == "account/read":
            result = self.account
        elif method == "project/list":
            if p["cursor"] is None:
                result = dict(data=[], nextCursor="page2")
            else:
                result = dict(data=[dict(id=PROJ, roots=[dict(path=self.root)])])
        elif method == "thread/list":
            result = dict(data=[{**row, **self.source}])
        elif method == "thread/turns/list":
            result = dict(data=[dict(id="previous", status=self.latest)])
        elif method in ("thread/start", "thread/resume", "thread/fork"):
            row.update(
                environments=[dict(environmentId="local", cwd=self.root, runtimeWorkspaceRoots=[self.root])],
                canAcceptDirectInput=True,
                status=dict(type="idle"),
            )
            if method == "thread/fork":
                row.update(id="branch", forkedFromId=THREAD)
            result = {
                "thread": {**row, **self.thread},
                "cwd": self.root,
                "model": p.get("model", "default-model"),
                "modelProvider": "openai",
                "approvalPolicy": p["approvalPolicy"],
                "approvalsReviewer": "user",
                "runtimeWorkspaceRoots": [self.root],
                "sandbox": ce._policy(p["sandbox"] == "workspace-write"),
                **self.overrides,
            }
        elif method == "turn/start":
            for event in self.before:
                self.events.put(event)
            if self.hang:
                return
            result = dict(turn={"id": TURN})
        elif method == "turn/steer":
            if self.on_steer:
                self.on_steer(message["id"])
                return
            result = dict(turnId=TURN)
        elif method == "turn/interrupt":
            result = {}
        else:
            return
        self.events.put(dict(id=message["id"], result=result))

    def calls(self, method):
        return [m["params"] for m in self.sent if m.get("method") == method]

    def replies(self):
        return {m["id"]: m.get("result") for m in self.sent if "method" not in m}


class EngineTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        root = tmp / "demo"
        root.mkdir()
        home = tmp / "data"
        home.mkdir()
        self.history = home / "thread_history_1.sqlite"
        with closing(sqlite3.connect(self.history)) as db, db:
            db.execute(
                "CREATE TABLE thread_turns(thread_id TEXT,rollout_ordinal INTEGER,"
                "turn_id TEXT,status TEXT,started_at INTEGER,completed_at INTEGER)"
            )
            db.execute("INSERT INTO thread_turns VALUES (?,1,'previous','completed',1,2)", (THREAD,))
        self.spec = dict(
            home=home,
            root=root,
            project=key(PROJ),
            principal=Identity.read(ACCOUNT).principal,
            revision=(),
            mode="new",
            thread="",
            write=True,
            model="",
            effort="",
            prompt="调整色调",
            image=b"",
        )
        self.script = Script()
        self.enterContext(patch.object(ce, "_ControlProcess", self.script))
        self.enterContext(patch.object(ce, "STOP_GRACE", 0.08))
        self.valid = True
        self.output = []
        self.actions = None

    def emit(self, kind, payload):
        self.output.append((kind, payload))
        if self.actions:
            self.actions(kind, payload)

    def run_engine(self, **fields):
        self.engine = ce.ControlEngine()
        self.engine.run({**self.spec, **fields}, self.emit, lambda: self.valid)

    def values(self, kind):
        return [data for event, data in self.output if event == kind]

    def command(self, mid, **fields):
        return request(mid, command="npm run build", cwd=str(self.spec["root"]), **fields)

    def test_project_turn_image_and_filtered_progress(self):
        self.script.before = [
            item("item/completed", "agentMessage", phase="commentary", text="核对中"),
            item("item/completed", "agentMessage", phase="final_answer", text="本轮完成 密码=hidden_value"),
            item("item/completed", "agentMessage", channel="analysis", text="hidden"),
            item("item/completed", "reasoning", text="hidden"),
            finish(turn="foreign"),
            finish(thread="foreign"),
            finish(),
        ]
        image = b"\x89PNG\r\n\x1a\nsample"
        self.run_engine(image=image, model="studio", effort="high")
        self.assertTrue(self.script.closed)
        self.assertEqual(self.values("thread"), [{"thread": key(THREAD)}])
        self.assertEqual(self.values("progress"), [dict(text="核对中")])
        self.assertEqual(self.values("finished"), [dict(state="done", text="本轮完成 [已隐藏]")])
        self.assertNotIn(THREAD, str(self.output))
        (params,) = self.script.calls("thread/start")
        self.assertEqual(params["projectId"], PROJ)
        self.assertFalse(params["ephemeral"])
        self.assertEqual(params["sandbox"], "workspace-write")
        (turn,) = self.script.calls("turn/start")
        self.assertEqual(turn["threadId"], THREAD)
        self.assertEqual(
            turn["input"][1],
            dict(type="image", url="data:image/png;base64," + base64.b64encode(image).decode()),
        )
        self.assertEqual(turn["effort"], "high")
        self.assertEqual(turn["model"], "studio")
        self.assertEqual(turn["approvalsReviewer"], "user")
        self.assertEqual(turn["sandboxPolicy"]["writableRoots"], [])
        self.assertFalse(turn["sandboxPolicy"]["networkAccess"])

    def test_resume_and_fork_cannot_retarget_another_project(self):
        for mode, project in [("resume", PROJ), ("fork", None)]:
            with self.subTest(mode=mode):
                self.script.project_id = project
                tid = "branch" if mode == "fork" else THREAD
                self.script.before = [finish(thread=tid)]
                self.run_engine(mode=mode, thread=key(THREAD))
                self.assertEqual(self.values("thread")[-1], dict(thread=key(tid)))
                self.assertTrue(self.script.calls("thread/list")[-1]["currentAccountOnly"])
                self.assertNotIn("projectId", self.script.calls("thread/list")[-1])
                self.assertEqual(self.script.calls("thread/turns/list")[-1]["itemsView"], "notLoaded")
                self.assertEqual(self.script.calls("thread/" + mode)[-1]["threadId"], THREAD)
                self.assertEqual(self.script.calls("turn/start")[-1]["threadId"], tid)
        for prop, value in [
            ("status", dict(type="active")),
            ("cwd", "another"),
            ("projectId", "other"),
            ("agentRole", "worker"),
        ]:
            self.script.source = {prop: value}
            with self.assertRaises(CodexError):
                self.run_engine(mode="resume", thread=key(THREAD))
        self.script.source = {}
        self.script.latest = "inProgress"
        with self.assertRaisesRegex(CodexError, "foreign"):
            self.run_engine(mode="resume", thread=key(THREAD))
        self.assertEqual(len(self.script.calls("turn/start")), 2)

    def test_rejects_live_foreign_turn_despite_interrupted_rpc(self):
        self.script.latest = "interrupted"
        with closing(sqlite3.connect(self.history)) as db, db:
            db.execute("UPDATE thread_turns SET status='inProgress', completed_at=NULL")
        with self.assertRaisesRegex(CodexError, "foreign"):
            self.run_engine(mode="resume", thread=key(THREAD), latest=key(THREAD, "previous"))
        self.assertFalse(self.script.calls("thread/resume"))
        self.assertFalse(self.script.calls("turn/start"))

    def test_rechecks_latest_turn_after_preview_and_before_submission(self):
        with self.assertRaisesRegex(CodexError, "stale"):
            self.run_engine(mode="fork", thread=key(THREAD), latest=key(THREAD, "older"))
        self.assertFalse(self.script.calls("thread/fork"))

        def change(kind, _):
            if kind == "thread":
                with closing(sqlite3.connect(self.history)) as db, db:
                    db.execute("INSERT INTO thread_turns VALUES (?,2,'newer','completed',3,4)", (THREAD,))

        self.actions = change
        with self.assertRaisesRegex(CodexError, "stale"):
            self.run_engine(mode="resume", thread=key(THREAD), latest=key(THREAD, "previous"))
        self.assertTrue(self.script.calls("thread/resume"))
        self.assertFalse(self.script.calls("turn/start"))

    def test_rejects_runtime_drift_before_turn(self):
        for prop, value in [
            ("approvalPolicy", "never"),
            ("approvalsReviewer", "auto_review"),
            ("modelProvider", "other"),
            ("runtimeWorkspaceRoots", []),
            ("sandbox", dict(type="dangerFullAccess")),
            ("sandbox", {**ce._policy(True), "networkAccess": True}),
            ("sandbox", {**ce._policy(True), "writableRoots": ["other"]}),
        ]:
            with self.subTest(field=prop):
                self.script.overrides = {prop: value}
                with self.assertRaisesRegex(CodexError, "protected"):
                    self.run_engine()
        self.script.overrides = {}
        for prop, value in [
            ("environments", []),
            ("canAcceptDirectInput", False),
            ("ephemeral", True),
            ("projectId", None),
            ("source", "unknown-client"),
        ]:
            self.script.thread = {prop: value}
            with self.assertRaises(CodexError):
                self.run_engine()
        self.script.account = {**ACCOUNT, "userId": "changed"}
        with self.assertRaisesRegex(CodexError, "changed"):
            self.run_engine()
        self.assertFalse(self.script.calls("turn/start"))
        self.assertNotIn(self.spec["prompt"], str(self.script.sent))

    def test_serial_questions_and_single_use_decisions(self):
        self.script.resolve_replies = True
        self.script.before = [
            self.command(0, availableDecisions=["accept", "cancel"]),
            self.command(1, networkApprovalContext={"protocol": "https", "host": "example.test:443"}),
            request(
                2,
                ce.INPUT,
                questions=[
                    dict(id="choice", question="选择颜色", options=[dict(label="蓝", description="静谧")]),
                    dict(id="notes", question="补充说明"),
                ],
            ),
        ]

        def act(kind, data):
            if kind != "question":
                return
            nonce = data["id"]
            step = len(self.values("question"))
            with self.assertRaisesRegex(CodexError, "stale"):
                self.engine.respond("wrong", "accept", "")
            with self.assertRaisesRegex(CodexError, "invalid"):
                self.engine.respond(nonce, "acceptForSession", "")
            choices = [("decline", ""), ("accept", ""), ("answer", "蓝"), ("answer", "完成")]
            self.engine.respond(nonce, *choices[step - 1])
            with self.assertRaisesRegex(CodexError, "stale"):
                self.engine.respond(nonce, *choices[step - 1])

        self.actions = act
        self.run_engine()
        questions = self.values("question")
        self.assertEqual([q["kind"] for q in questions], ["command", "network", "input", "input"])
        self.assertIn("中断", questions[0]["detail"])
        self.assertIn("example.test", questions[1]["detail"])
        self.assertIn("npm run build", questions[1]["detail"])
        self.assertEqual(questions[2]["options"], ["蓝"])
        # Page one of a two-part answer is buffered. Only the final page puts
        # a response on the wire and can subsequently acknowledge that write.
        self.assertEqual(
            self.values("resolved"),
            [
                {"id": questions[0]["id"], "sent": True},
                {"id": questions[1]["id"], "sent": True},
                {"id": questions[2]["id"]},
                {"id": questions[3]["id"], "sent": True},
            ],
        )
        self.assertEqual(
            self.script.replies(),
            {
                0: dict(decision="cancel"),
                1: dict(decision="accept"),
                2: dict(answers=dict(choice=dict(answers=["蓝"]), notes=dict(answers=["完成"]))),
            },
        )

    def test_safe_command_preserves_full_arguments(self):
        command = r'"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command Get-Location'
        card = ce._pages(
            ce.COMMAND, dict(command=command, cwd=str(self.spec["root"])), self.spec["root"], True, None
        )
        self.assertIn("pwsh.exe -Command Get-Location", card[0][1]["detail"])
        self.assertNotIn("Program Files", card[0][1]["detail"])

    def test_stale_requests_private_text_and_scope_are_not_approved(self):
        self.script.before = [
            request(1, turnId="different"),
            request(2, ce.PERMISSIONS, permissions=dict(network=dict(enabled=True))),
            request(3, ce.FILE, grantRoot="project"),
            request(4, ce.INPUT, questions=[dict(id="secret", question="Sensitive", isSecret=True)]),
            request(5, ce.COMMAND, cwd=str(self.spec["root"]), command="echo 密码=hidden_value"),
            request(6, ce.COMMAND, cwd=str(self.spec["root"]), command="echo \u202ehidden_value"),
            self.command(7, additionalPermissions={"fileSystem": {"read": ["other"]}}),
            self.command(8, kind="writeStdin"),
            self.command(9, availableDecisions=["acceptForSession", "decline"]),
            request(10, "other"),
            self.command(11),
            resolved(11),
            finish(),
        ]
        self.run_engine()
        (pending,) = self.values("question")
        self.assertNotIn("hidden_value", str(self.output))
        with self.assertRaisesRegex(CodexError, "stale"):
            self.engine.respond(pending["id"], "accept", "")
        replies = self.script.replies()
        self.assertNotIn(11, replies)
        self.assertEqual(replies[2], dict(permissions={}, scope="turn"))
        self.assertNotIn("accept", str(replies))
        self.assertEqual(len(replies), 10)

    def test_queued_answer_withdrawn_before_write_has_no_delivery_claim(self):
        self.script.before = [self.command(9), resolved(9), finish()]

        def act(kind, data):
            if kind == "question":
                self.engine.respond(data["id"], "accept", "")

        self.actions = act
        self.run_engine()
        self.assertFalse(self.script.replies())
        self.assertEqual(self.values("resolved"), [{"id": self.values("question")[0]["id"]}])

    def test_shared_resolution_cannot_identify_which_client_responded(self):
        self.script.before = [self.command(2)]
        self.script.resolve_replies = True

        def act(kind, data):
            if kind == "question":
                self.engine._observer = True
                self.engine.respond(data["id"], "decline", "")

        self.actions = act
        self.run_engine()
        self.assertEqual(self.script.replies(), {2: {"decision": "decline"}})
        self.assertEqual(self.values("resolved"), [{"id": self.values("question")[0]["id"]}])

    def test_mismatched_resolution_cannot_acknowledge_a_private_write(self):
        self.script.before = [self.command(7)]

        def act(kind, data):
            if kind == "question":
                self.engine.respond(data["id"], "accept", "")
                for change in (dict(threadId="elsewhere"), dict(turnId="other"), dict(requestId=17)):
                    event = resolved(7)
                    event["params"].update(change)
                    self.script.events.put(event)
                self.script.events.put(finish())

        self.actions = act
        self.run_engine()
        self.assertEqual(self.script.replies(), {7: {"decision": "accept"}})
        self.assertFalse(self.values("resolved"))

    def test_failed_response_write_never_emits_a_resolution(self):
        self.script.before = [self.command(3)]
        send = self.script.send

        def broken(message):
            if "result" in message:
                raise CodexError("detached")
            send(message)

        self.script.send = broken

        def act(kind, data):
            if kind == "question":
                self.engine.respond(data["id"], "decline", "")

        self.actions = act
        with self.assertRaisesRegex(CodexError, "detached"):
            self.run_engine()
        self.assertFalse(self.values("resolved"))
        self.assertFalse(self.script.replies())

    def test_requires_file_proposal_and_project_path(self):
        def change(mid, path):
            return item(
                "item/started",
                "fileChange",
                id=f"item-{mid}",
                changes=[dict(kind=dict(type="update"), path=path, diff="+green")],
            )

        self.script.before = [
            request(0, ce.FILE),
            change(1, "../outside"),
            request(1, ce.FILE),
            change(2, str(self.spec["root"] / "project.txt")),
            request(2, ce.FILE),
        ]

        def act(kind, data):
            if kind == "question":
                self.assertIn("project.txt", data["detail"])
                self.assertIn("+green", data["detail"])
                self.assertNotIn(str(self.spec["root"]), data["detail"])
                self.engine.respond(data["id"], "accept", "")
                self.script.events.put(resolved(2))
                self.script.events.put(finish())

        self.actions = act
        self.run_engine()
        self.assertEqual(
            self.script.replies(),
            {0: dict(decision="decline"), 1: dict(decision="decline"), 2: dict(decision="accept")},
        )

    def test_read_only_declines_command(self):
        self.script.before = [self.command(1), finish()]
        self.run_engine(write=False)
        self.assertFalse(self.values("question"))
        self.assertEqual(self.script.replies(), {1: dict(decision="decline")})
        (turn,) = self.script.calls("turn/start")
        self.assertEqual(turn["sandboxPolicy"], dict(type="readOnly", networkAccess=False))
        self.assertEqual(turn["approvalPolicy"], "never")

    def test_steer_targets_current_turn_then_requests_interrupt(self):
        def act(kind, data):
            if kind == "running":
                self.receipt = self.engine.steer("补充要求")
                with self.assertRaisesRegex(CodexError, "busy"):
                    self.engine.steer("不会重试")
            if kind == "progress":
                self.engine.interrupt()
                self.script.events.put(finish("interrupted"))

        self.actions = act
        self.run_engine()
        (steer,) = self.script.calls("turn/steer")
        self.assertEqual(steer["expectedTurnId"], TURN)
        self.assertEqual(steer["input"][0]["text"], "补充要求")
        self.assertEqual(self.values("steered"), [{"id": self.receipt, "accepted": True}])
        self.assertEqual(self.script.calls("turn/interrupt"), [dict(threadId=THREAD, turnId=TURN)])
        self.assertEqual(self.values("finished")[0]["state"], "interrupted")

    def test_steer_receipts_ignore_duplicate_and_foreign_responses(self):
        error = {"code": -32602, "message": "private error detail"}
        ok = {"turnId": TURN}
        cases = [
            ({"result": ok}, True),
            ({"error": error}, False),
            ({"result": {"turnId": "wrong"}}, None),
            ({"result": {"threadId": "wrong", **ok}}, None),
            ({"result": {}}, None),
            ({"result": "unexpected"}, None),
            ({"result": ok, "error": error}, None),
            ({"error": {"data": "incomplete"}}, None),
            ({"result": ok}, True),
        ]
        refs, wire_ids = [], []

        def answer(mid):
            reply, _ = cases[len(wire_ids)]
            self.script.events.put({"id": wire_ids[-1] if wire_ids else "foreign", "result": ok})
            wire_ids.append(mid)
            self.script.events.put({"id": mid, **reply})
            if len(wire_ids) == len(cases):
                self.script.events.put({"id": mid, "error": error})
                self.script.events.put(finish())

        def act(kind, data):
            if kind == "steered":
                self.assertFalse(self.engine._lock.locked())
            if kind in ("running", "steered") and len(refs) < len(cases):
                refs.append(self.engine.steer("补充要求"))

        self.script.on_steer = answer
        self.actions = act
        self.run_engine()
        self.assertEqual(len(set(refs)), len(cases))
        self.assertFalse(set(refs).intersection(wire_ids))
        self.assertEqual(
            self.values("steered"),
            [{"id": ref, "accepted": accepted} for ref, (_, accepted) in zip(refs, cases, strict=True)],
        )
        self.assertEqual(len(self.values("progress")), len(cases))
        self.assertNotIn("private error detail", str(self.output))
        self.assertTrue(all(mid not in str(self.output) for mid in wire_ids))

    def test_steer_without_a_reply_stays_unconfirmed_and_is_never_retried(self):
        self.enterContext(patch.object(ce, "RPC_TIMEOUT", 0.05))
        for failure in ("already-ended", "finished", "timeout", "disconnected"):
            with self.subTest(failure=failure):
                self.output.clear()
                self.script.sent.clear()
                self.script.before = [finish()] if failure == "already-ended" else []

                def answer(mid, failure=failure):
                    if failure == "finished":
                        self.script.events.put(finish())
                    elif failure == "disconnected":
                        raise CodexError("detached")

                def act(kind, data):
                    if kind == "running":
                        self.receipt = self.engine.steer("补充要求")
                    elif kind == "steered":
                        self.assertFalse(self.engine._lock.locked())

                self.script.on_steer = answer
                self.actions = act
                if failure in ("timeout", "disconnected"):
                    with self.assertRaisesRegex(CodexError, "detached"):
                        self.run_engine()
                else:
                    self.run_engine()
                    self.assertEqual([kind for kind, _ in self.output][-2:], ["steered", "finished"])
                self.assertEqual(self.values("steered"), [{"id": self.receipt, "accepted": None}])
                self.assertEqual(len(self.script.calls("turn/steer")), int(failure != "already-ended"))

    def test_interrupt_ack_is_not_a_completion(self):
        self.enterContext(patch.object(ce, "RPC_TIMEOUT", 0.05))
        self.actions = lambda kind, _: self.engine.interrupt() if kind == "running" else None
        with self.assertRaisesRegex(CodexError, "detached"):
            self.run_engine()
        self.assertFalse(self.values("finished"))
        self.assertEqual(len(self.script.calls("turn/interrupt")), 1)

    def test_revocation_while_awaiting_answer_aborts_and_does_not_approve(self):
        self.script.before = [self.command(1)]

        def revoke(kind, data):
            if kind == "question":
                self.engine.respond(data["id"], "accept", "")
                self.valid = False

        self.actions = revoke
        with self.assertRaisesRegex(CodexError, "detached"):
            self.run_engine()
        self.assertTrue(self.script.calls("turn/interrupt"))
        self.assertFalse(self.script.replies())

    def test_stop_before_submit_and_no_retry_after_uncertain_delivery(self):
        self.actions = lambda kind, _: self.engine.interrupt() if kind == "thread" else None
        self.run_engine()
        self.assertFalse(self.script.calls("turn/start"))
        self.script.hang = True
        self.actions = None
        self.enterContext(patch.object(ce, "RPC_TIMEOUT", 0.05))
        with self.assertRaisesRegex(CodexError, "detached"):
            self.run_engine()
        self.assertEqual(len(self.script.calls("turn/start")), 1)

    def test_revoke_honors_only_matching_final_interruption(self):
        self.script.before = [self.command(0)]

        def revoke(kind, _):
            if kind == "question":
                self.valid = False
                self.script.events.put(finish("interrupted", turn="wrong"))
                self.script.events.put(finish("interrupted"))

        self.actions = revoke
        self.run_engine()
        self.assertEqual(self.values("finished")[0]["state"], "interrupted")
        self.assertEqual(len(self.script.calls("turn/interrupt")), 1)
        self.assertFalse(self.script.replies())


class _Replies(BaseHTTPRequestHandler):
    """Only synthetic SSE. No API key, credentials, external requests, or saved payloads."""

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/responses":
            self.send_error(404)
            return
        self.rfile.read(int(self.headers["Content-Length"]))
        if self.server.hold:
            self.server.received.set()
            self.server.release.wait(timeout=10)
            return
        action = self.server.actions.get_nowait()
        if action == "question":
            name = "request_user_input"
            args = {
                "questions": [
                    {
                        "id": "color",
                        "header": "Palette",
                        "question": "Which color?",
                        "options": [
                            {"label": "Blue", "description": "Ink blue"},
                            {"label": "Red", "description": "Red clay"},
                        ],
                    }
                ]
            }
        elif action == "approval":
            # A read-only request with an explicit decision. The test always declines.
            name = "exec_command"
            args = {
                "cmd": "Get-Location",
                "sandbox_permissions": "require_escalated",
                "justification": "Check demo folder",
            }
        else:
            name = ""
        token = uuid.uuid4().hex
        if name:
            output = dict(
                type="function_call", name=name, call_id="call_" + token, arguments=json.dumps(args)
            )
        else:
            output = dict(
                type="message",
                role="assistant",
                phase="final_answer",
                content=[dict(type="output_text", text="Orbit demo finished")],
            )
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for event in (
            dict(type="response.created", response=dict(id="response-" + token)),
            dict(type="response.output_item.done", item=dict(id="item_" + token, **output)),
            dict(
                type="response.completed",
                response=dict(id="response-" + token, status="completed", output=[]),
            ),
        ):
            self.wfile.write(("data: " + json.dumps(event) + "\n\n").encode())


@unittest.skipUnless(os.getenv("ORBIT_CONTROL_TEST") == "1", "optional Windows native local protocol test")
class NativeTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory(ignore_cleanup_errors=True))).resolve()
        self.home, self.root = tmp / "data", tmp / "demo"
        self.home.mkdir()
        self.root.mkdir()
        isolated = {
            name: str(self.home) for name in ("HOME", "CODEX_HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA")
        }
        for scheme in ("http", "https", "all"):
            isolated[scheme + "_proxy"] = isolated[scheme.upper() + "_PROXY"] = "http://127.0.0.1:1"
        isolated["NO_PROXY"] = isolated["no_proxy"] = "127.0.0.1"
        self.enterContext(patch.dict(os.environ, isolated))
        os.environ.pop("OPENAI_BASE_URL", None)
        self.server = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), _Replies))
        self.server.actions = queue.Queue()
        self.server.hold = False
        self.server.received = threading.Event()
        self.server.release = threading.Event()
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.server.release.set)
        self.endpoint = f"http://127.0.0.1:{self.server.server_port}/v1"
        (self.home / "config.toml").write_text(
            f'openai_base_url = "{self.endpoint}"\ncli_auth_credentials_store = "ephemeral"\nmodel = "demo-model"\n',
            encoding="utf-8",
        )
        self.events = []
        self.project = ""
        self.thread = ""

    def connect(self, proc, mode="new"):
        engine = ce.ControlEngine()
        engine.home, engine.root = self.home, self.root
        engine.proc = proc
        engine.spec = dict(
            mode=mode,
            project=key(self.project),
            thread=key(self.thread),
            model="",
            effort="",
            prompt="Synthetic project demo",
            write=True,
            image=b"",
        )
        engine._valid = lambda: True
        engine._deadline = time.monotonic() + 50
        engine._revision = ()
        engine._initialize()
        self.assertIsNone(engine._call("account/read", refreshToken=False)["account"])
        self.assertFalse((self.home / "auth.json").exists())
        return engine

    def test_native_scoped_job_feedback_and_cold_legacy_resume(self):
        with closing(ce._ControlProcess(self.home, self.root)) as proc:
            engine = self.connect(proc)
            # Make an isolated project, with no history, outside the production RPC surface.
            proc.send(
                {
                    "method": "project/create",
                    "id": "project",
                    "params": dict(
                        name="Demo", idempotencyKey=str(uuid.uuid4()), roots=[dict(path=str(self.root))]
                    ),
                }
            )
            while time.monotonic() < engine._deadline:
                event = proc.receive()
                if event and event.get("id") == "project":
                    self.project = event["result"]["project"]["id"]
                    break
            self.assertTrue(self.project)
            engine.spec["project"] = key(self.project)
            engine._open()
            self.assertTrue(engine._thread)
            # A second (desktop-style) thread with no persisted projectId.
            original = engine._call("thread/start", ephemeral=False, **ce._options(self.root, True))["thread"]
            self.assertIsNone(original["projectId"])
            self.thread = engine._thread = original["id"]
            self.server.actions.put("question")
            self.server.actions.put("approval")
            self.server.actions.put("finish")

            def answer(kind, data):
                self.events.append((kind, data))
                if kind == "question":
                    if data["kind"] == "input":
                        # A fresh app-server must not resume an in-progress session.
                        with closing(ce._ControlProcess(self.home, self.root)) as second:
                            other = self.connect(second, "resume")
                            with self.assertRaisesRegex(CodexError, "foreign"):
                                other._source(self.project)
                        engine.respond(data["id"], "answer", "Blue")
                    else:
                        engine.respond(data["id"], "decline", "")

            engine._emit = answer
            engine._begin()
            engine._stream()
        self.assertEqual(
            [obj["kind"] for kind, obj in self.events if kind == "question"], ["input", "command"]
        )
        self.assertEqual([kind for kind, _ in self.events].count("resolved"), 2)
        self.assertIn(self.events[-1][1]["state"], {"done", "interrupted"})
        for mode in ("resume", "fork"):
            with closing(ce._ControlProcess(self.home, self.root)) as proc:
                engine = self.connect(proc, mode)
                engine._open()
                self.assertEqual(engine._thread == self.thread, mode == "resume")
                if mode == "resume":
                    # Hold the next synthetic response open while steering and interrupting.
                    self.server.hold = True

                    def steer(kind, data, engine=engine):
                        if kind == "running":
                            engine.steer("Narrow the scope.")
                        if kind == "progress":
                            self.assertIn("已送达", data["text"])
                            engine.interrupt()
                        self.events.append((kind, data))

                    engine._emit = steer
                    engine._begin()
                    engine._stream()
                    self.assertEqual(self.events[-1][1]["state"], "interrupted")
                    self.server.release.set()
        self.assertFalse((self.home / "auth.json").exists())
