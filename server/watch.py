"""Opt-in, non-recursive image folders. Configuration stays in the owner's local archive."""

from __future__ import annotations

import os
import shutil
import sqlite3
import stat
import time
from pathlib import Path

from .media import BLOCKED, Photo, key
from .text import clean

SCHEMA = """
CREATE TABLE IF NOT EXISTS watch_folders (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, folder TEXT NOT NULL, binding TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS watch_files (
  watch TEXT NOT NULL REFERENCES watch_folders(id) ON DELETE CASCADE,
  series TEXT NOT NULL, stamp TEXT NOT NULL, PRIMARY KEY(watch,series)
);
"""

MAX_FOLDERS = 6
MAX_ENTRIES = 400
RESERVE = 256 * 1024**2
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
PRIVATE = BLOCKED | {
    "private",
    "secrets",
    "credentials",
    "passwords",
    "keys",
    "system volume information",
    "users",
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "system32",
    "desktop",
    "documents",
    "downloads",
    "pictures",
    "onedrive",
    "library",
    "桌面",
    "我的文档",
    "下载",
    "私密",
    "私人",
    "个人资料",
    "密码",
    "密钥",
}
INVALID = "请填写项目内的专用子目录，例如 output/charts。不能使用根目录、隐藏目录或链接。"
MOVED = "项目根目录已变化，已暂停。核实项目位置后，请停止此规则并重新添加。"
MISSING = "找不到目录或没有读取权限。请恢复目录后重试。"
OVERFLOW = f"目录超过 {MAX_ENTRIES} 个条目，已暂停。请整理目录或选择更小的子目录。"
LOW_SPACE = "归档磁盘可用空间不足 256 MB，目录采集已暂停。请释放空间后重试。"
WRITE_ERROR = "暂时无法保存监控图片。请检查本机可用空间与写入权限后重试。"


def disk_free(directory: Path):
    try:
        return shutil.disk_usage(directory).free
    except OSError:
        return None


def allowed(name: str):
    # No alternate streams, DOS aliases, trailing dots, hidden names or URL decoding.
    return (
        bool(name)
        and name == name.strip()
        and name.casefold() not in PRIVATE
        and not name.startswith((".", "$"))
        and not name.endswith(".")
        and not any(c in '<>:"/\\|?*%~' or ord(c) < 32 for c in name)
        and not Path(name).is_reserved()
    )


