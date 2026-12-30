"""Explicit phone selection of a live desktop turn. No prompts or decisions are accepted."""

from __future__ import annotations

import secrets
import time

from .auto_desktop import Offer
from .codex import CodexError
from .control_target import live_target
from .remote import RemoteDenied


class Picker:
    """Offer a snapshot of switchable tasks only to the verified device. Called with Control.lock."""

    def __init__(self, control):
        self.c = control
        self.offers: dict[str, Offer] = {}
        self.hub_offers: dict[str, Offer] = {}

    def clear(self):
        self.offers.clear()
        self.hub_offers.clear()

    @staticmethod
    def latest(scope, view):
        """One pass for the whole board. Only the latest turn of each thread may be selected."""
        rows = {}
        for item in view.manifest["tasks"]:
            if item["thread"] not in scope.threads:
                continue
            other = rows.get(item["thread"])
            if not other or (item["number"], item["updated"]) > (other["number"], other["updated"]):
                rows[item["thread"]] = item
        grouped = {}
        for item in rows.values():
            if item["state"] in ("running", "interrupted") and not item.get("archived"):
                grouped.setdefault(item["project"], []).append(item)
        return grouped

    def _allowed(self, project, grant, rule, scope, view, *, across):
        c = self.c
        desk, lease = c.desktop, c.lease
        source = desk.session
        if (
            not grant
            or not desk.supported
            or view.manifest.get("warning")
            or project in c.active
            or any(j.project == project for j in c.queue)
        ):
            return False
        if lease and (lease.grant != grant or not lease.fresh()):
            return False
        target = c._access(project, grant)
        if target:
            # A stored rule can never add rights to an existing temporary grant.
            if (
                not target.fresh()
                or "execute" not in target.rights
                or not target.selectable
                or not target.lock_access
            ):
                return False
        elif not rule or "execute" not in rule.rights:
            return False
        if lease and lease.project != project:
            # Only the full project hub explicitly confirms preserving or
            # returning to a temporary grant. A regular task never loses its slot.
            if not across and (not lease.trust or target is not None and target is c.parked):
                return False
            if scope.projects is not None and lease.project not in scope.projects:
                return False
            if lease.trust and (
                lease.project in c.active or any(j.project == lease.project for j in c.queue)
            ):
                return False
        if source and (
            source.lease is not lease
            or source.action
            or source.joining
            or source.picking()
            or source.status()["state"] in ("sending", "checking")
            or not source.mobile
            and source.spec["project"] != project
        ):
            return False
        return True

    def status(self, project, grant, rule, scope, view, *, across=False, rows=None):
        offers = self.hub_offers if across else self.offers
        c = self.c
        row = c.desktop.bound(project)
        route = row.route if row and (not grant or c._access(project, grant) is row.lease) else None
        result = dict(
            phase=route.phase if route else "",
            target=route.task if route else "",
            ticket="",
            tasks=[],
            fromProject="",
            fromTask="",
        )
        if not self._allowed(project, grant, rule, scope, view, across=across):
            if grant and (rule or c._access(project, grant)):
                offers.pop(project, None)
            return result if route else None
        lease, source = c.lease, c.desktop.session
        if rows is None:
            rows = self.latest(scope, view).get(project, [])
        choices = []
        for item in rows:
            task = item["id"]
            if (not across and item["state"] != "running") or task in c.links.tasks:
                continue
            if source:
                if source.task == task:
                    if source.status()["state"] != "blocked":
                        continue
                elif not source.mobile:
                    continue
            choices.append((task, item["thread"], item["number"], item["title"], item["state"]))
        if not choices:
            offers.pop(project, None)
            return result if route else None
        identity = (
            grant,
            rule,
            lease,
            c.temporary,
            source,
            source.permission if source else None,
            source.task if source else "",
            source.token if source else "",
            tuple(sorted(choices)),
        )
        prior = offers.get(project)
        now = time.monotonic()
        if not prior or prior.deadline <= now or prior.identity != identity:
            prior = offers[project] = Offer(identity, secrets.token_hex(16), now + 90)
        result.update(
            ticket=prior.ticket,
            tasks=[item[0] for item in choices],
            fromProject=lease.project if lease else "",
            fromTask=source.task if source else "",
        )
        return result

    def choose(self, fields, scope, view, grant, *, across=False):
        project, task = fields["project"], fields["task"]
        c = self.c
        rule = c._trust(project, grant, view)
        if not grant or (not rule and not c._access(project, grant)):
            raise RemoteDenied()
        offer = self.status(project, grant, rule, scope, view, across=across)
        if (
            not offer
            or task not in offer["tasks"]
            or not secrets.compare_digest(offer["ticket"], fields["ticket"])
        ):
            raise CodexError("stale")
        interrupted = across and view.details[task]["state"] == "interrupted"
        spec = live_target(c.app, scope, view, project, task, interrupted=interrupted)
        lease = c._access(project, grant)
        if not c._valid(spec, lease):
            raise CodexError("changed")
        self.clear()
        if not lease:
            c._resume_trust(
                dict(project=project, id=rule.id),
                scope,
                view,
                grant,
                replacing=c.lease,
                selection=spec,
                across=across,
            )
            return
        c.desktop.select(spec, lease)


class Route:
    """One deliberate selection. Follow only its original window and turn, never retry an effect."""

    def __init__(self, row, *, interrupted=False):
        self.expected = "interrupted" if interrupted else "inProgress"
        self.task = row.task
        self.permission = row.permission
        self.deadline = time.monotonic() + 40
        self.phase = "checking"
        self.revealed = self.located = False
        self.revealed_source = None

    def valid(self, row):
        return (
            row.permission is self.permission
            and row.route is self
            and row.task == self.task
            and row.service.lock_lease is row.lease
            and row.service.selectable is row.lease
            and row.c.lease is row.lease
            and time.monotonic() < self.deadline
            and row.valid()
        )

    def advance(self, row):
        if self.phase != "checking":
            return
        # Default to stopping on unrecognized controls, stale reads, or a lock transition.
        self.phase = "manual"
        if not self.valid(row) or not row.head or row.head["state"] != self.expected:
            return
        data, screen = row.status(), row.screen
        if data["state"] == ("paused" if self.expected == "interrupted" else "ready"):
            if not (self.revealed or self.located) or data["lockReady"]:
                self.phase = "ready"
            return
        if not screen or screen.get("locked") is not True or data["state"] != "blocked":
            return
        if not self.revealed and not self.located and "reveal" in data["capabilities"]:
            self.revealed = True
            kind = "reveal"
        elif not self.located and "locate" in data["capabilities"] and screen.get("canLocate") is True:
            # Refuse to move away from a different page than the one we just revealed.
            if self.revealed and self.revealed_source != screen:
                return
            self.located = True
            kind = "locate"
        else:
            return
        row.service.mutate(
            "desktop/" + kind,
            dict(project=row.spec["project"], task=self.task, token=data["token"]),
            row.lease,
            None,
            None,
            route=self,
        )
        self.phase = kind
