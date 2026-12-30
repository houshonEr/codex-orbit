"""Local management of existing desktop trust. Called with Control.lock held."""

from __future__ import annotations

import re
import secrets
import time
from dataclasses import replace

from .auto_desktop import Offer
from .codex import CodexError
from .control_target import project_identity
from .relay import ms
from .remote import RemoteDenied
from .settings import DAY, ID, MAX_TRUST

FIELDS = {"ticket", "projects", "action", "days", "remove", "confirm", "device"}


def check_manage(fields):
    if not isinstance(fields, dict) or fields.keys() != FIELDS:
        raise ValueError("请检查设备信任参数。")
    projects, remove = fields["projects"], fields["remove"]
    action, days = fields["action"], fields["days"]
    if (
        fields["confirm"] is not True
        or not isinstance(fields["ticket"], str)
        or not re.fullmatch("[0-9a-f]{32}", fields["ticket"])
        or not isinstance(fields["device"], str)
        or not ID.fullmatch(fields["device"])
        or not isinstance(projects, list)
        or not 1 <= len(projects) <= MAX_TRUST
        or not all(isinstance(p, str) and ID.fullmatch(p) for p in projects)
        or len(set(projects)) != len(projects)
        or action not in ("renew", "restrict", "revoke")
        or type(days) is not int
        or days not in ((30, 90) if action == "renew" else (0,))
        or not isinstance(remove, list)
        or len(remove) > 2
        or bool(remove) != (action == "restrict")
        or any(r not in ("approve", "interrupt") for r in remove)
        or len(set(remove)) != len(remove)
    ):
        raise ValueError("请核对设备、项目、操作和信任期限。")


class Policy:
    def __init__(self, control):
        self.c = control
        self.offer: Offer | None = None

    def _snapshot(self, scope, view, devices):
        c = self.c
        if (
            not scope
            or scope.principal != c.owner
            or view.manifest.get("view") != scope.stamp
            or view.manifest.get("warning")
        ):
            raise RemoteDenied()
        remote = c.app.remote
        peers = remote.management_scope(scope, devices)
        rules = remote.settings.trusted(c.owner)
        projects = c.hub.projects(scope, view)
        labels = {p["id"]: p["name"] for p in view.manifest["projects"] if p["id"] in projects}
        present = {item["id"] for item in devices}
        control = tuple(
            (
                lease.project,
                lease.grant,
                lease.channel,
                lease.rights,
                lease.until,
                lease.deadline,
                lease.trust,
            )
            for lease in (c.temporary, c.focus)
            if lease
        )
        rows, roots = {}, {}
        for pid in sorted(projects & rules.keys()):
            rule = rules[pid]
            lease = c._access(pid, None)
            bound = bool(lease)
            # Keep missing folders visible for local revocation. Never transfer
            # trust or extend a grant into a replacement project directory.
            try:
                roots[pid] = c._root_key(project_identity(c.app, scope, view, pid))
            except (OSError, ValueError, RuntimeError, KeyError):
                roots[pid] = ""
            rows[pid] = dict(
                project=pid,
                device=rule.device,
                until=rule.until,
                rights=sorted(rule.rights),
                active=bound and bool(lease.trust),
                temporary=bound and not lease.trust,
                automatic=rule.automatic,
                paused=rule.paused,
                canRenew=(
                    not bound and c.desktop.supported and rule.device in present and roots[pid] == rule.root
                ),
            )
        identity = (
            scope.principal,
            scope.projects,
            c.channel,
            control,
            c.desktop.supported,
            peers,
            tuple(sorted(labels.items())),
            tuple(sorted(rules.items())),
            tuple(roots.items()),
        )
        return identity, rows, rules, peers

    def read(self, scope, view, devices):
        identity, rows, _, _ = self._snapshot(scope, view, devices)
        now = time.monotonic()
        if not rows:
            self.offer = None
        elif not self.offer or self.offer.deadline <= now or self.offer.identity != identity:
            self.offer = Offer(identity, secrets.token_hex(16), now + 180)
        return dict(ticket=self.offer.ticket if self.offer else "", rules=list(rows.values()))

    def apply(self, fields, scope, view, devices, approved):
        check_manage(fields)
        c, offer = self.c, self.offer
        if not offer or not secrets.compare_digest(offer.ticket, fields["ticket"]):
            raise CodexError("stale")
        self.offer = None
        identity, rows, rules, peers = self._snapshot(scope, view, devices)
        if offer.identity != identity or offer.deadline <= time.monotonic():
            raise CodexError("stale")
        action, device = fields["action"], fields["device"]
        changes = {}
        now = ms()
        for pid in fields["projects"]:
            if pid not in rows or rules[pid].device != device:
                raise CodexError("stale")
            row, old = rows[pid], rules[pid]
            if row["temporary"] or row["active"] and action != "revoke":
                raise CodexError("busy")
            if action == "revoke":
                changes[pid] = None
            elif action == "renew":
                until = now + fields["days"] * DAY
                if not row["canRenew"] or until <= old.until:
                    raise ValueError("请选择能延长所有选中项目的期限，并检查设备和项目目录。")
                changes[pid] = replace(old, id=secrets.token_hex(12), created=now, until=until)
            else:
                rights = tuple(r for r in old.rights if r not in fields["remove"])
                if rights != old.rights:
                    changes[pid] = replace(old, id=secrets.token_hex(12), rights=rights)
        if not changes:
            raise ValueError("选中的项目没有可移除的对应权限。")
        lease = c.lease
        ending = lease and lease.project in changes
        if ending:
            # A desktop-only lease cannot own any control workers. Never allow
            # a batch operation to interrupt or cancel a separate job.
            if (
                lease.trust != rules[lease.project]
                or any(job.lease is lease or job.attached_by is lease for job in c.active.values())
                or any(job.lease is lease for job in c.queue)
            ):
                raise CodexError("busy")
        c.app.remote.edit_projects(scope, devices, peers, device, rules, changes, approved)
        if ending:
            c._disable(lease)
        c.hub.setup = None
        c.picker.clear()
        label = {"revoke": "撤销项目设备信任", "restrict": "收窄手机接管权限", "renew": "延长项目设备信任"}
        for pid in changes:
            c.auto.clear(pid)
            c._log(pid, label[action])
