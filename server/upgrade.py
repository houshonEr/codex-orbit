"""Local, read-only inventory of transient Orbit work.

This is an advisory sample, never a shutdown permit. Do not poll Codex, the
window or a transport here. In particular status handlers and ticks can
expire grants, start workers, or save dialogue history.
"""

from __future__ import annotations

import time

from .relay import ms


def _terminal_review(links):
    # The existing heartbeat is the only evidence. Never scan, wake, or
    # close a terminal to collect a maintenance sample.
    if links.closing:
        return "closing"
    if links.host is not None:
        if links.phase == "starting":
            return "opening"
        if links.phase == "offline":
            return "offline"
        if links.phase == "online":
            return "stale"
    return "unverified"


def upgrade_status(app, scope, manifest):
    result = dict(
        running=0,
        queued=0,
        waiting=0,
        paused=0,
        terminal=False,
        desktop=False,
        grants=0,
        messages=0,
        unknown=False,
    )
    if not scope.principal or manifest.get("view") != scope.stamp or manifest.get("warning"):
        return result | {"unknown": True}
    projects = {p["id"] for p in manifest["projects"]}
    if scope.projects is not None:
        projects.intersection_update(scope.projects)
    leases = []

    def visible(owner, project, thread=None):
        if owner != scope.principal or project not in projects or thread and thread not in scope.threads:
            result["unknown"] = True
            return False
        return True

    def lease(row):
        if row is not None and visible(row.grant.principal, row.project):
            if row.deadline > time.monotonic() and row.until > ms():
                leases.append((row.grant, row.project, getattr(row, "trust", None)))

    def control(c):
        # During an account switch even a stopped job may still own a slot.
        if c.closed or c.owner and c.owner != scope.principal:
            result["unknown"] = True
            return
        lease(c.temporary)
        lease(c.focus)
        links = c.links
        if links.host is not None or links.phase != "off" or links.closing:
            if visible(links.spec["principal"], links.spec["project"]):
                result["terminal"] = True
                if not links.online(links.spec["project"]):
                    result["unknown"] = True
                    result["terminalReview"] = _terminal_review(links)
        session = c.desktop.session
        if session is not None and visible(
            session.spec["principal"], session.spec["project"], session.spec.get("thread")
        ):
            result["desktop"] = True
        for job in (*c.active.values(), *c.queue):
            spec, item = job.spec, job.item
            if job.session != c.channel or not visible(
                spec["principal"], spec["project"], spec.get("thread")
            ):
                result["unknown"] = True
                continue
            state = item["state"]
            if state == "queued":
                result["queued"] += 1
            elif state in ("starting", "running", "waiting", "stopping"):
                result["running"] += 1
                result["waiting"] += int(state == "waiting")
                if item.get("shared"):
                    result["terminal"] = True
                if item.get("background"):
                    result["desktop"] = True
            else:
                result["unknown"] = True
        for pid in c.paused:
            if visible(c.owner, pid):
                result["paused"] += 1
        for message in links.messages:
            state = message.row["state"]
            if state in ("gone", "failed"):
                continue
            spec = message.spec
            if visible(spec["principal"], spec["project"], spec.get("thread")):
                if state in ("sending", "queued", "checking", "removing", "uncertain"):
                    result["messages"] += 1
                if state not in ("sending", "queued", "checking", "removing"):
                    result["unknown"] = True

    def dialogue(relay):
        lease(relay.lease)
        job = relay.job
        if job is None or not visible(job.preview.principal, job.preview.project):
            return
        if job.preview.target.principal != scope.principal:
            result["unknown"] = True
            return
        state = job.dispatch.upgrade_state()
        if state in ("starting", "running", "waiting"):
            result["running"] += 1
            result["waiting"] += int(state == "waiting")
        else:
            # Even a completed worker can still be waiting for history to
            # commit. Only Relay._finish may clear that last pending record.
            result["unknown"] = True

    # One controller at a time, with no waits and no Board.lock. A missing
    # controller or an inconsistent sample must not break the maintenance UI.
    for component, read in (
        ("control", control),
        ("collab", lambda collab: lease(collab.lease)),
        ("relay", dialogue),
    ):
        try:
            service = getattr(app, component)
            if not service.lock.acquire(False):
                result["unknown"] = True
                continue
            try:
                read(service)
            finally:
                service.lock.release()
        except Exception:
            result["unknown"] = True

    # Check the immutable grants after releasing all controller locks. Do not
    # reauthenticate a device, refresh a session, or verify a directory here.
    for grant, project, trust in leases:
        try:
            if app.remote.matches_upgrade_snapshot(grant) and (
                not trust or app.accounts.settings.trusted(scope.principal).get(project) == trust
            ):
                if trust:
                    # The active selection ends on restart. Its underlying
                    # project trust persists and is not a temporary grant.
                    result["desktop"] = True
                else:
                    result["grants"] += 1
            else:
                result["unknown"] = True
        except Exception:
            result["unknown"] = True
    return result
