"""Project text tasks. Separate one-device lease, explicit previews and account-local history."""

from __future__ import annotations

import json
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from dataclasses import dataclass, field, replace
from pathlib import Path

from .codex import CodexError
from .dispatch import Dispatch, Target
from .media import key
from .remote import Grant, RemoteDenied
from .text import clean, shorten

TERMINAL = {"cancelled", "done", "failed"}
ACTIONS = {
    "status": (),
    "enable": ("device", "minutes", "confirm"),
    "disable": (),
    "preview": ("prompt", "task", "source"),
    "send": ("ticket", "confirm"),
    "verify": ("receipt", "channel"),
    "cancel": ("id",),
    "answer": ("id", "request", "answer", "confirm"),
    "delete": ("id",),
}
MESSAGES = {
    "changed": "账号或工作区已变更，请刷新页面。",
    "invalid": "请检查要发送的文字。",
    "busy": "已有任务在运行，请稍后再试。",
    "target": "项目或引用的任务已不可用。",
    "timeout": "已超时，请缩短请求后重试。",
    "stale": "这条提问已处理或过期。",
    "missing": "找不到任务组件，请在电脑上安装完整版。",
    "invalidRuntime": "组件校验失败，请重新下载完整版。",
    "unsupported": "当前组件不支持隔离对话，请在电脑上使用完整版。",
    "upgrade": "请更新电脑上的星轨和官方组件。",
    "unavailable": "无法连接官方组件，请检查电脑网络和登录状态。",
    "failed": "未能完成本次对话，请检查电脑网络和账号额度。",
}


def ms():
    return int(time.time() * 1000)


def content(text, limit):
    if not isinstance(text, str) or len(text) > limit:
        raise ValueError(f"请输入不超过 {limit} 字的内容。")
    safe = clean(text.encode("utf8", "replace").decode())
    if not safe or len(safe) > limit or "[已隐藏]" in safe or "[密钥已隐藏]" in safe:
        raise ValueError("请填写有效文字，移除密钥、密码等敏感内容。")
    return safe


class History:
    """No credentials, grants, preview tickets, raw device IDs or project paths."""

    def __init__(self, root: Path, principal: str):
        self.path = root / "dialogue" / (key("dialogue", principal) + ".sqlite")

    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if self.path.parent.is_symlink() or self.path.is_symlink():
            raise OSError
        db = sqlite3.connect(self.path, timeout=2)
        try:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("""CREATE TABLE IF NOT EXISTS dialogue(
                id TEXT PRIMARY KEY, project TEXT NOT NULL, device TEXT NOT NULL,
                task TEXT NOT NULL, created INTEGER NOT NULL, payload TEXT NOT NULL)""")
            return db
        except Exception:
            db.close()
            raise

    def store(self, project, device, item):
        with closing(self.connect()) as db, db:
            db.execute(
                "INSERT OR REPLACE INTO dialogue VALUES (?,?,?,?,?,?)",
                (
                    item["id"],
                    project,
                    device,
                    item["task"],
                    item["created"],
                    json.dumps(item, ensure_ascii=False),
                ),
            )

    def load(self, project, device, view, ident="", *, offset=0, limit=30):
        if not self.path.is_file():
            return []
        rows = []
        with closing(self.connect()) as db:
            for task, payload in db.execute(
                """SELECT task,payload FROM dialogue WHERE project=? AND (?='' OR device=?)
                AND (?='' OR id=?) ORDER BY created DESC, rowid DESC""",
                (project, device, device, ident, ident),
            ):
                if not task or view.details.get(task, {}).get("project") == project:
                    if offset:
                        offset -= 1
                        continue
                    rows.append(json.loads(payload))
                    if len(rows) >= limit:
                        break
        return rows

    def delete(self, project, ident):
        with closing(self.connect()) as db, db:
            db.execute("DELETE FROM dialogue WHERE project=? AND id=?", (project, ident))


@dataclass
class Lease:
    grant: Grant
    project: str
    deadline: float
    until: int
    remaining: int = 10
    channel: str = field(default_factory=lambda: secrets.token_hex(12))


@dataclass
class Preview:
    target: Target
    principal: str
    project: str
    lease: Lease | None
    device: str
    deadline: float
    prompt: str
    task: str
    source: str
    receipt: str = field(default_factory=lambda: secrets.token_hex(12))
    cancelled: bool = False


