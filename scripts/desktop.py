"""Compile the fixed, unelevated Windows accessibility adapter."""

import subprocess
from pathlib import Path

from scripts.installer import compiler


def compile_bridge(folder: Path):
    folder.mkdir(parents=True, exist_ok=True)
    wpf = compiler().parent / "WPF"
    dest = folder / "DesktopLink.exe"
    subprocess.run(
        [
            compiler(),
            "/nologo",
            "/target:exe",
            "/platform:x64",
            "/codepage:65001",
            "/optimize+",
            "/debug-",
            "/reference:System.Web.Extensions.dll",
            *[
                f"/reference:{wpf / name}.dll"
                for name in ("UIAutomationClient", "UIAutomationTypes", "WindowsBase")
            ],
            f"/out:{dest}",
            Path(__file__).with_name("DesktopLink.cs"),
        ],
        check=True,
    )
    return dest


if __name__ == "__main__":
    compile_bridge(Path(__file__).resolve().parents[1] / "build/orbit")
