"""Short-lived observations for the initiating control channel. Never store commands or replay actions."""

from __future__ import annotations

import re
import secrets
import time
from collections import deque
from dataclasses import dataclass, field

from .relay import ms

START = {"send", "recover", "attach", "desktop/join", "desktop/branch", "desktop/handoff"}
WINDOW = {
    "desktop/steer",
    "desktop/suspend",
    "desktop/recover",
    "desktop/decide",
    "desktop/reveal",
    "desktop/locate",
    "desktop/restore",
}
TRACKED = START | WINDOW | {"steer", "interrupt", "suspend", "respond"}
MAX_AGE = 30 * 60


def reference(op, fields):
    if "track" not in fields:
        return ""
    token = fields.pop("track")
    if (
        op not in TRACKED
        or not isinstance(token, str)
        or not re.fullmatch("[0-9a-f]{32}", token)
        or token in fields.values()
        or token == str(fields.get("nonce", "")).lower()
    ):
        raise ValueError("请刷新后重新核对操作编号。")
    return token


@dataclass(repr=False)
class Delivery:
    channel: str
    project: str
    op: str
    id: str
    task: str = ""
    job: str = ""
    match: str = ""
    state: str = "pending"
    created: int = field(default_factory=ms)
    updated: int = 0
    expires: float = field(default_factory=lambda: time.monotonic() + MAX_AGE)

    def settle(self, state, task=""):
        if self.state in ("pending", "received"):
            self.state = state
            self.updated = ms()
            self.task = task or self.task

    def display(self):
        return dict(
            id=self.id,
            op=self.op,
            task=self.task,
            state=self.state,
            created=self.created,
            updated=self.updated or self.created,
        )


class Deliveries:
    """A bounded view separate from deduplication. All calls run under Control.lock."""

    def __init__(self):
        self.items = deque(maxlen=256)

    def clear(self, channel=None):
        if channel is None:
            self.items.clear()
        else:
            self.items = deque((r for r in self.items if r.channel != channel), maxlen=self.items.maxlen)

    def prune(self, allowed=None):
        now = time.monotonic()
        while self.items and self.items[-1].expires <= now:
            self.items.pop()
        if allowed is not None and any(r.project not in allowed for r in self.items):
            self.items = deque((r for r in self.items if r.project in allowed), maxlen=self.items.maxlen)

    def for_project(self, project, channel):
        if not channel:
            return []
        self.prune()
        result = []
        for r in self.items:
            if r.channel == channel and r.project == project:
                result.append(r.display())
                if len(result) == 24:
                    break
        return result

    def prepare(self, op, fields, track):
        if op not in TRACKED:
            return None
        self.prune()
        channel = fields["channel"]
        if track and any(r.channel == channel and r.id == track for r in self.items):
            raise ValueError("这个回执编号已经使用。请先核对操作记录。")
        return Delivery(channel, fields["project"], op, track or secrets.token_hex(16))

    def submitted(self, receipt, *, job=None, window=None, match=""):
        if not receipt:
            return
        if window:
            receipt.task = window.task
            window.delivery = receipt
        elif job:
            receipt.job = job.item["id"]
            receipt.task = job.item.get("point") or ""
            receipt.match = match or ""
            if receipt.op == "send" or receipt.op == "steer" and not match:
                receipt.settle("received")
        self.items.appendleft(receipt)

    def observe(self, job, kind, data):
        if kind not in ("running", "steered", "resolved", "end"):
            return
        for r in self.items:
            if not r.job or r.job != job.item["id"] or r.state not in ("received", "pending"):
                continue
            if kind == "running" and r.op in START:
                r.settle("confirmed", data.get("task"))
            elif kind == "steered" and r.op == "steer" and r.match and r.match == data.get("id"):
                accepted = data.get("accepted")
                r.settle("confirmed" if accepted is True else "failed" if accepted is False else "uncertain")
            elif kind == "resolved" and r.op == "respond" and r.match == data.get("id"):
                # In a shared session another client may have resolved it first.
                r.settle("confirmed" if data.get("sent") is True else "received")
                r.match = ""
            elif kind == "end":
                state = data.get("state")
                if (
                    r.op in ("suspend", "interrupt")
                    and state in ("paused", "interrupted")
                    and not job.revoked
                ):
                    r.settle("confirmed")
                elif r.op == "send" and state == "cancelled":
                    r.settle("failed")
                elif r.state == "pending" or r.op == "send":
                    r.settle("uncertain")