@dataclass
class Job:
    preview: Preview
    dispatch: Dispatch
    item: dict


class Relay:
    def __init__(self, app, folder):
        self.app = app
        self.folder = folder
        self.lock = threading.RLock()
        self.lease: Lease | None = None
        self.drafts: dict[str, Preview] = {}
        self.job: Job | None = None
        self.channel = secrets.token_hex(12)

    def _valid(self, draft):
        scope = self.app.accounts.current()
        if not scope or scope.principal != draft.principal or self.app.stopping.is_set():
            return False
        if scope.projects is not None and draft.project not in scope.projects:
            return False
        lease = draft.lease
        return not lease or (
            self.lease is lease
            and time.monotonic() < lease.deadline
            and self.app.remote.valid_grant(lease.grant)
        )

    def _record(self, job):
        state = job.dispatch.status()
        record = dict(
            job.item,
            state=state["state"],
            result=state.get("result", ""),
            error=MESSAGES.get(state["error"], MESSAGES["failed"]) if state.get("error") else "",
            request=state.get("request", ""),
            questions=state.get("questions", []),
        )
        if state["state"] == "waiting":
            until = state["answerUntil"]
            lease = job.preview.lease
            record["answerUntil"] = min(until, lease.until) if lease else until
        return record

    def _finish(self, job, data):
        draft = job.preview
        data.update(questions=[], request="")
        History(self.folder, draft.principal).store(draft.project, draft.device, data)
        self.job = None

    def tick(self):
        with self.lock:
            lease = self.lease
            scope = self.app.accounts.current() if lease else None
            if lease and (
                time.monotonic() >= lease.deadline
                or self.app.stopping.is_set()
                or not scope
                or (scope.projects is not None and lease.project not in scope.projects)
                or not self.app.remote.valid_grant(lease.grant)
            ):
                self.lease = None
            self.drafts = {
                k: d for k, d in self.drafts.items() if d.deadline > time.monotonic() and self._valid(d)
            }
            job = self.job
            if job:
                data = self._record(job)
                if data["state"] in TERMINAL:
                    self._finish(job, data)
                elif not self._valid(job.preview):
                    job.dispatch.cancel()

    def close(self):
        with self.lock:
            self.lease = None
            self.drafts.clear()
            if self.job:
                self.job.dispatch.close()
                self.tick()

    def _devices(self):
        return [
            {k: p[k] for k in ("id", "os", "name")}
            for p in self.app.remote.info()["devices"]
            if p["approved"] and not p.get("unavailable")
        ]

    def pulse(self, scope, grant, view):
        """No message contents. Reuse the board refresh, even on unchanged history."""
        with self.lock:
            visible = {p["id"] for p in view.manifest["projects"]}
            lease = self.lease
            job = self.job
            if (
                job
                and job.preview.principal == scope.principal
                and (not grant or job.preview.lease and grant == job.preview.lease.grant)
                and job.preview.project in visible
                and (not job.preview.task or job.preview.task in view.details)
                and self._valid(job.preview)
            ):
                state = job.dispatch.status()["state"]
                return job.preview.project + ("-waiting" if state == "waiting" else "-active")
            if (
                lease
                and lease.grant.principal == scope.principal
                and lease.project in visible
                and (not grant or grant == lease.grant)
                and lease.deadline > time.monotonic()
                and self.app.remote.valid_grant(lease.grant)
            ):
                return lease.project + "-enabled"
            return ""

    def _status(self, grant, project, history, device, view, page):
        lease = self.lease
        enabled = bool(lease and lease.project == project and (not grant or grant == lease.grant))
        job = self.job
        visible = bool(
            job
            and job.preview.project == project
            and self._valid(job.preview)
            and (not job.preview.task or view.details.get(job.preview.task, {}).get("project") == project)
            and (not grant or (enabled and job.preview.lease is lease))
        )
        if visible or grant and not enabled:
            page = 0
        rows = []
        if not grant or enabled:
            rows = history.load(project, device, view, offset=page * 30, limit=31)
            if page and not rows:
                page = 0
                rows = history.load(project, device, view, limit=31)
        return dict(
            local=not grant,
            channel=self.channel if not grant else lease.channel if enabled else "",
            enabled=enabled,
            device=lease.grant.device if not grant and enabled else "",
            devices=self._devices() if not grant else [],
            other=lease.project if not grant and lease and not enabled else "",
            remaining=lease.remaining if enabled else 0,
            until=lease.until if enabled else 0,
            busy=bool(job) if not grant or enabled else False,
            active=self._record(job) if visible else None,
            history=rows[:30],
            page=page,
            more=len(rows) > 30,
        )

    def _verify(self, body, project, lease, status, history, device, view):
        """Resolve an ambiguous send under the send lock. A delayed packet can no longer start work."""
        receipt = body["receipt"]
        if body["channel"] != status["channel"] or not re.fullmatch("[0-9a-f]{24}", receipt):
            raise ValueError("对话回执已失效。")
        for draft in self.drafts.values():
            if draft.receipt == receipt and draft.project == project and draft.lease is lease:
                # A lost verification response can itself be retried until the preview expires.
                draft.cancelled = True
                return "unsent"
        if status["active"] and status["active"]["id"] == receipt:
            return "received"
        if history.load(project, device, view, receipt):
            return "received"
        # An expired preview and a deleted conversation cannot be distinguished.
        return "unknown"

    def act(self, op, body, scope, view, grant, current):
        body = dict(body)
        # A local administrator may reissue a shorter, lower-budget text grant
        # during an upgrade. A cap cannot substitute for approval or extend a lease.
        caps = None
        if op == "enable" and "caps" in body:
            caps = body.pop("caps")
            if (
                not isinstance(caps, dict)
                or set(caps) != {"until", "remaining"}
                or type(caps["until"]) is not int
                or type(caps["remaining"]) is not int
                or not 0 <= caps["remaining"] <= 10
            ):
                raise ValueError("请核对手机对话的有效期和剩余次数。")
        page = body.pop("page", 0)
        known = body.pop("known", "") if op == "status" else ""
        if type(page) is not int or not 0 <= page <= 100000 or not isinstance(known, str) or len(known) > 64:
            raise ValueError("无效的对话页码或版本。")
        if op not in ACTIONS or set(body) != {"project", *ACTIONS[op]}:
            raise ValueError("对话选项无效。")
        project = body["project"]
        if (
            not isinstance(project, str)
            or project == "unassigned"
            or not any(p["id"] == project for p in view.manifest["projects"])
        ):
            raise ValueError("请选择当前账号下的项目。")
        if view.manifest.get("warning") or view.manifest.get("view") != scope.stamp:
            raise RemoteDenied()
        if grant and op in ("enable", "disable", "delete"):
            raise RemoteDenied()
        if "confirm" in body and body["confirm"] is not True:
            raise ValueError("请先核对并确认操作。")
        if any(not isinstance(v, str) for k, v in body.items() if k not in ("minutes", "confirm")):
            raise ValueError("对话选项无效。")
        history = History(self.folder, scope.principal)
        device = key("sender", grant.device) if grant else ""
        with self.lock:
            self.tick()
            if not current():
                raise RemoteDenied()
            if self.lease and not any(p["id"] == self.lease.project for p in view.manifest["projects"]):
                self.lease = None
            lease = self.lease if grant else None
            if grant and op != "status" and (not lease or lease.grant != grant or lease.project != project):
                raise RemoteDenied()
            if op == "enable":
                if self.lease:
                    raise ValueError("请先关闭原来的手机对话授权。")
                period = body["minutes"]
                if type(period) is not int or period not in (30, 120, 480):
                    raise ValueError("请选择授权时长。")
                if not any(p["id"] == body["device"] for p in self._devices()):
                    raise RemoteDenied()
                target = self.app.remote.approved_grant(body["device"])
                if not target or target.principal != scope.principal or not current():
                    raise RemoteDenied()
                start, now = time.monotonic(), ms()
                until, remaining = now + period * 60000, 10
                if caps is not None:
                    if not now < caps["until"] <= until:
                        raise ValueError("手机对话授权期限无效。")
                    until, remaining = caps["until"], caps["remaining"]
                self.lease = Lease(target, project, start + (until - now) / 1000, until, remaining)
            elif op == "disable":
                if self.lease and self.lease.project != project:
                    raise ValueError("请前往获授权项目关闭手机对话。")
                self.lease = None
            elif op == "delete":
                history.delete(project, body["id"])
            elif op in ("preview", "send"):
                if lease and lease.remaining <= 0:
                    raise ValueError("本次授权次数已用完，请在电脑上重新授权。")
                if self.job:
                    raise CodexError("busy")
                if op == "preview":
                    return self._preview(body, project, history, device, scope, view, lease)
                draft = self.drafts.get(body["ticket"])
                if (
                    not draft
                    or draft.cancelled
                    or draft.project != project
                    or draft.device != device
                    or draft.lease is not lease
                ):
                    raise ValueError("预览已失效，请检查最新记录后重新预览。")
                self.drafts.pop(body["ticket"])
                if (
                    draft.task
                    and view.details.get(draft.task, {}).get("project") != project
                    or draft.source
                    and not history.load(project, device, view, draft.source)
                ):
                    raise CodexError("target")
                if not self._valid(draft) or not current():
                    raise RemoteDenied()
                if lease:
                    lease.remaining -= 1
                row = dict(
                    id=draft.receipt,
                    task=draft.task,
                    source=draft.source,
                    created=ms(),
                    prompt=draft.prompt,
                    exchanges=[],
                    mobile=bool(grant),
                )
                worker = Dispatch(draft.target, draft.prompt, lambda: self._valid(draft))
                self.job = Job(draft, worker, row)
                try:
                    worker.start()
                except Exception:
                    self.job = None
                    worker.close()
                    raise
            elif op in ("cancel", "answer"):
                job = self.job
                if (
                    not job
                    or job.item["id"] != body["id"]
                    or job.preview.project != project
                    or grant
                    and job.preview.lease is not lease
                    or not self._valid(job.preview)
                    or job.preview.task
                    and view.details.get(job.preview.task, {}).get("project") != project
                ):
                    raise CodexError("stale")
                if op == "cancel":
                    job.dispatch.cancel()
                else:
                    answer = content(body["answer"], 1000)
                    if answer != body["answer"].strip():
                        raise ValueError("请检查敏感文字或多余的格式。")
                    data = self._record(job)
                    if (
                        data["state"] != "waiting"
                        or data["request"] != body["request"]
                        or len(data["questions"]) != 1
                    ):
                        raise CodexError("stale")
                    job.dispatch.answer(body["request"], [answer])
                    job.item["exchanges"].append(
                        dict(question=data["questions"][0]["question"], answer=answer)
                    )
            self.tick()
            result = self._status(grant, project, history, device, view, 0 if op == "send" else page)
            result["rev"] = key(scope.stamp, project, device, json.dumps(result, ensure_ascii=False))
            if op == "verify":
                result["delivery"] = self._verify(body, project, lease, result, history, device, view)
            if not current():
                raise RemoteDenied()
            if known and known == result["rev"]:
                return {"same": True}
            result["serverTime"] = ms()
            return result

    def _preview(self, body, project, history, device, scope, view, lease):
        task, source = body["task"], body["source"]
        if task and source:
            raise CodexError("target")
        prompt = content(body["prompt"], 2000)
        row = None
        if source:
            items = history.load(project, device, view, source)
            if not items or items[0]["state"] != "done":
                raise CodexError("target")
            row = items[0]
            task = row["task"]
        target = Target.capture(self.app.board.reader.home, scope, view, project, task if not row else "")
        if row:
            clarification = "\n".join(
                f"澄清问题：{item['question']}\n用户答复：{item['answer']}" for item in row["exchanges"]
            )
            context = "上次提问\n" + shorten(row["prompt"], 1100)
            if clarification:
                context += "\n" + shorten(clarification, 950)
            context += "\n上次回复\n" + shorten(row["result"], 3980 - len(context))
            context = clean(context)[:4000]
            target = replace(target, context=context)
        ticket = secrets.token_hex(20)
        if len(self.drafts) >= 16:
            self.drafts.pop(next(iter(self.drafts)))
        self.drafts[ticket] = Preview(
            target, scope.principal, project, lease, device, time.monotonic() + 120, prompt, task, source
        )
        return dict(
            ticket=ticket,
            receipt=self.drafts[ticket].receipt,
            context=target.context,
            prompt=prompt,
            until=ms() + 120000,
        )
