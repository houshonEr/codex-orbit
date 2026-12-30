"""Read-only multi-project task index and local opt-in for an explicit set of projects."""

from __future__ import annotations

import secrets
import time

from .auto_desktop import Offer
from .codex import CodexError
from .control_target import project_identity
from .inbox import project_inbox
from .relay import ms
from .remote import RemoteDenied
from .settings import DAY, ID, MAX_TRUST, RIGHTS, DesktopTrust
from .work import work_rows


def readiness(c, grant, lease, source, data):
    """Only report facts already observed during this read. Never probe or wake a window."""
    desk = c.desktop
    current = None
    if lease and source and source.lease is lease:
        state = data.get("state")
        if state not in ("checking", "ready", "blocked", "sending", "paused", "ended"):
            state = "checking"
        condition = data.get("condition", "")
        if condition not in (
            "locked",
            "minimized",
            "window",
            "target",
            "changed",
            "draft",
            "approval",
            "controls",
            "unavailable",
            "stale",
            "ok",
            "",
        ):
            condition = "unavailable"
        current = dict(
            state=state,
            condition=condition,
            mobile=bool(source.mobile),
            lockReady=bool(
                data.get("lockReady")
                and desk.lock_lease is lease
                and state in ("ready", "paused")
                and condition == "locked"
            ),
            capabilities=[
                action
                for action in data.get("capabilities", ())
                if action in ("steer", "suspend", "recover", "approve", "reveal", "restore", "locate")
                and state in ("ready", "paused", "blocked")
            ],
        )
    # A phone has just reached the authenticated listener. From a PC we can
    # verify the listener only, never reachability from a particular phone.
    return dict(
        installed=bool(desk.supported),
        listener=bool(grant or getattr(c.app, "outside", None)),
        selectable=bool(lease and desk.selectable is lease),
        lockAccess=bool(lease and desk.lock_lease is lease),
        desktop=current,
    )


def check_batch(fields):
    projects, rights, days = fields["projects"], fields["rights"], fields["days"]
    if (
        not isinstance(projects, list)
        or not 1 <= len(projects) <= MAX_TRUST
        or not all(isinstance(pid, str) and ID.fullmatch(pid) for pid in projects)
        or len(set(projects)) != len(projects)
        or not isinstance(rights, list)
        or not 1 <= len(rights) <= len(RIGHTS)
        or not all(isinstance(r, str) and r in RIGHTS for r in rights)
        or len(set(rights)) != len(rights)
        or "execute" not in rights
        or type(days) is not int
        or days not in (30, 90)
    ):
        raise ValueError("请核对项目、信任期限和操作权限。")


