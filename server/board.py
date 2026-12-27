from __future__ import annotations

import gzip
import json
import sqlite3
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from .media import key, safe_root
from .source import OTHER, Reader


def encode_json(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")


@dataclass
class Snapshot:
    manifest: dict
    details: dict
    photos: dict
    index: dict
    locations: dict = field(default_factory=dict)
    encoded: bytes = field(init=False, repr=False)
    zipped: bytes = field(init=False, repr=False)
    etag: str = field(init=False)

    def __post_init__(self):
        self.encoded = encode_json(self.manifest)
        self.zipped = gzip.compress(self.encoded, compresslevel=4)
        self.etag = '"' + key(self.encoded.decode()) + '"'

    def search(self, query: str):
        parts = query.casefold().split()
        return [id for id, content in self.index.items() if all(part in content for part in parts)]


class Board:
    """Keep only the latest snapshot in memory, reuse unchanged projections."""

    def __init__(self, home: Path):
        self.reader = Reader(home)
        self.current = None
        self.lock = threading.Lock()
        self.checked = -100
        self._cached = {}

    def get(self, force=False) -> Snapshot:
        with self.lock:
            now = time.monotonic()
            if self.current and now - self.checked < (0.5 if force else 2):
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
                    )
                else:
                    snapshot = Snapshot(
                        {"projects": [], "tasks": [], "mode": "unavailable", "warning": "busy", "threads": 0},
                        {},
                        {},
                        {},
                    )
            self.current = snapshot
            self.checked = time.monotonic()
            return snapshot

    def _build(self, force):
        projects, groups, mode = self.reader.load(force)
        now = int(time.time() * 1000)
        tasks, details, photos, index, locations = [], {}, {}, {}, {}
        cache = {}
        for thread, turns in groups:
            label = thread["label"]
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
                    and now - old[1] < 120000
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
        if self.current and manifest == self.current.manifest:
            return self.current
        return Snapshot(manifest, details, photos, index, locations)
