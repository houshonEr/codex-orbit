"""Run `python -m tests.showcase` after building the UI. Enter `stop` to quit.

Only the disposable Linked test environment is used. No installed Codex,
account, device settings or local network interfaces are needed.
"""

import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from unittest.mock import patch

from server.media import key
from tests.fixture import ROOT, uid
from tests.linked_fixture import Linked
from tests.showcase_charts import chart


@dataclass(frozen=True)
class Sample:
    minutes_ago: int
    request: str
    change: str
    verification: str
    next_step: str
    files: tuple[str, ...]
    picture: str = ""
    plan: tuple[str, ...] = ()
    question: str = ""
    reference: str = ""


DAY = 24 * 60
SKY = "星图工作室"
PROJECTS = {
    SKY: (
        Sample(
            6 * DAY,
            "整理夏季星空观测目录",
            "观测目录新增 12 个北天星座，可以按最佳观测月份筛选。",
            "逐一核对了 12 个星座的名称和编号",
            "为天鹅座绘制第一张星图",
            ("data/sky.json", "src/catalog.ts"),
        ),
        Sample(
            4 * DAY + 30,
            "为亮星补上星等和位置",
            "亮星卡片增加赤经、赤纬和视星等，选中后会在星图上标出位置。",
            "11 颗亮星都能跳转到对应位置",
            "把星图刻度改成等距短线",
            ("src/StarCard.tsx", "src/coordinates.ts", "tests/sky.test.ts"),
        ),
        Sample(
            2 * DAY + 70,
            "调整北天星图的刻度",
            "外圈每隔 10 度显示长刻度，四个方位改用更清晰的大写字母。",
            "在三种缩放比例下都能看清北向标记",
            "导出一版浅色星图用于印刷",
            ("src/Compass.tsx", "styles/atlas.css"),
        ),
        Sample(
            DAY + 25,
            "绘制天鹅座日间星图",
            "日间星图采用浅色纸底和深蓝星点。左侧保留天津四的观测参数，右侧圆环标出它的位置。",
            "导出的 1440 × 900 图片保留了四个方向标记和全部刻度",
            "保持星点位置不变，制作夜间版",
            ("src/SkyPlate.tsx", "styles/day.css", "tests/export.test.ts"),
            "天鹅座·日间.png",
        ),
        Sample(
            29,
            "为天鹅座星图增加夜间模式",
            "夜间版用琥珀色线条连接 11 颗亮星，补齐 5 处星名。切换日夜模式时，星图中心和比例保持不变。",
            "两版星图的 11 个定位点逐一重合，6 项导出测试全部通过",
            "在手机上核对星名和刻度的间距",
            ("src/SkyPlate.tsx", "src/StarLabels.tsx", "styles/night.css", "tests/contrast.test.ts"),
            "天鹅座·夜间.png",
        ),
        Sample(
            0,
            "优化手机上的星图阅读体验",
            "已把观测参数移到星图下方，正在检查小屏幕上星名与刻度的间距。",
            "竖屏时可以完整看到圆形星图",
            "验证横屏与双指缩放",
            ("src/AtlasView.tsx", "styles/mobile.css", "tests/viewport.test.ts"),
            plan=("复现窄屏遮挡", "调整观测参数布局", "检查 360 至 430 像素宽度下的星名"),
            reference="天鹅座·夜间.png",
        ),
    ),
    "潮汐观测站": (
        Sample(
            5 * DAY + 90,
            "合并近岸浮标的观测记录",
            "按站点和时间合并三批记录，移除 14 条重复采样。",
            "每个站点的时间戳都保持递增",
            "单独标记缺测时段",
            ("data/stations.csv", "scripts/import.py"),
        ),
        Sample(
            3 * DAY + 40,
            "修复潮位曲线跨越缺测区间的问题",
            "超过 30 分钟没有采样时，曲线改为断开，悬停可查看缺测时长。",
            "连续缺测和跨日缺测两组样本均通过测试",
            "补充每日极值标记",
            ("src/tide.ts", "src/Chart.tsx", "tests/gaps.test.ts"),
        ),
        Sample(
            DAY + 140,
            "生成每日潮位摘要",
            "每日摘要增加最高与最低潮位、出现时间和有效采样数。",
            "7 天的最高值与原始数据一致",
            "支持按站点导出摘要",
            ("src/daily.ts", "tests/daily.test.ts"),
        ),
        Sample(
            112,
            "更新浮标状态监控页面",
            "站点卡片新增采样延迟提示，离线时保留最后一次有效读数。",
            "4 个站点的离线回放均显示了正确时间",
            "补充周报导出选项",
            ("src/Station.tsx", "src/status.ts", "styles/map.css"),
            "network.webp",
        ),
        Sample(
            2,
            "导出各站点的潮位周报",
            "已汇总 4 个站点的潮位和有效采样数，发现其中两站有短时缺测。",
            "已核对本周的观测日期",
            "导出周报并检查分页",
            ("reports/weekly.py", "reports/layout.html"),
            picture="report.webp",
            plan=("核对各站点的观测记录", "汇总每日潮位", "确认缺测时段的标记"),
            question="周报里的缺测时段要留白，还是用灰色斜纹标出？",
        ),
    ),
    "微型博物馆": (
        Sample(
            6 * DAY + 85,
            "为矿物馆藏建立索引",
            "为 36 件样本补上编号和矿物分类，可按颜色和晶系组合筛选。",
            "36 个编号没有重复或缺失",
            "增加显微照片对照",
            ("data/minerals.json", "src/collection.ts"),
        ),
        Sample(
            4 * DAY + 225,
            "制作晶体结构对照页",
            "将 6 组晶体按相同比例并排展示，支持一键切换样本。",
            "切换样本后缩放比例保持一致",
            "为每组图片补充图注",
            ("src/Compare.tsx", "styles/sample.css"),
            "research.webp",
        ),
        Sample(
            2 * DAY + 210,
            "给展品说明补充放大倍率",
            "图注新增样本编号和放大倍率，未记录倍率的图片会单独标明。",
            "抽查的 12 张图片均与原始记录相符",
            "补齐展签打印样式",
            ("src/Caption.tsx", "data/captions.json"),
        ),
        Sample(
            63,
            "调整矿物展签的打印布局",
            "展签改为双栏排版，长名称自动换行。每一行展签都能沿裁切线单独取下。",
            "36 张展签排入 3 页 A4 纸，打印预览中没有跨页截断",
            "试印一页确认纸张边距",
            ("styles/print.css", "src/Label.tsx", "tests/print.test.ts"),
            "draft.webp",
        ),
    ),
}


