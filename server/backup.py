"""Private backup of user-created Orbit records. Caller holds Board.lock and Relay.lock."""

from __future__ import annotations

import json
import shutil
import sqlite3
import struct
import time
import zipfile
from collections import defaultdict
from contextlib import closing, contextmanager
from hashlib import sha256
from pathlib import PureWindowsPath

from PIL import Image

from . import backup_bundle as bundle
from .archive import WRITE_ERROR, StoredPhoto
from .backup_bundle import BackupError, require
from .collab import create_tables
from .media import key
from .relay import History

MAX_BYTES = bundle.MAX_BYTES
CHANGED = "账号、工作区或可见任务已变化，请刷新后再试。"
UNAVAILABLE = "无法读写备份或本机资料，请检查磁盘空间和文件权限。"


@contextmanager
def _errors():
    try:
        yield
    except BackupError:
        raise
    except (sqlite3.Error, OSError) as exc:
        raise BackupError(UNAVAILABLE) from exc
    except (
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        RecursionError,
        OverflowError,
        SyntaxError,
        EOFError,
        NotImplementedError,
        zipfile.BadZipFile,
        struct.error,
        Image.DecompressionBombError,
    ) as exc:
        raise BackupError(bundle.INVALID) from exc


def _guard(board, scope, view, current):
    def check():
        require(
            scope
            and scope.principal
            and board.archive
            and board.profiles
            and board.archive.path.stem == key("archive", scope.principal)
            and board._scope == scope
            and board._restricted
            and board._restricted[2] is view
            and view.manifest.get("view") == scope.stamp
            and (current() if current else board.archive.current()),
            CHANGED,
        )

    check()
    require(
        not view.manifest.get("warning")
        and not view.manifest.get("profileWarning")
        and "archive" in view.manifest
        and view.manifest["archive"].get("warning") != WRITE_ERROR,
        "星轨资料暂不可用，请刷新后重试。",
    )
    return check


@contextmanager
def _databases(board, scope, writing=False):
    """Only known per-owner databases may be attached. Preview never initializes missing stores."""
    archive, profiles = board.archive, board.profiles
    history = History(archive.path.parent, scope.principal)
    if writing:
        with profiles.connect() as notes, closing(history.connect()):
            create_tables(notes)
    with archive.connect() as db, db:
        for name, path in (("notes", profiles.path), ("chat", history.path)):
            if path.is_file():
                require(not path.is_symlink() and not path.parent.is_symlink(), UNAVAILABLE)
                db.execute(f"ATTACH DATABASE ? AS {name}", (str(path),))
        if writing:
            # Rollback journals give these three databases one atomic SQLite commit.
            for name in ("main", "notes", "chat"):
                mode = db.execute(f"PRAGMA {name}.journal_mode").fetchone()[0]
                require(mode in ("delete", "persist", "truncate"), UNAVAILABLE)
            db.execute("BEGIN IMMEDIATE")
        else:
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
        yield db


def _stores(db):
    return {r["name"] for r in db.execute("PRAGMA database_list")}


def _has_reviews(db, stores):
    return (
        "notes" in stores
        and db.execute(
            "SELECT 1 FROM notes.sqlite_master WHERE type='table' AND name='review_marks'"
        ).fetchone()
    )


