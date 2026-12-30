"""A real pair of loopback listeners with disposable projects and synthetic locked windows."""

import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from tests.archive_fixture import ArchiveDemo
from tests.control_fixture import DemoEngine, DemoHost, DemoLive, DemoQueue
from tests.showcase import PROJECTS, Sample
from tests.test_locked_http import LockedWindow

MUSEUM = "微型博物馆"
LABELS = Sample(
    1,
    "复核展签的打印边距",
    "已完成版面检查，正在核对裁切线。",
    "确认长名称已自动换行",
    "核对裁切线",
    ("styles/labels.css",),
    plan=("整理展签", "核对版面", "检查打印边距"),
)


def main():
    windows = []

    def adapter(spec):
        assert spec["home"] == env.fixture.home
        window = LockedWindow(spec["task"])
        window.overlap = any(not prior.closed.is_set() for prior in windows)
        window.selected.update(locked=True, anchor="101:202:303:document")
        window.screen = dict(code="minimized", locked=True, anchor="101:202:303:")
        window.after_reveal = dict(window.screen, code="target", canLocate=True)
        windows.append(window)
        return window

    with (
        tempfile.TemporaryDirectory(prefix="orbit-journey-") as root,
        patch.dict(PROJECTS, {MUSEUM: (*PROJECTS[MUSEUM], LABELS)}),
        patch("server.httpd.addresses", return_value=[]),
        patch("server.control.ControlEngine", DemoEngine),
        patch("server.live._host", lambda: DemoHost(env)),
        patch("server.live._engine", DemoLive),
        patch("server.live._queue", DemoQueue),
        patch("server.desktop.available", return_value=True),
        patch("server.desktop.probe_background", return_value="offline"),
        patch("server.desktop.Adapter", adapter),
    ):
        env = ArchiveDemo(Path(root).resolve())
        try:
            env.refresh()
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            for line in sys.stdin:
                check = line.strip()
                if check == "stop":
                    break
                if check != "released":
                    assert check == f"bound {len(windows)} {windows[-1].head['task']}"
                for item in windows:
                    assert not item.overlap
                    assert item.actions == [("reveal", ""), ("locate", "")]
                    if check != "released" and item is windows[-1]:
                        assert not item.closed.is_set()
                    else:
                        assert item.closed.wait(3)
                assert env.app.outside.server_address[0] == "127.0.0.1"
                print("ok", flush=True)
        finally:
            env.close()


if __name__ == "__main__":
    main()
