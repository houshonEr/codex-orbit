"""Private Orbit ZIP versions 1 and 2. Never extract files or execute imported SQL."""

from __future__ import annotations

import json
import re
import stat
import struct
import zipfile
from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
from pathlib import Path

from PIL import Image

from .collab import valid_rect
from .media import DECODERS, MAX_PIXELS, key
from .relay import TERMINAL
from .source import OTHER

MAX_BYTES = 2 * 1024**3
MAX_INDEX = 16 * 1024**2
MAX_PHOTOS = 16_000
MAX_PNG = 128 * 1024**2
MAX_TOTAL_PIXELS = 4_000_000_000
MAX_RECORDS = 80_000
V1_TABLES = ("versions", "profiles", "milestones", "issues", "dialogues")
TABLES = (*V1_TABLES, "marks", "notes")
INVALID = "备份格式不受支持或校验失败。请使用星轨导出的完整私有备份 ZIP。"
TOO_LARGE = "备份超出限制。文件最大 2 GiB，图片最多 16000 张，索引最大 16 MiB。"


class BackupError(ValueError):
    """Only messages from our own checks are safe to display."""


def require(valid, message=INVALID):
    if not valid:
        raise BackupError(message)


def fields(record, names):
    require(isinstance(record, dict) and record.keys() == set(names.split()))


def unique(pairs):
    record = dict(pairs)
    require(len(record) == len(pairs))
    return record


def token(value, *, optional=False, length=24):
    require(
        isinstance(value, str) and (optional and not value or re.fullmatch(rf"[a-f0-9]{{{length}}}", value))
    )


def text(value, limit):
    require(isinstance(value, str) and len(value) <= limit and "\0" not in value)
    value.encode("utf-8")  # Reject unpaired JSON surrogate escapes before any write.


def timestamp(value):
    require(type(value) is int and 0 <= value <= 32_503_680_000_000)


def snapshot_id(owner, item):
    return key(
        "snapshot", key("archive", owner), item["task"], item["series"], str(item["version"]), item["digest"]
    )


def validate(index, owner):
    require(isinstance(index, dict) and type(index.get("version")) is int and index["version"] in (1, 2))
    tables = V1_TABLES if index["version"] == 1 else TABLES
    fields(index, "format version created owner " + " ".join(tables))
    require(index["format"] == "orbit.private")
    require(index["owner"] == key("orbit.private", owner), "此备份属于其他账号或工作区。")
    timestamp(index["created"])
    require(all(isinstance(index[name], list) for name in tables))
    require(sum(len(index[name]) for name in tables) <= MAX_RECORDS, TOO_LARGE)
    covers, series, tasks = {}, {}, {}
    links, selected = {}, set()
    photos = set()
    for table in tables:
        seen = set()
        for row in index[table]:
            require(isinstance(row, dict) and "project" in row)
            project = row["project"]
            if project != OTHER:
                token(project)
            if table not in ("profiles", "marks"):
                tid = row.get("task")
                token(tid, optional=table in ("issues", "dialogues", "notes"))
                if tid:
                    require(tasks.setdefault(tid, project) == project)
            if table == "versions":
                fields(
                    row, "project task id series version digest name role event captured origin source sealed"
                )
                token(row["series"])
                token(row["source"], optional=True)
                token(row["digest"], length=64)
                require(type(row["version"]) is int and 0 < row["version"] < 2**31)
                require(row["id"] == snapshot_id(owner, row))
                require(series.setdefault(row["series"], project) == project)
                require(row["role"] in ("result", "input", "review"))
                require(row["origin"] in ("manual", "baseline", "auto", "watch"))
                require(type(row["sealed"]) is bool)
                timestamp(row["event"])
                timestamp(row["captured"])
                text(row["name"], 1024)
                require(row["name"] and not re.search(r"[\\/:]", row["name"]))
                covers[row["id"]] = project
                links[row["id"]] = (tid, row["series"])
                photos.add(row["digest"])
                primary = (row["series"], row["version"])
            elif table == "profiles":
                fields(row, "project pinned archived description cover color")
                require(type(row["pinned"]) is bool and type(row["archived"]) is bool)
                text(row["description"], 240)
                token(row["cover"], optional=True)
                require(not row["cover"] or covers.get(row["cover"]) == project)
                text(row["color"], 7)
                require(re.fullmatch(r"(?:#[0-9a-fA-F]{6})?", row["color"]))
                primary = project
            elif table == "milestones":
                fields(row, "project task note created")
                text(row["note"], 120)
                timestamp(row["created"])
                primary = (project, tid)
            elif table == "issues":
                fields(row, "project task id text resolved updated")
                text(row["text"], 200)
                require(type(row["resolved"]) is bool)
                require(row["text"] or (tid and row["resolved"]))
                token(row["id"], length=32 if row["text"] else 24)
                timestamp(row["updated"])
                primary = (project, row["id"])
            elif table == "marks":
                fields(row, "project image liked chosen")
                token(row["image"])
                require(covers.get(row["image"]) == project)
                require(type(row["liked"]) is bool and type(row["chosen"]) is bool)
                require(row["liked"] or row["chosen"])
                if row["chosen"]:
                    group = links[row["image"]][1]
                    require(group not in selected)
                    selected.add(group)
                primary = row["image"]
            elif table == "notes":
                fields(row, "project id task image text rect done mobile created updated")
                token(row["id"], length=32)
                token(row["image"], optional=True)
                if row["image"]:
                    require(covers.get(row["image"]) == project and links[row["image"]][0] == tid)
                require(row["rect"] is None or row["image"] and valid_rect(row["rect"]))
                require(type(row["done"]) is bool and type(row["mobile"]) is bool)
                timestamp(row["created"])
                timestamp(row["updated"])
                text(row["text"], 800)
                require(row["text"].strip())
                primary = (project, row["id"])
            else:
                fields(row, "project task id source created prompt exchanges mobile state result error")
                require(project != OTHER and row["state"] in TERMINAL and type(row["mobile"]) is bool)
                token(row["id"])
                token(row["source"], optional=True)
                timestamp(row["created"])
                text(row["prompt"], 2000)
                text(row["result"], 8000)
                text(row["error"], 512)
                require(isinstance(row["exchanges"], list) and len(row["exchanges"]) <= 8)
                for pair in row["exchanges"]:
                    fields(pair, "question answer")
                    text(pair["question"], 800)
                    text(pair["answer"], 1000)
                primary = row["id"]
            require(primary not in seen)
            seen.add(primary)
    require(len(photos) <= MAX_PHOTOS, TOO_LARGE)
    return photos


