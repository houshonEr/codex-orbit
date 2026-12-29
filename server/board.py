from __future__ import annotations

import gzip
import json
import sqlite3
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from .archive import Archive
from .codex import Scope
from .media import key, safe_root
from .profiles import Profiles
from .source import OTHER, Reader


def encode_json(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")


@dataclass(frozen=True)
class Delta:
    """A single transition, containing only current data and references to unchanged positions."""

    base: str
    encoded: bytes = field(repr=False)
    zipped: bytes = field(repr=False)


@dataclass
class Snapshot:
    manifest: dict
    details: dict
    photos: dict
    index: dict
    locations: dict = field(default_factory=dict)
    owners: dict = field(default_factory=dict, repr=False)
    roots: dict[str, Path] = field(default_factory=dict, repr=False)
    issues: dict = field(default_factory=dict, repr=False)
    encoded: bytes = field(init=False, repr=False)
    zipped: bytes = field(init=False, repr=False)
    etag: str = field(init=False)
    patch: Delta | None = field(default=None, init=False, repr=False)

    def __post_init__(self):
        self.encoded = encode_json(self.manifest)
        self.zipped = gzip.compress(self.encoded, compresslevel=4)
        self.etag = '"' + key(self.encoded.decode()) + '"'

    def compare_to(self, previous: Snapshot | None):
        """Only diff two completed, already authorized views. Keep no old card data."""
        if (
            not previous
            or self is previous
            or self.etag == previous.etag
            or self.manifest.get("view") != previous.manifest.get("view")
            or self.manifest.get("warning")
            or previous.manifest.get("warning")
            or len(self.encoded) < 1024
        ):
            return
        before = previous.manifest["tasks"]
        after = self.manifest["tasks"]
        positions = {item["id"]: i for i, item in enumerate(before)}
        if len(positions) != len(before):
            return
        # Consecutive unchanged rows become one [start, count] slice. New or
        # changed rows are sent in full. This also handles arbitrary reorderings.
        pieces: list = []
        for item in after:
            index = positions.get(item["id"])
            if index is None or before[index] != item:
                pieces.append(item)
            elif pieces and isinstance(pieces[-1], list) and pieces[-1][0] + pieces[-1][1] == index:
                pieces[-1][1] += 1
            else:
                pieces.append([index, 1])
        fields = {k: v for k, v in self.manifest.items() if k != "tasks"}
        delta = {"base": previous.etag, "size": len(after), "fields": fields, "pieces": pieces}
        # Progress on an unrelated task need not retransmit the entire photo catalogue.
        if "archive" in fields and fields["archive"] == previous.manifest.get("archive"):
            del fields["archive"]
            delta["keepArchive"] = True
        data = encode_json(delta)
        if len(data) >= len(self.encoded) * 0.9:
            return
        compressed = gzip.compress(data, compresslevel=4)
        if len(compressed) < len(self.zipped) * 0.9:
            self.patch = Delta(previous.etag, data, compressed)

    def search(self, query: str):
        parts = query.casefold().split()
        return [id for id, content in self.index.items() if all(part in content for part in parts)]

    def restricted(self, scope: Scope) -> Snapshot:
        """Public cards and every secondary index must have the same visibility.

        Codex may show legacy/portable threads in currentAccountOnly lists even
        when their creator is different. Do not export those from this computer.
        """
        owner = scope.principal
        allowed = {
            tid
            for tid, principal in self.owners.items()
            if owner and principal == owner and tid in scope.threads
        }
        tasks = [
            t
            for t in self.manifest["tasks"]
            if t["thread"] in allowed
            and (scope.projects is None or t["project"] == OTHER or t["project"] in scope.projects)
        ]
        used_projects = {t["project"] for t in tasks}
        projects = [p for p in self.manifest["projects"] if p["id"] in used_projects]
        ids = {t["id"] for t in tasks}
        detail = {tid: d for tid, d in self.details.items() if tid in ids}
        pictures = {im["id"] for d in detail.values() for im in d["images"]}
        files = {f["id"] for d in detail.values() for f in d["artifacts"]}
        return Snapshot(
            {
                **self.manifest,
                "projects": projects,
                "tasks": tasks,
                "threads": len({t["thread"] for t in tasks}),
                "view": scope.stamp,
            },
            detail,
            {key: self.photos[key] for key in pictures},
            {tid: self.index[tid] for tid in ids},
            {key: self.locations[key] for key in files},
            roots={p: path for p, path in self.roots.items() if p in used_projects},
        )


class Board:
    """Keep only the latest snapshot in memory, reuse unchanged projections."""

    def __init__(self, home: Path, archive_dir: Path | None = None, active=None):
        self.reader = Reader(home)
        self._archive_dir = archive_dir
        self._active = active
        self.archive: Archive | None = None
        self.profiles: Profiles | None = None
        self.current = None
        self.lock = threading.RLock()
        self.checked = -100
        self._cached = {}
        self._restricted = None
        self._scope: Scope | None = None

    def account(self, scope: Scope, force=False) -> Snapshot:
        with self.lock:
            previous = self._restricted
            full = self._read(force, scope)
            cached = self._restricted
            same = cached and cached[0] is full and cached[1] == scope
            raw = cached[3] if same else full.restricted(scope)
            selection = raw
            if self._archive_dir and scope.principal:
                if not self.archive:
                    self.archive = Archive(
                        self._archive_dir,
                        scope.principal,
                        lambda: not self._active or self._active() == self._scope,
                    )
                    self.profiles = Profiles(self.archive.path)
                selection = self.profiles.project(self.archive.project(raw, force))
            if previous and previous[1] == scope and selection is not previous[2]:
                selection.compare_to(previous[2])
            self._restricted = (full, scope, selection, raw)
            return selection

    def forget_account(self):
        with self.lock:
            self._restricted = None
            self._cached = {}
            self.current = None
            self.reader.cache = {}
            self._scope = None
            self.archive = None
            self.profiles = None

    def get(self, force=False) -> Snapshot:
        return self._read(force, None)

    def _read(self, force: bool, scope: Scope | None) -> Snapshot:
        with self.lock:
            if self._scope != scope:
                if not self._scope or not scope or self._scope.principal != scope.principal:
                    self.forget_account()
                # New or no-longer-visible sessions supersede the previous results immediately.
                self._scope = scope
                self.current = None
                self._restricted = None
            now = time.monotonic()
            if self.current and now - self.checked < (0.5 if force else 1 if self._archive_dir else 2):
                return self.current
            try:
                snapshot = self._build(force)
            except (OSError, sqlite3.Error, ValueError, TypeError, KeyError, AttributeError) as exc:
                # A busy/upgrading database should not replace a working view with a blank page.
                print("Codex local read:", type(exc).__name__, flush=True)
                if self.current:
                    last = self.current
                    snapshot = Snapshot(
                        {**last.manifest, "warning": "busy"},
                        last.details,
                        last.photos,
                        last.index,
                        last.locations,
                        last.owners,
                    )
                else:
                    snapshot = Snapshot(
                        {"projects": [], "tasks": [], "mode": "unavailable", "warning": "busy", "threads": 0},
                        {},
                        {},
                        {},
                    )
            if scope is None:
                snapshot.compare_to(self.current)
            self.current = snapshot
            self.checked = time.monotonic()
            return snapshot

    def _build(self, force):
        projects, groups, mode = self.reader.load(force, scope=self._scope)
        now = int(time.time() * 1000)
        tasks, details, photos, index, locations, owners = [], {}, {}, {}, {}, {}
        cache = {}
        for thread, turns in groups:
            label = thread["label"]
            owners[key(thread["id"])] = thread.get("owner", "")
            root = None
            needs_root = True
            attrs = (
                thread["id"],
                thread["name"],
                label,
                thread["project"],
                thread.get("archived"),
                thread.get("model"),
            )
            for number, turn in enumerate(turns, 1):
                last = number == len(turns)
                memo_key = (attrs, turn.uid, number, last)
                old = self._cached.get(memo_key)
                if (
                    not force
                    and old
                    and old[0] is turn
                    and now - old[1]
                    < (
                        1100
                        if self._archive_dir
                        and turn.candidates
                        and (old[2]["state"] == "running" or now - old[2]["updated"] < 120000)
                        else 120000
                    )
                    and not (old[2]["state"] == "running" and now - old[2]["updated"] > 5400000)
                ):
                    _, _, data, detail, images, full, paths = old
                    cache[memo_key] = old
                else:
                    if needs_root and turn.candidates:
                        root = safe_root(thread["cwd"])
                        needs_root = False
                    images, paths = {}, {}
                    data, detail = turn.project(thread, root, number, last, now, images, paths)
                    full = "\n".join(
                        [
                            label,
                            detail["title"],
                            detail["result"],
                            detail["conversation"],
                            *(it["text"] for it in detail["requests"]),
                            *(it["text"] for it in detail["notes"]),
                            *(it["text"] for it in detail["plan"]),
                            *(it["name"] for it in detail["changes"]),
                            *(it["name"] for it in detail["images"]),
                            *(it["relative"] for it in detail["artifacts"]),
                        ]
                    ).casefold()
                    cache[memo_key] = (turn, now, data, detail, images, full, paths)
                photos.update(images)
                locations.update(paths)
                tasks.append(data)
                details[data["id"]] = detail
                index[data["id"]] = full
        self._cached = cache
        tasks.sort(key=lambda task: task["updated"], reverse=True)
        if any(task["project"] == OTHER for task in tasks):
            projects.append({"id": OTHER, "name": "未归类"})
        manifest = {"projects": projects, "tasks": tasks, "mode": mode, "threads": len(groups)}
        roots = self.reader.roots
        if (
            self.current
            and manifest == self.current.manifest
            and owners == self.current.owners
            and roots == self.current.roots
        ):
            return self.current
        self._restricted = None
        return Snapshot(manifest, details, photos, index, locations, owners, roots)
