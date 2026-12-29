"""Run from source with python orbit.py, or double-click the portable app."""

import argparse
import json
import os
import sys
import threading
import urllib.request
import webbrowser
from pathlib import Path

from server.accounts import Accounts
from server.httpd import App
from server.settings import Settings, settings_path

PORT = 43127


def already_running(url):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url + "api/info", timeout=1.2) as response:
            return json.loads(response.read(18000))["app"] == "codex-orbit"
    except (OSError, ValueError, KeyError, TypeError):
        return False


def main():
    parser = argparse.ArgumentParser(description="星轨 · Codex 本地任务看板")
    parser.add_argument("--port", default=PORT, type=int, help="本机端口，默认 43127")
    parser.add_argument("--home", default=os.environ.get("CODEX_HOME", "~/.codex"), help="Codex 本地数据目录")
    parser.add_argument("--no-browser", action="store_true", help="只启动服务，不打开浏览器")
    parser.add_argument("--no-tray", action="store_true", help="隐藏 Windows 通知区域图标")
    parser.add_argument(
        "--local-only", action="store_true", help="不调用账号和外出访问服务，读取此电脑的全部历史"
    )
    args = parser.parse_args()
    static = Path(__file__).resolve().parent / "web" / "dist"
    if not (static / "index.html").exists():
        sys.exit("请先运行 npm run build 构建前端。")
    home = Path(args.home).expanduser().resolve()
    accounts = None if args.local_only else Accounts(home, Settings(settings_path(home)))
    profile = settings_path(home)
    archive_dir = profile.parent / "archives" / profile.stem if accounts else None
    try:
        app = App(home, static, args.port, accounts=accounts, archive_dir=archive_dir)
    except OSError:
        url = f"http://127.0.0.1:{args.port}/"
        if already_running(url):
            if not args.no_browser:
                webbrowser.open(url)
            print("服务运行中  " + url)
            return
        if args.port != PORT:
            raise
        app = App(home, static, 0, accounts=accounts, archive_dir=archive_dir)
    url = f"http://127.0.0.1:{app.local.server_port}/"
    print("星轨  ·  Codex 任务看板\n\n  " + url + "\n\n关闭窗口或按 Ctrl+C 停止服务。\n", flush=True)
    tray = None
    if sys.platform == "win32" and not args.no_tray and getattr(sys, "frozen", False):
        from server.tray import Tray

        tray = Tray(url, webbrowser.open, app.stop)
        tray.start()
    if not args.no_browser:
        threading.Timer(0.35, webbrowser.open, (url,)).start()
    try:
        app.run()
    except KeyboardInterrupt:
        pass
    finally:
        if tray:
            tray.close()


if __name__ == "__main__":
    main()
