"""Exercise the shipped executable in a separate folder and empty/synthetic Codex homes."""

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

from PyInstaller.archive.readers import CArchiveReader

from scripts.package import BINARY, OUT, SOURCEZIP, WINZIP
from tests.fixture import ROOT, STATIC, Fixture


def request(port, path, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    headers = {"X-Orbit": "1", "Content-Type": "application/json"}
    conn.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body), headers)
    response = conn.getresponse()
    content = response.read()
    conn.close()
    assert response.status == 200, response.status
    return content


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


def verify():
    with tempfile.TemporaryDirectory(prefix="Orbit portable ") as temp:
        target = Path(temp) / "独立目录"
        target.mkdir()
        if (OUT / WINZIP).exists():
            with zipfile.ZipFile(OUT / WINZIP) as package:
                assert set(package.namelist()) == {
                    "Codex-Orbit/" + p for p in (BINARY, "使用说明.txt", "THIRD_PARTY_NOTICES.txt")
                }
                assert package.testzip() is None
                package.extractall(target)
            exe = target / "Codex-Orbit" / BINARY
            assert exe.read_bytes() == (OUT / BINARY).read_bytes()
            with zipfile.ZipFile(OUT / SOURCEZIP) as project:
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
        names = {p.replace("\\", "/") for p in toc if p.startswith("web")}
        assert names == {p.relative_to(ROOT).as_posix() for p in STATIC.rglob("*") if p.is_file()}
        smoke(exe, target / "没有历史记录", 0)
        fixture = Fixture(target, 2)
        smoke(exe, fixture.home, 4)


if __name__ == "__main__":
    verify()
