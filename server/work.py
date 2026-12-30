"""Minimal, read-only view of ordinary jobs and project queues in the control hub."""

from __future__ import annotations

from .settings import ID, RIGHTS


def _millis(value):
    return value if type(value) is int and value > 0 else 0


def _summary(item):
    mode = item.get("mode")
    return dict(
        mode=mode if mode in ("new", "resume", "fork", "attach") else "new",
        mobile=item.get("mobile") is True,
        created=_millis(item.get("created")),
    )


def _task(job, project, view, latest):
    # A running event can precede the board refresh. Never use the thread's
    # previous turn or the source of a fork as a stand-in for the actual turn.
    item = job.item
    point, thread = item.get("point"), item.get("thread")
    if not isinstance(point, str) or not ID.fullmatch(point) or not isinstance(thread, str) or not thread:
        return ""
    sources = item.get("task"), job.spec.get("task"), job.spec.get("latest")
    if item.get("mode") == "attach":
        if any(source and source != point for source in sources):
            return ""
    elif point in sources:
        return ""
    detail = view.details.get(point)
    if not detail:
        return ""

    def matches(turn):
        return (
            turn.get("id") == point
            and turn.get("project") == project
            and turn.get("thread") == thread
            and turn.get("state") == "running"
            and not turn.get("archived")
        )

    return point if matches(detail) and any(map(matches, latest.get(project, ()))) else ""


def work_rows(c, scope, view, grant, projects, latest):
    """Called under Control.lock after authentication and _sync.

    Reuse Hub.projects and Picker.latest, already filtered to the viewer's scope.
    The scheduler has checked live grants, directories and job credentials. No
    filesystem, network, worker, desktop or additional board reads belong here.
    """
    if not scope or scope.principal != c.owner or view.manifest.get("view") != scope.stamp:
        return []
    if view.manifest.get("warning") or not (c.active or c.queue or c.paused):
        return []
    temporary = c.temporary
    if grant is not None:
        if (
            not temporary
            or temporary.trust
            or not temporary.rights
            or not temporary.rights <= RIGHTS
            or grant.principal != c.owner
            or grant != temporary.grant
            or not temporary.fresh()
        ):
            return []
        projects = projects & {temporary.project}
    if not projects:
        return []

    def valid(job, pid):
        lease = job.lease or job.attached_by
        return (
            not job.revoked
            and job.session == c.channel
            and job.project == pid
            and job.spec.get("principal") == c.owner
            and (job.item.get("mobile") is not True or lease is not None)
            and (
                not lease or lease is temporary and lease.project == pid and not lease.trust and lease.fresh()
            )
        )

    queues = {}
    for job in c.queue:
        pid = job.project
        if pid in projects and valid(job, pid) and job.item.get("state") == "queued":
            queues.setdefault(pid, []).append(_summary(job.item))
    work = []
    for pid in sorted(projects & (c.active.keys() | queues.keys() | c.paused)):
        job = c.active.get(pid)
        active = None
        if job and valid(job, pid):
            item = job.item
            state = item.get("state")
            if state in ("starting", "running", "waiting", "stopping"):
                active = dict(
                    **_summary(item),
                    state=state,
                    origin="terminal"
                    if item.get("shared")
                    else "background"
                    if item.get("background")
                    else "control",
                    task=_task(job, pid, view, latest),
                    updated=_millis(item.get("updated")),
                )
        paused, queue = pid in c.paused, queues.get(pid, [])
        if active or paused or queue:
            work.append(dict(project=pid, paused=paused, active=active, queue=queue))
    return work