def add_turn(fixture, db, thread, number, sample):
    turn = uid()
    end = fixture.clock - sample.minutes_ago * 60
    duration = 270 + 53 * number + 23 * len(sample.files)
    start = end - duration

    def item(percent, kind, **data):
        return fixture._item(db, thread, turn, start + duration * percent // 100, kind, **data)

    content = [{"type": "text", "text": sample.request}]
    if sample.reference:
        content.append({"type": "localImage", "path": sample.reference})
    item(0, "userMessage", content=content)
    if sample.plan:
        item(
            4,
            "agentMessage",
            phase="commentary",
            text="我会先" + sample.plan[0] + "，再" + sample.plan[1] + "。",
        )
    for index, file in enumerate(sample.files):
        added = 6 + 5 * index + number
        removed = 1 + index + number
        diff = f"@@ -1,{removed} +1,{added} @@\n" + "-old\n" * removed + "+new\n" * added
        item(10 + 12 * index, "commandExecution")
        item(
            19 + 12 * index,
            "fileChange",
            status="completed",
            changes=[{"path": file, "kind": {"type": "update"}, "diff": diff}],
        )
    item(62, "commandExecution")
    item(72, "agentMessage", phase="commentary", text=sample.verification + "。")
    if sample.picture:
        item(76, "imageView", path=sample.picture)
    if sample.plan:
        statuses = ("completed", "completed", "in_progress", "pending")
        steps = (*sample.plan, sample.next_step)
        item(
            83,
            "planUpdate",
            plan=[{"step": step, "status": state} for step, state in zip(steps, statuses, strict=True)],
        )
        item(92 if sample.question else 100, "agentMessage", phase="commentary", text=sample.change)
        if sample.question:
            item(
                100,
                "agentMessage",
                phase="final_answer",
                text=sample.question,
                delivery="async",
                questions=[{"title": "选择周报样式"}],
            )
        final = None
    else:
        item(89, "commandExecution")
        result = (
            f"### 核心改动\n\n{sample.change}\n\n"
            f"**验证通过**，{sample.verification}。\n\n### 下一步\n\n{sample.next_step}。"
        )
        if sample.picture:
            result += f"\n\n![{sample.request}]({sample.picture})"
        final = item(99, "agentMessage", phase="final_answer", text=result)
    db.execute(
        "INSERT INTO thread_turns VALUES(?,?,?,?,?,?,?,?)",
        (
            thread,
            turn,
            "completed" if final else "inProgress",
            start,
            end if final else None,
            number,
            duration * 1000 if final else None,
            final,
        ),
    )
    if sample.plan and not sample.question:
        fixture.segment, fixture.running = thread, turn


def populate(env: Linked):
    """Replace the two tiny test conversations inside this fresh temporary fixture."""
    f = env.fixture
    visible = set()
    with closing(sqlite3.connect(f.db)) as state, closing(sqlite3.connect(f.history)) as history:
        state.executescript("DELETE FROM threads; DELETE FROM project_roots; DELETE FROM projects;")
        history.executescript(
            "DELETE FROM thread_items; DELETE FROM thread_turns; DELETE FROM thread_history_projection_state;"
        )
        for pos, (project, samples) in enumerate(PROJECTS.items()):
            work = f.home.parent / project
            work.mkdir()
            if project == SKY:
                chart(work / "天鹅座·日间.png", night=False)
                chart(work / "天鹅座·夜间.png", night=True)
            thread = uid()
            visible.add(key(thread))
            state.execute("INSERT INTO projects VALUES (?,?,?)", (project, project, pos))
            state.execute("INSERT INTO project_roots VALUES (?,?)", (project, str(work)))
            state.execute(
                """INSERT INTO threads (id,name,cwd,source,project_id,creator_account_id,creator_user_id)
                   VALUES (?,?,?,'desktop',?,'workspace-a','user-a')""",
                (thread, samples[0].request, str(work), project),
            )
            history.execute("INSERT INTO thread_history_projection_state VALUES (?,?)", (thread, uid()))
            for number, sample in enumerate(samples, start=1):
                if sample.picture.endswith(".webp"):
                    shutil.copyfile(ROOT / "web" / "public" / sample.picture, work / sample.picture)
                add_turn(f, history, thread, number, sample)
        state.commit()
        history.commit()
    env.identity.visible = frozenset(visible)
    env.identity.projects = frozenset(key(project) for project in PROJECTS)
    env.identity.api.check()


def main():
    # Do not list real LAN addresses in screenshots or enable a LAN listener.
    with (
        tempfile.TemporaryDirectory(prefix="orbit-demo-") as root,
        patch("server.httpd.addresses", return_value=[]),
    ):
        env = Linked(Path(root))
        try:
            populate(env)
            print(f"http://127.0.0.1:{env.app.local.server_port}/", flush=True)
            for line in sys.stdin:
                command = line.strip()
                if command == "stop":
                    break
                if command in ("update", "finish", "verified"):
                    env.change(command)
                print("ok", flush=True)
        finally:
            env.close()


if __name__ == "__main__":
    main()
