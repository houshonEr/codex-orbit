"""Project summaries from the already visible task digests, without network or model calls."""

from __future__ import annotations

import time
from collections import Counter
from typing import TYPE_CHECKING
from uuid import uuid4

from .brief import excerpt
from .media import key
from .profiles import annotation
from .text import clean, shorten

if TYPE_CHECKING:
    from .board import Snapshot
    from .profiles import Profiles

RANGES = {
    "all": "全部记录",
    "1": "最近 24 小时",
    "7": "最近 7 天",
    "30": "最近 30 天",
    "milestones": "仅里程碑",
}
PRIORITY = {"question": 0, "failed": 1, "manual": 2, "interrupted": 3, "pending": 4}


def _automatic(task):
    """The source task owns a suggestion. Avoid duplicating a question as pending work."""
    state = task["state"]
    pending = (task.get("digest") or {}).get("pending", [])
    if state == "running" and task.get("news", {}).get("kind") == "question":
        notes = task.get("notes")
        question = excerpt(notes[-1]["text"]) if notes else ""
        stamp = str(notes[-1]["time"] if notes else task["news"].get("time", 0))
        yield "question", shorten(question, 200) or "有一条提问需要回复", stamp
    elif state in ("failed", "interrupted"):
        prefix = "任务失败" if state == "failed" else "任务已中断"
        title = excerpt(task["title"])
        yield state, f"{prefix} · {title}" if title else prefix, ""
    elif state in ("running", "done"):
        for text in pending:
            if text and not text.startswith("计划待办 · "):
                yield "pending", text, text


def project_issues(view: Snapshot, project: str):
    """Project-wide queue. Only manual notes and decisions about visible sources persist."""
    records = view.issues.get(project, {})
    items = []
    for task in view.details.values():
        if task["project"] != project:
            continue
        for kind, text, marker in _automatic(task):
            ident = key(project, task["id"], kind, marker)
            decision = records.get(ident)
            items.append(
                dict(
                    id=ident,
                    kind=kind,
                    text=text,
                    task=task["id"],
                    resolved=bool(decision),
                    updated=decision["updated"] if decision else task["updated"],
                )
            )
    for row in records.values():
        if row["text"]:
            items.append(
                dict(
                    id=row["id"],
                    kind="manual",
                    text=row["text"],
                    task=row["task"],
                    resolved=bool(row["resolved"]),
                    updated=row["updated"],
                )
            )
    return sorted(items, key=lambda item: (item["resolved"], PRIORITY[item["kind"]], -item["updated"]))


def change_issue(profiles: Profiles, view: Snapshot, body: dict):
    """Called under Board.lock after the local role, account and view stamp have been checked."""
    pid, op = body.get("project"), body.get("op")
    if view.manifest.get("profileWarning") or view.manifest.get("warning"):
        raise ValueError("项目资料暂不可用，请刷新后重试。")
    if not isinstance(pid, str) or pid not in {p["id"] for p in view.manifest["projects"]}:
        raise ValueError("项目不在当前账号中。")
    if op not in ("add", "edit", "remove", "resolve", "reopen"):
        raise ValueError("请选择有效的问题操作。")
    fields = {"op", "project"}
    if op != "add":
        fields.add("id")
    if op in ("add", "edit"):
        fields.update({"task", "text"})
    if set(body) != fields:
        raise ValueError("请检查问题内容与关联任务。")

    ident = body.get("id")
    resolved = False
    manual = True
    if op != "add":
        item = next((i for i in project_issues(view, pid) if i["id"] == ident), None)
        if not item:
            raise ValueError("问题已变化，请刷新后重试。")
        manual = item["kind"] == "manual"
        if not manual and op in ("edit", "remove"):
            raise ValueError("只能编辑或删除手动添加的问题。")
        resolved, text, tid = item["resolved"], item["text"] if manual else "", item["task"]
    else:
        ident = uuid4().hex
    if op in ("add", "edit"):
        tid = body["task"]
        if not isinstance(tid, str) or tid and view.details.get(tid, {}).get("project") != pid:
            raise ValueError("请选择当前项目内的任务。")
        text = clean(annotation(body["text"], 200))
        if not text:
            raise ValueError("请填写问题内容。")
    elif op in ("resolve", "reopen"):
        resolved = op == "resolve"
    with profiles.connect() as db, db:
        if op == "remove" or (not manual and not resolved):
            db.execute("DELETE FROM issues WHERE project=? AND id=?", (pid, ident))
        else:
            # Empty text marks an automatic suggestion. Never copy its source from the task DB.
            db.execute(
                """INSERT OR REPLACE INTO issues(project,id,task,text,resolved,updated)
                   VALUES(?,?,?,?,?,?)""",
                (pid, ident, tid, text, resolved, int(time.time() * 1000)),
            )
    profiles.last = None


