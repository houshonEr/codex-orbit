"""Find the user's native clients without executing shell shims or project files."""

from __future__ import annotations

import hashlib
import os
import platform
import subprocess
import sys
from pathlib import Path
from typing import Literal

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
SERVER_VERSION = "0.180.0"
SERVER_NAME = "codex-app-server.exe"
SERVER_SHA256 = "18a9ac0a102050885511ed79ddf52617c18343a04a10887230f542ab410a4ccc"


class InvalidRuntime(Exception):
    """A bundled component was present but did not match the expected release."""


def portable_server(app_dir: Path) -> Path | None:
    """Use only the pinned, unmodified server next to the installed Windows application."""
    directory = app_dir / "runtime"
    server = directory / SERVER_NAME
    try:
        try:
            directory.lstat()
        except FileNotFoundError:
            return None  # Lightweight edition
        if directory.is_symlink() or directory.is_junction() or server.is_symlink():
            raise InvalidRuntime()
        if server.resolve(strict=True) != server or not server.is_file():
            raise InvalidRuntime()
        with server.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != SERVER_SHA256:
                raise InvalidRuntime()
        return server
    except (OSError, ValueError, RuntimeError) as exc:
        raise InvalidRuntime() from exc


def _binary(path: Path) -> Path | None:
    try:
        if not path.is_absolute() or (os.name == "nt" and path.suffix.casefold() != ".exe"):
            return None
        resolved = path.resolve(strict=True)
        if resolved.is_file() and os.access(resolved, os.X_OK):
            return resolved
    except (OSError, RuntimeError, ValueError):
        pass
    return None


def _desktop_package() -> Path | None:
    # Explorer may not inherit the PATH injected by the desktop developer terminal.
    shell = (
        Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    )
    try:
        result = subprocess.run(
            [
                str(shell),
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::OutputEncoding=[Text.UTF8Encoding]::new();"
                "Get-AppxPackage -Name OpenAI.Codex | Select-Object -ExpandProperty InstallLocation",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=6,
            creationflags=HIDDEN,
            check=True,
        )
        for line in result.stdout.decode("utf8", errors="replace").splitlines():
            base = Path(line.strip())
            if base.is_absolute() and base.name.casefold().startswith("openai.codex_"):
                path = _binary(base / "app/resources/codex.exe")
                if path:
                    return path
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return None


def locate(name: Literal["codex", "tailscale"], *, cli_only: bool = False) -> Path | None:
    """No client-provided paths. A local administrator can pin a trusted executable."""
    if name not in ("codex", "tailscale"):
        raise ValueError("unknown native application")
    override = os.environ.get("ORBIT_" + name.upper() + "_PATH")
    if override:
        path = _binary(Path(override).expanduser())
        if not cli_only or path and path.name.lower() in ("codex.exe", "codex"):
            return path
    windows = os.name == "nt"
    if name == "codex" and windows and not cli_only and getattr(sys, "frozen", False):
        bundled = portable_server(Path(sys.executable).resolve().parent)
        if bundled:
            return bundled
    filename = name + (".exe" if windows else "")
    if name == "tailscale" and windows:
        binary = _binary(Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Tailscale" / filename)
        if binary:
            return binary
    if sys.platform == "darwin":
        resource = (
            "/Applications/Codex.app/Contents/Resources/codex"
            if name == "codex"
            else "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
        )
        binary = _binary(Path(resource))
        if binary:
            return binary
    for entry in os.environ.get("PATH", "").split(os.pathsep):
        folder = Path(entry.strip('" '))
        if (
            not folder.is_absolute()
            or folder == Path.cwd()
            or folder == Path(sys.executable).parent
            and getattr(sys, "frozen", False)
        ):
            continue
        if windows and str(folder).startswith("\\\\"):
            continue
        binary = _binary(folder / filename)
        if binary:
            return binary
    if name == "codex" and windows:
        package = _desktop_package()
        if package:
            return package
        arch = "aarch64" if platform.machine().lower() in ("arm64", "aarch64") else "x86_64"
        vendor = Path("vendor") / f"{arch}-pc-windows-msvc" / "codex/codex.exe"
        npm = Path(os.environ.get("APPDATA", "")) / "npm/node_modules/@openai/codex"
        for folder in (
            npm,
            npm / "node_modules/@openai/codex-win32-x64",
            npm / "node_modules/@openai/codex-win32-arm64",
        ):
            binary = _binary(folder / vendor)
            if binary:
                return binary
    return None


def locate_cli() -> Path | None:
    """The interactive terminal needs the CLI, even when the portable server is installed."""
    path = locate("codex", cli_only=True)
    if not path or path.name.lower() not in ("codex.exe", "codex"):
        return None
    return path


def child_environment() -> dict[str, str]:
    """Do not pass API keys, git credentials or other agents' ids into a login helper."""
    skip = {
        "CODEX_THREAD_ID",
        "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        "CODEX_ACCESS_TOKEN",
        "OPENAI_API_KEY",
        "CODEX_API_KEY",
        "OPENAI_CLIENT_SECRET",
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "TS_AUTHKEY",
        "TAILSCALE_AUTHKEY",
        "RUST_LOG",
        "CODEX_LOG_LEVEL",
    }
    return {k: v for k, v in os.environ.items() if k.upper() not in skip}
