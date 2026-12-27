"""Local-only identities to test switching principals, never a connection to OpenAI."""

import sqlite3
import threading
from pathlib import Path

from server.accounts import Accounts
from server.codex import CodexError, Identity, Login, Scope, account_key
from server.media import key
from server.settings import Settings
from tests.fixture import Fixture

ALICE = Identity(account_key("user-a", "workspace-a"), "a•••@example.test", "plus", "示例工作区")
BOB = Identity(account_key("user-b", "workspace-b"), "b•••@example.test", "pro", "另一个工作区")


def assign_owners(f: Fixture):
    cx = sqlite3.connect(f.db)
    try:
        cx.execute("ALTER TABLE threads ADD COLUMN creator_account_id TEXT")
        cx.execute("ALTER TABLE threads ADD COLUMN creator_user_id TEXT")
        cx.execute(
            "UPDATE threads SET creator_account_id='workspace-a',creator_user_id='user-a' WHERE id=?",
            (f.main,),
        )
        cx.execute(
            "UPDATE threads SET creator_account_id='workspace-b',creator_user_id='user-b' WHERE id=?",
            (f.aux,),
        )
        cx.commit()
    finally:
        cx.close()


class FakeCodex:
    def __init__(self, backend):
        self.backend = backend
        self.updated = threading.Event()
        self.alive = True
        self.cancelled = False

    def identity(self):
        if self.backend.error:
            raise CodexError(self.backend.error)
        if not self.backend.who:
            raise CodexError("signedOut")
        return self.backend.who

    def scope(self):
        self.updated.clear()
        return Scope(self.identity(), self.backend.visible, self.backend.projects)

    def begin_login(self, *, device=False):
        self.backend.verdict = None
        self.cancelled = False
        return Login(
            "login-1",
            "device" if device else "browser",
            "https://auth.openai.com/codex/device"
            if device
            else "https://auth.openai.com/authorize?state=example",
            "ABCD-2026" if device else "",
        )

    def cancel_login(self, login: Login):
        self.cancelled = True
        return True

    def login_result(self, login: Login):
        return self.backend.verdict

    def close(self):
        self.alive = False


class MockAccount:
    def __init__(self, f: Fixture, who: Identity | None = ALICE, path: Path | None = None):
        assign_owners(f)
        self.who = who
        self.visible = frozenset([key(f.main), key(f.aux)])
        self.projects = frozenset([key("a"), key("b")])
        self.error = ""
        self.verdict = None
        self.settings = Settings(path)
        self.api = Accounts(f.home, self.settings, factory=lambda: FakeCodex(self))
        self.api.check()
