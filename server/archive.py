"""Per-account snapshots from authorized photos, explicit imports and opt-in output folders."""

from __future__ import annotations

import hashlib
import os
import sqlite3
import time
from collections import defaultdict
from contextlib import closing, contextmanager
from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import TYPE_CHECKING

from PIL import Image, ImageOps

from .media import DECODERS, MAX_BYTES, MAX_PIXELS, Photo, key
from .text import clean
from .watch import SCHEMA as WATCH_SCHEMA
from .watch import Watcher

if TYPE_CHECKING:
    from .board import Snapshot

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id=1), enabled INTEGER NOT NULL, review INTEGER NOT NULL
);
INSERT OR IGNORE INTO settings VALUES (1,1,0);
CREATE TABLE IF NOT EXISTS pictures (
  digest TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL, png BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
  seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, task TEXT NOT NULL, project TEXT NOT NULL,
  series TEXT NOT NULL, version INTEGER NOT NULL, digest TEXT NOT NULL REFERENCES pictures,
  name TEXT NOT NULL, role TEXT NOT NULL, event INTEGER NOT NULL, captured INTEGER NOT NULL,
  origin TEXT NOT NULL, source TEXT NOT NULL, UNIQUE(series,version)
);
CREATE INDEX IF NOT EXISTS versions_task ON versions(task,series,seq);
CREATE TABLE IF NOT EXISTS sources (
  task TEXT NOT NULL, series TEXT NOT NULL, event INTEGER NOT NULL,
  sealed INTEGER NOT NULL, version INTEGER NOT NULL, removed TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(task,series)
);
CREATE INDEX IF NOT EXISTS source_series ON sources(series,version);
"""

WRITE_ERROR = "档案暂时不可写，请在电脑检查剩余空间和文件权限。"
READ_ERROR = "部分图片未能归档。请检查图片格式、大小及文件是否可读。"


def normalized(raw: bytes):
    """Decode one still frame at the original dimensions. Carry no source metadata into the vault."""
    if not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("图片文件需在 30 MB 以内。")
    try:
        with DECODERS, Image.open(BytesIO(raw), formats=("JPEG", "PNG", "GIF", "BMP", "WEBP", "AVIF")) as im:
            if im.width * im.height > MAX_PIXELS:
                raise ValueError
            rgba = ImageOps.exif_transpose(im).convert("RGBA")
            rgba.info.clear()
            out = BytesIO()
            rgba.save(out, "PNG", compress_level=3)
            png = out.getvalue()
            return hashlib.sha256(png).hexdigest(), rgba.width, rgba.height, png
    except (OSError, ValueError, SyntaxError, OverflowError, Image.DecompressionBombError) as exc:
        raise ValueError("图片无法读取，请检查格式和像素尺寸。") from exc


def capture(photo: Photo, *, single=False):
    # Discard a torn write; the next background pass retries from a fresh allowlist.
    if Photo.find(str(photo.path), photo.root) != photo:
        raise ValueError("图片已变更，请刷新重试。")
    with photo.path.open("rb") as f:
        before = os.fstat(f.fileno())
        if single and (before.st_nlink != 1 or not os.path.samestat(before, photo.path.lstat())):
            raise ValueError("文件已变更。")
        raw = f.read(MAX_BYTES + 1)
        after = os.fstat(f.fileno())
    if (
        len(raw) != photo.size
        or before.st_mtime_ns != photo.mtime
        or after.st_mtime_ns != photo.mtime
        or before.st_size != after.st_size
        or (single and (after.st_nlink != 1 or not os.path.samestat(after, photo.path.lstat())))
        or Photo.find(str(photo.path), photo.root) != photo
    ):
        raise ValueError("图片仍在写入，请稍后再试。")
    return normalized(raw)


@lru_cache(maxsize=48)
def preview(path: Path, digest: str, edge: int, kind: str):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        row = db.execute("SELECT png FROM pictures WHERE digest=?", (digest,)).fetchone()
    if not row:
        return None
    with DECODERS, Image.open(BytesIO(row[0]), formats=("PNG",)) as im:
        if im.width * im.height > MAX_PIXELS:
            return None
        im.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        bg = Image.new("RGB", im.size, "#fffdf8")
        bg.paste(im, mask=im.getchannel("A"))
        out = BytesIO()
        if kind:
            bg.save(out, "WEBP", quality=76 if kind == "tile" else 82, method=3)
        else:
            bg.save(out, "JPEG", quality=92, subsampling=0)
        return out.getvalue()


@dataclass(frozen=True)
class StoredPhoto:
    path: Path
    token: str
    digest: str

    def read(self, large: bool, kind: str = ""):
        # Even a preview cache hit must still have a matching live association.
        try:
            with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
                if not db.execute(
                    "SELECT 1 FROM versions WHERE id=? AND digest=?", (self.token, self.digest)
                ).fetchone():
                    return None
            return preview(self.path, self.digest, 2600 if large else 272 if kind == "tile" else 740, kind)
        except (OSError, ValueError, sqlite3.Error, Image.DecompressionBombError):
            return None

    def full(self):
        with closing(sqlite3.connect(self.path.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
            row = db.execute(
                "SELECT png FROM pictures JOIN versions USING(digest) WHERE id=? AND digest=?",
                (self.token, self.digest),
            ).fetchone()
        if row and hashlib.sha256(row[0]).hexdigest() == self.digest:
            return row[0]
        return None


def series_id(project: str, photo: Photo):
    return key("series", project, os.path.normcase(str(photo.path)))


class Archive:
    """One owner per database. Only decorate the restricted snapshot, never the computer-wide library."""

    def __init__(self, root: Path, principal: str, current):
        self.path = root.resolve() / (key("archive", principal) + ".sqlite")
        self.current = current
        self.ready = False
        self.first = True
        self.baseline = set()
        self.last = None
        self.next_poll = 0.0
        self.checkpoint = None
        self.live = {}
        self.warning = ""
        self.pending = True
        self.retry = {}
        self.watcher = Watcher(self.path.parent)
        self.watching = False

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if self.path.is_symlink():
            raise OSError
        with closing(sqlite3.connect(self.path, timeout=2)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA secure_delete=ON")
            if not self.ready or not self.path.stat().st_size:
                db.execute("PRAGMA auto_vacuum=FULL")
                db.executescript(SCHEMA + WATCH_SCHEMA)
                self.ready = True
            yield db

    def stamp(self):
        try:
            st = self.path.stat()
            return st.st_mtime_ns, st.st_size, st.st_ino
        except OSError:
            return None

    @staticmethod
    def options(db):
        return tuple(bool(x) for x in db.execute("SELECT enabled,review FROM settings").fetchone())

    def change(self, view: Snapshot, action: str, body: dict):
        """Called only by the loopback host with the exact currently active view."""
        with self.connect() as db:
            if action == "watch":
                status = self.watcher.control(db, view, body, self.current)
                if body.get("op") != "status":
                    self.last = None
                    self.pending = True
                if body.get("op") == "retry":
                    self.retry.clear()
                status["failed"] = sum(tid in view.details for tid, _ in self.retry)
                status["last"] = max(
                    (im["snapshot"]["captured"] for im in view.manifest.get("archive", {}).get("items", [])),
                    default=0,
                )
                return status
            if action == "settings":
                values = body.get("enabled"), body.get("review")
                if not all(isinstance(v, bool) for v in values):
                    raise ValueError("设置无效。")
                with db:
                    db.execute("UPDATE settings SET enabled=?, review=?", values)
                self.first = True
            elif action == "remove":
                token = body.get("image")
                if not isinstance(token, str) or not isinstance(view.photos.get(token), StoredPhoto):
                    raise ValueError("找不到快照。")
                with db:
                    row = db.execute("SELECT * FROM versions WHERE id=?", (token,)).fetchone()
                    if not row:
                        raise ValueError("快照已经移除。")
                    db.execute("DELETE FROM versions WHERE id=?", (token,))
                    db.execute(
                        "DELETE FROM pictures WHERE digest=? AND NOT EXISTS (SELECT 1 FROM versions WHERE digest=?)",
                        (row["digest"], row["digest"]),
                    )
                    # Discarding an older version must not freeze a still-running source.
                    db.execute(
                        "UPDATE sources SET removed=? WHERE task=? AND series=? AND version=?",
                        (row["source"], row["task"], row["series"], row["version"]),
                    )
                preview.cache_clear()
            elif action in ("save", "import"):
                task = view.details.get(body.get("task")) if isinstance(body.get("task"), str) else None
                if not task:
                    raise ValueError("找不到这轮任务。")
                if action == "save":
                    photo_id = body.get("image")
                    image = next((im for im in task["images"] if im["id"] == photo_id), None)
                    photo = view.photos.get(photo_id) if image else None
                    if not isinstance(photo, Photo):
                        raise ValueError("图片已保存或当前不可用。")
                    series = series_id(task["project"], photo)
                    data = capture(photo)
                else:
                    name = clean(body["name"])[:180] or "补充图片.png"
                    image = {"name": name, "time": int(time.time() * 1000), "role": "result"}
                    series = key("manual", task["project"], task["thread"], name.casefold())
                    data = normalized(body["raw"])
                if not self.current():
                    raise ValueError("当前账号已切换。")
                self.save(db, task, image, series, data, "manual")
            else:
                raise ValueError("无效操作。")
        self.last = None

    def save(self, db, task, image, series, data, origin):
        digest, width, height, png = data
        tid = task["id"]
        event = image["time"]
        sealed = int(task["state"] != "running")
        with db:
            db.execute("BEGIN IMMEDIATE")
            prior = db.execute("SELECT * FROM sources WHERE task=? AND series=?", (tid, series)).fetchone()
            if origin in ("auto", "baseline") and prior and prior["sealed"] and prior["event"] >= event:
                return
            if origin == "watch" and prior and prior["removed"] == image["id"]:
                return
            latest = db.execute(
                "SELECT * FROM versions WHERE task=? AND series=? ORDER BY seq DESC LIMIT 1", (tid, series)
            ).fetchone()
            if latest and latest["digest"] == digest and (not prior or not prior["removed"]):
                number = latest["version"]
                if image.get("id") and event >= latest["event"]:
                    db.execute(
                        "UPDATE versions SET role=?,event=?,source=? WHERE id=?",
                        (image["role"], event, image["id"], latest["id"]),
                    )
            else:
                number = db.execute(
                    "SELECT coalesce(max(version),0)+1 FROM sources WHERE series=?", (series,)
                ).fetchone()[0]
                token = key("snapshot", self.path.stem, tid, series, str(number), digest)
                db.execute(
                    "INSERT OR IGNORE INTO pictures(digest,width,height,png) VALUES (?,?,?,?)",
                    (digest, width, height, png),
                )
                db.execute(
                    """INSERT INTO versions(id,task,project,series,version,digest,name,role,event,captured,origin,source)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        token,
                        tid,
                        task["project"],
                        series,
                        number,
                        digest,
                        image["name"],
                        image["role"],
                        event,
                        int(time.time() * 1000),
                        origin,
                        image.get("id", ""),
                    ),
                )
            db.execute(
                """INSERT INTO sources(task,series,event,sealed,version) VALUES (?,?,?,?,?)
                ON CONFLICT(task,series) DO UPDATE SET event=excluded.event, sealed=excluded.sealed,
                version=max(sources.version,excluded.version), removed=''""",
                (tid, series, event, sealed, number),
            )

    def observe(self, db, view: Snapshot, review: bool):
        newest = {}
        for task in view.details.values():
            for image in task["images"]:
                source = view.photos[image["id"]]
                series = series_id(task["project"], source)
                order = (image["time"], task["started"], task["number"])
                if series not in newest or newest[series][0] < order:
                    newest[series] = order, task, image, source
        if self.first:
            self.baseline = {
                (task["id"], series, image["time"])
                for series, (_, task, image, _) in newest.items()
                if task["state"] != "running"
            }
            self.first = False
        tracked = {(r["task"], r["series"]): r for r in db.execute("SELECT * FROM sources")}
        start = time.monotonic()
        warning = ""
        self.pending = False
        for series, (_, task, image, source) in sorted(newest.items(), key=lambda kv: kv[1][0], reverse=True):
            # Only the latest reference can describe what is on disk, even if it is
            # an input or a preview for which automatic capture was never enabled.
            if image["role"] != "result" and not (image["role"] == "review" and review):
                continue
            token = task["id"], series
            prior = tracked.get(token)
            if prior and prior["sealed"] and prior["event"] >= image["time"]:
                continue
            if self.retry.get(token, 0) > start:
                self.pending = True
                warning = READ_ERROR
                continue
            if time.monotonic() - start > 0.6:
                self.pending = True
                break
            if not self.current():
                self.pending = True
                break
            if task["state"] == "running":
                self.pending = True
            photo = Photo.find(str(source.path), source.root)
            if not photo:
                warning = READ_ERROR
                self.pending = True
                self.retry[token] = start + 3
                continue
            if prior and prior["removed"] == photo.token and prior["event"] >= image["time"]:
                if task["state"] != "running":
                    with db:
                        db.execute("UPDATE sources SET sealed=1 WHERE task=? AND series=?", token)
                continue
            marker = (photo.token, image["role"], image["time"])
            if task["state"] == "running" and self.live.get(token) == marker:
                continue
            # Never backdate an image found late. If a newer write precedes discovery,
            # preserve only what actually exists and mark this as a baseline.
            late = task["end"] and photo.mtime // 1_000_000 > task["end"] + 2000
            baseline = (*token, image["time"]) in self.baseline or late
            try:
                data = capture(photo)
            except (ValueError, OSError):
                warning = READ_ERROR
                self.pending = True
                self.retry[token] = start + 3
                continue
            if not self.current():
                self.pending = True
                break
            self.retry.pop(token, None)
            self.save(
                db, task, {**image, "id": photo.token}, series, data, "baseline" if baseline else "auto"
            )
            if task["state"] == "running":
                self.live[token] = marker
            else:
                self.live.pop(token, None)
        self.warning = warning

    def project(self, view: Snapshot, force=False):
        from .board import Snapshot

        if view.manifest.get("warning"):
            return view
        now = time.monotonic()
        if not force and self.last and self.last[0] is view and now < self.next_poll:
            return self.last[1]
        self.next_poll = now + 0.8
        if force:
            self.retry.clear()
        elif (
            not self.pending
            and not self.watching
            and self.last
            and self.last[0] is view
            and self.checkpoint == (self.stamp(), self.warning)
        ):
            return self.last[1]
        try:
            with self.connect() as db:
                enabled, review = self.options(db)
                if enabled:
                    if force or self.pending or not self.last or self.last[0] is not view:
                        self.observe(db, view, review)
                    self.watching = self.watcher.poll(db, view, self.current, capture, self.save, force)
                else:
                    self.warning = ""
                    self.pending = False
                    self.watching = False
                fingerprint = self.stamp(), self.warning
                if self.last and self.last[0] is view and self.checkpoint == fingerprint:
                    return self.last[1]
                records = db.execute(
                    """SELECT v.*,p.width,p.height,length(p.png) AS bytes FROM versions v
                       JOIN pictures p USING(digest) ORDER BY seq DESC"""
                )
                result = self.overlay(view, records, enabled, review)
                self.checkpoint = fingerprint
        except (sqlite3.Error, OSError):
            info = dict(items=[], enabled=False, review=False, bytes=0, files=0, warning=WRITE_ERROR)
            result = Snapshot(
                {**view.manifest, "archive": info},
                view.details,
                view.photos,
                view.index,
                view.locations,
                roots=view.roots,
            )
            self.checkpoint = None
        self.last = view, result
        return result

    def overlay(self, view: Snapshot, records, enabled: bool, review: bool):
        from .board import Snapshot

        items, photos, details, index = [], dict(view.photos), dict(view.details), dict(view.index)
        assigned = defaultdict(dict)
        sizes = {}
        for r in records:
            task = details.get(r["task"])
            if not task or task["project"] != r["project"]:
                continue
            sid = r["series"]
            meta = {k: r[k] for k in ("series", "version", "width", "height", "captured", "origin")}
            meta["digest"] = key(self.path.stem, r["digest"])
            picture = dict(id=r["id"], name=r["name"], role=r["role"], time=r["event"], snapshot=meta)
            if r["source"]:
                picture["source"] = r["source"]
            items.append(dict(**picture, task=r["task"], project=r["project"]))
            sizes[r["digest"]] = r["bytes"]
            photos[r["id"]] = StoredPhoto(self.path, r["id"], r["digest"])
            assigned[r["task"]].setdefault(sid, picture)
        info = dict(items=items, enabled=enabled, review=review, bytes=sum(sizes.values()), files=len(sizes))
        if self.warning:
            info["warning"] = self.warning
        tasks = []
        visible = set()
        for card in view.manifest["tasks"]:
            tid = card["id"]
            existing = details[tid]["images"]
            if tid in assigned:
                saved = assigned[tid].copy()
                images = []
                for im in existing:
                    series = series_id(card["project"], view.photos[im["id"]])
                    snap = saved.pop(series, None)
                    # A saved draft does not stand in for a new public result. After
                    # completion, an unrelated later overwrite must not replace it.
                    if (
                        not snap
                        or im["time"] > snap["time"]
                        or (im["role"] == "result" and snap["role"] != "result")
                        or (card["state"] == "running" and im["id"] != snap.get("source"))
                    ):
                        images.append(im)
                    if snap:
                        images.append(snap)
                # Never replace a task's explicit photo with one attributed only by project recency.
                present = {im.get("source", im["id"]) for im in images}
                images.extend(
                    im
                    for im in saved.values()
                    if im["snapshot"]["origin"] != "watch" or im.get("source") not in present
                )
                images.sort(key=lambda im: {"result": 0, "review": 1, "input": 2}[im["role"]])
                patch = dict(
                    cover=images[0],
                    imageCount=len(images),
                    rev=key(card["rev"], *(im["id"] for im in images)),
                )
                card = {**card, **patch}
                details[tid] = {**details[tid], **patch, "images": images}
                index[tid] += "\n" + "\n".join(im["name"].casefold() for im in images)
            visible.update(im["id"] for im in details[tid]["images"])
            tasks.append(card)
        # Replaced source ids no longer give access to the workspace's current file.
        photos = {
            token: photo
            for token, photo in photos.items()
            if token in visible or isinstance(photo, StoredPhoto)
        }
        return Snapshot(
            {**view.manifest, "tasks": tasks, "archive": info},
            details,
            photos,
            index,
            view.locations,
            roots=view.roots,
        )
