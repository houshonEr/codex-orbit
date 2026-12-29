"""Project annotations belong to a linked account. The original Codex data stays read-only."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
from typing import TYPE_CHECKING

from .media import key

if TYPE_CHECKING:
    from .board import Snapshot

DEFAULTS = {"pinned": False, "archived": False, "description": "", "cover": "", "color": ""}


def annotation(value, limit):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"请输入不超过 {limit} 个字符的文字。")
    return value.strip().encode("utf-8", "replace").decode()


def covers(view):
    return {im["id"]: im["project"] for im in view.manifest.get("archive", {}).get("items", [])}


class Profiles:
    def __init__(self, archive: Path):
        self.path = archive.parent / "projects" / archive.name
        self.last = None

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if self.path.is_symlink() or self.path.parent.is_symlink():
            raise OSError
        with closing(sqlite3.connect(self.path, timeout=2)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete=ON")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS projects(
                    id TEXT PRIMARY KEY, pinned INTEGER NOT NULL, archived INTEGER NOT NULL,
                    description TEXT NOT NULL, cover TEXT NOT NULL, color TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS milestones(
                    project TEXT NOT NULL, task TEXT NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL,
                    PRIMARY KEY(project,task)
                );
                CREATE TABLE IF NOT EXISTS issues(
                    project TEXT NOT NULL, id TEXT NOT NULL, task TEXT NOT NULL,
                    text TEXT NOT NULL, resolved INTEGER NOT NULL, updated INTEGER NOT NULL,
                    PRIMARY KEY(project,id)
                );
            """)
            yield db

    def project(self, view: Snapshot) -> Snapshot:
        from .board import Snapshot

        if view.manifest.get("warning") or not self.path.is_file():
            return view
        try:
            stamp = self.path.stat().st_mtime_ns
            if self.last and self.last[0] is view and self.last[1] == stamp:
                return self.last[2]
            known = {p["id"] for p in view.manifest["projects"]}
            visible = covers(view)
            profiles = {}
            issues = {}
            with self.connect() as db:
                for r in db.execute("SELECT * FROM projects"):
                    pid = r["id"]
                    if pid in known:
                        profiles[pid] = dict(
                            pinned=bool(r["pinned"]),
                            archived=bool(r["archived"]),
                            color=r["color"],
                            description=r["description"],
                            cover=r["cover"] if visible.get(r["cover"]) == pid else "",
                            milestones=[],
                        )
                for item in db.execute("SELECT * FROM milestones ORDER BY created DESC"):
                    task = view.details.get(item["task"])
                    pid = item["project"]
                    if task and task["project"] == pid and pid in known:
                        data = profiles.setdefault(pid, dict(DEFAULTS, milestones=[]))
                        data["milestones"].append({k: item[k] for k in ("task", "note", "created")})
                for row in db.execute("SELECT * FROM issues ORDER BY project,id"):
                    pid, tid = row["project"], row["task"]
                    if pid not in known or tid and view.details.get(tid, {}).get("project") != pid:
                        continue
                    issues.setdefault(pid, {})[row["id"]] = dict(row)
            projects = []
            for p in view.manifest["projects"]:
                pid = p["id"]
                project = dict(p)
                if pid in profiles:
                    project["profile"] = profiles[pid]
                if pid in issues:
                    # Only a revision belongs on cards. Serve notes on demand in the current account.
                    project["issueRev"] = key(json.dumps(issues[pid], ensure_ascii=False))
                projects.append(project)
            result = Snapshot(
                dict(view.manifest, projects=projects),
                view.details,
                view.photos,
                view.index,
                view.locations,
                roots=view.roots,
                issues=issues,
            )
            self.last = view, stamp, result
            return result
        except (sqlite3.Error, OSError):
            return Snapshot(
                dict(view.manifest, profileWarning=True),
                view.details,
                view.photos,
                view.index,
                view.locations,
                roots=view.roots,
            )

    def change(self, view: Snapshot, body: dict):
        pid = body.get("project")
        patch = body.get("patch")
        if not isinstance(pid, str) or pid not in {p["id"] for p in view.manifest["projects"]}:
            raise ValueError("项目不在当前账号中。")
        if not isinstance(patch, dict) or not patch:
            raise ValueError("缺少项目信息。")
        with self.connect() as db, db:
            db.execute("BEGIN IMMEDIATE")
            if set(patch) == {"milestone"}:
                entry = patch["milestone"]
                if not isinstance(entry, dict) or set(entry) != {"task", "note"}:
                    raise ValueError("请选择要标记的任务。")
                tid = entry["task"]
                if not isinstance(tid, str) or view.details.get(tid, {}).get("project") != pid:
                    raise ValueError("任务不在当前项目内。")
                if entry["note"] is None:
                    db.execute("DELETE FROM milestones WHERE project=? AND task=?", (pid, tid))
                else:
                    db.execute(
                        """INSERT INTO milestones VALUES(?,?,?,?)
                                ON CONFLICT(project,task) DO UPDATE SET note=excluded.note""",
                        (pid, tid, annotation(entry["note"], 120), int(time.time() * 1000)),
                    )
            else:
                if not patch.keys() <= DEFAULTS.keys():
                    raise ValueError("不支持此项设置。")
                row = db.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
                data = {k: row[k] for k in DEFAULTS} if row else DEFAULTS.copy()
                for flag in ("pinned", "archived"):
                    if flag in patch and not isinstance(patch[flag], bool):
                        raise ValueError("开关设置无效。")
                if "color" in patch and (
                    not isinstance(patch["color"], str)
                    or not re.fullmatch(r"(?:#[0-9a-fA-F]{6})?", patch["color"])
                ):
                    raise ValueError("请选择有效的项目颜色。")
                if "cover" in patch and (
                    not isinstance(patch["cover"], str)
                    or patch["cover"]
                    and covers(view).get(patch["cover"]) != pid
                ):
                    raise ValueError("请选择当前项目中已归档的图片。")
                data.update(patch)
                data["description"] = annotation(data["description"], 240)
                db.execute(
                    """INSERT OR REPLACE INTO projects(id,pinned,archived,description,cover,color)
                               VALUES(?,?,?,?,?,?)""",
                    (pid, *(data[k] for k in DEFAULTS)),
                )
        self.last = None
