"""Optional read-only maintainer check for the source ZIP and Vite's public inputs."""

from __future__ import annotations

import io
import os
import re
import stat
import subprocess
import sys
import warnings
from pathlib import Path, PureWindowsPath

_EXCLUDED = {".local", ".codex", ".orbit", ".venv", ".git", "node_modules", "__pycache__", ".."}
_INDEX = re.compile(rb"100(?:644|755) ([0-9a-f]{40}(?:[0-9a-f]{24})?) 0")


class AuditError(RuntimeError):
    """Diagnostics deliberately omit filenames, file contents and Git's stderr."""

    def __init__(self, category: str, count: int = 1):
        super().__init__(f"{category} ({count})")


def _git(root: Path, *args: str, payload: bytes = b"") -> bytes:
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(
        GIT_CONFIG_NOSYSTEM="1",
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_ATTR_NOSYSTEM="1",
        GIT_OPTIONAL_LOCKS="0",
        GIT_NO_REPLACE_OBJECTS="1",
        GIT_NO_LAZY_FETCH="1",
        GIT_ALLOW_PROTOCOL="",
        GIT_TERMINAL_PROMPT="0",
        GIT_DIR=str(root / ".git"),
        GIT_WORK_TREE=str(root),
        GIT_CEILING_DIRECTORIES=str(root.parent),
    )
    try:
        proc = subprocess.run(
            [
                "git",
                "--no-pager",
                "-c",
                "core.fsmonitor=false",
                "-c",
                f"core.attributesFile={os.devnull}",
                *args,
            ],
            cwd=root,
            env=env,
            input=payload,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=60,
        )
    except (OSError, subprocess.SubprocessError):
        raise AuditError("Git unavailable") from None
    if proc.returncode:
        raise AuditError("Git unavailable")
    return proc.stdout


def _index(root: Path) -> dict[str, bytes]:
    data = _git(root, "ls-files", "--stage", "-z")
    if not data or not data.endswith(b"\0"):
        raise AuditError("Missing index")
    entries = {}
    invalid = 0
    for row in data[:-1].split(b"\0"):
        head, sep, path = row.partition(b"\t")
        match = _INDEX.fullmatch(head)
        if not sep or not match or not path:
            invalid += 1
            continue
        name = path.decode("utf8")
        if name in entries:
            invalid += 1
        entries[name] = match[1]
    if invalid:
        raise AuditError("Non-regular or unmerged index entries", invalid)
    # ls-files alone represents 'git add -N' as an empty blob. Compare the
    # staged tree against an empty tree, without writing either to the repo.
    empty = _git(root, "hash-object", "-t", "tree", "--stdin").strip()
    if not re.fullmatch(rb"[0-9a-f]{40}(?:[0-9a-f]{24})?", empty):
        raise AuditError("Invalid Git object format")
    staged = _git(
        root,
        "diff",
        "--cached",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--ita-invisible-in-index",
        "--name-only",
        "-z",
        empty.decode("ascii"),
        "--",
    )
    missing = entries.keys() ^ {path.decode("utf8") for path in staged.split(b"\0") if path}
    if missing:
        raise AuditError("Incomplete index entries", len(missing))
    return entries


def _safe_name(name: str) -> bool:
    if not isinstance(name, str) or not name or re.search(r'[\x00-\x1f<>:"|?*]', name):
        return False
    path = PureWindowsPath(name)
    return (
        bool(path.parts)
        and not path.anchor
        and path.as_posix() == name
        and not any(
            part.casefold() in _EXCLUDED
            or part.endswith((" ", "."))
            or re.fullmatch(r"(?i)(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\..*)?", part)
            for part in path.parts
        )
    )


