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
        if root is None or not actual or not FILE.search(actual.name):
            return None
        try:
            st = actual.stat()
            if not actual.is_file() or st.st_size > MAX_BYTES or st.st_size <= 0:
                return None
            return cls(
                actual,
                root.resolve(strict=True),
                st.st_mtime_ns,
                st.st_size,
                key(str(actual), str(st.st_mtime_ns), str(st.st_size)),
            )
        except (OSError, RuntimeError, ValueError):
            return None

    def read(self, large: bool, preview: str = "") -> bytes | None:
        # Invalidate even cached images after deletion, replacement or an escaped junction.
        if Photo.find(str(self.path), self.root) != self:
            return None
        return encode(self, large, preview)


@lru_cache(maxsize=768)
def _cover_score(photo: Photo) -> int:
    """Prefer a readable landscape preview. Never decode a full image for ranking."""
    if Photo.find(str(photo.path), photo.root) != photo:
        return -1000
    try:
        with photo.path.open("rb") as stream:
            header = stream.read(65_536)
        with Image.open(BytesIO(header), formats=("PNG", "JPEG", "GIF", "BMP", "WEBP")) as im:
            width, height = im.size
        if width * height > MAX_PIXELS or min(width, height) < 100:
            return -200
        if min(width, height) < 230:
            return -45
        if 1.15 <= width / height <= 2.45 and width >= 510:
            return 48
        return 15 if 0.8 <= width / height <= 3 else 0
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError, OverflowError):
        # A truncated WebP or a JPEG with long metadata can still be a good image.
        return -80 if photo.size < 2048 else 5


def prioritize_cover(pictures: list[dict], photos: dict[str, Photo]):
    """Keep the cover and gallery in agreement and leave other images in their original order."""
    if len(pictures) < 2:
        return
    best, winner = -2000, 0
    roles = {"result": 80, "review": 20, "input": 0}
    for i, item in enumerate(pictures[:12]):
        weight = roles[item["role"]]
        if best >= weight + 48:
            break
        score = weight + _cover_score(photos[item["id"]]) - i * 3
        if score > best:
            best, winner = score, i
    if winner:
        pictures.insert(0, pictures.pop(winner))


@lru_cache(maxsize=56)
def encode(photo: Photo, large: bool, preview: str = "") -> bytes | None:
    with DECODERS:
        try:
            with (
                photo.path.open("rb") as stream,
                Image.open(stream, formats=("JPEG", "PNG", "WEBP", "GIF", "BMP", "AVIF")) as picture,
            ):
                if picture.width * picture.height > MAX_PIXELS:
                    return None
                edge = 2600 if large else 272 if preview == "tile" else 740
                if picture.format == "JPEG":
                    picture.draft("RGB", (edge, edge))
                picture.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                frame = ImageOps.exif_transpose(picture).convert("RGBA")
                background = Image.new("RGB", frame.size, "#fffdf8")
                background.paste(frame, mask=frame.getchannel("A"))
                out = BytesIO()
                if preview:
                    background.save(out, "WEBP", quality=76 if preview == "tile" else 82, method=3)
                else:
                    background.save(out, "JPEG", quality=92 if large else 85, subsampling=0)
                return out.getvalue()
        except (OSError, ValueError, Image.DecompressionBombError, UnidentifiedImageError, SyntaxError):
            return None
