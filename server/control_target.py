"""Bind a proposed Codex job to verified local account data. Never accept a folder or RPC."""

from __future__ import annotations

import base64
import binascii
import io
import re
import threading

from PIL import Image, ImageOps

from .accounts import credential_revision
from .archive import StoredPhoto
from .media import key, safe_root
from .relay import content
from .source import OTHER
from .text import clean, shorten

MAX_UPLOAD = 4 * 1024 * 1024
_FIELDS = frozenset(
    {"project", "mode", "task", "prompt", "image", "upload", "write", "model", "effort", "queue"}
)
_PICTURE = re.compile(r"data:image/(png|jpeg|webp);base64,")
_CONVERT = threading.BoundedSemaphore(2)


def _image(raw, kind=None):
    """Strip metadata, orient, bound the dimensions and ignore any trailing data."""
    if not _CONVERT.acquire(blocking=False):
        raise ValueError("正在处理其他参考图，请稍后再试。")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP"]) as src:
            if (
                kind
                and src.format != kind.upper()
                or src.width * src.height > (16000000 if kind else 28000000)
            ):
                raise ValueError()
            src.thumbnail((1800, 1800), Image.Resampling.LANCZOS)
            frame = ImageOps.exif_transpose(src).convert("RGBA" if src.has_transparency_data else "RGB")
            frame.info.clear()
            out = io.BytesIO()
            frame.save(out, "PNG")
            return out.getvalue()
    except (ValueError, TypeError, SyntaxError, OSError, OverflowError, Image.DecompressionBombError):
        raise ValueError("图片不可用。请换用较小的 PNG、JPEG 或 WebP。") from None
    finally:
        _CONVERT.release()


def _picture(view, project, token, upload):
    if not token:
        return None
    row = next((p for p in view.manifest.get("archive", {}).get("items", []) if p["id"] == token), None)
    stored = view.photos.get(token)
    if (
        upload
        or not row
        or row["project"] != project
        or not isinstance(stored, StoredPhoto)
        or stored.token != token
        or key(stored.path.stem, stored.digest) != row["snapshot"]["digest"]
    ):
        raise ValueError("请选择本项目仍可查看的一张快照。")
    return row


def _attachment(view, project, token, upload):
    row = _picture(view, project, token, upload)
    if row:
        raw = view.photos[token].full()
        # full() checks the complete digest. The gallery exposes only a short public id.
        if not raw:
            raise ValueError("原快照已不可用，请重新选择。")
        return _image(raw), clean(row["name"]) + " · V" + str(row["snapshot"]["version"]).zfill(2)
    if not upload:
        return b"", ""
    match = _PICTURE.match(upload)
    if not match or len(upload) > 4 * ((MAX_UPLOAD + 2) // 3) + 32:
        raise ValueError("请选择 4 MiB 以内的 PNG、JPEG 或 WebP 图片。")
    try:
        raw = base64.b64decode(upload[match.end() :], validate=True)
        if len(raw) > MAX_UPLOAD:
            raise ValueError()
    except (ValueError, binascii.Error):
        raise ValueError("请检查参考图的格式和大小。") from None
    return _image(raw, match[1]), "上传参考图"


def _target(app, scope, view, project, mode, task, *, interrupted=False):
    if (
        not scope
        or not scope.principal
        or scope.stamp != view.manifest.get("view")
        or view.manifest.get("warning")
        or not project
        or project == OTHER
        or scope.projects is not None
        and project not in scope.projects
        or not any(p["id"] == project for p in view.manifest["projects"])
    ):
        raise ValueError("请重新确认当前账号和项目。")
    original = view.roots.get(project)
    root = safe_root(str(original)) if original else None
    home = app.board.reader.home.resolve(strict=True)
    if not root or root != original or root == home or home.is_relative_to(root) or root.is_relative_to(home):
        raise ValueError("该项目缺少唯一可用的本机工作目录，请在电脑上检查项目设置。")
    stat = root.stat()
    revision = credential_revision(home)
    if revision is None:
        raise ValueError("无法核实当前登录，请在电脑上重新检查。")
    latest = ""
    thread = ""
    if mode in ("resume", "fork", "attach"):
        detail = view.details.get(task)
        if (
            not detail
            or detail["project"] != project
            or detail["thread"] not in scope.threads
            or detail.get("archived")
        ):
            raise ValueError("原对话已归档或不属于当前项目。")
        thread = detail["thread"]
        turns = [t for t in view.manifest["tasks"] if t["thread"] == thread]
        if mode == "attach":
            if not turns or detail["state"] != ("interrupted" if interrupted else "running"):
                raise ValueError("本轮已结束，请重新查看电脑进度。")
        elif not turns or any(t["state"] == "running" for t in turns):
            raise ValueError("该对话还在执行。请在原客户端处理，或到控制中心查看已接入的任务。")
        latest = max(turns, key=lambda t: (t["number"], t["updated"]))["id"]
        if mode == "attach" and latest != task:
            raise ValueError("原对话已更新，请确认当前轮次。")
    elif mode != "new" or task:
        raise ValueError("请选择新建、继续或分支，并核对来源。")
    return dict(
        home=home,
        root=root,
        rootId=(stat.st_dev, stat.st_ino),
        principal=scope.principal,
        stamp=scope.stamp,
        revision=revision,
        thread=thread,
        latest=latest,
        project=project,
        mode=mode,
        task=task,
    )


def live_target(app, scope, view, project, task, *, interrupted=False):
    spec = _target(app, scope, view, project, "attach", task, interrupted=interrupted)
    if interrupted:
        spec["interrupted"] = True
    return dict(
        **spec,
        title=shorten(clean(view.details[task]["title"]), 70),
        prompt="",
        image=b"",
        caption="",
        imageId="",
        write=False,
        model="",
        effort="",
        queue=False,
    )


def project_identity(app, scope, view, project):
    spec = _target(app, scope, view, project, "new", "")
    return spec["root"], spec["rootId"]


def prepare(app, scope, view, fields):
    if (
        not isinstance(fields, dict)
        or set(fields) != _FIELDS
        or any(not isinstance(v, bool if k in ("queue", "write") else str) for k, v in fields.items())
    ):
        raise ValueError("请检查任务参数。")
    if (fields["model"] and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,95}", fields["model"])) or fields[
        "effort"
    ] not in ("", "low", "medium", "high", "xhigh"):
        raise ValueError("请检查模型名称或推理强度。")
    if fields["mode"] == "attach":
        raise ValueError("请在电脑任务中选择接入当前轮次。")
    prompt = content(fields["prompt"], 6000)
    spec = _target(app, scope, view, fields["project"], fields["mode"], fields["task"])
    image, caption = _attachment(view, fields["project"], fields["image"], fields["upload"])
    return dict(
        **spec,
        prompt=prompt,
        title=shorten(prompt.splitlines()[0], 70),
        caption=caption,
        imageId=fields["image"],
        image=image,
        model=fields["model"],
        effort=fields["effort"],
        write=fields["write"],
        queue=fields["queue"],
    )


def validate(app, scope, view, spec):
    """Called again at confirmation and dequeue, never implicitly retarget an old ticket."""
    try:
        target = _target(app, scope, view, spec["project"], spec["mode"], spec["task"])
        _picture(view, spec["project"], spec["imageId"], "")
        return all(spec.get(k) == v for k, v in target.items())
    except (OSError, ValueError, KeyError, RuntimeError, AttributeError):
        return False
