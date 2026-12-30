"""Short-lived PC confirmations to add ordinary control beside one trusted desktop lease."""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass

from .auto_desktop import Offer
from .codex import CodexError
from .control_target import project_identity
from .relay import ms


@dataclass(frozen=True, repr=False)
class Review(Offer):
    expires: int


class Alongside:
    """Read and commit under Control.lock. Never move focus or touch a desktop command."""

    def __init__(self, control):
        self.c = control
        self.offers: dict[str, Review] = {}

    def _identity(self, project, scope, view, devices):
        c = self.c
        focus, window = c.focus, c.desktop.session
        if (
            c.temporary
            or not focus
            or not focus.trust
            or not focus.fresh()
            or project == focus.project
            or not c.desktop.supported
            or window
            and window.lease is not focus
            or project in c.app.remote.settings.trusted(c.owner)
        ):
            return None
        device = next((d for d in devices if d["id"] == focus.grant.device), None)
        if not device:
            return None
        try:
            root = project_identity(c.app, scope, view, project)
        except (OSError, ValueError, RuntimeError, KeyError):
            return None
        names = {p["id"]: p["name"] for p in view.manifest["projects"]}
        if not names.get(project) or not names.get(focus.project):
            return None
        # Keep a review stable across polling and normal window updates, but never
        # across a new lease, replacement directory, task or device authorization.
        return (
            scope.principal,
            scope.projects,
            c.channel,
            project,
            names[project],
            root,
            focus.project,
            names[focus.project],
            focus.identity,
            focus.channel,
            focus.until,
            focus.grant,
            focus.trust,
            device["name"],
            device["os"],
            device.get("label", ""),
            (window.permission, window.task) if window else None,
        )

    def read(self, project, scope, view, devices):
        identity = self._identity(project, scope, view, devices)
        if not identity:
            self.offers.pop(project, None)
            return None
        focus = self.c.focus
        now, stamp = time.monotonic(), ms()
        prior = self.offers.get(project)
        if not prior or prior.identity != identity or prior.deadline <= now or prior.expires <= stamp:
            prior = self.offers[project] = Review(
                identity, secrets.token_hex(16), now + 120, min(stamp + 120_000, focus.until)
            )
        return dict(
            project=focus.project,
            device=focus.grant.device,
            until=focus.until,
            ticket=prior.ticket,
            expires=prior.expires,
        )

    def confirm(self, fields, candidate, scope, view, devices):
        project = candidate.project
        focus = self.c.focus
        offer = self.offers.get(project)
        if not offer or not secrets.compare_digest(offer.ticket, fields["ticket"]):
            raise CodexError("stale")
        del self.offers[project]
        if (
            not focus
            or focus.grant != candidate.grant
            or focus.project != fields["focus"]
            or focus.until != fields["focusUntil"]
            or offer.identity != self._identity(project, scope, view, devices)
            or offer.deadline <= time.monotonic()
            or offer.expires <= ms()
            or not candidate.fresh()
        ):
            raise CodexError("stale")
        self.offers.clear()