class Hub:
    def __init__(self, control):
        self.c = control
        self.setup: Offer | None = None

    def _configuration(self, scope, view, devices, rules, projects):
        c = self.c
        roots = {}
        labels = {p["id"]: p["name"] for p in view.manifest["projects"]}
        if c.desktop.supported and devices:
            occupied = set(c.active) | {j.project for j in c.queue}
            for pid in projects:
                if pid in rules or pid in occupied or c._access(pid, None):
                    continue
                try:
                    roots[pid] = c._root_key(project_identity(c.app, scope, view, pid))
                except (OSError, ValueError, RuntimeError, KeyError):
                    continue
        if not roots or len(rules) >= MAX_TRUST:
            self.setup = None
            return "", roots
        identity = (
            scope.principal,
            c.channel,
            tuple(sorted((p, labels[p], root) for p, root in roots.items())),
            tuple(sorted(rules.items())),
            c.app.remote.device_scope(c.owner, devices),
        )
        now = time.monotonic()
        if not self.setup or self.setup.deadline <= now or self.setup.identity != identity:
            self.setup = Offer(identity, secrets.token_hex(16), now + 180)
        return self.setup.ticket, roots

    def projects(self, scope, view):
        projects = self.c._projects(view)
        if scope.projects is not None:
            projects.intersection_update(scope.projects)
        return projects

    def add(self, fields, scope, view, devices, approved):
        c = self.c
        if (
            not approved
            or approved.principal != c.owner
            or not any(d["id"] == approved.device for d in devices)
        ):
            raise RemoteDenied()
        projects = self.projects(scope, view)
        rules = c.app.remote.settings.trusted(c.owner)
        ticket, eligible = self._configuration(scope, view, devices, rules, projects)
        if (
            not ticket
            or not secrets.compare_digest(ticket, fields["ticket"])
            or not set(fields["projects"]) <= eligible.keys()
        ):
            raise CodexError("stale")
        now = ms()
        additions = {
            pid: DesktopTrust(
                secrets.token_hex(12),
                approved.device,
                approved.mode,
                eligible[pid],
                tuple(sorted(fields["rights"])),
                now,
                now + fields["days"] * DAY,
            )
            for pid in fields["projects"]
        }
        c.app.remote.bind_projects(approved, rules, additions)
        self.setup = None
        for pid in additions:
            c.alongside.offers.pop(pid, None)
            c._log(pid, f"已信任手机 · 桌面接管 {fields['days']} 天")

    def _reason(self, project, grant, lease, rule):
        c = self.c
        if not c.desktop.supported:
            return "电脑未安装桌面接管组件。"
        if not grant:
            if project in c.active or any(j.project == project for j in c.queue):
                return "此项目仍有控制任务或队列。"
            return ""
        if c.lease and c.lease.grant != grant:
            return "另一设备正在使用手机控制。"
        if lease and ("execute" not in lease.rights or not lease.selectable or not lease.lock_access):
            return "请在电脑开启执行、手机选任务与锁屏接管。"
        if not lease and not rule:
            return "项目未获授权。"
        session = c.desktop.session
        if session and not session.mobile:
            return "电脑指定的对话不能由手机替换。"
        if project in c.active or any(job.project == project for job in c.queue):
            return "此项目仍有控制任务或队列。"
        if session and (session.picking() or session.action or session.joining):
            return "正在核对上一次操作。"
        return ""

    def read(self, scope, view, grant, devices, *, viewer=None):
        c = self.c
        projects = self.projects(scope, view)
        rules = c.app.remote.settings.trusted(c.owner)
        groups = c.picker.latest(scope, view)
        visible = []
        inbox = []
        active = c.lease if c.lease and (not grant or grant == c.lease.grant) else None
        source = c.desktop.session if active else None
        current = source.task if source else ""
        data = source.status() if source else {}
        for pid in sorted(projects):
            rule = c._trust(pid, grant, view, rules)
            lease = c._access(pid, grant)
            if grant and not rule and not lease:
                continue
            mode = ("active" if lease.trust else "temporary") if lease else "trusted" if rule else "available"
            inbox.extend(
                project_inbox(
                    c, pid, grant, lease, view, desktop=data if c.desktop.bound(pid) is source else {}
                )
            )
            access = lease or rule
            rows = groups.get(pid, [])
            offer = c.picker.status(pid, grant, rule, scope, view, across=True, rows=rows) if grant else None
            selectable = set(offer["tasks"]) if offer else set()
            tasks = [
                dict(
                    task=t["id"],
                    state=t["state"],
                    current=t["id"] == current,
                    approval=bool(t["id"] == current and data.get("approval")),
                    selectable=t["id"] in selectable,
                )
                for t in rows
            ]
            visible.append(
                dict(
                    project=pid,
                    rights=sorted(access.rights) if access else [],
                    until=access.until if access else 0,
                    mode=mode,
                    trustedUntil=rule.until if rule else 0,
                    trustedRights=sorted(rule.rights) if rule else [],
                    reason=self._reason(pid, grant, lease, rule),
                    tasks=tasks,
                    ticket=offer["ticket"] if offer else "",
                    **({"switchRef": offer["switchRef"]} if offer and offer["ticket"] else {}),
                )
            )
        setup, free = "", 0
        if not grant:
            rules = c.app.remote.settings.trusted(c.owner)
            free = MAX_TRUST - len(rules)
            setup, eligible = self._configuration(scope, view, devices, rules, projects)
            for item in visible:
                if item["mode"] == "available" and item["project"] not in eligible:
                    item["mode"] = "blocked"
                    if not item["reason"]:
                        item["reason"] = "请先授权外出设备。" if not devices else "无法核验项目目录。"
        now = ms()
        last = c.picker.received(viewer, active, source, groups, now) if grant else None
        return dict(
            local=not grant,
            serverTime=now,
            **({"lastSwitch": last} if last else {}),
            readiness=readiness(c, grant, active, source, data),
            projects=visible,
            inbox=inbox,
            work=work_rows(c, scope, view, grant, projects, groups),
            **c._temporary_info(grant),
            activeProject=active.project if active else "",
            activeTask=current,
            devices=[] if grant else devices,
            setup=setup,
            free=free,
        )