def linked(st):
    return (
        stat.S_ISLNK(st.st_mode) or getattr(st, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def hidden(st):
    return getattr(st, "st_file_attributes", 0) & (stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM)


def directory(root, relative, binding=""):
    if not root or not isinstance(relative, str) or len(relative) > 220:
        raise ValueError(INVALID)
    parts = relative.replace("\\", "/").split("/")
    if len(parts) > 8 or not all(map(allowed, parts)):
        raise ValueError(INVALID)
    root = Path(root)
    if (
        not root.is_absolute()
        or root == root.parent
        or root == Path.home()
        or root.parent.name.casefold() in {"users", "home"}
        or root.as_posix().startswith("//")
        or ".." in root.parts
        or not allowed(root.name)
        or any(p.startswith(".") for p in root.parts)
        or root.parts[1].casefold() in {"dev", "sys", "proc", "windows", "program files", "programdata"}
    ):
        raise ValueError(INVALID)
    for parent in reversed(root.parents):
        if linked(parent.lstat()):
            raise ValueError(INVALID)
    st = root.lstat()
    if linked(st) or hidden(st) or not stat.S_ISDIR(st.st_mode):
        raise ValueError(INVALID)
    # The OS may expose a workspace through a short-form Windows parent directory.
    root = root.resolve(strict=True)
    if root == Path.home().resolve() or not allowed(root.name) or any(p.startswith(".") for p in root.parts):
        raise ValueError(INVALID)
    device = st.st_dev
    identity = key(os.path.normcase(str(root)), str(st.st_dev), str(st.st_ino))
    if binding and binding != identity:
        raise ValueError(MOVED)
    path = root
    for part in parts:
        path /= part
        st = path.lstat()
        if linked(st) or hidden(st) or not stat.S_ISDIR(st.st_mode) or st.st_dev != device:
            raise ValueError(INVALID)
    if path.resolve(strict=True) != path:
        raise ValueError(INVALID)
    return path, identity


def files(folder: Path, project: str):
    rows = {}
    with os.scandir(folder) as entries:
        for n, entry in enumerate(entries):
            if n >= MAX_ENTRIES:
                raise ValueError(OVERFLOW)
            if not allowed(entry.name) or Path(entry.name).suffix.lower() not in EXTENSIONS:
                continue
            try:
                # Windows DirEntry.stat() omits the file identity and link count.
                s = os.lstat(entry.path)
            except FileNotFoundError:
                continue
            if linked(s) or hidden(s) or not stat.S_ISREG(s.st_mode) or s.st_nlink != 1:
                continue
            path = folder / entry.name
            # Keep watch history independent of the final-reply source's sealed event cursor.
            series = key("watch", project, os.path.normcase(str(path)))
            stamp = key(str(s.st_mtime_ns), str(s.st_size), str(s.st_ino), str(s.st_ctime_ns))
            rows[series] = (stamp, path)
    return rows


def eligible(view):
    return {p["id"]: view.roots.get(p["id"]) for p in view.manifest["projects"] if p["id"] != "unassigned"}


class Watcher:
    def __init__(self, db_folder: Path):
        self.db_folder = db_folder
        self.status = {}
        self.retry = {}
        self.cursor = 0

    def control(self, db, view, body, current):
        roots = eligible(view)
        op = body.get("op")
        if not current():
            raise ValueError("账号已切换。")
        if op == "add":
            project, folder = body.get("project"), body.get("folder")
            if not isinstance(project, str) or not roots.get(project):
                raise ValueError("项目没有可用的单一根目录。")
            try:
                path, binding = directory(roots[project], folder)
                rows = files(path, project)
            except (OSError, RuntimeError) as exc:
                raise ValueError(MISSING) from exc
            token = key("folder", project, os.path.normcase(str(path)))
            if db.execute("SELECT 1 FROM watch_folders WHERE id=?", (token,)).fetchone():
                raise ValueError("此目录已在监控中。")
            if db.execute("SELECT count(*) FROM watch_folders").fetchone()[0] >= MAX_FOLDERS:
                raise ValueError(f"当前账号最多监控 {MAX_FOLDERS} 个目录。")
            if not current():
                raise ValueError("账号已切换。")
            with db:
                db.execute(
                    "INSERT INTO watch_folders VALUES (?,?,?,?)",
                    (token, project, folder.replace("\\", "/"), binding),
                )
                if body.get("includeExisting") is not True:
                    db.executemany(
                        "INSERT INTO watch_files VALUES (?,?,?)",
                        [(token, s, row[0]) for s, row in rows.items()],
                    )
        elif op == "remove":
            token = body.get("id")
            row = (
                isinstance(token, str)
                and db.execute("SELECT project FROM watch_folders WHERE id=?", (token,)).fetchone()
            )
            if not row or row["project"] not in roots:
                raise ValueError("找不到监控目录。")
            with db:
                db.execute("DELETE FROM watch_folders WHERE id=?", (token,))
            self.status.pop(token, None)
            self.retry.pop(token, None)
        elif op == "retry":
            self.retry.clear()
        elif op != "status":
            raise ValueError("监控操作无效。")
        folders = [
            dict(id=r["id"], project=r["project"], folder=r["folder"], **self.status.get(r["id"], {}))
            for r in db.execute("SELECT * FROM watch_folders")
            if r["project"] in roots
        ]
        return dict(
            folders=folders,
            available=[p for p, root in roots.items() if root],
            free=disk_free(self.db_folder),
        )

    def poll(self, db, view, current, capture, save, force):
        rules = list(db.execute("SELECT * FROM watch_folders"))
        if not rules:
            return False
        if force:
            self.retry.clear()
        roots = eligible(view)
        latest = {}
        for task in view.manifest["tasks"]:
            latest.setdefault(task["project"], task)
        free = disk_free(self.db_folder)
        deadline = time.monotonic() + 0.25
        remaining = 8
        start = self.cursor % len(rules)
        for rule in rules[start:] + rules[:start]:
            if not remaining or not current() or time.monotonic() >= deadline:
                break
            self.cursor += 1
            wid, pid = rule["id"], rule["project"]
            if pid not in roots or pid not in latest:
                continue
            info = {"checked": int(time.time() * 1000)}
            self.status[wid] = info
            try:
                if not roots[pid]:
                    raise ValueError(MOVED)
                if free is not None and free < RESERVE:
                    raise ValueError(LOW_SPACE)
                folder, _ = directory(roots[pid], rule["folder"], rule["binding"])
                rows = files(folder, pid)
                seen = dict(
                    db.execute(
                        "SELECT series,stamp FROM watch_files WHERE watch=? ORDER BY rowid DESC", (wid,)
                    )
                )
                # Limit tombstones even in rotating export directories. Never prune saved images.
                missing = [s for s in seen if s not in rows]
                if len(missing) > MAX_ENTRIES:
                    with db:
                        db.executemany(
                            "DELETE FROM watch_files WHERE watch=? AND series=?",
                            [(wid, s) for s in missing[MAX_ENTRIES:]],
                        )
                waiting = [s for s in rows if seen.get(s) != rows[s][0]]
                info.update(
                    files=len(rows), missing=min(len(missing), MAX_ENTRIES), pending=len(waiting), failed=0
                )
                retry = self.retry.setdefault(wid, {})
                for series in list(retry):
                    if series not in waiting:
                        retry.pop(series)
                attempted = False
                for series in waiting:
                    stamp, path = rows[series]
                    previous, until = retry.get(series, ("", 0))
                    if stamp == previous and time.monotonic() < until:
                        continue
                    if not remaining or (attempted and time.monotonic() >= deadline) or not current():
                        break
                    attempted = True
                    remaining -= 1
                    try:
                        photo = Photo.find(str(path), folder)
                        if not photo or photo.path != path:
                            raise ValueError
                        data = capture(photo, single=True)
                        directory(roots[pid], rule["folder"], rule["binding"])
                    except (ValueError, OSError, RuntimeError):
                        retry[series] = (stamp, time.monotonic() + 20)
                        continue
                    if not current():
                        break
                    if free is not None and free - len(data[3]) < RESERVE:
                        raise ValueError(LOW_SPACE)
                    image = dict(
                        name=clean(path.name), role="result", time=int(time.time() * 1000), id=photo.token
                    )
                    save(db, latest[pid], image, series, data, "watch")
                    with db:
                        db.execute("INSERT OR REPLACE INTO watch_files VALUES (?,?,?)", (wid, series, stamp))
                    if free is not None:
                        free -= len(data[3])
                    info["pending"] -= 1
                    retry.pop(series, None)
                info["failed"] = len(retry)
            except ValueError as exc:
                info["error"] = str(exc) if str(exc) in (INVALID, MOVED, LOW_SPACE, OVERFLOW) else MISSING
            except (OSError, RuntimeError):
                info["error"] = MISSING
            except sqlite3.Error:
                info["error"] = WRITE_ERROR
        return True
