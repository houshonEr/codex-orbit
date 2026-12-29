"""Text-relay reminders with disposable projects, fake grants and an in-memory worker."""

import json
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from server import dispatch
from server.codex import CodexError, Identity, Scope
from server.media import key
from server.relay import History, Relay, ms
from server.remote import Grant, RemoteDenied
from tests.relay_fixture import ANSWER, QUESTION, DemoDispatch
from tests.test_dispatch import ACCOUNT, Script
from tests.test_dispatch import question as tool_question

OWNER = Identity.read(ACCOUNT).principal
PHONE, OTHER, A, B, TASK, THREAD = map(key, ("phone", "tablet", "project-A", "project-B", "task", "thread"))
LOCAL = None
MOBILE = Grant(OWNER, PHONE, "device", 1)


class AttentionTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("server.dispatch.locate", return_value=None))
        self.enterContext(patch("server.relay.Dispatch", DemoDispatch))
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.home = root / "home"
        self.home.mkdir()
        self.scope = Scope(Identity(OWNER, "sample", "", ""), frozenset({THREAD}), frozenset({A, B}))
        self.current = self.scope
        self.view = SimpleNamespace(
            manifest=dict(view=self.scope.stamp, projects=[dict(id=A), dict(id=B)]),
            details={TASK: dict(id=TASK, project=A, thread=THREAD, title="sample")},
        )
        self.grant = MOBILE
        self.app = SimpleNamespace(
            accounts=SimpleNamespace(current=lambda: self.current),
            remote=SimpleNamespace(
                valid_grant=lambda grant: grant == self.grant,
                approved_grant=lambda device: self.grant if device == PHONE else None,
                info=lambda: dict(devices=[dict(id=PHONE, os="sample", name="phone", approved=True)]),
            ),
            stopping=threading.Event(),
            board=SimpleNamespace(reader=SimpleNamespace(home=self.home)),
        )
        self.relay = Relay(self.app, root)
        self.addCleanup(self.relay.close)
        self.call("enable", LOCAL, device=PHONE, minutes=30, confirm=True)

    def call(self, op, grant=MOBILE, **fields):
        return self.relay.act(
            op, {"project": A, **fields}, self.scope, self.view, grant, lambda: self.current == self.scope
        )

    def note(self, grant=MOBILE):
        return self.relay.attention(self.scope, grant, self.view)

    def send(self, grant=MOBILE, task=TASK):
        draft = self.call("preview", grant, task=task, source="", prompt="private sample")
        data = self.call("send", grant, ticket=draft["ticket"], confirm=True)
        active = data["active"]
        self.reply = dict(id=active["id"], request=active["request"], confirm=True, answer=ANSWER)
        self.worker = self.relay.job.dispatch
        return data

    def test_projection_is_private_stable_and_not_an_answer_credential(self):
        self.assertIsNone(self.note())
        data = self.send()
        with (
            patch.object(self.relay, "tick", side_effect=AssertionError),
            patch.object(History, "load", side_effect=AssertionError),
            patch.object(History, "store", side_effect=AssertionError),
            patch.object(self.app.remote, "info", side_effect=AssertionError),
        ):
            note = self.note()
            local = self.note(LOCAL)
        self.assertEqual(set(note), {"id", "project", "task", "created", "until", "serverTime"})
        self.assertEqual((note["project"], note["task"]), (A, TASK))
        self.assertRegex(note["id"], "^[a-f0-9]{24}$")
        self.assertEqual(note["created"], data["active"]["created"])
        self.assertEqual(note["until"], data["active"]["answerUntil"])
        self.assertGreater(note["until"], note.pop("serverTime"))
        self.assertEqual(data["attention"], note)
        self.assertNotEqual(local["id"], note["id"])
        self.assertEqual(self.call("status", LOCAL)["attention"]["id"], local["id"])
        self.assertIsNone(self.call("status", project=B)["attention"])
        with patch("server.relay.ms", return_value=ms() + 10_000):
            self.assertEqual(self.note()["id"], note["id"])
            self.assertEqual(self.call("status", known=data["rev"]), {"same": True})
        for private in (
            PHONE,
            OWNER,
            THREAD,
            str(self.home),
            self.relay.channel,
            data["channel"],
            data["active"]["id"],
            data["active"]["request"],
            data["active"]["prompt"],
            QUESTION,
            ANSWER,
            self.worker.current["thread"],
        ):
            self.assertNotIn(private, json.dumps(note, ensure_ascii=False))
        for name in ("id", "request"):
            with self.assertRaises(CodexError):
                self.call("answer", **(self.reply | {name: note["id"]}))
        self.assertEqual(self.note()["id"], note["id"])

    def test_local_work_stays_local_even_when_phone_has_its_own_grant(self):
        data = self.send(LOCAL, task="")
        self.assertIsNone(self.note())
        self.assertIsNone(self.call("status")["attention"])
        self.assertEqual(self.note(LOCAL)["task"], "")
        self.assertEqual(self.note(LOCAL)["id"], data["attention"]["id"])
        with self.assertRaises(CodexError):
            self.call("answer", **self.reply)
        self.call("answer", LOCAL, **self.reply)
        self.assertIsNone(self.note(LOCAL))

    def test_scope_project_task_and_host_must_still_match(self):
        self.send()
        for manifest in (
            dict(warning="stale"),
            dict(view="other"),
            dict(projects=[dict(id=B)]),
        ):
            with patch.dict(self.view.manifest, manifest):
                self.assertIsNone(self.note())
        for task in (dict(id=B), dict(project=B), dict(thread=B)):
            with patch.dict(self.view.details[TASK], task):
                self.assertIsNone(self.note())
                self.assertIsNone(self.call("status")["active"])
                with self.assertRaises(CodexError):
                    self.call("answer", **self.reply)
        with patch.dict(self.view.details, {}, clear=True):
            self.assertIsNone(self.note())
        for scope in (
            None,
            replace(self.scope, projects=frozenset({B})),
            replace(self.scope, threads=frozenset()),
            replace(self.scope, identity=replace(self.scope.identity, principal=OTHER)),
        ):
            self.current = scope
            self.assertIsNone(self.note())
            self.assertIsNone(self.relay.attention(scope, LOCAL, self.view))
        self.current = self.scope
        with patch.object(self.app.board.reader, "home", self.home.parent):
            self.assertIsNone(self.note())
            with self.assertRaises(CodexError):
                self.call("answer", **self.reply)
        with patch("server.relay.credential_revision", return_value=(1, 2, 3)):
            self.assertIsNone(self.note(LOCAL))
        self.app.stopping.set()
        self.assertIsNone(self.note())

    def test_only_the_originating_lease_and_grant_can_see_a_phone_question(self):
        self.send()
        for grant in (
            replace(MOBILE, device=OTHER),
            replace(MOBILE, version=2),
            replace(MOBILE, principal=OTHER),
            replace(MOBILE, mode="chatgpt"),
        ):
            self.assertIsNone(self.note(grant))
            self.assertIsNone(self.call("status", grant)["attention"])
        lease = self.relay.lease
        for other in (None, replace(lease), replace(lease, project=B)):
            with patch.object(self.relay, "lease", other):
                self.assertIsNone(self.note())
                self.assertIsNone(self.note(LOCAL))
        with patch.object(lease, "project", B):
            self.assertIsNone(self.note())
        with patch.object(self.relay.job.preview, "device", key("sender", OTHER)):
            self.assertIsNone(self.note(LOCAL))
        self.grant = replace(MOBILE, version=3)
        self.assertIsNone(self.note())
        self.assertIsNone(self.note(LOCAL))
        with self.assertRaises(RemoteDenied):
            self.call("answer", **self.reply)

    def test_question_rotation_invalidates_the_review_and_its_previous_answer(self):
        initial = self.send()
        old = initial["attention"]["id"]
        self.worker.current["questions"][0]["question"] = "新问题"
        revised = self.note()["id"]
        self.assertNotEqual(old, revised)
        self.worker.current["request"] = uuid4().hex
        self.assertNotEqual(revised, self.note()["id"])
        with self.assertRaises(CodexError):
            self.call("answer", **self.reply)
        status = self.call("status", known=initial["rev"])
        self.assertEqual(status["attention"]["id"], self.note()["id"])
        self.assertEqual(status["active"]["questions"][0]["question"], "新问题")

    def test_status_uses_one_worker_snapshot_for_question_and_reminder(self):
        initial = self.send()
        first = self.worker.status()
        second = dict(first, request=uuid4().hex)
        with patch.object(self.worker, "status", side_effect=[first, second]) as status, self.relay.lock:
            history = History(self.relay.folder, OWNER)
            data = self.relay._status(self.scope, MOBILE, A, history, key("sender", PHONE), self.view, 0)
            status.assert_called_once()
        self.assertEqual(data["active"]["request"], first["request"])
        self.assertEqual(data["attention"], initial["attention"])

    def test_invalid_waiting_shapes_never_offer_or_accept_an_answer(self):
        self.send()
        question = deepcopy(self.worker.current["questions"][0])
        for change in (
            dict(request=""),
            dict(request=True),
            dict(request="not-a-request"),
            dict(questions=[None]),
            dict(questions=[{}]),
            dict(questions=[]),
            dict(questions=[question, question]),
            dict(questions=[dict(question, question="  ")]),
            dict(questions=[dict(question, options=[None])]),
            dict(questions=[dict(question, isOther=False)]),
            dict(questions=[dict(question, isSecret=True)]),
            dict(answerUntil=None),
            dict(answerUntil=True),
            dict(answerUntil=str(ms() + 120000)),
            dict(answerUntil=ms() + 600000),
        ):
            with self.subTest(change=change), patch.dict(self.worker.current, change):
                self.assertIsNone(self.note())
                self.assertIsNone(self.call("status")["attention"])
                with self.assertRaises(CodexError):
                    self.call("answer", **self.reply)
        self.assertFalse(self.relay.job.item["exchanges"])

    def test_withdrawal_during_review_and_final_worker_rejection_do_not_record_a_reply(self):
        first = self.send()
        with patch.object(self.worker, "answer", side_effect=CodexError("stale")):
            with self.assertRaises(CodexError):
                self.call("answer", **self.reply)
        self.worker.current.update(state="running", request="", questions=[])
        self.worker.end = time.monotonic() + 60
        self.assertIsNone(self.note())
        self.assertIsNone(self.call("status", LOCAL)["attention"])
        self.assertIsNone(self.call("status", known=first["rev"])["attention"])
        with self.assertRaises(CodexError):
            self.call("answer", **self.reply)
        self.assertFalse(self.relay.job.item["exchanges"])

    def test_expiry_at_the_exact_deadline_hides_fields_and_rejects_even_a_permissive_worker(self):
        data = self.send()
        until = data["attention"]["until"]
        with patch("server.relay.ms", return_value=until - 1):
            self.assertEqual(self.note()["until"], until)
        with patch("server.relay.ms", return_value=until), patch.object(self.worker, "answer") as submit:
            self.assertIsNone(self.note())
            self.assertIsNone(self.note(LOCAL))
            self.assertNotIn("waiting", self.relay.pulse(self.scope, MOBILE, self.view))
            status = self.call("status", known=data["rev"])
            self.assertIsNone(status["attention"])
            self.assertFalse(status["active"]["request"] or status["active"]["questions"])
            for grant in (MOBILE, LOCAL):
                with self.assertRaises(CodexError):
                    self.call("answer", grant, **self.reply)
            submit.assert_not_called()

    def test_shorter_lease_caps_both_viewers_and_cannot_be_extended_by_clock_changes(self):
        self.send()
        lease = self.relay.lease
        lease.until = ms() + 10000
        self.assertEqual(self.note()["until"], lease.until)
        self.assertEqual(self.note(LOCAL)["until"], lease.until)
        with patch.object(lease, "deadline", 0):
            self.assertIsNone(self.note())
            self.assertIsNone(self.note(LOCAL))
        with patch("server.relay.ms", return_value=lease.until):
            self.assertIsNone(self.note())
            with self.assertRaises(RemoteDenied):
                self.call("answer", **self.reply)
        self.assertIsNone(self.relay.lease)

    def test_simultaneous_local_and_mobile_answer_cannot_both_commit(self):
        self.send()

        def answer(grant):
            try:
                self.call("answer", grant, **self.reply)
                return True
            except CodexError:
                return False

        with patch.object(DemoDispatch, "duration", 60), ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(answer, (MOBILE, LOCAL)), (True, False))
        self.assertEqual(len(self.relay.job.item["exchanges"]), 1)
        self.assertIsNone(self.note())
        self.assertIsNone(self.note(LOCAL))

    def test_dispatch_reissues_identical_text_as_a_new_question_over_scripted_transport(self):
        script = Script()
        script.early = [tool_question(1)]
        self.enterContext(patch.object(dispatch, "_Process", script))
        self.enterContext(patch("server.relay.Dispatch", dispatch.Dispatch))
        draft = self.call("preview", task=TASK, source="", prompt="sample")
        self.call("send", ticket=draft["ticket"], confirm=True)

        def wait_for_question(previous=""):
            end = time.monotonic() + 3
            while time.monotonic() < end:
                note = self.note()
                if note and note["id"] != previous:
                    data = self.call("status")
                    self.assertEqual(data["attention"]["id"], note["id"])
                    active = data["active"]
                    return note["id"], dict(
                        id=active["id"], request=active["request"], confirm=True, answer=ANSWER
                    )
                time.sleep(0.01)
            self.fail("Missing scripted question")

        old, first = wait_for_question()
        script.messages.put(
            {"method": "serverRequest/resolved", "params": {"threadId": "temporary", "requestId": 1}}
        )
        script.messages.put(tool_question(2))
        new, second = wait_for_question(old)
        self.assertNotEqual(first["request"], second["request"])
        with self.assertRaises(CodexError):
            self.call("answer", **first)
        self.assertEqual(self.note()["id"], new)
        self.call("answer", **second)
        self.assertIsNone(self.note())
        end = time.monotonic() + 3
        while not any("result" in message for message in script.sent) and time.monotonic() < end:
            time.sleep(0.01)
        self.assertEqual([m["id"] for m in script.sent if "result" in m], [2])
