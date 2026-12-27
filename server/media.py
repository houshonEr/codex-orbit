"""An in-memory allowlist of local images. No endpoint accepts a file path."""

from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import unquote

from PIL import Image, ImageOps, UnidentifiedImageError

from .text import FILE

MAX_BYTES = 30 * 1024 * 1024
MAX_PIXELS = 28_000_000
DECODERS = BoundedSemaphore(2)
BLOCKED = {
    ".codex",
    ".git",
    ".ssh",
    ".aws",
    ".config",
    ".venv",
    ".local",
    "node_modules",
    ".gnupg",
    "appdata",
}


def key(*parts: str) -> str:
    return sha256("\x00".join(parts).encode("utf-8", "replace")).hexdigest()[:24]


def pathstr(s: str) -> str:
    s = s.strip().replace("\\", "/")
    if s.startswith("//?/"):
        s = s[4:]
    return s.rstrip("/")


def safe_root(s: str) -> Path | None:
    s = pathstr(s)
    if not s or s.startswith(("//", "UNC/", "/dev/", "/proc/", "/sys/")):
        return None
    root = Path(s)
    if not root.is_absolute() or root == root.parent:
        return None
    try:
        root = root.resolve(strict=True)
        if root == root.parent or root == Path.home() or not root.is_dir():
            return None
        return root
    except (OSError, ValueError, RuntimeError):
        return None


def project_file(raw: str, root: Path | None, workspace: str = "") -> Path | None:
    """Only accept files under the declared workspace, both lexically and after resolution."""
    if root is None or not raw or len(raw) > 2000:
        return None
    name = pathstr(unquote(raw.strip().strip("<>")))
    if name.lower().startswith("file:///"):
        name = name[7:]
    if name.startswith("/") and name[2:4] == ":/":
        name = name[1:]
    if name.startswith(("//", "UNC/")) or "://" in name or ":" in name[2:] or "\x00" in name:
        return None
    try:
        candidate = Path(name)
        if ".." in candidate.parts:
            return None
        # e.g. a session with C:\PROGRA~1 as its declared root and absolute paths.
        declared = Path(pathstr(workspace)) if workspace else root
        if declared.is_absolute() and candidate.is_relative_to(declared):
            candidate = candidate.relative_to(declared)
        full = root / candidate
        if not full.is_relative_to(root):
            return None
        if any(t.lower() in BLOCKED or t.lower().startswith(".env") for t in full.relative_to(root).parts):
            return None
        actual = full.resolve(strict=True)
        canonical = root.resolve(strict=True)
        if not actual.is_relative_to(canonical):
            return None
        if any(
            t.lower() in BLOCKED or t.lower().startswith(".env") for t in actual.relative_to(canonical).parts
        ):
            return None
        return actual if actual.is_file() else None
    except (OSError, RuntimeError, ValueError):
        return None


@dataclass(frozen=True)
class Photo:
    path: Path
    root: Path
    mtime: int
    size: int
    token: str

    @classmethod
    def find(cls, raw: str, root: Path | None, workspace: str = ""):
        if not FILE.search(unquote(raw).rstrip("> ")):
            return None
        actual = project_file(raw, root, workspace)
        if not actual or not FILE.search(actual.name):
            return None
        try:
            st = actual.stat()
            if not actual.is_file() or st.st_size > MAX_BYTES or st.st_size <= 0:
                return None
            return cls(
                actual,
                root,
                st.st_mtime_ns,
                st.st_size,
                key(str(actual), str(st.st_mtime_ns), str(st.st_size)),
            )
        except (OSError, RuntimeError, ValueError):
            return None

    def read(self, large: bool) -> bytes | None:
        # Invalidate even cached images after deletion, replacement or an escaped junction.
        if Photo.find(str(self.path), self.root) != self:
            return None
        return encode(self, large)


@lru_cache(maxsize=56)
def encode(photo: Photo, large: bool) -> bytes | None:
    with DECODERS:
        try:
            with (
                photo.path.open("rb") as stream,
                Image.open(stream, formats=("JPEG", "PNG", "WEBP", "GIF", "BMP", "AVIF")) as picture,
            ):
                if picture.width * picture.height > MAX_PIXELS:
                    return None
                edge = 2600 if large else 740
                picture.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                frame = ImageOps.exif_transpose(picture).convert("RGBA")
                background = Image.new("RGB", frame.size, "#fffdf8")
                background.paste(frame, mask=frame.getchannel("A"))
                out = BytesIO()
                background.save(out, "JPEG", quality=92 if large else 85, subsampling=0)
                return out.getvalue()
        except (OSError, ValueError, Image.DecompressionBombError, UnidentifiedImageError, SyntaxError):
            return None
