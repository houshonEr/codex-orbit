"""Explicitly approved devices on the owner's private Tailscale network."""

from __future__ import annotations

import math
import secrets
import threading
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from http.cookies import CookieError, SimpleCookie

from .accounts import Accounts
from .codex import Scope
from .pairing import SESSION_TTL
from .proof import DeviceProof
from .settings import ID, REMOTE_MODES
from .tailnet import Network, Peer, Tailnet

COOKIE = "orbit_remote"
MAX_PROOFS = 3


def label_devices(rows: list[dict]) -> None:
    """Number namesakes once on the computer, before filtering by approval."""

    def normalized(value):
        return " ".join(unicodedata.normalize("NFKC", value).casefold().split())

    groups: dict[str, list[dict]] = {}
    for row in rows:
        groups.setdefault(normalized(row["name"]), []).append(row)
    reserved = set(groups)
    for _, group in sorted(groups.items()):
        if len(group) == 1:
            continue
        rank = 0
        for row in sorted(group, key=lambda item: item["id"]):
            while True:
                rank += 1
                title = f"{row['name']} · 同名 {rank}"
                key = normalized(title)
                if key not in reserved:
                    break
            reserved.add(key)
            row["label"] = title


def approved_devices(info: dict) -> list[dict]:
    """Only the local UI receives this subset. Never include pending peers."""
    return [
        {k: p[k] for k in ("id", "name", "os", "label") if k in p}
        for p in info["devices"]
        if p["approved"] and not p.get("unavailable")
    ]


def expected_lease(fields: dict) -> tuple[str, int] | None:
    """An older client may omit both fields. Partial reviews are not valid."""
    if "expectedDevice" not in fields and "expectedUntil" not in fields:
        return None
    device = fields.pop("expectedDevice", None)
    until = fields.pop("expectedUntil", None)
    if not isinstance(device, str) or not device or type(until) is not int or until <= 0:
        raise ValueError("请重新核对设备和授权期限。")
    return device, until


def check_lease(expected: tuple[str, int] | None, lease) -> None:
    if expected and (not lease or (lease.grant.device, lease.until) != expected):
        raise ValueError("授权已变化，请重新核对设备和期限。")


class RemoteDenied(Exception):
    def __init__(self, code="denied"):
        super().__init__(code)
        self.code = code


def remote_token(raw: str | None) -> str:
    try:
        jar = SimpleCookie()
        jar.load(raw or "")
        return jar[COOKIE].value if COOKIE in jar else ""
    except (CookieError, KeyError, ValueError):
        return ""


def cookie(token: str, seconds: int = SESSION_TTL) -> str:
    return f"{COOKIE}={token}; Path=/; Max-Age={seconds if token else 0}; HttpOnly; SameSite=Strict"


@dataclass(frozen=True)
class Grant:
    """All fields are bound to every website session, including pending device grants."""

    principal: str = field(repr=False)
    device: str
    mode: str
    version: int


@dataclass(eq=False, repr=False, frozen=True)
class Viewer:
    # Session-local identity. Switch receipts still compare object identity.
    tag: str = field(default_factory=lambda: secrets.token_hex(16))


@dataclass
class Session:
    grant: Grant
    deadline: float
    viewer: Viewer = field(default_factory=Viewer, repr=False, compare=False)


@dataclass
class Pending:
    grant: Grant
    proof: DeviceProof


