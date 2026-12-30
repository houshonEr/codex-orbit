"""Read-only control notifications. No display id is an approval or attachment token."""

from __future__ import annotations

import json

from .media import key


def _entry(c, project, grant, lease, task, source, kind, action, *identity, created=0):
    # Separate the local view and every lease, including a reapproved copy of
    # the same device. A new question invalidates an already open review sheet.
    audience = []
    if lease:
        peer = lease.grant
        audience = [
            peer.principal,
            peer.device,
            peer.mode,
            peer.version,
            lease.channel,
            sorted(lease.rights),
            lease.trust.id if lease.trust else "",
        ]
    stamp = json.dumps([bool(grant), audience, project, task, source, kind, action, identity], sort_keys=True)
    return dict(
        id=key("inbox", c.channel, stamp),
        project=project,
        task=task,
        source=source,
        kind=kind,
        action=action,
        created=created if type(created) is int and created > 0 else 0,
    )


def _allowed(grant, lease, kind):
    return kind in ("input", "approval") and (
        not grant or ("execute" if kind == "input" else "approve") in lease.rights
    )


def _job(c, project, grant, lease, view, job):
    item = job.item
    q = item.get("question")
    if (
        job.session != c.channel
        or job.revoked
        or job.answering
        or not job.engine
        or item.get("state") != "waiting"
        or not item.get("id")
        or not isinstance(q, dict)
        or not q.get("id")
        or not isinstance(q.get("detail"), str)
        or not q["detail"].strip()
        or q.get("kind") not in ("command", "network", "file", "input")
    ):
        return []
    kind = "input" if q["kind"] == "input" else "approval"
    if not _allowed(grant, lease, kind) or not c._valid(job.spec, job.lease or job.attached_by):
        return []
    # The original task used to start a fork/resume is not the waiting turn.
    # A new turn can ask a question before it appears in the history projection.
    task = item.get("point") or (item.get("task") if item.get("mode") == "attach" else "")
    turn = view.details.get(task)
    if not turn or turn.get("state") != "running":
        task = ""
    elif turn.get("project") != project or turn.get("thread") != item.get("thread") or turn.get("archived"):
        return []
    source = "terminal" if item.get("shared") else "background" if item.get("background") else "control"
    action = "answer" if kind == "input" else "approve"
    return [
        _entry(
            c, project, grant, lease, task, source, kind, action, item["id"], q, created=item.get("updated")
        )
    ]


def project_inbox(c, project, grant, lease, view, *, desktop=None, live=None):
    """Called under Control.lock after authentication and lease synchronization."""
    from .control import LIMIT_ACTIVE

    if grant and (not lease or lease.grant != grant or grant.principal != c.owner):
        return []
    if lease and (c._access(project, grant) is not lease or lease.project != project or not lease.fresh()):
        return []
    full = not grant or not lease.trust
    job = c.active.get(project)
    if job:
        # An attached terminal/background job owns its requests. Do not also
        # offer the host's older hint or another attachment into this slot.
        return _job(c, project, grant, lease, view, job) if full else []

    row = c.desktop.bound(project)
    room = full and len(c.active) < LIMIT_ACTIVE
    if row:
        if not lease or row.lease is not lease or row.action or row.joining or row.picking():
            return []
        data = desktop if desktop is not None else row.status()
        token, card, caps = data.get("token"), data.get("approval"), data.get("capabilities") or ()
        if not token or data.get("task") != row.task or data.get("state") not in ("ready", "blocked"):
            return []
        if card:
            if (
                data["state"] != "ready"
                or "approve" not in caps
                or not _allowed(grant, lease, "approval")
                or not isinstance(card, dict)
                or card.get("id") != token
                or not isinstance(card.get("detail"), str)
                or not card["detail"].strip()
                or data.get("condition") == "locked"
                and not data.get("lockReady")
                or not row.valid()
            ):
                return []
            return [_entry(c, project, grant, lease, row.task, "desktop", "approval", "approve", card)]
        kind = row.pending
        if (
            not room
            or data.get("background") != "available"
            or "join" not in caps
            or grant
            and "execute" not in lease.rights
            or not _allowed(grant, lease, kind)
            or not row.valid()
        ):
            return []
        hints = {row.task: kind}
        source = "background"
    elif room and c.links.online(project):
        hints = live.get("tasks", {}) if live is not None else c.links.tasks
        source, token = "terminal", ""
    else:
        return []

    # Only one project can own the terminal, and one can own the desktop.
    # Never rescan the board for every project or for each individual hint.
    if not any(_allowed(grant, lease, kind) for kind in hints.values()):
        return []
    scope = c.app.accounts.current()
    if not scope or scope.principal != c.owner:
        return []
    result = []
    for turn in c.picker.latest(scope, view).get(project, ()):
        task = turn["id"]
        kind = hints.get(task)
        if turn["state"] == "running" and task in view.details and _allowed(grant, lease, kind):
            result.append(_entry(c, project, grant, lease, task, source, kind, "join", token))
    return result
