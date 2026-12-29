"""Exercise the shipped executable in a separate folder and empty/synthetic Codex homes."""

import contextlib
import http.client
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PyInstaller.archive.readers import CArchiveReader

from scripts.package import BINARY, FULLZIP, GUIDE, OUT, SOURCEZIP, WINZIP
from scripts.runtime import NOTICES, digest
from server.native import SERVER_NAME, SERVER_SHA256
from tests.fixture import ROOT, STATIC, Fixture


def request(port, path, body=None, *, timeout=2):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    headers = {"X-Orbit": "1", "Content-Type": "application/json"}
    conn.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body), headers)
    response = conn.getresponse()
    content = response.read()
    conn.close()
    assert response.status == 200, response.status
    return content


def native_login(executable: Path, temp: Path, *, bundled=False):
    """Optional smoke test: start and cancel the official browser flow in an empty home.

    Never open the authorization URL, accept a credential or use the user's normal profile.
    """
    home = temp / ("完整包首次登录" if bundled else "独立账号")
    assert not home.exists() and home.is_relative_to(temp)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    args = [str(executable), "--no-browser", "--no-tray", "--home", str(home), "--port", str(port)]
    env = {**os.environ, "CODEX_HOME": str(home), "LOCALAPPDATA": str(temp / "local-data")}
    if bundled:
        env.pop("ORBIT_CODEX_PATH", None)
        env["PATH"] = str(Path(os.environ["SystemRoot"]) / "System32")
    process = subprocess.Popen(
        args, cwd=executable.parent, env=env, creationflags=subprocess.CREATE_NO_WINDOW
    )
    running = False
    try:
        deadline = time.monotonic() + 30
        while process.poll() is None and time.monotonic() < deadline:
            try:
                data = json.loads(request(port, "/api/info"))
                if data["app"] == "codex-orbit" and data["account"]["state"] != "checking":
                    running = True
                    break
            except (ConnectionError, TimeoutError):
                pass
            time.sleep(0.15)
        assert running and data["account"]["state"] == "signedOut"
        assert not data["remoteEnabled"]
        login = json.loads(request(port, "/api/account/login", {"mode": "browser"}, timeout=50))
        url = urlsplit(login["url"])
        assert url.scheme == "https" and url.hostname == "auth.openai.com"
        assert urlsplit(parse_qs(url.query)["redirect_uri"][0]).hostname in ("127.0.0.1", "localhost", "::1")
        status = request(port, "/api/info")
        assert login["url"].encode() not in status
        assert json.loads(status)["account"]["state"] == "login"
        request(port, "/api/account/cancel", {}, timeout=12)
        assert not (home / "auth.json").exists()
    finally:
        if running:
            request(port, "/api/stop", {})
        else:
            process.terminate()
        process.wait(timeout=12)
    assert process.returncode == 0
    print("Verified isolated official login URL, loopback callback and cancellation. Bundled:", bundled)


def smoke(executable, home, records):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    command = [str(executable), "--local-only", "--no-browser", "--no-tray", "--port", str(port)]
    env = {**os.environ, "CODEX_HOME": str(home)}
    options = {"cwd": executable.parent, "env": env, "creationflags": subprocess.CREATE_NO_WINDOW}
    process = subprocess.Popen(command, **options)
    started = False
    try:
        until = time.monotonic() + 24
        while time.monotonic() < until and process.poll() is None:
            try:
                data = json.loads(request(port, "/api/info"))
                if data.get("app") == "codex-orbit":
                    started = True
                    break
            except (ConnectionError, TimeoutError):
                time.sleep(0.2)
        assert started, "Portable server failed to start"
        assert not data["share"]["ip"]
        assert request(port, "/") == (STATIC / "index.html").read_bytes()
        assert request(port, "/orbit.webp") == (STATIC / "orbit.webp").read_bytes()
        board = json.loads(request(port, "/api/board"))
        assert len(board["tasks"]) == records
        if records:
            picture = next(t for t in board["tasks"] if t["cover"])
            assert request(port, "/api/image/" + picture["cover"]["id"]).startswith(b"\xff\xd8")
            detail = json.loads(request(port, "/api/task/" + picture["id"]))
            assert len(detail["images"]) == 5
            assert "DO_NOT_EXPORT" not in str(detail)
            assert len(json.loads(request(port, "/api/search", {"q": "雪松坐标"}))) == 1
            if data["addresses"] and os.environ.get("ORBIT_PORTABLE_LAN_TEST") == "1":
                pair = json.loads(request(port, "/api/share", {"ip": data["addresses"][0]}))
                assert pair["qr"].startswith("data:image/png;base64,")
                request(port, "/api/share/end", {})
            other = subprocess.run(command, **options, timeout=15, check=True)
            assert other.returncode == 0 and process.poll() is None
        else:
            assert not board["projects"]
            assert board["mode"] == "missing"
            assert not home.exists()
        print("Portable app verified:", records, "test tasks")
    finally:
        if started:
            request(port, "/api/stop", {})
        else:
            process.terminate()
        process.wait(timeout=10)
        assert process.returncode == 0


