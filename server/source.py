"""Read-only Codex local adapters.

Prefer the paginated history projection. The physical rollout id can change when
a conversation resumes. Only resolve segments named for an indexed main thread.
Older clients without the projection can be read from public JSONL events.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
from contextlib import ExitStack, closing
from datetime import datetime
from pathlib import Path

from .codex import Scope, account_key
from .media import key, pathstr
from .tasks import Turn, to_ms
from .text import clean

UUID = r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}"
ROLLOUT = re.compile(rf"({UUID})(?:_({UUID}))?\.jsonl$", re.I)
MAIN = {"vscode", "cli", "exec", "appServer", "app_server", "codex", "desktop", "unknown"}
PLAN = {
    "plan",
    "planUpdate",
    "planUpdated",
    "plan_update",
    "plan_updated",
    "turnPlanUpdated",
    "turn_plan_updated",
}
PUBLIC = {
    "userMessage",
    "agentMessage",
    "fileChange",
    "imageView",
    "imageGeneration",
    "image_generation",
} | PLAN
LOG_ITEMS = {kind.lower() for kind in PUBLIC | {"commandExecution"}}
OTHER = "unassigned"


def read_json(path: Path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (ValueError, OSError):
        return default


def db_file(home: Path, prefix: str) -> Path | None:
    candidates = [p for p in home.glob(prefix + "_*.sqlite") if p.stem.split("_")[-1].isdigit()]
    return max(candidates, key=lambda p: int(p.stem.split("_")[-1]), default=None)


def connect(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1.5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA query_only = ON")
    return db


def cols(db: sqlite3.Connection, table: str) -> set:
    return {r["name"] for r in db.execute("SELECT name FROM pragma_table_info(?)", (table,))}


def rows(db: sqlite3.Connection, table: str, fields: str) -> list:
    available = cols(db, table)
    if not available:
        return []
    names = [n if n in available else "NULL AS " + n for n in fields.split()]
    return [dict(row) for row in db.execute(f"SELECT {','.join(names)} FROM {table}")]


def as_key(cwd: str) -> str:
    return pathstr(cwd).casefold()


def metadata(db, home: Path):
    project_rows = rows(db, "projects", "id name position") if db else []
    roots = rows(db, "project_roots", "project_id path") if db else []
    # Only the legacy membership and root maps are used. No authentication files.
    legacy = read_json(home / ".codex-global-state.json", {}) or {}
    assigns = legacy.get("thread-project-assignments") or {}
    migrations = legacy.get("app-server-project-id-by-legacy-project-id-by-host") or {}
    aliases = {
        old: new
        for host, mapping in migrations.items()
        if host.startswith("local:") and isinstance(mapping, dict)
        for old, new in mapping.items()
    }
    for value in assigns.values():
        if isinstance(value, dict) and value.get("projectId") in aliases:
            value["projectId"] = aliases[value["projectId"]]
    detached = set(legacy.get("projectless-thread-ids") or [])
    projects, by_root, directories = {}, {}, {}
    for p in sorted(project_rows, key=lambda p: p["position"] or 0):
        if p.get("id") and p.get("name"):
            projects[p["id"]] = {"id": key(p["id"]), "name": clean(p["name"])}
    for row in roots:
        if row["path"] and row["project_id"] in projects:
            by_root[as_key(row["path"])] = row["project_id"]
            directories.setdefault(row["project_id"], set()).add(Path(pathstr(row["path"])))
    for pid, info in (legacy.get("local-projects") or {}).items():
        if not isinstance(info, dict):
            continue
        pid = aliases.get(pid, pid)
        if not project_rows and info.get("name"):
            projects[pid] = {"id": key(pid), "name": clean(info["name"])}
        if pid in projects:
            for root in info.get("rootPaths") or []:
                by_root.setdefault(as_key(root), pid)
                if by_root[as_key(root)] == pid:
                    directories.setdefault(pid, set()).add(Path(pathstr(root)))

    indexed = (
        rows(
            db,
            "threads",
            "id name title cwd source thread_source archived model project_id rollout_path "
            "attached_thread_parent_id agent_role agent_path updated_at creator_user_id creator_account_id",
        )
        if db
        else []
    )
    threads = {}
    for r in indexed:
        if (
            not r["id"]
            or r["attached_thread_parent_id"]
            or r["agent_role"]
            or r["agent_path"]
            or (r["source"] and r["source"] not in MAIN)
            or r["thread_source"] in ("chatgpt_handoff", "subagent", "automation")
        ):
            continue
        r["name"] = r["name"] or r["title"] or ""
        r["cwd"] = r["cwd"] or ""
        r["archived"] = bool(r["archived"])
        r["owner"] = account_key(r.pop("creator_user_id"), r.pop("creator_account_id"))
        threads[r["id"]] = r
    return projects, by_root, assigns, detached, threads, directories


def assign(thread, projects, by_root, assignments, detached):
    tid = thread["id"]
    explicit = assignments.get(tid) or {}
    pid = thread.get("project_id") or (explicit.get("projectId") if isinstance(explicit, dict) else None)
    cwd = thread.get("cwd") or ""
    folder = as_key(cwd)
    if tid in detached:
        pid = None
    elif pid not in projects:
        pid = by_root.get(folder)
    if pid in projects:
        item = projects[pid]
        thread.update(project=item["id"], label=item["name"])
    else:
        thread.update(project=OTHER, label="未归类")


def projected(db: sqlite3.Connection, sid: str, base: dict, available: set) -> list[Turn]:
    # Select only public item blobs. Command text, tool arguments, outputs and
    # private model items are never requested from the projection.
    optional = ",".join(
        name if name in available else "NULL AS " + name for name in ["duration_ms", "final_agent_item_id"]
    )
    turns = {}
    end_items = {}
    for row in db.execute(
        "SELECT turn_id,status,started_at,completed_at,"
        + optional
        + " FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal",
        (sid,),
    ):
        tid = row["turn_id"]
        turns[tid] = Turn(
            tid, row["status"], to_ms(row["started_at"]), to_ms(row["completed_at"]), row["duration_ms"] or 0
        )
        end_items[tid] = row["final_agent_item_id"]
    if not turns:
        return []
    params = (sid, *sorted(PUBLIC))
    slots = ",".join("?" for _ in PUBLIC)
    for row in db.execute(
        f"""SELECT turn_id,item_id,created_at_ms,item_json FROM thread_items
                                WHERE thread_id=? AND item_type IN ({slots}) ORDER BY rollout_ordinal""",
        params,
    ):
        turn = turns.get(row["turn_id"])
        if turn:
            try:
                item = json.loads(row["item_json"])
                is_final = bool(row["item_id"]) and end_items[turn.uid] == row["item_id"]
                turn.take(item, to_ms(row["created_at_ms"]), base["cwd"], is_final)
            except (ValueError, TypeError, AttributeError):
                continue
    for row in db.execute(
        """SELECT turn_id,created_at_ms AS stamp FROM thread_items
                               WHERE thread_id=? AND item_type='commandExecution'""",
        (sid,),
    ):
        turn = turns.get(row["turn_id"])
        if turn:
            stamp = to_ms(row["stamp"])
            turn.commands += 1
            turn.events.append((stamp, "commands"))
            turn.updated = max(turn.updated, stamp)
    return list(turns.values())


def stamp_ms(text) -> int:
    try:
        return int(datetime.fromisoformat(text).timestamp() * 1000)
    except (ValueError, TypeError, OverflowError):
        return 0


def session_header(path):
    try:
        with path.open("rb") as f:
            meta = json.loads(f.readline(8 * 1024 * 1024))
        info = meta["payload"]
        if meta["type"] != "session_meta" or info.get("source", "unknown") not in MAIN:
            return None
        if info.get("thread_source") in ("subagent", "chatgpt_handoff", "automation"):
            return None
        return dict(
            id=info["id"],
            cwd=info.get("cwd", ""),
            name="",
            archived=False,
            model=info.get("model", ""),
            owner=account_key(info.get("creator_user_id"), info.get("creator_account_id")),
        )
    except (ValueError, TypeError, OSError, KeyError):
        return None


def from_log(path: Path, cwd: str) -> list[Turn]:
    """Older event logs. Never turn tool outputs, reasoning or system messages into cards."""
    turns, turn = {}, None
    with path.open("rb") as log:
        for raw in log:
            if b'"event_msg"' not in raw[:180]:
                continue
            try:
                event = json.loads(raw)
                if event["type"] != "event_msg":
                    continue
                p = event["payload"]
                kind = p["type"]
                t = stamp_ms(event.get("timestamp"))
                if kind == "task_started":
                    tid = p.get("turn_id") or key(path.name, str(t))
                    turn = Turn(tid, "inProgress", to_ms(p.get("started_at")) or t, 0)
                    turns[tid] = turn
                    continue
                if kind == "user_message" and (turn is None or turn.end):
                    tid = p.get("turn_id") or key(path.name, str(t))
                    turn = Turn(tid, "inProgress", t, 0)
                    turns[tid] = turn
                if not turn:
                    continue
                cur = turns.get(p.get("turn_id"), turn)
                if kind in ("task_complete", "turn_aborted", "task_failed"):
                    cur.end = to_ms(p.get("completed_at")) or t
                    cur.duration = p.get("duration_ms") or 0
                    cur.state = {
                        "task_complete": "completed",
                        "turn_aborted": "interrupted",
                        "task_failed": "failed",
                    }[kind]
                    if p.get("last_agent_message") and not cur.result:
                        cur.take({"type": "agentMessage", "text": p["last_agent_message"]}, t, cwd, True)
                elif kind in PLAN:
                    cur.take(p, t, cwd)
                elif kind == "item_completed":
                    item = p.get("item") or {}
                    k = item.get("type", "").lower()
                    if k not in LOG_ITEMS:
                        continue
                    if k == "agentmessage" and "text" not in item:
                        item["text"] = "".join(i["text"] for i in item.get("content", []) if "text" in i)
                    if k == "filechange" and isinstance(item.get("changes"), dict):
                        item["changes"] = [
                            dict(v, path=name, kind=v.get("type", "update"))
                            for name, v in item["changes"].items()
                        ]
                    cur.take(item, p.get("completed_at_ms") or t, cwd)
                elif kind == "user_message":
                    cur.take(
                        {"type": "userMessage", "content": [{"type": "text", "text": p.get("message", "")}]},
                        t,
                        cwd,
                    )
                elif kind == "agent_message":
                    cur.take(
                        {"type": "agentMessage", "text": p.get("message", ""), "phase": p.get("phase")},
                        t,
                        cwd,
                    )
                elif kind == "view_image_tool_call":
                    cur.take({"type": "imageView", "path": p.get("path", "")}, t, cwd)
                elif kind == "patch_apply_end" and p.get("success"):
                    changes = [
                        dict(v, path=name, kind=v.get("type", "update"))
                        for name, v in p.get("changes", {}).items()
                    ]
                    cur.take({"type": "fileChange", "changes": changes}, t, cwd)
                elif kind == "exec_command_end":
                    cur.take({"type": "commandExecution"}, t, cwd)
            except (ValueError, KeyError, TypeError, AttributeError):
                continue  # a partially appended last line can be read on the next pass
    return list(turns.values())


class Reader:
    def __init__(self, home: Path):
        self.home = home
        self.roots: dict[str, Path] = {}
        self.cache, self.logs, self.headers = {}, {}, {}
        self.checked = -100.0

    def scan_files(self, force):
        if not force and time.monotonic() - self.checked < 20:
            return
        logs = {}
        for name in ("sessions", "archived_sessions"):
            for path in (self.home / name).rglob("rollout-*.jsonl"):
                m = ROLLOUT.search(path.name)
                if not m:
                    continue
                base, sid = m[1], m[2] or m[1]
                logs.setdefault(base, {})[sid] = path
        self.checked = time.monotonic()
        self.logs = logs

    def load(self, force=False, scope: Scope | None = None):
        self.scan_files(force)
        state = db_file(self.home, "state")
        history = db_file(self.home, "thread_history")
        with ExitStack() as stack:
            db = stack.enter_context(closing(connect(state))) if state else None
            hist = stack.enter_context(closing(connect(history))) if history else None
            if db:
                db.execute("BEGIN")
            if hist:
                hist.execute("BEGIN")
            projects, by_root, assignments, detached, threads, directories = metadata(db, self.home)
            if not db or not cols(db, "threads"):
                for tid, paths in self.logs.items():
                    path = next(iter(paths.values()))
                    if path not in self.headers:
                        self.headers[path] = session_header(path)
                    info = self.headers[path]
                    if info:
                        threads[tid] = {**info, "id": tid, "archived": "archived_sessions" in path.parts}
            if not projects:
                for th in threads.values():
                    folder = as_key(th["cwd"])
                    if folder and "/documents/codex/" not in folder and th["id"] not in detached:
                        projects[folder] = {
                            "id": key(folder),
                            "name": clean(pathstr(th["cwd"]).split("/")[-1]),
                        }
                        by_root[folder] = folder

            available = cols(hist, "thread_turns") if hist else set()
            item_cols = cols(hist, "thread_items") if hist else set()
            can_project = {
                "status",
                "started_at",
                "completed_at",
                "turn_id",
                "thread_id",
                "rollout_ordinal",
            } <= available and {
                "item_id",
                "item_type",
                "created_at_ms",
                "item_json",
                "thread_id",
                "turn_id",
                "rollout_ordinal",
            } <= item_cols
            versions = {}
            if can_project and {"items_revision", "thread_id"} <= cols(
                hist, "thread_history_projection_state"
            ):
                versions = dict(
                    hist.execute("SELECT thread_id,items_revision FROM thread_history_projection_state")
                )
                # A turn can stop between item writes, leaving items_revision unchanged.
                for row in hist.execute("""SELECT thread_id, count(*) AS n, max(completed_at) AS ended,
                        sum(status='inProgress') AS active, sum(status='completed') AS done,
                        sum(status='interrupted') AS stopped
                        FROM thread_turns GROUP BY thread_id"""):
                    if row["thread_id"] in versions:
                        versions[row["thread_id"]] = (versions[row["thread_id"]], *tuple(row)[1:])
            old, new = self.cache, {}
            groups = []
            modes = set()
            for tid, thread in threads.items():
                # Narrow the candidate set before reading messages, patches or image paths.
                # The final snapshot independently enforces the same checks on all indexes.
                if scope is not None and (
                    not scope.principal
                    or thread.get("owner") != scope.principal
                    or key(tid) not in scope.threads
                ):
                    continue
                assign(thread, projects, by_root, assignments, detached)
                if (
                    scope is not None
                    and scope.projects is not None
                    and thread["project"] != OTHER
                    and thread["project"] not in scope.projects
                ):
                    continue
                physical = {tid: None, **self.logs.get(tid, {})}
                active_path = thread.get("rollout_path")
                if active_path:
                    m = ROLLOUT.search(Path(active_path).name)
                    if m and m[1] == tid:
                        physical.setdefault(m[2] or tid, None)
                turns = {}
                for sid, path in physical.items():
                    version = (sid, versions.get(sid), thread["cwd"])
                    segment = None
                    if can_project:
                        if versions.get(sid) is not None and version in old and not force:
                            segment = old[version]
                        else:
                            segment = projected(hist, sid, thread, available)
                        if segment:
                            modes.add("sqlite")
                            new[version] = segment
                    if not segment and path:
                        try:
                            st = path.stat()
                            version = (path, st.st_size, st.st_mtime_ns)
                            segment = old.get(version) if not force else None
                            if segment is None:
                                segment = from_log(path, thread["cwd"])
                            if segment:
                                modes.add("jsonl")
                                new[version] = segment
                        except OSError:
                            continue
                    for turn in segment or []:
                        if turn.requests:
                            turns[turn.uid] = turn
                if turns:
                    groups.append((thread, sorted(turns.values(), key=lambda turn: turn.start)))
            self.cache = new
            # Keep paths private. Only expose a single unambiguous root to the
            # opt-in local collector, never infer a common ancestor of unrelated paths.
            paths = {projects[pid]["id"]: roots for pid, roots in directories.items() if pid in projects}
            codes = set(paths)
            for thread, _ in groups:
                project = thread["project"]
                if project != OTHER and project not in codes:
                    paths.setdefault(project, set()).add(Path(pathstr(thread["cwd"])))
            self.roots = {k: next(iter(v)) for k, v in paths.items() if len(v) == 1}
            return (
                list(projects.values()),
                groups,
                "+".join(sorted(modes)) or ("empty" if db or self.logs else "missing"),
            )
