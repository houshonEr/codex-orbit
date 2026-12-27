"""Per-Windows-user settings. Never persist credentials, addresses, email or task data."""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from pathlib import Path

from .media import key

ID = re.compile(r"^[0-9a-f]{24}$")
REMOTE_MODES = frozenset({"device", "chatgpt"})


def revision(path: Path):
    try:
        st = path.stat()
        return st.st_ino, st.st_size, st.st_mtime_ns
    except FileNotFoundError:
        return ()
    except OSError:
        return None


def settings_path(home: Path) -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData/Local")
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "CodexOrbit" / (key("codex-home", os.path.normcase(str(home.resolve()))) + ".json")


class Settings:
    """The in-memory backend (path=None) is used by test servers."""

    def __init__(self, path: Path | None = None):
        self.path = path
        self._lock = threading.RLock()
        self._linked = True
        self._owner = ""
        self._devices: dict[str, str] = {}
        self._seen = ()
        self._generation = 0
        self.failed = False
        self._refresh()

    def _refresh(self):
        # Instances on different ports can share a profile. Observe revocation
        # before every permission decision, including sessions already in use.
        if not self.path:
            return
        current = revision(self.path)
        if current is not None and current == self._seen:
            return
        self._seen = current
        self._generation += 1
        self._linked = False
        self._owner = ""
        self._devices = {}
        self.failed = False
        try:
            if not current or current[1] > 16384:
                raise ValueError
            data = json.loads(self.path.read_text(encoding="utf8"))
            if (
                not isinstance(data, dict)
                or data.get("format") != 1
                or not isinstance(data.get("linked"), bool)
                or revision(self.path) != current
            ):
                raise ValueError
            self._linked = data["linked"]
            owner = data.get("owner")
            devices = data.get("devices")
            if not self._linked or not owner:
                return
            if (
                not isinstance(owner, str)
                or not ID.fullmatch(owner)
                or not isinstance(devices, dict)
                or len(devices) > 24
            ):
                raise ValueError
            if any(
                not ID.fullmatch(k) or not isinstance(v, str) or v not in REMOTE_MODES
                for k, v in devices.items()
            ):
                raise ValueError
            self._owner = owner
            self._devices = devices
        except (ValueError, OSError, RecursionError, TypeError):
            # Never broaden permissions in response to a damaged settings file.
            self._linked = False
            self._owner = ""
            self._devices = {}
            self.failed = True

    def _commit(self, linked: bool, owner: str, devices: dict[str, str]):
        if self.path:
            parent = self.path.parent
            parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            body = json.dumps(
                {"format": 1, "linked": linked, "owner": owner, "devices": devices}, sort_keys=True
            )
            tmp = None
            try:
                with tempfile.NamedTemporaryFile(
                    "w", dir=parent, prefix=".prefs-", suffix=".tmp", encoding="utf8", delete=False
                ) as f:
                    tmp = Path(f.name)
                    f.write(body)
                    f.flush()
                    os.fsync(f.fileno())
                written = revision(tmp)
                if not written or self._seen is None or revision(self.path) != self._seen:
                    self._refresh()
                    raise OSError("Changed device preferences")
                os.replace(tmp, self.path)
                self._seen = written
            finally:
                if tmp and tmp.exists():
                    tmp.unlink(missing_ok=True)
        self._linked, self._owner, self._devices = linked, owner, dict(devices)
        self.failed = False

    @property
    def linked(self) -> bool:
        with self._lock:
            self._refresh()
            return self._linked

    def link(self, enabled: bool):
        with self._lock:
            self._refresh()
            if self._linked != enabled or self.failed:
                self._commit(enabled, "", {})

    def policy(self, owner: str) -> tuple[int, dict[str, str]]:
        with self._lock:
            self._refresh()
            valid = self._linked and owner and self._owner == owner
            return self._generation, dict(self._devices) if valid else {}

    def devices(self, owner: str) -> dict[str, str]:
        return self.policy(owner)[1]

    def clear_devices(self):
        with self._lock:
            self._refresh()
            if self._owner or self._devices:
                self._commit(self._linked, "", {})

    def switch_owner(self, owner: str):
        with self._lock:
            self._refresh()
            if self._owner and self._owner != owner:
                self._commit(self._linked, "", {})

    def grant(self, owner: str, device: str, mode: str):
        with self._lock:
            self._refresh()
            if (
                not self._linked
                or not ID.fullmatch(owner)
                or not ID.fullmatch(device)
                or mode not in REMOTE_MODES
            ):
                raise ValueError("invalid device settings")
            updated = self._devices.copy() if self._owner == owner else {}
            updated[device] = mode
            if len(updated) > 24:
                raise ValueError("too many devices")
            self._commit(True, owner, updated)

    def revoke(self, device: str):
        with self._lock:
            self._refresh()
            if device in self._devices:
                items = self._devices.copy()
                items.pop(device)
                self._commit(self._linked, self._owner if items else "", items)