def _collect(db, owner, view):
    """Start with the already restricted projection. Never copy a thread or a raw DB payload."""
    index = {name: [] for name in bundle.TABLES}
    index.update(
        format="orbit.private", version=1, created=int(time.time() * 1000), owner=key("orbit.private", owner)
    )
    stores = _stores(db)
    photos = {}
    for item in view.manifest["archive"]["items"]:
        picture = view.photos.get(item["id"])
        require(isinstance(picture, StoredPhoto), CHANGED)
        require(view.details.get(item["task"], {}).get("project") == item["project"], CHANGED)
        snap = item["snapshot"]
        photos[picture.digest] = picture
        index["versions"].append(
            dict(
                project=item["project"],
                task=item["task"],
                id=item["id"],
                series=snap["series"],
                version=snap["version"],
                digest=picture.digest,
                name=PureWindowsPath(item["name"]).name.replace(":", "_") or "快照.png",
                role=item["role"],
                event=item["time"],
                captured=snap["captured"],
                origin=snap["origin"],
                source=item.get("source", ""),
                sealed=view.details[item["task"]]["state"] != "running",
            )
        )
    profiles = {r[0] for r in db.execute("SELECT id FROM notes.projects")} if "notes" in stores else set()
    projects = {p["id"] for p in view.manifest["projects"]}
    for p in view.manifest["projects"]:
        pid = p["id"]
        profile = p.get("profile", {})
        if pid in profiles:
            index["profiles"].append(
                dict(
                    project=pid,
                    pinned=profile["pinned"],
                    archived=profile["archived"],
                    description=profile["description"],
                    cover=profile["cover"],
                    color=profile["color"],
                )
            )
        for mark in profile.get("milestones", []):
            index["milestones"].append(
                dict(project=pid, task=mark["task"], note=mark["note"], created=mark["created"])
            )
        for row in view.issues.get(pid, {}).values():
            index["issues"].append(
                dict(
                    project=pid,
                    task=row["task"],
                    id=row["id"],
                    text=row["text"],
                    resolved=bool(row["resolved"]),
                    updated=row["updated"],
                )
            )
    if "chat" in stores:
        for row in db.execute("SELECT id,project,task,created,payload FROM chat.dialogue ORDER BY rowid"):
            pid, tid = row["project"], row["task"]
            if pid not in projects or tid and view.details.get(tid, {}).get("project") != pid:
                continue
            data = json.loads(row["payload"])
            index["dialogues"].append(
                dict(
                    project=pid,
                    task=tid,
                    id=row["id"],
                    source=data["source"],
                    created=row["created"],
                    prompt=data["prompt"],
                    mobile=data["mobile"],
                    state=data["state"],
                    result=data["result"],
                    error=data["error"],
                    exchanges=[dict(question=x["question"], answer=x["answer"]) for x in data["exchanges"]],
                )
            )
    if _has_reviews(db, stores):
        visible = {r["id"]: (r["project"], r["task"]) for r in index["versions"]}
        for row in db.execute("SELECT project,image,liked,chosen FROM notes.review_marks"):
            if row["image"] in visible and visible[row["image"]][0] == row["project"]:
                index["marks"].append(dict(row, liked=bool(row["liked"]), chosen=bool(row["chosen"])))
        for row in db.execute(
            """SELECT project,id,task,image,text,rect,done,mobile,created,updated
               FROM notes.review_notes ORDER BY rowid"""
        ):
            pid, tid, img = row["project"], row["task"], row["image"]
            if pid not in projects or tid and view.details.get(tid, {}).get("project") != pid:
                continue
            if img and visible.get(img) != (pid, tid):
                continue
            index["notes"].append(
                dict(row, done=bool(row["done"]), mobile=bool(row["mobile"]), rect=json.loads(row["rect"]))
            )
    # Keep plain inventories readable in 1.0.0 where possible.
    if index["marks"] or index["notes"]:
        index["version"] = 2
    else:
        del index["marks"], index["notes"]
    return index, photos


def _counts(index, photos):
    return dict(photos=len(photos), **{k: len(index.get(k, ())) for k in bundle.TABLES})


def _summary(index, size, counts, added, hidden=0):
    return dict(
        version=index["version"],
        created=index["created"],
        bytes=size,
        counts=counts,
        added=added,
        hidden=hidden,
        skipped=sum(counts.values()) - sum(added.values()),
    )


def export(board, scope, view, file, current=None):
    """Write a new seekable ZIP, leaving a caller-owned file handle rewound."""
    with _errors():
        check = _guard(board, scope, view, current)
        with _databases(board, scope) as db:
            index, photos = _collect(db, scope.principal, view)
        size = bundle.write(file, scope.principal, index, photos, check)
        check()
        counts = _counts(index, photos)
        return _summary(index, size, counts, counts.copy())