def check_png(data, digest):
    require(0 < len(data) <= MAX_PNG and sha256(data).hexdigest() == digest)
    # Only accept the single-frame, metadata-free RGBA format saved by Archive.
    require(data.startswith(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"))
    offset = 33
    while data[offset + 4 : offset + 8] == b"IDAT":
        offset += 12 + int.from_bytes(data[offset : offset + 4])
    require(offset > 33 and data[offset:] == b"\0\0\0\0IEND\xaeB`\x82")
    with DECODERS, BytesIO(data) as stream:
        with Image.open(stream, formats=("PNG",)) as image:
            require(image.mode == "RGBA" and image.width * image.height <= MAX_PIXELS)
            image.verify()
        with Image.open(stream, formats=("PNG",)) as image:
            image.load()
            return image.size


@contextmanager
def stream(file, writing):
    own = isinstance(file, (str, Path))
    handle = open(file, "w+b" if writing else "rb") if own else file
    try:
        handle.seek(0)
        if writing:
            handle.truncate()
        yield handle
    finally:
        if own:
            handle.close()


def write(file, owner, index, photos, check):
    digests = validate(index, owner)
    data = json.dumps(index, ensure_ascii=False, separators=(",", ":")).encode()
    require(len(data) <= MAX_INDEX, TOO_LARGE)
    pixels = 0
    with stream(file, True) as handle:
        with zipfile.ZipFile(handle, "w", compression=zipfile.ZIP_STORED) as bundle:
            bundle.writestr("index.json", data)
            bundle.writestr("index.sha256", sha256(data).hexdigest())
            for digest in sorted(digests):
                check()
                png = photos[digest].full()
                require(png, "快照已变化或无法读取，请刷新后重新备份。")
                require(handle.tell() + len(png) <= MAX_BYTES, TOO_LARGE)
                width, height = check_png(png, digest)
                pixels += width * height
                require(pixels <= MAX_TOTAL_PIXELS, TOO_LARGE)
                bundle.writestr(f"pictures/{digest}.png", png)
                del png
        size = handle.tell()
        require(size <= MAX_BYTES, TOO_LARGE)
        handle.seek(0)
        return size


def check_directory(handle):
    """Bound the directory before ZipFile allocates all entries. No ZIP64, comments or split volumes."""
    size = handle.seek(0, 2)
    require(size <= MAX_BYTES, TOO_LARGE)
    require(size >= 42)
    handle.seek(-42, 2)
    require(handle.read(4) != b"PK\x06\x07")
    handle.seek(-22, 2)
    sign, disk, start, n, total, length, offset, comment = struct.unpack("<4s4H2LH", handle.read(22))
    require(sign == b"PK\x05\x06" and disk == start == comment == 0 and n == total)
    require(2 <= n <= MAX_PHOTOS + 2 and length <= n * 160 and offset + length == size - 22)
    return size, n, offset


@contextmanager
def read(file, owner):
    with stream(file, False) as handle:
        size, n, directory = check_directory(handle)
        with zipfile.ZipFile(handle, "r") as bundle:
            require(len(bundle.infolist()) == len(set(bundle.namelist())) == n)
            offset = 0
            for entry in sorted(bundle.infolist(), key=lambda item: item.header_offset):
                require(
                    entry.header_offset == offset
                    and entry.filename == entry.orig_filename
                    and not entry.flag_bits
                    and not entry.extra
                    and not entry.comment
                    and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                    and entry.compress_type == zipfile.ZIP_STORED
                    and entry.file_size == entry.compress_size <= MAX_PNG
                )
                # Only our contiguous 30-byte local headers, ASCII filenames and payloads.
                offset += 30 + len(entry.filename.encode("ascii")) + entry.file_size
            require(offset == directory)
            require(bundle.getinfo("index.json").file_size <= MAX_INDEX, TOO_LARGE)
            require(bundle.getinfo("index.sha256").file_size == 64)
            data = bundle.read("index.json")
            require(sha256(data).hexdigest().encode() == bundle.read("index.sha256"))
            index = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
            digests = validate(index, owner)
            require(
                set(bundle.namelist())
                == {"index.json", "index.sha256"} | {f"pictures/{d}.png" for d in digests}
            )
            yield index, size, bundle, digests
