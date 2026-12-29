"""Disposable history for `python -m tests.archive_fixture`. Type stop to exit.

The normal startup replays seven turns in order. --baseline defers the replay
until the "seed" command so a browser can observe the first snapshots arriving.
"""

import os
import sqlite3
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from server.media import key
from tests.archive_art import poster, tides
from tests.fixture import uid
from tests.linked_fixture import Linked
from tests.showcase import SKY, Sample, add_turn, populate

COAST = "潮汐观测站"
MOON = "环月海报.png"
TIDE = "潮位曲线.png"
REPLAY = (
    (SKY, 3100, "绘制环月观测海报", "沿用月海和山脊的轮廓，用暖色天空衬托月面。"),
    (COAST, 2760, "绘制潮位曲线", "以三小时为刻度，叠加显示 32 条观测曲线。"),
    (SKY, 1430, "增加环月卫星轨迹", "背景调整为夜蓝色，新增卫星与环月轨迹。"),
    (COAST, 1040, "加强重点观测线的对比", "改用海蓝色背景，以橙色标出当前站点。"),
    (SKY, 487, "调整月升时刻的暮色", "改用紫红色山脊，抬高月亮以露出完整轨迹。"),
    (COAST, 164, "适配潮位曲线宽屏展示", "画布高度调整到 790 像素，选中曲线改用薄荷绿。"),
    (SKY, 18, "定稿环月海报的青绿色夜景", "进一步抬高月面，前后四层山脊改成不同深度的青绿色。"),
)


class ArchiveDemo(Linked):
    def __init__(self, root: Path):
        self.threads = {SKY: uid(), COAST: uid()}
        self.counts = {SKY: 0, COAST: 0}
        super().__init__(root, archive_dir=root / "archive", prepare=self.prepare)

    @staticmethod
    def prepare(env):
        # Keep the existing conversations, including image-free turns, a review
        # image and an input reference. New artwork gets separate conversations.
        populate(env)
        f = env.fixture
        (f.home.parent / SKY / "exports").mkdir()
        with closing(sqlite3.connect(f.db)) as state, closing(sqlite3.connect(f.history)) as history:
            for project, thread in env.threads.items():
                state.execute(
                    """INSERT INTO threads (id,name,cwd,source,project_id,creator_account_id,creator_user_id)
                       VALUES (?,?,?,'desktop',?,'workspace-a','user-a')""",
                    (
                        thread,
                        next(r[2] for r in REPLAY if r[0] == project),
                        str(f.home.parent / project),
                        project,
                    ),
                )
                history.execute("INSERT INTO thread_history_projection_state VALUES (?,?)", (thread, uid()))
            state.commit()
            history.commit()
        env.identity.visible |= frozenset(key(t) for t in env.threads.values())
        env.identity.api.check()

    def refresh(self):
        # Use the real account projection and capture logic, skipping only the
        # refresh debounce. Each real image must be observed before replacement.
        board = self.app.board
        with board.lock:
            board.checked = -100
            return board.account(self.identity.api.current(), True).manifest

    def release(self, project, age, request, change, *, review=False):
        f = self.fixture
        version = self.counts[project] + 1
        thread = self.threads[project]
        paint, filename = (poster, MOON) if project == SKY else (tides, TIDE)
        if review:
            filename = "亮度校对.png"
        destination = f.home.parent / project / filename
        rendered = destination.with_suffix(".render.png")
        paint(rendered, version)
        stamp = f.clock - age * 60 - 1
        os.utime(rendered, (stamp, stamp))
        sample = Sample(
            age,
            request,
            change,
            "检查了文字边缘与图层对齐",
            "核对导出尺寸",
            ("src/canvas.ts", "styles/plate.css"),
            picture=filename,
            plan=("检查构图", "对齐图层", "复核亮度") if review else (),
        )
        with self.app.board.lock, closing(sqlite3.connect(f.history)) as history:
            rendered.replace(destination)
            add_turn(f, history, thread, version, sample)
            history.execute(
                "UPDATE thread_history_projection_state SET items_revision=? WHERE thread_id=?",
                (uid(), thread),
            )
            history.commit()
            self.counts[project] = version
        self.refresh()

    def change(self, command: str):
        if command == "seed" and not any(self.counts.values()):
            for row in REPLAY:
                self.release(*row)
        elif command == "render":
            poster(self.fixture.home.parent / SKY / "exports" / "展厅海报.png", 3)
        elif command == "extra":
            self.release(SKY, 6, "为环月海报试排暖色版", "保留青绿色定稿的构图，增加一版暖色校样。")
        elif command == "review":
            self.release(SKY, 1, "检查海报暗部亮度", "正在检查暗部层次，保留一张过程图供复核。", review=True)
        elif command == "remove":
            (self.fixture.home.parent / SKY / MOON).unlink(missing_ok=True)
            self.refresh()
        else:
            super().change(command)


def main():
    with (
        tempfile.TemporaryDirectory(prefix="orbit-archive-") as root,
        patch("server.httpd.addresses", return_value=[]),
        patch("server.watch.disk_free", return_value=120 * 1024**3),
    ):
        env = ArchiveDemo(Path(root))
        try:
            env.refresh()
            if "--baseline" not in sys.argv:
                env.change("seed")
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            for line in sys.stdin:
                if line.strip() == "stop":
                    break
                env.change(line.strip())
                print("ok", flush=True)
        finally:
            env.close()


if __name__ == "__main__":
    main()
