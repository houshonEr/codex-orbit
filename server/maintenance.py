"""Desktop maintenance. Keep private transfers in bounded, per-process temporary files."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.request
from contextlib import closing, contextmanager
from dataclasses import dataclass
from http.client import HTTPException
from typing import BinaryIO

from . import VERSION, backup
from .relay import History
from .upgrade import upgrade_status

RELEASES = "https://github.com/houshonEr/codex-orbit/releases"
LATEST_API = "https://api.github.com/repos/houshonEr/codex-orbit/releases/latest"
LIFETIME = 900
CHUNK = 256 * 1024


class Refused(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _latest():
    # A redirect alone is enough. Never visit a destination supplied by the server.
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(urllib.request.Request(RELEASES + "/latest", method="HEAD"), timeout=7):
            pass
    except urllib.error.HTTPError as response:
        with response:
            target = response.headers.get("Location", "")
            if response.code in (301, 302, 303, 307, 308) and target.startswith(RELEASES + "/tag/"):
                return target.removeprefix(RELEASES + "/tag/")
    except (OSError, HTTPException):
        pass
    with opener.open(LATEST_API, timeout=8) as response:
        doc = json.loads(response.read(256 * 1024))
        if isinstance(doc, dict) and doc.get("draft") is False and doc.get("prerelease") is False:
            return doc.get("tag_name")
    return None


def check_update():
    try:
        tag = _latest()
    except (OSError, HTTPException, ValueError, RecursionError):
        tag = None
    if not isinstance(tag, str) or not re.fullmatch(
        r"v(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}", tag
    ):
        raise Refused("未能从 GitHub 确认最新稳定版。请稍后重试或手动查看发布页。", 503)
    version = tag[1:]
    return dict(
        version=version,
        newer=tuple(map(int, version.split("."))) > tuple(map(int, VERSION.split("."))),
        url=f"{RELEASES}/tag/{tag}",
        download=f"{RELEASES}/download/{tag}/Codex-Orbit-{version}-windows-x64.zip",
    )


def check_storage(paths, current):
    verified = missing = databases = 0
    healthy = True
    tables = ({"pictures", "versions", "sources", "settings"}, {"projects", "milestones"}, {"dialogue"})
    for path, required in zip(paths, tables, strict=True):
        if not current():
            raise Refused("账号状态已变化，请重新检查。", 409)
        if path.is_symlink() or path.parent.is_symlink():
            healthy = False
            continue
        if not path.is_file():
            # Project notes and dialogue are created on first use.
            healthy &= path != paths[0]
            continue
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
                db.execute("BEGIN")
                databases += 1
                names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not required <= names or db.execute("PRAGMA quick_check(1)").fetchone() != ("ok",):
                    healthy = False
                    continue
                if path != paths[0]:
                    continue
                missing += db.execute(
                    "SELECT count(*) FROM versions v LEFT JOIN pictures p USING(digest) WHERE p.digest IS NULL"
                ).fetchone()[0]
                for row, digest in db.execute("SELECT rowid, digest FROM pictures"):
                    if not current():
                        raise Refused("账号状态已变化，请重新检查。", 409)
                    with db.blobopen("pictures", "png", row, readonly=True) as blob:
                        if not len(blob):
                            missing += 1
                            continue
                        sha = hashlib.sha256()
                        while chunk := blob.read(CHUNK):
                            sha.update(chunk)
                    if sha.hexdigest() == digest:
                        verified += 1
                    else:
                        missing += 1
        except (sqlite3.Error, OSError):
            healthy = False
    return dict(verified=verified, missing=missing, databases=databases, healthy=healthy and not missing)


@dataclass
class Transfer:
    file: BinaryIO
    owner: str
    deadline: float
    preview: dict | None


class Maintenance:
    def __init__(self, app, root):
        self.app = app
        self.root = root.resolve()
        self.lock = threading.Lock()
        self.files: dict[str, Transfer] = {}

    def _drop(self, token):
        self.files.pop(token).file.close()

    def _prune(self, scope):
        for token, item in list(self.files.items()):
            if not scope or scope.principal != item.owner or time.monotonic() >= item.deadline:
                self._drop(token)

    def tick(self):
        if self.files and self.lock.acquire(False):
            try:
                self._prune(self.app.accounts.current())
            finally:
                self.lock.release()

    def close(self):
        with self.lock:
            self._prune(None)

    @contextmanager
    def operation(self, stamp):
        if not self.lock.acquire(False):
            raise Refused("正在执行另一项维护操作，请稍后重试。", 409)
        try:
            self.app.accounts.interest()
            scope = self.app.accounts.current()
            self._prune(scope)
            if not scope or not scope.principal or scope.stamp != stamp or self.app.stopping.is_set():
                raise Refused("账号已断开或已切换，请刷新后重试。", 409)
            yield scope
        finally:
            self.lock.release()

    def _keep(self, scope, file, result, preview):
        # At most two recent transfers, with one more temporary file while a job runs.
        while len(self.files) >= 2:
            self._drop(next(iter(self.files)))
        ticket = secrets.token_hex(24)
        size = file.seek(0, 2)
        self.files[ticket] = Transfer(
            file, scope.principal, time.monotonic() + LIFETIME, result if preview else None
        )
        return dict(**result, ticket=ticket, until=int((time.time() + LIFETIME) * 1000), size=size)

    def get(self, ticket):
        if not isinstance(ticket, str) or ticket not in self.files:
            raise Refused("临时文件已过期，请重新生成备份或选择文件。", 410)
        return self.files[ticket]

    def current(self, scope):
        return not self.app.stopping.is_set() and self.app.accounts.current() == scope

    def handle(self, op, stamp, body, stream=None, length=0):
        with self.operation(stamp) as scope:

            def current():
                return self.current(scope)

            if op == "discard":
                ticket = body.get("ticket")
                self.get(ticket)
                self._drop(ticket)
                return {"ok": True}
            if op == "update":
                result = check_update()
                if not current():
                    raise Refused("账号已变化，请刷新。", 409)
                return result
            if op == "restore":
                ticket = body.get("ticket")
                item = self.get(ticket)
                if body.get("confirm") is not True or item.preview is None:
                    raise Refused("请先预检并确认要合并的备份。")
            file = None
            try:
                if op in ("preview", "backup"):
                    if op == "preview" and (stream is None or not 0 < length <= backup.MAX_BYTES):
                        raise Refused("请选择不超过 2 GiB 的星轨备份。", 413)
                    if length and shutil.disk_usage(tempfile.gettempdir()).free < length + 16 * 1024**2:
                        raise Refused("临时目录空间不足，无法预检备份。", 507)
                    file = tempfile.TemporaryFile("w+b")
                    while length:
                        block = stream.read(min(CHUNK, length))
                        if not block or not current():
                            raise Refused("文件传输中断或账号已变化，请重试。", 409)
                        file.write(block)
                        length -= len(block)
                    file.seek(0)
                app = self.app
                board = app.board
                with board.lock:
                    if not current():
                        raise Refused("账号状态已变化，请刷新。", 409)
                    view = board.account(scope)
                    manifest = view.manifest
                    archive = manifest.get("archive", {})
                    paths = (
                        board.archive.path,
                        board.profiles.path,
                        History(self.root, scope.principal).path,
                    )
                    warning = bool(
                        manifest.get("warning") or manifest.get("profileWarning") or archive.get("warning")
                    )
                    if op == "info":
                        result = dict(
                            version=VERSION,
                            projects=len(manifest["projects"]),
                            tasks=len(view.details),
                            versions=len(archive.get("items", [])),
                            photos=archive.get("files", 0),
                            bytes=sum(p.stat().st_size for p in paths if p.is_file() and not p.is_symlink()),
                            free=shutil.disk_usage(
                                self.root if self.root.is_dir() else self.root.parent
                            ).free,
                            devices=len(app.accounts.settings.devices(scope.principal)),
                            online=bool(app.outside),
                            archiving=bool(archive.get("enabled")),
                            warning=warning,
                            limit=backup.MAX_BYTES,
                        )
                    elif op in ("backup", "preview", "restore"):
                        if manifest.get("warning") or manifest.get("profileWarning") or not archive:
                            raise Refused("数据暂时无法读取，请先检查本机状态。", 409)
                        with app.relay.lock:
                            if op == "restore":
                                item.file.seek(0)
                                result = backup.restore(
                                    board, scope, view, item.file, current, expected=item.preview
                                )
                                self._drop(ticket)
                            else:
                                action = backup.export if op == "backup" else backup.inspect
                                result = action(board, scope, view, file, current)
                    elif op != "check":
                        raise Refused("接口不存在", 404)
                if op == "info":
                    # Never enter the scheduler or the other controllers under Board.lock.
                    result["upgrade"] = upgrade_status(app, scope, manifest)
                if op == "check":
                    result = check_storage(paths, current)
                    result["healthy"] &= not warning
                if not current():
                    raise Refused("账号状态已变化，请刷新。", 409)
                if file is not None:
                    result = self._keep(scope, file, result, op == "preview")
                    file = None
                return result
            except backup.BackupError as exc:
                raise Refused(str(exc)) from exc
            except (OSError, sqlite3.Error) as exc:
                raise Refused("无法完成操作，请检查磁盘空间或文件权限后重试。", 503) from exc
            finally:
                if file is not None:
                    file.close()
