"""A browser-test host with simulated identities and loopback-only private transport."""

import sqlite3
import sys
import tempfile
import threading
from pathlib import Path

from server.codex import Identity, account_key
from server.httpd import App, Server
from server.power import Awake
from server.remote import Remote
from tests.accounts_fixture import ALICE, BOB, MockAccount
from tests.fixture import STATIC, Fixture, uid
from tests.tail_fixture import DemoVerification, MockTailnet
from tests.test_power import PowerFixture


class TestPrivateServer(Server):
    def verify_request(self, request, client_address):
        return client_address[0] == "127.0.0.1" and self.server_address[0] == "127.0.0.1" and self.tailnet


class TestApp(App):
    outside_server = TestPrivateServer


class Linked:
    def __init__(self, root: Path, history: int = 0, *, archive_dir: Path | None = None, prepare=None):
        if not 0 <= history <= 10000:
            raise ValueError("Invalid sample size")
        self.fixture = Fixture(root, 3)
        if history:
            self.add_history(history)
        self.identity = MockAccount(self.fixture, ALICE, path=root / "orbit" / "prefs.json")
        if prepare:
            prepare(self)
        self.net = MockTailnet(loopback=True)
        self.remote = Remote(self.identity.api, self.net, DemoVerification)
        self.app = TestApp(
            self.fixture.home,
            STATIC,
            0,
            accounts=self.identity.api,
            remote=self.remote,
            archive_dir=archive_dir,
        )
        self.app.awake = Awake(PowerFixture())
        self.worker = threading.Thread(target=self.app.run, daemon=True)
        self.worker.start()

    def add_history(self, count: int):
        f = self.fixture
        db = sqlite3.connect(f.history)
        try:
            with db:
                for i in range(count):
                    f._turn(
                        db,
                        f.main,
                        uid(),
                        i + 2,
                        f.first - 3600 - i * 900,
                        f"归档观测记录 {i + 1}",
                        f"已核对第 {i + 1} 组样本在电脑与手机上的显示。",
                    )
        finally:
            db.close()

    def change(self, command: str):
        if command in ("invalidRuntime", "missing", "empty", "alice"):
            self.identity.error = command if command in ("invalidRuntime", "missing") else ""
            if command == "empty":
                self.identity.who = Identity(account_key("new", "empty"), "新用户", "plus", "示例工作区")
            if command != "alice":
                self.identity.api.check()
                return
        if command in ("alice", "bob", "logout", "success", "failure"):
            self.identity.who = {
                "alice": ALICE,
                "bob": BOB,
                "logout": None,
                "success": ALICE,
                "failure": None,
            }[command]
            self.identity.verdict = command == "success" if command in ("success", "failure") else None
            self.identity.api.check()
        elif command in ("verified", "mismatch"):
            for pending in list(self.remote._proofs.values()):
                pending.proof.state = command
        elif command in ("update", "finish"):
            self.fixture.update(command == "finish")
        elif command.startswith("pulse-") and command[6:].isdigit():
            self.fixture.update(message="移动端进度样本 " + command[6:] + " 已送达。")
        elif command == "expire":
            with self.remote._mutex:
                for session in self.remote._sessions.values():
                    session.deadline = 0
        elif command in ("trusted", "untrusted"):
            self.net.verified = command == "trusted"

    def close(self):
        self.app.stop()
        self.worker.join(timeout=8)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="orbit-test-private-") as folder:
        env = Linked(Path(folder), int(sys.argv[1]) if len(sys.argv) > 1 else 0)
        try:
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            for line in sys.stdin:
                cmd = line.strip()
                if cmd == "stop":
                    break
                env.change(cmd)
                print("ok", flush=True)
        finally:
            env.close()
