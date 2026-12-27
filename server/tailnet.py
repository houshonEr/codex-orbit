"""Read-only Tailscale identity checks for a private network listener.

No change to Tailscale's preferences, ACLs, DNS, certificates, Serve or Funnel.
The origin of a request is always its TCP peer; forwarding headers are ignored.
"""

from __future__ import annotations

import ipaddress
import json
import re
import subprocess
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from .media import key
from .native import HIDDEN, child_environment, locate
from .text import clean, shorten

CGNAT = ipaddress.ip_network("100.64.0.0/10")
STATUS_TTL = 6.0
WHOIS_TTL = 1.5


def tail_address(ip: str) -> bool:
    try:
        return isinstance(ip, str) and ipaddress.IPv4Address(ip) in CGNAT
    except ValueError:
        return False


def _safe_id(data: object):
    return isinstance(data, str) and bool(re.fullmatch(r"[A-Za-z0-9:_-]{1,128}", data))


def _active_key(node: dict) -> bool:
    if node.get("Expired") or node.get("Tags") or node.get("ShareeNode"):
        return False
    until = node.get("KeyExpiry")
    if not until or isinstance(until, str) and until.startswith("0001-01-01T"):
        # A zero time represents disabled expiry in Tailscale's Go structs.
        return True
    try:
        return datetime.fromisoformat(until).timestamp() > time.time()
    except (OSError, TypeError, ValueError, OverflowError):
        return False


def _ipv4(node: dict) -> str:
    return next((ip for ip in node.get("TailscaleIPs") or [] if tail_address(ip)), "")


def _label(name: object, default: str) -> str:
    if not isinstance(name, str):
        return default
    text = "".join(ch for ch in name if ch.isprintable()).strip()
    return shorten(clean(text), 42) or default


@dataclass(frozen=True)
class Peer:
    id: str
    name: str
    os: str
    online: bool
    ip: str = field(repr=False)
    node: str = field(repr=False)
    owner: int = field(repr=False)

    @property
    def phone(self) -> bool:
        return self.os.casefold() in ("ios", "android", "ipados")

    def public(self):
        return {"id": self.id, "name": self.name, "os": self.os, "online": self.online, "phone": self.phone}


@dataclass(frozen=True)
class Network:
    state: str
    ip: str = ""
    dns: str = ""
    peers: tuple[Peer, ...] = ()
    host: str = field(default="", repr=False)

    def by_id(self, id: str) -> Peer | None:
        return next((p for p in self.peers if p.id == id), None)

    def by_ip(self, addr: str) -> Peer | None:
        return next((p for p in self.peers if p.ip == addr), None)


def parse_status(data: dict) -> Network:
    if not isinstance(data, dict) or data.get("BackendState") != "Running":
        return Network("offline")
    me = data.get("Self") or {}
    if not isinstance(me, dict) or not me.get("Online") or me.get("InNetworkMap") is False:
        return Network("offline")
    if (
        not _active_key(me)
        or not _safe_id(me.get("ID"))
        or not me.get("UserID")
        or type(me["UserID"]) is not int
    ):
        return Network("identity")
    ip = _ipv4(me)
    if not ip or ip not in (data.get("TailscaleIPs") or []) or data.get("TUN") is False:
        return Network("adapter")
    peers = []
    seen = set()
    for remote in (data.get("Peer") or {}).values():
        if not isinstance(remote, dict) or remote.get("InNetworkMap") is False:
            continue
        if remote.get("UserID") != me["UserID"] or not _active_key(remote):
            continue
        node = remote.get("ID")
        ip4 = _ipv4(remote)
        if not _safe_id(node) or node == me["ID"] or not ip4 or ip4 == ip:
            continue
        if node in seen or ip4 in seen:
            return Network("identity")
        seen.update([node, ip4])
        # Re-enrolling either endpoint or changing tailnet profile requires approval again.
        peer_id = key("orbit-device-v1", me["ID"], str(me["UserID"]), node)
        name = _label(remote.get("HostName"), "我的设备")
        os = _label(remote.get("OS"), "其他")
        peers.append(Peer(peer_id, name, os, remote.get("Online") is True, ip4, node, me["UserID"]))
    dns = str(me.get("DNSName") or "").casefold().rstrip(".")
    if not (data.get("CurrentTailnet") or {}).get("MagicDNSEnabled") or not re.fullmatch(
        r"[a-z0-9.-]{1,242}\.ts\.net", dns
    ):
        dns = ""
    peers.sort(key=lambda p: (not p.phone, not p.online, p.name.casefold(), p.id))
    return Network("ready", ip, dns, tuple(peers), key("orbit-host", me["ID"], str(me["UserID"])))


def verified_identity(peer: Peer, data: dict) -> bool:
    """Require stable node, owner and the actual source IP to agree."""
    node = data.get("Node") or {}
    profile = data.get("UserProfile") or {}
    if not isinstance(node, dict) or not isinstance(profile, dict) or not _active_key(node):
        return False
    return (
        node.get("StableID") == peer.node
        and node.get("User") == peer.owner == profile.get("ID")
        and peer.ip + "/32" in (node.get("Addresses") or [])
        and not node.get("Sharer")
    )


class Tailnet:
    def __init__(self):
        self._mutex = threading.Lock()
        self._time = -100.0
        self._current = Network("offline")
        self._binary: Path | None = None
        self._identities: dict[str, tuple[float, bool]] = {}

    def _read(self, *args) -> dict:
        if not self._binary:
            raise FileNotFoundError()
        result = subprocess.run(
            [str(self._binary), *args],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=4,
            check=True,
            creationflags=HIDDEN,
            env=child_environment(),
        )
        if len(result.stdout) > 12 * 1024 * 1024:
            raise ValueError("oversized metadata")
        data = json.loads(result.stdout)
        if not isinstance(data, dict):
            raise ValueError("unavailable")
        return data

    def status(self, force=False) -> Network:
        with self._mutex:
            if not force and time.monotonic() - self._time < STATUS_TTL:
                return self._current
            if not self._binary or not self._binary.is_file():
                self._binary = locate("tailscale")
            state = Network("missing")
            if self._binary:
                try:
                    state = parse_status(self._read("status", "--json"))
                except (
                    OSError,
                    subprocess.SubprocessError,
                    ValueError,
                    TypeError,
                    AttributeError,
                    RecursionError,
                ):
                    state = Network("offline")
            if state != self._current:
                self._identities.clear()
            self._current = state
            self._time = time.monotonic()
            return state

    def verify(self, peer: Peer, port: int, *, force=False) -> bool:
        if not tail_address(peer.ip) or type(port) is not int or not 0 < port < 65536:
            return False
        with self._mutex:
            if self._current.by_ip(peer.ip) != peer or self._current.state != "ready":
                return False
            known = self._identities.get(peer.id)
            if not force and known and time.monotonic() - known[0] < WHOIS_TTL:
                return known[1]
            try:
                data = self._read("whois", "--json", "--proto=tcp", f"{peer.ip}:{port}")
                result = verified_identity(peer, data)
            except (
                OSError,
                subprocess.SubprocessError,
                ValueError,
                TypeError,
                AttributeError,
                RecursionError,
            ):
                result = False
            self._identities[peer.id] = (time.monotonic(), result)
            return result