class Remote:
    def __init__(
        self,
        accounts: Accounts,
        net: Tailnet | None = None,
        proof_factory: Callable[[str], DeviceProof] = DeviceProof,
    ):
        self.accounts = accounts
        self.settings = accounts.settings
        self.net = net or Tailnet()
        self._create = proof_factory
        self._mutex = threading.RLock()
        self._sessions: dict[str, Session] = {}
        self._proofs: dict[str, Pending] = {}
        self._versions: dict[str, int] = {}
        self._last: dict[str, int] = {}
        self._attempt: dict[str, float] = {}
        self._principal = ""
        self._generation = 0

    def _expire(self):
        now = time.monotonic()
        self._sessions = {t: s for t, s in self._sessions.items() if s.deadline > now}
        for token, pending in list(self._proofs.items()):
            if pending.proof.deadline <= now:
                self._proofs.pop(token).proof.close()

    def _remove(self, device: str):
        self._versions[device] = self._versions.get(device, 0) + 1
        self._sessions = {t: s for t, s in self._sessions.items() if s.grant.device != device}
        for token, pending in list(self._proofs.items()):
            if pending.grant.device == device:
                self._proofs.pop(token).proof.close()
        self._last.pop(device, None)
        self._attempt.pop(device, None)

    def _reset(self):
        for p in self._proofs.values():
            p.proof.close()
        self._proofs.clear()
        self._sessions.clear()
        self._last.clear()
        self._attempt.clear()
        for device in self._versions:
            self._versions[device] += 1

    def suspend(self):
        with self._mutex:
            self._reset()
            self._principal = ""

    def disable(self):
        with self._mutex:
            self.settings.clear_devices()
            self._reset()

    def _active(self, scope: Scope | None):
        principal = scope.principal if scope else ""
        generation, policy = self.settings.policy(principal)
        if self._principal != principal or self._generation != generation:
            self._reset()
            self._principal = principal
            self._generation = generation
        self._expire()
        return policy

    def enabled(self) -> bool:
        with self._mutex:
            return bool(self._active(self.accounts.current()))

    def target(self) -> Network | None:
        """Called on startup, when preferences change, and while a device is enabled."""
        with self._mutex:
            devices = self._active(self.accounts.current())
        if not devices:
            return None
        network = self.net.status()
        if network.state != "ready" or not any(p.id in devices for p in network.peers):
            return None
        return network

    def info(self) -> dict:
        network = self.net.status()
        scope = self.accounts.current()
        with self._mutex:
            approved = self._active(scope)
            items = []
            for p in network.peers:
                mode = approved.get(p.id)
                items.append(
                    {
                        **p.public(),
                        "approved": bool(mode),
                        "mode": mode,
                        "lastUsed": self._last.get(p.id),
                        "sessions": sum(s.grant.device == p.id for s in self._sessions.values()),
                    }
                )
            for pid in sorted(set(approved) - {p.id for p in network.peers}):
                items.append(
                    {
                        "id": pid,
                        "name": "此前授权的设备",
                        "os": "暂时不可用",
                        "phone": False,
                        "approved": True,
                        "mode": approved[pid],
                        "unavailable": True,
                        "online": False,
                        "sessions": 0,
                    }
                )
            label_devices(items)
            return {
                "state": network.state,
                "devices": items,
                "enabled": bool(approved),
                "account": scope.stamp if scope else "",
                "approved": len(approved),
            }

    def approve(self, device: str, mode: str, view: str):
        if (
            not isinstance(device, str)
            or not ID.fullmatch(device)
            or not isinstance(mode, str)
            or mode not in REMOTE_MODES
        ):
            raise RemoteDenied("invalid")
        network = self.net.status(force=True)
        if network.state != "ready" or not network.by_id(device):
            raise RemoteDenied("missing")
        with self._mutex:
            scope = self.accounts.current()
            self._active(scope)
            if not scope or scope.stamp != view:
                raise RemoteDenied("account")
            self.settings.grant(scope.principal, device, mode)
            self._remove(device)

    def revoke(self, device: str):
        if not isinstance(device, str) or not ID.fullmatch(device):
            raise RemoteDenied("invalid")
        with self._mutex:
            self.settings.revoke(device)
            self._remove(device)

    def _grant(self, peer: Peer) -> Grant | None:
        scope = self.accounts.current()
        mode = self._active(scope).get(peer.id)
        if not scope or not mode:
            return None
        return Grant(scope.principal, peer.id, mode, self._versions.setdefault(peer.id, 0))

    def identify(self, ip: str, port: int, listener_ip: str, *, fresh=False) -> Grant | None:
        """Use the real socket address only, never a cookie or a forwarding header as identity."""
        network = self.net.status()
        if network.state != "ready" or network.ip != listener_ip:
            return None
        peer = network.by_ip(ip)
        if not peer:
            return None
        with self._mutex:
            grant = self._grant(peer)
        if not grant or not self.net.verify(peer, port, force=fresh):
            return None
        with self._mutex:
            return grant if self._grant(peer) == grant else None

    def _valid(self, grant: Grant) -> bool:
        scope = self.accounts.current()
        mode = self._active(scope).get(grant.device)
        return bool(
            scope
            and scope.principal == grant.principal
            and mode == grant.mode
            and self._versions.get(grant.device) == grant.version
        )

    def approved_grant(self, device: str) -> Grant | None:
        peer = self.net.status(force=True).by_id(device)
        with self._mutex:
            return self._grant(peer) if peer else None

    def bind_trust(self, grant: Grant, project, previous, replacement):
        with self._mutex:
            if not self._valid(grant):
                raise RemoteDenied()
            self.settings.change_trust(grant.principal, project, previous, replacement)

    def device_scope(self, principal, devices):
        with self._mutex:
            scope = self.accounts.current()
            if not scope or scope.principal != principal:
                raise RemoteDenied()
            modes = self._active(scope)
            return tuple(
                sorted(
                    (
                        item["id"],
                        item["name"],
                        item["os"],
                        item.get("label", ""),
                        modes.get(item["id"]),
                        self._versions.get(item["id"], 0),
                    )
                    for item in devices
                )
            )

    def bind_projects(self, grant: Grant, expected, additions):
        with self._mutex:
            if not self._valid(grant) or any(
                rule.device != grant.device or rule.mode != grant.mode for rule in additions.values()
            ):
                raise RemoteDenied()
            self.settings.add_trust(grant.principal, expected, additions)

    def management_scope(self, scope, devices):
        """Include offline approvals so local revocation never needs a live peer."""
        with self._mutex:
            if not scope or self.accounts.current() != scope:
                raise RemoteDenied()
            listed = self.device_scope(scope.principal, devices)
            modes = self._active(scope)
            versions = tuple(sorted((d, mode, self._versions.get(d, 0)) for d, mode in modes.items()))
            return self._generation, listed, versions

    def edit_projects(self, scope, devices, reviewed, device, expected, changes, approved):
        with self._mutex:
            if self.management_scope(scope, devices) != reviewed:
                raise RemoteDenied()
            extending = any(new and new.until > expected[pid].until for pid, new in changes.items())
            if extending and (
                not approved
                or approved.principal != scope.principal
                or approved.device != device
                or not any(d["id"] == device for d in devices)
                or not self._valid(approved)
            ):
                raise RemoteDenied()
            self.settings.edit_trust(scope.principal, device, expected, changes, generation=reviewed[0])

    def valid_grant(self, grant: Grant) -> bool:
        with self._mutex:
            return self._valid(grant)

    def matches_upgrade_snapshot(self, grant: Grant) -> bool:
        """Advisory upgrade check only. _active() may expire sessions or close proofs."""
        if not self._mutex.acquire(False):
            return False
        try:
            generation, devices = self.settings.policy(grant.principal)
            return (
                self._principal == grant.principal
                and self._generation == generation
                and self._versions.get(grant.device) == grant.version
                and devices.get(grant.device) == grant.mode
            )
        finally:
            self._mutex.release()

    def authenticated(self, grant: Grant, raw_cookie: str | None) -> bool:
        return self.viewer(grant, raw_cookie) is not None

    def _current_session(self, grant: Grant, raw_cookie: str | None) -> Session | None:
        # Caller holds the lock. _valid also expires stale sessions.
        if not self._valid(grant):
            return None
        session = self._sessions.get(remote_token(raw_cookie))
        return session if session and session.grant == grant else None

    def viewer(self, grant: Grant, raw_cookie: str | None) -> Viewer | None:
        """Identity for session-local UI state. This marker cannot authorize any request."""
        with self._mutex:
            session = self._current_session(grant, raw_cookie)
            if session:
                self._last[grant.device] = int(time.time() * 1000)
                return session.viewer
            return None

    def session_minutes(self, grant: Grant, raw_cookie: str | None) -> int | None:
        """Advisory display for this verified browser only. Never refresh its deadline."""
        with self._mutex:
            session = self._current_session(grant, raw_cookie)
            if not session:
                return None
            left = session.deadline - time.monotonic()
            return math.ceil(left / 60) if left > 0 else None

    def _login(self, grant: Grant):
        # Bound the number of open sessions per device, evict the oldest first.
        same = [t for t, s in self._sessions.items() if s.grant.device == grant.device]
        for token in same[:-5]:
            self._sessions.pop(token)
        token = secrets.token_urlsafe(32)
        self._sessions[token] = Session(grant, time.monotonic() + SESSION_TTL)
        self._last[grant.device] = int(time.time() * 1000)
        return {"state": "ready"}, cookie(token)

    def begin(self, grant: Grant, method: str, raw_cookie: str | None):
        with self._mutex:
            if not self._valid(grant) or method not in ("device", "chatgpt"):
                raise RemoteDenied()
            if method == "device" and grant.mode != "device":
                raise RemoteDenied("proof")
            self.logout(grant, raw_cookie)
            if method == "device":
                return self._login(grant)
            if (
                len(self._proofs) >= MAX_PROOFS
                or time.monotonic() - self._attempt.get(grant.device, -100) < 8
            ):
                raise RemoteDenied("busy")
            if any(p.grant.device == grant.device for p in self._proofs.values()):
                raise RemoteDenied("busy")
            self._attempt[grant.device] = time.monotonic()
            proof = self._create(grant.principal)
            token = secrets.token_urlsafe(32)
            self._proofs[token] = Pending(grant, proof)
            proof.start()
            return {"state": "starting"}, cookie(token, 360)

    def has_pending(self, grant: Grant, raw_cookie: str | None) -> bool:
        """A mobile browser can reclaim a tab while the user is on the login page."""
        token = remote_token(raw_cookie)
        with self._mutex:
            if not self._valid(grant):
                return False
            pending = self._proofs.get(token)
            return bool(pending and pending.grant == grant)

    def poll(self, grant: Grant, raw_cookie: str | None):
        token = remote_token(raw_cookie)
        with self._mutex:
            if not self._valid(grant):
                raise RemoteDenied()
            pending = self._proofs.get(token)
            if not pending or pending.grant != grant:
                # Another tab may have just exchanged the pending cookie. A delayed
                # response must not overwrite that new session in the shared cookie jar.
                if self.authenticated(grant, raw_cookie):
                    return {"state": "ready"}, None
                return {"state": "expired"}, None
            result = pending.proof.status()
            if result.get("state") in ("starting", "waiting"):
                return result, None
            self._proofs.pop(token).proof.close()
            if result.get("state") == "verified" and self._valid(grant):
                return self._login(grant)
            return {"state": "mismatch" if result.get("state") == "mismatch" else "failed"}, cookie("")

    def logout(self, grant: Grant, raw_cookie: str | None):
        token = remote_token(raw_cookie)
        with self._mutex:
            pending = self._proofs.get(token)
            if pending and pending.grant == grant:
                self._proofs.pop(token).proof.close()
            session = self._sessions.get(token)
            if session and session.grant == grant:
                self._sessions.pop(token)
