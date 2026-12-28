"""Account linkage, login lifecycle and freshness checks for the desktop host."""

from __future__ import annotations

import contextlib
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .codex import CodexError, CodexProcess, Login, Scope
from .native import InvalidRuntime, locate
from .settings import Settings

LOGIN_TTL = 300
CHECK_AGAIN = 4
MAX_AGE = 32


def credential_revision(home: Path):
    """Watch only filesystem metadata, never read credentials or parse a token."""
    try:
        info = (home / "auth.json").stat()
        return (info.st_ino, info.st_size, info.st_mtime_ns)
    except FileNotFoundError:
        return ()
    except OSError:
        return None


class Accounts:
    def __init__(self, home: Path, settings: Settings, *, factory: Callable[[], CodexProcess] | None = None):
        self.home = home.resolve()
        self.settings = settings
        self._factory = factory
        self._mutex = threading.RLock()
        self._operation = threading.Lock()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._worker: threading.Thread | None = None
        self._client: CodexProcess | None = None
        self._scope: Scope | None = None
        self._checked = -100.0
        self._revision = None
        self._login: Login | None = None
        self._expires = 0.0
        self._phase = "checking" if settings.linked else "unlinked"
        self._notice = ""
        self._last_interest = time.monotonic()

    def start(self):
        if self._worker:
            return
        self._worker = threading.Thread(target=self._run, daemon=True, name="codex-account")
        self._worker.start()

    def _set(self, phase: str, scope: Scope | None = None):
        with self._mutex:
            self._phase = phase
            self._scope = scope
            self._checked = time.monotonic()

    def _drop(self):
        proc = self._client
        self._client = None
        if proc:
            with contextlib.suppress(OSError, RuntimeError, TimeoutError):
                proc.close()

    def _connect(self, *, signing_in=False) -> CodexProcess:
        if self._client and self._client.alive:
            return self._client
        self._drop()
        if self._stop.is_set():
            raise CodexError()
        if self._factory:
            self._client = self._factory()
        else:
            # An untouched profile has no credentials to refresh. Avoid hashing
            # the large server on each idle check while the login page is open.
            if not signing_in and self._phase == "signedOut" and not self.home.is_dir():
                raise CodexError("signedOut")
            # Recheck on process start, including after a cancelled login or an upgrade.
            try:
                executable = locate("codex")
            except InvalidRuntime as exc:
                raise CodexError("invalidRuntime") from exc
            if not executable:
                raise CodexError("missing")
            if not self.home.is_dir() and not signing_in:
                raise CodexError("signedOut")
            if signing_in:
                self.home.mkdir(exist_ok=True, parents=True, mode=0o700)
            self._client = CodexProcess(executable, self.home)
        return self._client

    def _finish(self, notice: str):
        with self._mutex:
            self._login = None
            self._expires = 0.0
            self._notice = notice
            self._set("checking")

    def _check_login(self):
        login = self._login
        if not login:
            return
        if not self._client or not self._client.alive:
            self._finish("loginFailed")
            self._drop()
            return
        verdict = self._client.login_result(login)
        if verdict is not None:
            self._finish("loginComplete" if verdict else "loginFailed")
            if not verdict:
                self._drop()
        elif time.monotonic() >= self._expires:
            with contextlib.suppress(CodexError):
                self._client.cancel_login(login)
            self._finish("loginExpired")
            self._drop()

    def _check(self):
        if not self.settings.linked:
            self._set("unlinked")
            self._drop()
            return
        self._check_login()
        if self._login:
            return
        try:
            rev = credential_revision(self.home)
            if rev is None:
                raise CodexError("unavailable")
            if self._revision is not None and self._revision != rev:
                self._set("checking")
                self._drop()
            self._revision = rev
            proc = self._connect()
            value = proc.scope()
            if rev != credential_revision(self.home) or proc.updated.is_set():
                raise CodexError("changed")
            self.settings.switch_owner(value.principal)
            self._set("ready", value)
        except CodexError as exc:
            if exc.code in ("signedOut", "otherAuth"):
                self.settings.clear_devices()
            self._set("checking" if exc.code == "changed" else exc.code)
            if exc.code not in ("signedOut", "otherAuth"):
                self._drop()
        except (OSError, ValueError, TypeError, AttributeError):
            self._set("unavailable")
            self._drop()

    def check(self):
        with self._operation:
            self._check()

    def _run(self):
        try:
            while not self._stop.is_set():
                self._wake.clear()
                try:
                    self.check()
                except Exception:
                    self._set("unavailable")
                with self._mutex:
                    phase = self._phase
                delay = {
                    "login": 0.45,
                    "checking": 0.7,
                    "ready": CHECK_AGAIN if time.monotonic() - self._last_interest < 45 else 14,
                    "unlinked": 60,
                    "missing": 45,
                    "invalidRuntime": 60,
                    "signedOut": 8,
                    "otherAuth": 12,
                    "upgrade": 45,
                }.get(phase, 12)
                self._wake.wait(delay)
        finally:
            with self._operation:
                if self._client and self._login:
                    with contextlib.suppress(CodexError):
                        self._client.cancel_login(self._login)
                self._drop()

    def current(self) -> Scope | None:
        with self._mutex:
            scope = self._scope
            if scope and not self.settings.linked:
                self._set("unlinked")
                self._wake.set()
                return None
            if scope and (
                not self._client
                or not self._client.alive
                or self._client.updated.is_set()
                or time.monotonic() - self._checked > MAX_AGE
                or self._revision != credential_revision(self.home)
            ):
                self._set("checking")
                self._wake.set()
                return None
            return scope

    def interest(self):
        self._last_interest = time.monotonic()
        with self._mutex:
            if (self._phase == "unlinked" and self.settings.linked) or (
                self._last_interest - self._checked > CHECK_AGAIN and self._phase == "ready"
            ):
                self._wake.set()

    def info(self) -> dict:
        self.interest()
        with self._mutex:
            value = self.current()
            data = {"state": self._phase, "notice": self._notice}
            if self.settings.failed:
                data["notice"] = "preferences"
            if value:
                data.update(
                    label=value.identity.label,
                    plan=value.identity.plan,
                    workspace=value.identity.workspace,
                    stamp=value.stamp,
                )
            if self._login:
                data["login"] = {
                    "mode": self._login.mode,
                    "expires": int((time.time() + max(0, self._expires - time.monotonic())) * 1000),
                }
            return data

    def request_check(self):
        self._wake.set()

    def begin(self, device: bool, *, replace: bool = False):
        if not self._operation.acquire(timeout=3):
            raise CodexError("busy")
        try:
            with self._mutex:
                if self._login:
                    raise CodexError("busy")
                if not self.settings.linked or self._phase in ("unlinked", "checking"):
                    raise CodexError("busy")
                if not replace and self._phase not in ("signedOut",):
                    raise CodexError("confirmation")
                self._notice = ""
                self._set("login")
            try:
                self.settings.clear_devices()
                proc = self._connect(signing_in=True)
                if not replace:
                    try:
                        proc.identity()
                    except CodexError as exc:
                        if exc.code != "signedOut":
                            raise
                    else:
                        raise CodexError("confirmation")
                login = proc.begin_login(device=device)
                with self._mutex:
                    self._login = login
                    self._expires = time.monotonic() + LOGIN_TTL
                reply = {
                    "mode": login.mode,
                    "url": login.url,
                    "expires": int((time.time() + LOGIN_TTL) * 1000),
                }
                if device:
                    reply["code"] = login.code
                return reply
            except (CodexError, ValueError, OSError):
                self._finish("loginFailed")
                self._drop()
                raise
            finally:
                self._wake.set()
        finally:
            self._operation.release()

    def cancel(self):
        with self._operation:
            if self._login and self._client:
                with contextlib.suppress(CodexError):
                    self._client.cancel_login(self._login)
                self._finish("loginCancelled")
                self._drop()
        self._wake.set()

    def connect(self, linked: bool):
        """Detach the dashboard without logging out of Codex or clearing source data."""
        with self._operation:
            self.settings.link(linked)
            if self._client and self._login:
                with contextlib.suppress(CodexError):
                    self._client.cancel_login(self._login)
            self._finish("")
            self._set("checking" if linked else "unlinked")
            self._drop()
        self._wake.set()

    def close(self):
        self._stop.set()
        self._wake.set()
        if self._worker:
            self._worker.join(timeout=3)
        if self._client:
            self._drop()