def _versions(db, owner, rows):
    """Keep local IDs. A divergent version number gets a fresh slot in the same series."""
    existing = {}
    incoming = {row["id"] for row in rows}
    captures = defaultdict(list)
    upper = defaultdict(int)
    for row in db.execute("SELECT id,series,version,project,task,captured,digest FROM versions"):
        existing[row["series"], row["version"]] = row["id"]
        if row["id"] not in incoming:
            captures[_capture(row)].append(row["id"])
    for row in db.execute("SELECT series,max(version) FROM sources GROUP BY series"):
        upper[row[0]] = row[1]
    for row in rows:
        upper[row["series"]] = max(row["version"], upper[row["series"]])
    aliases, additions = {}, []
    for row in reversed(rows):
        sid, ident = row["series"], row["id"]
        prior = existing.get((sid, row["version"]))
        if prior == ident:
            continue
        # Each local version can stand in for at most one renumbered copy. This also works
        # when the merged library travels back to the first computer with new slot numbers.
        if matches := captures.get(_capture(row)):
            aliases[ident] = matches.pop()
            continue
        if prior:
            upper[sid] += 1
            require(upper[sid] < 2**31)
            row = dict(row, version=upper[sid])
            row["id"] = aliases[ident] = bundle.snapshot_id(owner, row)
        additions.append(row)
    return additions, aliases


def _capture(row):
    return tuple(row[k] for k in ("project", "task", "series", "captured", "digest"))


def _plan(db, owner, index, digests):
    stores = _stores(db)
    photos = digests.difference(row[0] for row in db.execute("SELECT digest FROM pictures"))
    versions, aliases = _versions(db, owner, index["versions"])
    profiles, milestones, issues, dialogues = set(), set(), set(), set()
    if "notes" in stores:
        profiles.update(r[0] for r in db.execute("SELECT id FROM notes.projects"))
        milestones.update(tuple(r) for r in db.execute("SELECT project,task FROM notes.milestones"))
        issues.update(tuple(r) for r in db.execute("SELECT project,id FROM notes.issues"))
    if "chat" in stores:
        dialogues.update(r[0] for r in db.execute("SELECT id FROM chat.dialogue"))
    local_marks, chosen, local_notes = set(), set(), set()
    if _has_reviews(db, stores):
        for pid, image, group, picked in db.execute(
            "SELECT project,image,series,chosen FROM notes.review_marks"
        ):
            local_marks.add((pid, image))
            if picked:
                chosen.add((pid, group))
        local_notes.update(tuple(r) for r in db.execute("SELECT project,id FROM notes.review_notes"))
    series = {r["id"]: r["series"] for r in index["versions"]}
    marks, notes = [], []
    for row in index.get("marks", ()):
        pid, token = row["project"], row["image"]
        image, group = aliases.get(token, token), series[token]
        if (pid, image) not in local_marks:
            adopt = row["chosen"] and (pid, group) not in chosen
            if row["liked"] or adopt:
                marks.append(dict(row, image=image, series=group, chosen=adopt))
    for row in index.get("notes", ()):
        if (row["project"], row["id"]) not in local_notes:
            notes.append(
                dict(row, image=aliases.get(row["image"], row["image"]), rect=json.dumps(row["rect"]))
            )
    return dict(
        versions=versions,
        profiles=[
            dict(r, cover=aliases.get(r["cover"], r["cover"]))
            for r in index["profiles"]
            if r["project"] not in profiles
        ],
        milestones=[r for r in index["milestones"] if (r["project"], r["task"]) not in milestones],
        issues=[r for r in index["issues"] if (r["project"], r["id"]) not in issues],
        dialogues=[r for r in index["dialogues"] if r["id"] not in dialogues],
        marks=marks,
        notes=notes,
    ), photos


def _verify_existing(db, digest, width, height):
    """A matching primary key alone does not establish that the local image is intact."""
    row = db.execute("SELECT rowid,width,height FROM pictures WHERE digest=?", (digest,)).fetchone()
    checksum = sha256()
    with db.blobopen("pictures", "png", row[0], readonly=True) as data:
        while block := data.read(1024**2):
            checksum.update(block)
    require(
        checksum.hexdigest() == digest and (row["width"], row["height"]) == (width, height),
        "本机已有同一张图片，但内容校验失败。已停止合并，请保留原始资料并检查本机存储。",
    )


