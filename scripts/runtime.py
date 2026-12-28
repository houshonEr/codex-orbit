"""Acquire the unmodified Windows app server and its notices at build time only."""

from __future__ import annotations

import hashlib
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

from server.native import SERVER_NAME, SERVER_SHA256, SERVER_VERSION

TAG = "rust-v" + SERVER_VERSION
ASSET = "codex-app-server-x86_64-pc-windows-msvc.exe"
UPSTREAM = "https://github.com/openai/codex/releases/download/" + TAG + "/" + ASSET + ".zip"
ARCHIVE_HASH = "a2ec36b3639631678caed46f9e8f389ba7448499659b0a66ca0059e1e81d6092"
RAW = "https://raw.githubusercontent.com/openai/codex/" + TAG
NOTICES = {
    "LICENSE-Codex.txt": (
        RAW + "/LICENSE",
        "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
    ),
    "NOTICE-Codex.txt": (RAW + "/NOTICE", "9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915"),
    "LICENSE-Ratatui.txt": (
        "https://raw.githubusercontent.com/ratatui/ratatui/v0.29.0/LICENSE",
        "6cfda12c40ae6c1175a0d1798c56e4d7089d9c781a2dbe29a53076defde829d0",
    ),
}


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def acquire(target: Path, url: str, expected: str):
    if target.is_file() and digest(target) == expected:
        return
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        part = Path(temp) / "download"
        with urllib.request.urlopen(url, timeout=120) as response, part.open("xb") as stream:
            if not response.geturl().startswith("https://"):
                raise RuntimeError("Expected HTTPS for " + target.name)
            shutil.copyfileobj(response, stream)
        if digest(part) != expected:
            raise RuntimeError("Unexpected upstream digest for " + target.name)
        part.replace(target)


def prepare(build: Path) -> dict[str, Path]:
    directory = build / TAG
    directory.mkdir(exist_ok=True, parents=True)
    archive = directory / (ASSET + ".zip")
    acquire(archive, UPSTREAM, ARCHIVE_HASH)
    server = directory / SERVER_NAME
    if not server.is_file() or digest(server) != SERVER_SHA256:
        with zipfile.ZipFile(archive) as bundle, tempfile.TemporaryDirectory(dir=directory) as temp:
            if bundle.namelist() != [ASSET]:
                raise RuntimeError("Unexpected app server archive")
            part = Path(temp) / SERVER_NAME
            with bundle.open(ASSET) as source, part.open("xb") as stream:
                shutil.copyfileobj(source, stream)
            if digest(part) != SERVER_SHA256:
                raise RuntimeError("Unexpected app server digest")
            part.replace(server)
    result = {"runtime/" + SERVER_NAME: server}
    for name, (url, sha256) in NOTICES.items():
        acquire(directory / name, url, sha256)
        result["runtime/" + name] = directory / name
    return result
