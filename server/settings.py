"""Per-Windows-user settings. Never persist credentials, addresses, email or task data."""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
import time
from dataclasses import asdict, dataclass, replace
from pathlib import Path

from .media import key

ID = re.compile(r"^[0-9a-f]{24}$")
REMOTE_MODES = frozenset({"device", "chatgpt"})


DAY = 86_400_000
MAX_TRUST = 256
RIGHTS = frozenset({"execute", "interrupt", "approve"})


@dataclass(frozen=True, repr=False)
class DesktopTrust:
    """A policy, never a login, active lease, command, or approval."""

    id: str
    device: str
    mode: str
    root: str
    rights: tuple[str, ...]
    created: int
    until: int
    automatic: bool = False
    paused: bool = False
    pin: str = ""
    attempted: bool = False

    def stored(self):
        row = asdict(self)
        # Leave manual trust records readable by existing installations.
        if not self.automatic:
            for k in ("automatic", "paused", "pin", "attempted"):
                row.pop(k)
        return row

    @classmethod
    def load(cls, value, devices):
        base = {
            "id",
            "device",
            "mode",
            "root",
            "rights",
            "created",
            "until",
        }
        extra = {"automatic", "paused", "pin", "attempted"}
        if not isinstance(value, dict) or set(value) not in (base, base | extra):
            return None
        item = cls(**value)
        if "automatic" in value and (
            item.automatic is not True
            or type(item.paused) is not bool
            or type(item.attempted) is not bool
            or not isinstance(item.pin, str)
            or item.pin
            and not ID.fullmatch(item.pin)
            or item.attempted
            and not item.pin
        ):
            return None
        if (
            not all(isinstance(s, str) and ID.fullmatch(s) for s in (item.id, item.device, item.root))
            or item.device not in devices
            or devices[item.device] != item.mode
            or type(item.created) is not int
            or type(item.until) is not int
            or item.until - item.created not in (30 * DAY, 90 * DAY)
            or not isinstance(item.rights, list)
            or not 1 <= len(item.rights) <= len(RIGHTS)
            or "execute" not in item.rights
            or any(not isinstance(r, str) or r not in RIGHTS for r in item.rights)
            or len(set(item.rights)) != len(item.rights)
        ):
            return None
        return cls(**(value | {"rights": tuple(item.rights)}))

    def active(self):
        return self.created <= int(time.time() * 1000) < self.until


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
        self._trust: dict[str, DesktopTrust] = {}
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
        self._trust = {}
        self.failed = False
        try:
            if not current or current[1] > 256 * 1024:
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
            saved = data.get("desktopTrust")
            if isinstance(saved, dict) and len(saved) <= MAX_TRUST:
                self._trust = {
                    pid: rule
                    for pid, value in saved.items()
                    if ID.fullmatch(pid) and (rule := DesktopTrust.load(value, devices))
                }
        except (ValueError, OSError, RecursionError, TypeError):
            # Never broaden permissions in response to a damaged settings file.
            self._linked = False
            self._owner = ""
            self._devices = {}
            self.failed = True

    def _commit(self, linked: bool, owner: str, devices: dict[str, str], trust=None):
        trust = trust or {}
        if self.path:
            parent = self.path.parent
            parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            prefs = {"format": 1, "linked": linked, "owner": owner, "devices": devices}
            if trust:
                prefs["desktopTrust"] = {pid: item.stored() for pid, item in trust.items()}
            body = json.dumps(prefs, sort_keys=True)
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
        self._trust = trust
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

    def trusted(self, owner: str) -> dict[str, DesktopTrust]:
        with self._lock:
            self._refresh()
            if not self._linked or self._owner != owner:
                return {}
            return {pid: rule for pid, rule in self._trust.items() if rule.active()}

    def change_trust(self, owner, project, previous, replacement=None):
        # Compare and replace one project under the same lock as device changes.
        with self._lock:
            rules = self.trusted(owner)
            if (
                not self._linked
                or not owner
                or owner != self._owner
                or not ID.fullmatch(project)
                or rules.get(project) != previous
            ):
                raise ValueError("设备信任已变化，请刷新后重试。")
            if replacement is None:
                rules.pop(project, None)
            else:
                if self._devices.get(replacement.device) != replacement.mode or not replacement.active():
                    raise ValueError("设备验证已变化，请重新核对。")
                rules[project] = replacement
                if len(rules) > MAX_TRUST:
                    raise ValueError(f"最多可记住 {MAX_TRUST} 个项目，请先撤销不再使用的设备信任。")
            self._commit(True, owner, self._devices, rules)

    def add_trust(self, owner, expected, additions):
        """Publish one reviewed batch, without overwriting another project's policy."""
        with self._lock:
            rules = self.trusted(owner)
            if (
                not self._linked
                or not owner
                or owner != self._owner
                or rules != expected
                or not additions
                or len(rules) + len(additions) > MAX_TRUST
                or any(
                    project in rules
                    or not ID.fullmatch(project)
                    or not rule.active()
                    or self._devices.get(rule.device) != rule.mode
                    for project, rule in additions.items()
                )
            ):
                raise ValueError("信任范围或设备已变化，请重新核对。")
            self._commit(True, owner, self._devices, rules | additions)

    def edit_trust(self, owner, device, expected, changes, *, generation=None):
        """Compare the full reviewed snapshot and commit all replacements together."""
        with self._lock:
            rules = self.trusted(owner)
            if (
                not changes
                or not self._linked
                or not owner
                or owner != self._owner
                or rules != expected
                or generation is not None
                and self._generation != generation
            ):
                raise ValueError("设备信任已变化，请刷新后重试。")
            for project, new in changes.items():
                old = rules.get(project)
                if not old or old.device != device or self._devices.get(device) != old.mode:
                    raise ValueError("项目或设备授权已变化，请重新核对。")
                if new is None:
                    del rules[project]
                    continue
                # Only the id and either the validity period or a subset of
                # existing rights may change. Never replace a root, pin or mode.
                if not ID.fullmatch(new.id) or new.id == old.id or not new.active():
                    raise ValueError("请重新核对设备信任。")
                if new.until > old.until:
                    if new.until - new.created not in (30 * DAY, 90 * DAY):
                        raise ValueError("请选择有效的信任期限。")
                    allowed = replace(old, id=new.id, created=new.created, until=new.until)
                else:
                    rights = tuple(r for r in old.rights if r in new.rights)
                    if "execute" not in rights or rights == old.rights:
                        raise ValueError("请选择要移除的权限。")
                    allowed = replace(old, id=new.id, rights=rights)
                if new != allowed:
                    raise ValueError("请重新核对设备信任的变更范围。")
                rules[project] = new
            self._commit(True, owner, self._devices, rules)

    def _except_device(self, owner, device):
        if self._owner != owner:
            return {}
        return {pid: item for pid, item in self._trust.items() if item.device != device and item.active()}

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
            self._commit(True, owner, updated, self._except_device(owner, device))

    def revoke(self, device: str):
        with self._lock:
            self._refresh()
            if device in self._devices:
                items = self._devices.copy()
                items.pop(device)
                self._commit(
                    self._linked,
                    self._owner if items else "",
                    items,
                    self._except_device(self._owner, device),
                )
