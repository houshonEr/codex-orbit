"""Compile the optional Windows GUI helper. Only release hashes enter the assembly."""

from __future__ import annotations

import hashlib
import os
import re
import subprocess
import tempfile
from pathlib import Path

SETUP = "OrbitSetup.exe"
PROGRAM = ("Orbit.exe", "使用说明.txt", "图文教程.html", "THIRD_PARTY_NOTICES.txt")
RUNTIME = (
    "runtime/codex-app-server.exe",
    "runtime/LICENSE-Codex.txt",
    "runtime/NOTICE-Codex.txt",
    "runtime/LICENSE-Ratatui.txt",
)


def compiler() -> Path:
    return Path(os.environ.get("WINDIR", "C:/Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"


def build_installer(
    out: Path,
    version: str,
    portable: dict[str, Path],
    runtime: dict[str, Path],
    *,
    icon: Path | None = None,
) -> Path:
    if not compiler().is_file():
        raise RuntimeError("The Windows .NET Framework 4.x x64 compiler is required")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Invalid Orbit version")
    if set(portable) != set(PROGRAM) or (runtime and set(runtime) != set(RUNTIME)):
        raise ValueError("Unexpected Orbit release inventory")
    files = {**portable, **runtime}
    records = []
    for name in PROGRAM + RUNTIME:
        digest = "-"
        if name in files:
            with files[name].open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
        records.append(f'        new Entry("{name}", "{digest}"),')
    output = out / SETUP
    with tempfile.TemporaryDirectory() as tmp:
        payload = Path(tmp) / "Release.cs"
        payload.write_text(
            '[assembly: System.Reflection.AssemblyTitle("星轨 · 安装与升级")]\n'
            f'[assembly: System.Reflection.AssemblyVersion("{version}.0")]\n'
            "internal static class Release {\n"
            f'    internal const string Version = "{version}";\n'
            "    internal static readonly Entry[] Files = {\n" + "\n".join(records) + "\n    };\n}\n",
            encoding="utf-8-sig",
        )
        manifest = Path(tmp) / "app.manifest"
        manifest.write_text(
            """<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
  <security><requestedPrivileges>
    <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
  </requestedPrivileges></security>
</trustInfo>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
  <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
</windowsSettings></application>
</assembly>""",
            encoding="utf8",
        )
        subprocess.run(
            [
                compiler(),
                "/nologo",
                "/target:winexe",
                "/platform:x64",
                "/codepage:65001",
                "/optimize+",
                "/debug-",
                f"/win32manifest:{manifest}",
                *([f"/win32icon:{icon}"] if icon is not None else []),
                f"/out:{output}",
                Path(__file__).with_name("OrbitSetup.cs"),
                payload,
            ],
            check=True,
        )
    return output
