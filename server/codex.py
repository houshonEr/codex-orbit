"""A narrow client for Codex App Server's local stdio protocol.

No HTTP endpoint accepts an RPC request. The CLI owns its callback, credential
store and refresh cycle. This client never asks for raw authentication tokens,
a turn payload, a command or a tool result.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import VERSION
from .media import key, pathstr
from .native import HIDDEN, SERVER_NAME, child_environment
from .text import clean, shorten

ALLOWED = frozenset(
    {
        "initialize",
        "account/read",
        "account/login/start",
        "account/login/cancel",
        "thread/list",
        "project/list",
    }
)
AUTH_ORIGINS = {"auth.openai.com", "auth0.openai.com", "chatgpt.com", "auth.chatgpt.com"}
MAX_LINE = 16 * 1024 * 1024


class CodexError(Exception):
    """Only a non-sensitive category is retained, never raw CLI error text."""

    def __init__(self, code: str = "unavailable"):
        super().__init__(code)
        self.code = code


def account_key(user: object, workspace: object) -> str:
    if (
        not isinstance(user, str)
        or not isinstance(workspace, str)
        or not user.strip()
        or not workspace.strip()
    ):
        return ""
    return key("codex-principal-v1", user, workspace)


def masked_address(value: object) -> str:
    if not isinstance(value, str) or "@" not in value:
        return "ChatGPT 账号"
    name, _, domain = value.strip().rpartition("@")
    if not name or not domain or len(domain) > 100 or any(c in domain for c in "/\\:@<> \n\r"):
        return "ChatGPT 账号"
    return clean(name[0] + "•••@" + domain)


@dataclass(frozen=True)
class Identity:
    principal: str = field(repr=False)
    label: str
    plan: str
    workspace: str

    @classmethod
    def read(cls, data: dict):
        account = data.get("account")
        if account is None:
            raise CodexError("signedOut")
        if not isinstance(account, dict) or account.get("type") != "chatgpt":
            raise CodexError("otherAuth")
        routing = data.get("workspaceRouting") or {}
        principal = account_key(data.get("userId"), routing.get("chatgptAccountId"))
        if not principal:
            raise CodexError("upgrade")
        return cls(
            principal,
            masked_address(account.get("email")),
            clean(account.get("planType"))[:30],
            shorten(clean(account.get("workspaceName")), 40),
        )


@dataclass(frozen=True)
class Scope:
    """Thread ids are hashed here in the same way as in task cards."""

    identity: Identity
    threads: frozenset[str] = field(repr=False)
    projects: frozenset[str] | None = field(default=None, repr=False)

    @property
    def principal(self) -> str:
        return self.identity.principal

    @property
    def stamp(self) -> str:
        # Stable for new tasks, changes on account or workspace switch.
        return key("account-view", self.principal)


@dataclass(frozen=True)
class Login:
    id: str = field(repr=False)
    mode: str
    url: str = field(repr=False)
    code: str = field(default="", repr=False)

    @classmethod
    def validate(cls, data: dict, device: bool) -> Login:
        kind = "chatgptDeviceCode" if device else "chatgpt"
        login_id = data.get("loginId")
        if data.get("type") != kind or not isinstance(login_id, str) or not 1 <= len(login_id) <= 160:
            raise CodexError("loginFailed")
        url = data.get("verificationUrl" if device else "authUrl")
        if (
            not isinstance(url, str)
            or not url
            or len(url) > 16000
            or any(ord(c) < 33 for c in url)
            or "\\" in url
        ):
            raise CodexError("loginFailed")
        try:
            parts = urlsplit(url)
            if (
                parts.scheme != "https"
                or parts.hostname not in AUTH_ORIGINS
                or parts.port not in (None, 443)
                or parts.username is not None
            ):
                raise CodexError("loginFailed")
            if not device:
                redirects = parse_qs(parts.query).get("redirect_uri", [])
                for target in redirects:
                    dest = urlsplit(target)
                    if (
                        dest.scheme != "http"
                        or dest.hostname not in ("localhost", "127.0.0.1", "::1")
                        or dest.username is not None
                        or not dest.port
                    ):
                        raise CodexError("loginFailed")
        except ValueError as exc:
            raise CodexError("loginFailed") from exc
        code = data.get("userCode", "") if device else ""
        if device and (
            not isinstance(code, str)
            or not 4 <= len(code) <= 32
            or not code.isascii()
            or not code.replace("-", "").isalnum()
        ):
            raise CodexError("loginFailed")
        return cls(login_id, "device" if device else "browser", url, code)


class CodexProcess:
    """One client and one in-flight request. Keep login events separate from RPC replies."""

    def __init__(self, executable: Path, home: Path, *, ephemeral=False):
        self.ephemeral = ephemeral
        self._counter = 0
        self._operation = threading.Lock()
        self._send_lock = threading.Lock()
        self._replies: queue.Queue[dict | None] = queue.Queue(maxsize=16)
        self._logins: queue.Queue[tuple[str, bool]] = queue.Queue(maxsize=8)
        self.updated = threading.Event()
        self.closing = threading.Event()
        # The official standalone server already runs the app-server subcommand.
        args = [str(executable)]
        if executable.name.casefold() != SERVER_NAME:
            args.append("app-server")
        args.extend(
            [
                "--listen",
                "stdio://",
                "-c",
                "analytics.enabled=false",
                "-c",
                "check_for_update_on_startup=false",
            ]
        )
        if ephemeral:
            args.extend(["-c", 'cli_auth_credentials_store="ephemeral"'])
        env = child_environment()
        env["CODEX_HOME"] = str(home)
        try:
            self.process = subprocess.Popen(
                args,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
                cwd=Path.home(),
                creationflags=HIDDEN,
            )
        except (OSError, ValueError) as exc:
            raise CodexError("unavailable") from exc
        self._reader = threading.Thread(target=self._receive, name="codex-stdio", daemon=True)
        self._reader.start()
        try:
            result = self._request(
                "initialize",
                {
                    "clientInfo": {"name": "codex_orbit", "version": VERSION, "title": "Codex Orbit"},
                    "capabilities": {"experimentalApi": True},
                },
                timeout=16,
            )
            reported = result.get("codexHome")
            if reported and os.path.normcase(pathstr(reported)) != os.path.normcase(pathstr(str(home))):
                raise CodexError("wrongHome")
            self._send({"method": "initialized"})
        except BaseException:
            self.close()
            raise

    def _send(self, message: dict):
        with self._send_lock:
            stream = self.process.stdin
            if self.closing.is_set() or not stream or self.process.poll() is not None:
                raise CodexError("unavailable")
            try:
                stream.write((json.dumps(message, separators=(",", ":")) + "\n").encode("utf8"))
                stream.flush()
            except (ValueError, OSError) as exc:
                raise CodexError("unavailable") from exc

    def _receive(self):
        stream = self.process.stdout
        assert stream is not None
        try:
            while not self.closing.is_set():
                line = stream.readline(MAX_LINE + 1)
                if not line or len(line) > MAX_LINE:
                    break
                try:
                    data = json.loads(line)
                    if not isinstance(data, dict):
                        continue
                except (ValueError, RecursionError):
                    continue
                if "method" not in data:
                    if "id" in data:
                        self._replies.put_nowait(data)
                    continue
                if "id" in data:
                    # We do not grant permissions, execute tools or act on any host request.
                    self._send(
                        {"id": data["id"], "error": {"code": -32601, "message": "Unsupported in Orbit"}}
                    )
                elif data["method"] == "account/login/completed":
                    p = data.get("params") or {}
                    if isinstance(p, dict) and isinstance(p.get("loginId"), str):
                        self._logins.put_nowait((p["loginId"], p.get("success") is True))
                elif data["method"] == "account/updated":
                    self.updated.set()
        except (queue.Full, CodexError, ValueError, OSError):
            pass
        finally:
            try:
                self._replies.put_nowait(None)
            except queue.Full:
                pass

    def _request(self, method: str, params: dict, *, timeout=12) -> dict:
        if method not in ALLOWED:
            raise CodexError("unsupported")
        with self._operation:
            self._counter += 1
            mid = self._counter
            self._send({"id": mid, "method": method, "params": params})
            deadline = time.monotonic() + timeout
            while (left := deadline - time.monotonic()) > 0:
                try:
                    data = self._replies.get(timeout=left)
                except queue.Empty:
                    break
                if data is None:
                    raise CodexError("unavailable")
                if data.get("id") != mid:
                    continue
                if (err := data.get("error")) is not None:
                    if isinstance(err, dict) and err.get("code") in (-32601, -32602):
                        raise CodexError("upgrade")
                    raise CodexError("loginFailed" if method.startswith("account/login/") else "unavailable")
                response = data.get("result")
                if not isinstance(response, dict):
                    raise CodexError("upgrade")
                return response
            raise CodexError("timeout")

    def identity(self) -> Identity:
        return Identity.read(self._request("account/read", {"refreshToken": False}, timeout=18))

    def _ids(self, method: str, params: dict) -> set[str]:
        values, seen = set(), set()
        cursor = None
        # Bound work even if a damaged local server returns a cyclic or unbounded cursor.
        for _ in range(1000):
            data = self._request(method, {**params, "limit": 100, "cursor": cursor})
            rows = data.get("data")
            if not isinstance(rows, list):
                raise CodexError("upgrade")
            for row in rows:
                if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"]:
                    if row.get("attachedToThreadId") or row.get("agentRole") or row.get("ephemeral"):
                        continue
                    values.add(key(row["id"]))
            cursor = data.get("nextCursor")
            if not cursor:
                return values
            if not isinstance(cursor, str) or cursor in seen or self.closing.is_set():
                break
            seen.add(cursor)
        raise CodexError("unavailable")

    def scope(self) -> Scope:
        if self.ephemeral:
            raise CodexError("unsupported")
        identity = self.identity()
        # Initialization can itself publish account/updated. This read establishes
        # the identity for the whole enumeration, with a second read at the end.
        self.updated.clear()
        threads = set()
        for archived in (False, True):
            threads.update(
                self._ids(
                    "thread/list",
                    {
                        "currentAccountOnly": True,
                        "useStateDbOnly": True,
                        "archived": archived,
                        "modelProviders": [],
                        "sourceKinds": ["cli", "vscode", "appServer", "exec", "unknown"],
                    },
                )
            )
        try:
            projects = frozenset(self._ids("project/list", {}))
        except CodexError as exc:
            if exc.code != "upgrade":
                raise
            # Project enumeration is experimental and absent in some clients.
            projects = None
        if self.updated.is_set() or self.identity().principal != identity.principal:
            raise CodexError("changed")
        return Scope(identity, frozenset(threads), projects)

    def begin_login(self, *, device=False) -> Login:
        args = (
            {"type": "chatgptDeviceCode"}
            if device
            else {"type": "chatgpt", "useHostedLoginSuccessPage": True, "appBrand": "codex"}
        )
        return Login.validate(self._request("account/login/start", args, timeout=30), device)

    def login_result(self, login: Login) -> bool | None:
        while True:
            try:
                request_id, success = self._logins.get_nowait()
            except queue.Empty:
                return None
            if request_id == login.id:
                return success

    def cancel_login(self, login: Login) -> bool:
        reply = self._request("account/login/cancel", {"loginId": login.id}, timeout=4)
        return reply.get("status") == "canceled"

    @property
    def alive(self) -> bool:
        return self.process.poll() is None and self._reader.is_alive() and not self.closing.is_set()

    def close(self):
        if self.closing.is_set():
            return
        self.closing.set()
        if self.process.stdin:
            try:
                self.process.stdin.close()
            except OSError:
                pass
        try:
            self.process.wait(1.2)
        except subprocess.TimeoutExpired:
            try:
                self.process.terminate()
                self.process.wait(2)
            except (OSError, subprocess.TimeoutExpired):
                self.process.kill()
                self.process.wait(2)
        self._reader.join(timeout=1)
        if self.process.stdout and not self._reader.is_alive():
            self.process.stdout.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