@contextlib.contextmanager
def portable_workspace():
    """Allow transient Windows handle release before failing the cleanup check."""
    work = tempfile.TemporaryDirectory(prefix="Orbit portable ")
    try:
        yield work.name
    finally:
        # On Windows, newly extracted executables and the temporary login
        # directory may stay in use for several seconds after the process exits.
        # Retry only sharing/permission errors, and still fail on persistent locks.
        deadline = time.monotonic() + 45
        delay = 0.1
        while True:
            try:
                work.cleanup()
                break
            except PermissionError as exc:
                if getattr(exc, "winerror", None) not in (5, 32) or time.monotonic() >= deadline:
                    raise
                time.sleep(delay)
                delay = min(2.0, delay * 2)


def verify():
    with portable_workspace() as temp:
        target = Path(temp) / "独立目录"
        target.mkdir()
        common = {BINARY, "OrbitSetup.exe", "使用说明.txt", GUIDE, "THIRD_PARTY_NOTICES.txt"}
        if (OUT / WINZIP).exists():
            with zipfile.ZipFile(OUT / WINZIP) as package:
                assert set(package.namelist()) == {"Codex-Orbit/" + p for p in common}
                assert package.testzip() is None
                package.extractall(target)
            exe = target / "Codex-Orbit" / BINARY
            assert exe.read_bytes() == (OUT / BINARY).read_bytes()
            with zipfile.ZipFile(OUT / SOURCEZIP) as project:
                assert "Codex-Orbit/scripts/DesktopLink.cs" in project.namelist()
                assert "Codex-Orbit/scripts/desktop.py" in project.namelist()
                for name in project.namelist():
                    assert not set(Path(name).parts) & {
                        ".codex",
                        ".local",
                        ".venv",
                        "node_modules",
                        "release",
                        "build",
                    }
                    assert not name.endswith((".jsonl", ".sqlite", ".pem", ".log", ".exe", ".env"))
                assert project.testzip() is None
            print("Both archive inventories and CRCs verified")
        else:
            exe = target / BINARY
            shutil.copyfile(OUT / BINARY, exe)
        toc = CArchiveReader(str(exe)).toc
        for name in toc:
            assert not name.lower().endswith((".sqlite", ".db", ".json", ".log", ".jsonl", ".env", ".pem"))
            assert ".codex" not in name
        # Match the static directory, not the separately packaged websockets module.
        normalized = {p.replace("\\", "/") for p in toc}
        assert "DesktopLink.exe" in normalized
        names = {p for p in normalized if p.startswith("web/")}
        assert any(p.startswith("websockets/") and p.endswith(".pyd") for p in normalized)
        inner = CArchiveReader(str(exe)).open_embedded_archive("PYZ.pyz")
        assert {
            "websockets.sync.client",
            "server.live_host",
            "server.live_engine",
            "server.native_queue",
            "server.background",
            "server.desktop",
            "server.desktop_adapter",
        } <= set(inner.toc)
        assert names == {p.relative_to(ROOT).as_posix() for p in STATIC.rglob("*") if p.is_file()}
        smoke(exe, target / "没有历史记录", 0)
        fixture = Fixture(target, 2)
        smoke(exe, fixture.home, 4)
        if os.environ.get("ORBIT_NATIVE_LOGIN_TEST") == "1":
            native_login(exe, target.resolve())
        if (OUT / FULLZIP).exists():
            full = target / "完整便携版"
            included = {"runtime/" + name for name in [SERVER_NAME, *NOTICES]}
            with zipfile.ZipFile(OUT / FULLZIP) as package:
                assert set(package.namelist()) == {"Codex-Orbit/" + p for p in common | included}
                package.extractall(full)
            deployed = full / "Codex-Orbit"
            for name in common:
                assert digest(deployed / name) == digest(OUT / name)
            assert digest(deployed / "runtime" / SERVER_NAME) == SERVER_SHA256
            for name, (_, expected) in NOTICES.items():
                assert digest(deployed / "runtime" / name) == expected
            if os.environ.get("ORBIT_NATIVE_LOGIN_TEST") == "1":
                native_login(deployed / BINARY, full.resolve(), bundled=True)
            print("Standalone archive and official app server verified")


if __name__ == "__main__":
    verify()