def _insert(db, plan):
    # Local versions stay ahead of imports. Initialize new source cursors from the newest event.
    first = db.execute("SELECT coalesce(min(seq),1) FROM versions").fetchone()[0]
    for offset, row in enumerate(reversed(plan["versions"]), 1):
        db.execute(
            """INSERT INTO versions(seq,id,task,project,series,version,digest,name,role,event,captured,origin,source)
               VALUES(:seq,:id,:task,:project,:series,:version,:digest,:name,:role,:event,:captured,:origin,:source)""",
            dict(row, seq=first - offset),
        )
        db.execute(
            """INSERT INTO sources(task,series,event,sealed,version) VALUES(:task,:series,:event,:sealed,:version)
               ON CONFLICT(task,series) DO UPDATE SET version=max(sources.version,excluded.version)""",
            row,
        )
    db.executemany(
        """INSERT INTO notes.projects(id,pinned,archived,description,cover,color)
           VALUES(:project,:pinned,:archived,:description,:cover,:color)""",
        plan["profiles"],
    )
    db.executemany(
        "INSERT INTO notes.milestones(project,task,note,created) VALUES(:project,:task,:note,:created)",
        plan["milestones"],
    )
    db.executemany(
        """INSERT INTO notes.issues(project,id,task,text,resolved,updated)
           VALUES(:project,:id,:task,:text,:resolved,:updated)""",
        plan["issues"],
    )
    db.executemany(
        """INSERT INTO notes.review_marks(project,image,series,liked,chosen)
           VALUES(:project,:image,:series,:liked,:chosen)""",
        plan["marks"],
    )
    db.executemany(
        """INSERT INTO notes.review_notes(project,id,task,image,text,rect,done,mobile,created,updated)
           VALUES(:project,:id,:task,:image,:text,:rect,:done,:mobile,:created,:updated)""",
        plan["notes"],
    )
    for row in plan["dialogues"]:
        data = dict(row, request="", questions=[])
        project = data.pop("project")
        # An imported record never grants a remote device permission to read its contents.
        db.execute(
            "INSERT INTO chat.dialogue(id,project,device,task,created,payload) VALUES(?,?,'',?,?,?)",
            (row["id"], project, row["task"], row["created"], json.dumps(data, ensure_ascii=False)),
        )


def _process(board, scope, view, file, current, writing, expected=None):
    with _errors():
        check = _guard(board, scope, view, current)
        with bundle.read(file, scope.principal) as (index, size, archive, digests):
            with _databases(board, scope, writing) as db:
                plan, photos = _plan(db, scope.principal, index, digests)
                hidden = sum(
                    view.details.get(row["task"], {}).get("project") != row["project"]
                    for row in index["versions"]
                )
                summary = _summary(index, size, _counts(index, digests), _counts(plan, photos), hidden)
                require(expected is None or summary == expected, "本机资料或备份已变化，请重新校验后确认。")
                if writing and any(summary["added"].values()):
                    required = sum(archive.getinfo(f"pictures/{d}.png").file_size for d in photos)
                    required += archive.getinfo("index.json").file_size + 16 * 1024**2
                    require(
                        shutil.disk_usage(board.archive.path.parent).free >= required,
                        "本机空间不足，无法合并备份。",
                    )
                pixels = 0
                for digest in sorted(digests):
                    check()
                    png = archive.read(f"pictures/{digest}.png")
                    width, height = bundle.check_png(png, digest)
                    pixels += width * height
                    require(pixels <= bundle.MAX_TOTAL_PIXELS, bundle.TOO_LARGE)
                    if digest not in photos:
                        _verify_existing(db, digest, width, height)
                    elif writing:
                        db.execute(
                            "INSERT INTO pictures(digest,width,height,png) VALUES(?,?,?,?)",
                            (digest, width, height, png),
                        )
                    del png
                if writing:
                    _insert(db, plan)
                check()
        if writing:
            board.archive.last = board.archive.checkpoint = board.profiles.last = None
            board.archive.pending = True
        return summary


def inspect(board, scope, view, file, current=None):
    """Validate every entry, including duplicate pictures, without writing private data."""
    return _process(board, scope, view, file, current, False)


def restore(board, scope, view, file, current=None, *, expected=None):
    """Re-validate under the write transaction and reject a changed preview."""
    return _process(board, scope, view, file, current, True, expected)
