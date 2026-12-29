"""Opt-in desktop reconnection. Reads issue short-lived offers, never commands."""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass, replace

from .codex import CodexError
from .control_target import live_target, project_identity
from .media import key
from .remote import RemoteDenied


@dataclass(frozen=True, repr=False)
class Offer:
    identity: tuple
    ticket: str
    deadline: float


class Automatic:
    """All entries run under Control.lock, including the last check before dispatch."""

    def __init__(self, control):
        self.c = control
        self.offers: dict[str, Offer] = {}

    @staticmethod
    def _pin(project, task):
        # The rule never stores a title, message, path, or a usable thread identifier.
        return key("desktop-selection", project, task)

    def clear(self, project):
        self.offers.pop(project, None)

    def _change(self, project, rule, **changes):
        replacement = replace(rule, **changes)
        lease = self.c._access(project, None)
        if lease and lease.trust and lease.trust != rule:
            raise RemoteDenied()
        if replacement != rule:
            self.c.app.remote.settings.change_trust(self.c.owner, project, rule, replacement)
            if lease and lease.trust:
                lease.trust = replacement
        self.clear(project)
        return replacement

    def configure(self, fields, scope, view):
        project, allowed = fields["project"], fields["allowed"]
        c = self.c
        rule = c._trust(project, None, view)
        if not rule or rule.id != fields["id"] or rule.automatic == allowed:
            raise CodexError("stale")
        row = c.desktop.bound(project)
        if allowed:
            if (
                not c.desktop.supported
                or c._root_key(project_identity(c.app, scope, view, project)) != rule.root
            ):
                raise RemoteDenied()
            if row and (not row.valid() or row.action or row.joining):
                raise CodexError("busy")
        self._change(
            project,
            rule,
            automatic=allowed,
            paused=False,
            attempted=False,
            pin=self._pin(project, row.task) if allowed and row else "",
            id=secrets.token_hex(12),
        )
        if row:
            row.permission_changed()
        c._log(project, "开启手机自动接管" if allowed else "关闭手机自动接管")

    def pause(self, project):
        rule = self.c.app.remote.settings.trusted(self.c.owner).get(project)
        if rule and rule.automatic and not rule.paused:
            self._change(project, rule, paused=True)
        self.clear(project)

    def remember(self, project, task, *, manual=True):
        rule = self.c.app.remote.settings.trusted(self.c.owner).get(project)
        if rule and rule.automatic:
            self._change(
                project,
                rule,
                pin=self._pin(project, task),
                paused=False,
                attempted=False if manual else rule.attempted,
            )

    def before_reveal(self, project, *, automatic):
        rule = self.c.app.remote.settings.trusted(self.c.owner).get(project)
        if automatic and (not rule or not rule.automatic or rule.paused or rule.attempted):
            raise RemoteDenied()
        if rule and rule.automatic and not rule.paused:
            # Persist before the worker runs. An uncertain result or a restart
            # cannot reissue ShowWindow even if the UI token is later refreshed.
            return self._change(project, rule, attempted=True)
        return None

    def confirmed(self, row, kind):
        project = row.spec["project"]
        if kind == "recover":
            self.remember(project, row.task)
        if kind == "reveal":
            rule = self.c.app.remote.settings.trusted(self.c.owner).get(project)
            if rule and rule.attempted and rule.pin == self._pin(project, row.task):
                self._change(project, rule, attempted=False)

    def _next(self, project, rule, lease, view, desktop):
        c = self.c
        if not rule.automatic:
            return "off", ""
        if rule.paused:
            return "paused", ""
        if not c.desktop.supported:
            return "manual", ""
        if (
            c.lease
            and c.lease is not lease
            or project in c.active
            or any(j.project == project for j in c.queue)
        ):
            return "busy", ""
        if not lease:
            return "resume", ""
        if (
            lease.grant.device != rule.device
            or lease.grant.mode != rule.mode
            or lease.rights != frozenset(rule.rights)
            or c.desktop.lock_lease is not lease
            or c.desktop.selectable is not lease
            or not lease.fresh()
        ):
            return "manual", ""
        row = c.desktop.bound(project)
        if row:
            task = row.task
            if row.lease is not lease or self._pin(project, task) != rule.pin or desktop["state"] == "ended":
                return "stale", ""
            if row.route and row.route.phase == "manual":
                return "manual", task
            if row.picking() or row.joining or row.action or desktop["state"] in ("sending", "checking"):
                return "checking", task
            if desktop["state"] in ("ready", "paused"):
                return "ready", task
            if "reveal" in desktop["capabilities"] and not rule.attempted:
                # Never show an interrupted or completed task automatically.
                if not row.head or row.head["state"] != "inProgress" or not row.valid():
                    return "manual", task
                if not any(
                    t["id"] == task
                    and t["project"] == project
                    and t["state"] == "running"
                    and not t.get("archived")
                    for t in view.manifest["tasks"]
                ):
                    return "stale", task
                return "reveal", task
            return "manual", task
        if c.desktop.session:
            return "busy", ""
        running = [
            t["id"]
            for t in view.manifest["tasks"]
            if t["project"] == project and t["state"] == "running" and not t.get("archived")
        ]
        if rule.pin:
            running = [task for task in running if self._pin(project, task) == rule.pin]
            if not running:
                return "stale", ""
        if len(running) != 1:
            return ("choose" if running else "idle"), ""
        if running[0] in c.links.tasks:
            return "manual", running[0]
        return "connect", running[0]

    def status(self, project, grant, rule, lease, view, desktop):
        if not rule:
            return None
        state, task = self._next(project, rule, lease, view, desktop)
        data = dict(enabled=rule.automatic, paused=rule.paused, state=state, task=task, ticket="")
        if not grant:
            if state in ("resume", "connect", "reveal"):
                data["state"] = "watch"
            return data
        if state not in ("resume", "connect", "reveal"):
            self.clear(project)
            return data
        identity = (grant, rule, lease, state, task, desktop.get("token", ""))
        prior = self.offers.get(project)
        now = time.monotonic()
        if not prior or prior.deadline <= now or prior.identity != identity:
            prior = self.offers[project] = Offer(identity, secrets.token_hex(16), now + 15)
        data["ticket"] = prior.ticket
        return data

    def advance(self, fields, scope, view, grant):
        c = self.c
        project = fields["project"]
        rule = c._trust(project, grant, view)
        if not grant or not rule or not fields["ticket"]:
            raise RemoteDenied()
        # A second tab may observe a completed resume after the rule id rotated.
        if rule.id != fields["id"]:
            raise CodexError("stale")
        lease = c._access(project, grant)
        desktop = c.desktop.status(project, lease, True)
        data = self.status(project, grant, rule, lease, view, desktop)
        if not data["ticket"] or not secrets.compare_digest(data["ticket"], fields["ticket"]):
            raise CodexError("stale")
        self.clear(project)
        state, task = data["state"], data["task"]
        if state == "resume":
            c._resume_trust(fields, scope, view, grant)
        elif state == "connect":
            c.desktop.mutate(
                "desktop/connect",
                dict(project=project, task=task, device="", until=lease.until),
                lease,
                scope,
                view,
                automatic=True,
            )
        elif state == "reveal":
            row = c.desktop.bound(project)
            spec = live_target(c.app, scope, view, project, task)
            if not row or spec["thread"] != row.spec["thread"] or not c._valid(spec, lease):
                raise CodexError("stale")
            c.desktop.mutate(
                "desktop/reveal",
                dict(project=project, task=task, token=desktop["token"]),
                lease,
                scope,
                view,
                automatic=True,
            )
        else:
            raise RemoteDenied()