def _kind(path: Path) -> os.stat_result:
    info = path.lstat()
    if (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        or not stat.S_ISDIR(info.st_mode)
        and not (stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    ):
        raise AuditError("Linked or special inputs")
    return info


def _read(root: Path, name: str) -> bytes:
    path = root
    for part in name.split("/"):
        path = path / part
        info = _kind(path)
    if not stat.S_ISREG(info.st_mode) or path.resolve(strict=True) != path:
        raise AuditError("Non-regular inputs")
    with path.open("rb") as stream:
        if not os.path.samestat(info, os.fstat(stream.fileno())):
            raise AuditError("Changed inputs")
        return stream.read()


def _public(root: Path, sources: set[str]) -> None:
    # Vite copies even ignored and nested files. Never follow an unlisted link.
    path = root
    for part in ("web", "public"):
        path = path / part
        try:
            if not stat.S_ISDIR(_kind(path).st_mode):
                raise AuditError("Invalid public directory")
        except FileNotFoundError:
            return
    folders = [path]
    extra = 0
    while folders:
        for item in folders.pop().iterdir():
            if stat.S_ISDIR(_kind(item).st_mode):
                folders.append(item)
            elif item.relative_to(root).as_posix() not in sources:
                extra += 1
    if extra:
        raise AuditError("Undeclared public files", extra)


def _decodes(data: bytes) -> bool:
    from PIL import Image

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            with Image.open(io.BytesIO(data), formats=["WEBP"]) as image:
                image.load()
                return True
    except (OSError, ValueError, SyntaxError, Warning, Image.DecompressionBombError):
        return False


def _plain_webp(data: bytes) -> bool:
    # Accept just one VP8 key frame. EXIF, XMP, comments, extended and unknown
    # chunks are all excluded, including data after the declared RIFF boundary.
    length = int.from_bytes(data[16:20], "little")
    return (
        data[:4] == b"RIFF"
        and int.from_bytes(data[4:8], "little") + 8 == len(data)
        and data[8:16] == b"WEBPVP8 "
        and length >= 10
        and len(data) == 20 + length + (length & 1)
        and (length % 2 == 0 or data[-1] == 0)
        and data[20] & 1 == 0
        and data[23:26] == b"\x9d\x01\x2a"
        and _decodes(data)
    )


def _compare(root: Path, entries: dict[str, bytes]) -> None:
    # Raw staged blobs, without clean/smudge filters or line-ending conversion.
    ids = b"".join(oid + b"\n" for oid in entries.values())
    blobs = io.BytesIO(_git(root, "cat-file", "--batch", payload=ids))
    changed = invalid_images = 0
    for name, oid in entries.items():
        header = blobs.readline().split()
        if len(header) != 3 or header[:2] != [oid, b"blob"] or not header[2].isdigit():
            raise AuditError("Invalid staged object")
        staged = blobs.read(int(header[2]))
        if blobs.read(1) != b"\n":
            raise AuditError("Invalid staged object")
        actual = _read(root, name)
        image = name.casefold().endswith(".webp")
        if actual != staged or not image and b"\r" in actual:
            changed += 1
        elif image and name.casefold().startswith(("docs/", "web/public/")) and not _plain_webp(actual):
            invalid_images += 1
    if blobs.read(1):
        raise AuditError("Invalid staged object")
    if changed:
        raise AuditError("Unstaged bytes or non-LF text", changed)
    if invalid_images:
        raise AuditError("Invalid or non-minimal WebP images", invalid_images)


def audit(root: Path, sources: list[str]) -> int:
    """Return the checked file count or raise an error safe for a public build log."""
    try:
        root = root.absolute()
        if root.resolve(strict=True) != root or not stat.S_ISDIR(_kind(root).st_mode):
            raise AuditError("Invalid release root")
        invalid = sum(not _safe_name(name) for name in sources)
        if invalid or not sources:
            raise AuditError("Invalid source names", invalid or 1)
        duplicate = len(sources) - len({name.casefold() for name in sources})
        if duplicate:
            raise AuditError("Duplicate source names", duplicate)
        names = set(sources)
        entries = _index(root)
        difference = names ^ entries.keys()
        if difference:
            raise AuditError("Index and source inventory differ", len(difference))
        _compare(root, entries)
        _public(root, names)
        if entries != _index(root):
            raise AuditError("Index changed during review")
        return len(entries)
    except AuditError:
        raise
    except Exception:
        raise AuditError("Unreadable release inputs") from None


def main() -> int:
    try:
        root = Path(__file__).resolve().parents[1]
        sys.path.insert(0, str(root))
        from scripts.package import source_files

        count = audit(root, source_files())
    except AuditError as exc:
        print(exc, file=sys.stderr)
        return 1
    except Exception:
        print("Release inventory unavailable (1)", file=sys.stderr)
        return 1
    print(f"Release inventory checked ({count})")
    return 0


if __name__ == "__main__":
    sys.dont_write_bytecode = True
    raise SystemExit(main())