class Phase:
    """Shared, rolling time window for the workbench and every export format."""

    def __init__(self, view: Snapshot, project: str, period: str):
        info = next((p for p in view.manifest["projects"] if p["id"] == project), None)
        if not info or period not in RANGES:
            raise ValueError("检查所选项目与报告范围。")
        self.info = info
        self.profile = info.get("profile", {})
        self.period = period
        self.created = int(time.time() * 1000)
        duration = int(period) * 86400000 if period.isdecimal() else 0
        self.since = self.created - duration if duration else 0
        self.tasks, previous = {}, {}
        marks = {m["task"]: m["note"] for m in self.profile.get("milestones", [])}
        for card in view.manifest["tasks"]:
            if card["project"] != project or (period == "milestones" and card["id"] not in marks):
                continue
            tid = card["id"]
            if card["updated"] >= self.since:
                self.tasks[tid] = view.details[tid]
            elif duration and card["updated"] >= self.since - duration:
                previous[tid] = view.details[tid]
        self.marks = {tid: note for tid, note in marks.items() if tid in self.tasks}
        self.issues = project_issues(view, project)
        self.selected_issues = [
            issue
            for issue in self.issues
            if issue["task"] in self.tasks
            or (not issue["task"] and period != "milestones" and issue["updated"] >= self.since)
        ]
        versions = Counter(
            row["task"]
            for row in view.manifest.get("archive", {}).get("items", [])
            if row["project"] == project and row["role"] == "result"
        )

        def stats(tasks):
            counts = Counter(task["state"] for task in tasks.values())
            return dict(
                total=len(tasks),
                done=counts["done"],
                running=counts["running"],
                interrupted=counts["interrupted"],
                failed=counts["failed"],
                files=len({f["name"] for task in tasks.values() for f in task["changes"]}),
                versions=sum(versions[tid] for tid in tasks),
                marks=len(marks.keys() & tasks.keys()),
            )

        self.stats = stats(self.tasks)
        self.previous = stats(previous) if duration else None

    def summary(self):
        stats = self.stats
        if not stats["total"]:
            return "尚未标记里程碑。" if self.period == "milestones" else "这段时间没有更新的任务。"
        parts = [f"共 {stats['total']} 轮任务，完成 {stats['done']} 轮"]
        for state, label in [("running", "进行中"), ("failed", "失败"), ("interrupted", "中断")]:
            if stats[state]:
                parts.append(f"{stats[state]} 轮{label}")
        unknown = stats["total"] - sum(stats[k] for k in ("done", "running", "failed", "interrupted"))
        if unknown:
            parts.append(f"{unknown} 轮状态待确认")
        line = "，".join(parts) + "。"
        if self.previous:
            delta = stats["done"] - self.previous["done"]
            if delta:
                line += f"比上期{'多' if delta > 0 else '少'}完成 {abs(delta)} 轮。"
            else:
                line += "完成数与上期相同。"
        focus = next(
            (
                (task.get("brief") or {}).get("stage")
                for task in self.tasks.values()
                if task["state"] == "running" and (task.get("brief") or {}).get("stage")
            ),
            None,
        )
        if focus:
            line += "当前计划正在推进「" + shorten(focus, 56) + "」。"
        return line

    def points(self, bucket, limit=4):
        """Prefer separate rounds over several bullets from the newest reply."""
        rows = []
        for task in self.tasks.values():
            if task["state"] in ("done", "running"):
                points = (task.get("digest") or {}).get(bucket, [])
                rows.extend((idx, task["id"], text) for idx, text in enumerate(points) if text)
        seen, result = set(), []
        for _, tid, text in sorted(rows, key=lambda row: row[0]):
            if text.casefold() in seen:
                continue
            seen.add(text.casefold())
            result.append(dict(task=tid, text=text))
            if len(result) == limit:
                break
        return result

    def next_steps(self):
        candidates = []
        for issue in self.selected_issues:
            if issue["resolved"] or issue["kind"] == "manual":
                continue
            text = issue["text"]
            if issue["kind"] in ("failed", "interrupted"):
                text = "检查原因并确认是否继续 · " + text
            elif issue["kind"] == "question":
                text = "待答复 · " + text
            candidates.append((PRIORITY[issue["kind"]], issue["task"], text))
        for task in self.tasks.values():
            if task["state"] == "running":
                step = next((s["text"] for s in task.get("plan", []) if s["status"] == "pending"), "")
                if step and (label := excerpt(step)):
                    candidates.append((2, task["id"], "计划待办 · " + shorten(label, 100)))
        seen, result = set(), []
        for _, tid, text in sorted(candidates, key=lambda row: row[0]):
            if text.casefold() not in seen:
                result.append(dict(task=tid, text=text))
                seen.add(text.casefold())
            if len(result) == 3:
                break
        return result


def assistant(view: Snapshot, project: str, period: str):
    phase = Phase(view, project, period)
    return {
        "generated": phase.created,
        "range": period,
        "summary": phase.summary(),
        "stats": phase.stats,
        "previous": phase.previous,
        "changes": phase.points("changes"),
        "verification": phase.points("verification", 3),
        "next": phase.next_steps(),
        "issues": phase.issues,
    }
