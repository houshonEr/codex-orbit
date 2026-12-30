"""Three explicit listeners: local controls, paired LAN guests, approved Tailscale devices."""

from __future__ import annotations

import gzip
import hashlib
import json
import re
import socket
import sqlite3
import sys
import threading
import zipfile
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PureWindowsPath
from urllib.parse import parse_qsl, unquote, urlsplit

from . import VERSION, report_pdf, reports
from .accounts import Accounts
from .archive import StoredPhoto
from .assistant import assistant, change_issue
from .board import Board, encode_json
from .codex import CodexError
from .collab import Collab
from .control import MESSAGES as CONTROL_MESSAGES
from .control import Control
from .maintenance import CHUNK, Maintenance, Refused
from .media import MAX_BYTES, project_file
from .pairing import COOKIE, SESSION_TTL, Pairing, addresses, allowed, qr_url
from .power import Awake, platform_driver
from .relay import MESSAGES, Relay
from .remote import Remote, RemoteDenied
from .remote import cookie as remote_cookie
from .tailnet import tail_address

WEB_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; "
    "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=(), payment=()",
}
MIME = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
ID = r"([a-f0-9]{24})"
COMPRESSIBLE = frozenset({".js", ".css", ".svg", ".html"})


def accepts_gzip(value: str) -> bool:
    for item in value.lower().split(","):
        encoding, _, args = item.strip().partition(";")
        if encoding.strip() != "gzip":
            continue
        for arg in args.split(";"):
            name, _, quality = arg.partition("=")
            if name.strip() == "q":
                try:
                    return 0 < float(quality) <= 1
                except ValueError:
                    return False
        return True
    return False


@lru_cache(maxsize=40)
def public_asset(file: Path, revision: tuple[int, int], compressed: bool):
    """Cache compiled, public frontend resources only. Never cache a task on disk."""
    data = file.read_bytes()
    if compressed:
        data = gzip.compress(data, compresslevel=6, mtime=0)
    tag = '"' + hashlib.sha256(data).hexdigest()[:24] + '"'
    return data, tag


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False
    request_queue_size = 48

    def __init__(self, app, ip, port, local, tailnet=False):
        self.app = app
        self.local = local
        self.tailnet = tailnet
        super().__init__((ip, port), Handler)
        self.hosts = {f"{ip}:{self.server_port}"}
        if local:
            self.hosts.add(f"localhost:{self.server_port}")

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(12)
        return sock, address

    def handle_error(self, request, client_address):
        # Socket setup and cleanup can fail outside Handler.handle_request.
        # The standard fallback prints the peer, exception text and local paths.
        error = sys.exception()
        if isinstance(error, (ConnectionError, TimeoutError)) or sys.stderr is None:
            return
        try:
            print("Orbit HTTP:", type(error).__name__, file=sys.stderr, flush=True)
        except (OSError, ValueError):
            # The desktop process can have a closed diagnostic stream.
            pass

    def verify_request(self, request, client_address):
        if self.local:
            return client_address[0] == "127.0.0.1"
        if self.tailnet:
            return tail_address(client_address[0])
        return allowed(client_address[0])


@lru_cache(maxsize=2)
def remote_qr(url):
    # Only a private URL, never a password or a bearer token.
    return qr_url(url)


class App:
    outside_server = Server

    def __init__(
        self,
        home: Path,
        static: Path,
        port=43127,
        *,
        accounts: Accounts | None = None,
        remote: Remote | None = None,
        archive_dir: Path | None = None,
    ):
        self.archiving = bool(archive_dir and accounts)
        self.board = Board(home, archive_dir, accounts.current if accounts else None)
        # Explicit desktop-only history and the linked view must not share projections.
        self.computer = Board(home) if accounts else self.board
        self.awake = Awake(platform_driver())
        self.static = static.resolve()
        self.share = Pairing()
        self.guard = threading.RLock()
        self.lan = None
        self.lan_owner = ""
        self.accounts = accounts
        self.remote = remote if remote else (Remote(accounts) if accounts else None)
        self.outside: Server | None = None
        self.remote_error = ""
        self.remote_guard = threading.RLock()
        self.local = Server(self, "127.0.0.1", port, True)
        self.stopping = threading.Event()
        self.control = Control(self, archive_dir) if self.archiving else None
        self.collab = Collab(self, archive_dir) if self.archiving else None
        self.relay = Relay(self, archive_dir) if self.archiving else None
        self.maintenance = Maintenance(self, archive_dir) if self.archiving else None

    def enable(self, ip):
        if ip not in addresses():
            raise ValueError("请在可用的网络列表中选择本机地址")
        scope = self.accounts.current() if self.accounts else None
        if self.accounts and not scope:
            raise RemoteDenied("account")
        owner = scope.principal if scope else ""
        with self.guard:
            if self.stopping.is_set():
                raise ValueError
            if self.lan and (self.lan.server_address[0] != ip or self.lan_owner != owner):
                self.disable()
            if not self.lan:
                try:
                    self.lan = Server(self, ip, self.local.server_port, False)
                except OSError:
                    self.lan = Server(self, ip, 0, False)
                threading.Thread(target=self.lan.serve_forever, args=(0.2,), daemon=True).start()
            self.lan_owner = owner
            return self.share.begin(ip, self.lan.server_port)

    def disable(self):
        with self.guard:
            self.share.clear()
            self.lan_owner = ""
            if self.lan:
                self.lan.shutdown()
                self.lan.server_close()
                self.lan = None

    def lan_is_current(self):
        if not self.accounts:
            return True
        scope = self.accounts.current()
        return bool(scope and scope.principal == self.lan_owner)

    def _close_outside(self):
        if self.remote:
            self.remote.suspend()
        if self.outside:
            self.outside.shutdown()
            self.outside.server_close()
            self.outside = None

    def sync_remote(self):
        if not self.remote:
            return
        with self.remote_guard:
            target = None if self.stopping.is_set() else self.remote.target()
            self.remote_error = ""
            if self.outside and (not target or self.outside.server_address[0] != target.ip):
                self._close_outside()
            if not target or self.outside or self.stopping.is_set():
                return
            try:
                try:
                    server = self.outside_server(self, target.ip, self.local.server_port, False, tailnet=True)
                except OSError:
                    server = self.outside_server(self, target.ip, 0, False, tailnet=True)
            except OSError:
                self.remote_error = "bind"
                return
            if target.dns:
                server.hosts.add(f"{target.dns}:{server.server_port}")
            self.outside = server
            threading.Thread(
                target=server.serve_forever, args=(0.2,), name="orbit-tailnet", daemon=True
            ).start()

    def remote_info(self):
        if not self.remote:
            return {"state": "disabled", "devices": [], "approved": 0, "enabled": False}
        self.sync_remote()
        info = self.remote.info()
        with self.remote_guard:
            if self.outside and info["enabled"]:
                ip, port = self.outside.server_address
                url = f"http://{ip}:{port}/"
                info.update(url=url, qr=remote_qr(url))
            if self.remote_error:
                info["error"] = self.remote_error
        return info

    def reaper(self):
        while not self.stopping.wait(2):
            with self.guard:
                if self.lan:
                    status = self.share.info()
                    if (not status["pin"] and not status["paired"]) or not self.lan_is_current():
                        self.disable()
            self.sync_remote()
            if self.maintenance:
                self.maintenance.tick()
            if self.relay:
                try:
                    self.control.tick()
                    self.relay.tick()
                    self.collab.tick()
                except (OSError, sqlite3.Error):
                    # Failed local history writes are retried, never resend a turn.
                    pass

    def collect(self):
        # Independent of browser tabs, visibility and UI refresh preferences.
        while not self.stopping.is_set():
            try:
                scope = self.accounts.current()
                if scope:
                    self.accounts.interest()
                    self.board.account(scope)
                elif self.board.archive:
                    self.board.forget_account()
            except Exception as exc:
                print("Orbit archive:", type(exc).__name__, flush=True)
            self.stopping.wait(1.05)

    def run(self):
        if self.accounts:
            self.accounts.start()
        worker = None
        if self.archiving:
            worker = threading.Thread(target=self.collect, name="orbit-archive", daemon=True)
            worker.start()
        threading.Thread(target=self.reaper, name="orbit-access", daemon=True).start()
        try:
            self.local.serve_forever(0.2)
        finally:
            self.stopping.set()
            if self.maintenance:
                self.maintenance.close()
            if self.relay:
                try:
                    self.control.close()
                    self.collab.close()
                    self.relay.close()
                except (OSError, sqlite3.Error):
                    pass
            self.awake.close()
            self.disable()
            with self.remote_guard:
                self._close_outside()
            self.local.server_close()
            if worker:
                worker.join(timeout=4)
            if self.accounts:
                self.accounts.close()

    def stop(self):
        self.stopping.set()
        self.local.shutdown()


class Handler(BaseHTTPRequestHandler):
    server: Server
    server_version = "Orbit"
    sys_version = ""

    def log_message(self, *_):
        pass  # paths, search queries, cookies and pairing codes never go to disk

    def do_GET(self):
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)

    def reply(self, status, data=b"", mime="application/json; charset=utf-8", headers=None, cache="no-store"):
        try:
            self.send_response(status)
            for name, value in WEB_HEADERS.items():
                self.send_header(name, value)
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Type", mime)
            if status != 304:
                self.send_header("Content-Length", str(len(data)))
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            if data:
                self.wfile.write(data)
        except (ConnectionError, TimeoutError, OSError):
            pass

    def json(self, obj, status=200, headers=None):
        return self.reply(status, encode_json(obj), headers=headers)

    def error(self, message, status=400):
        return self.json({"error": message}, status)

    def static(self, path, query):
        name = "index.html" if path == "/" else path.removeprefix("/")
        if not re.fullmatch(r"(?:assets/)?[\w.-]+", name, re.ASCII):
            return self.error("页面不存在", 404)
        base = self.server.app.static
        if query in ("compact=1", "tile=1") and re.fullmatch("[a-z]+[.]webp", name):
            variant = query.partition("=")[0] + "-" + name
            if (base / variant).is_file():
                name = variant
        f = (base / name).resolve()
        if not f.is_relative_to(base) or not f.is_file() or f.suffix not in MIME:
            return self.error("页面不存在", 404)
        cache = (
            "public, max-age=31536000, immutable" if name.startswith("assets/") else "public, max-age=86400"
        )
        if f.suffix == ".html":
            cache = "no-cache"
        stat = f.stat()
        compressed = (
            f.suffix in COMPRESSIBLE
            and stat.st_size > 950
            and accepts_gzip(self.headers.get("Accept-Encoding", ""))
        )
        data, etag = public_asset(f, (stat.st_mtime_ns, stat.st_size), compressed)
        headers = {"ETag": etag, "Vary": "Accept-Encoding"}
        if compressed:
            headers["Content-Encoding"] = "gzip"
        if self.headers.get("If-None-Match") == etag:
            return self.reply(304, mime=MIME[f.suffix], headers=headers, cache=cache)
        return self.reply(200, data, MIME[f.suffix], headers=headers, cache=cache)

    def _account(self, path, body):
        app = self.server.app
        manager = app.accounts
        if manager is None:
            return self.error("本地模式未启用账号功能", 404)
        try:
            if path == "/api/account/login":
                mode = body.get("mode", "browser")
                if mode not in ("browser", "device"):
                    return self.error("登录方式不可用")
                response = manager.begin(mode == "device", replace=body.get("replace") is True)
                app.disable()
                app.sync_remote()
                app.board.forget_account()
                return self.json(response)
            if path == "/api/account/cancel":
                manager.cancel()
            elif path == "/api/account/recheck":
                manager.request_check()
            elif path == "/api/account/attach":
                manager.connect(True)
            elif path == "/api/account/detach":
                if body.get("confirm") is not True:
                    return self.error("请先确认解除关联")
                manager.connect(False)
                app.disable()
                app.sync_remote()
                app.board.forget_account()
            else:
                return self.error("接口不存在", 404)
            return self.json({"ok": True})
        except CodexError as exc:
            message = {
                "missing": "未找到 Codex。请完整解压星轨完整版，或安装本机 Codex。",
                "invalidRuntime": "登录组件校验失败。请重新下载完整版并解压到新文件夹。",
                "upgrade": "当前 Codex 版本不支持此登录方式，请更新后重试。",
                "busy": "当前登录还未结束，请稍候或先取消。",
                "confirmation": "本机已有登录信息，请先确认是否切换账号。",
                "timeout": "连接 Codex 超时，请重试。",
            }.get(exc.code, "未能启动官方登录。请检查本机 Codex 和网络，或尝试另一种登录方式。")
            return self.error(message, 409)

    def _remote_admin(self, path, body, post):
        app = self.server.app
        remote = app.remote
        if not remote:
            return self.error("本地模式未启用外出访问", 404)
        if path == "/api/remote/info" and not post:
            return self.json(app.remote_info())
        if not post:
            return self.error("接口不存在", 404)
        if path == "/api/remote/approve":
            remote.approve(body.get("device"), body.get("mode"), body.get("account"))
        elif path == "/api/remote/revoke":
            remote.revoke(body.get("device"))
        elif path == "/api/remote/disable":
            remote.disable()
        else:
            return self.error("接口不存在", 404)
        return self.json(app.remote_info())

    def _remote_login(self, grant, path, body, raw):
        remote = self.server.app.remote
        if not remote:
            raise RemoteDenied()
        if path == "/api/remote/connect":
            result, cookie = remote.begin(grant, body.get("method"), raw)
        elif path == "/api/remote/poll":
            result, cookie = remote.poll(grant, raw)
        elif path in ("/api/remote/cancel", "/api/logout"):
            remote.logout(grant, raw)
            result, cookie = {"ok": True}, remote_cookie("")
        else:
            return self.error("接口不存在", 404)
        return self.json(result, headers={"Set-Cookie": cookie} if cookie else None)

    def _untrusted(self, path):
        if path == "/":
            page = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><title>星轨 · 无法访问</title>
            <style>body{margin:13vh auto;padding:28px;max-width:440px;background:#f7f3e7;color:#22453d;font:16px/1.8 system-ui}
            h1{font-size:26px}a{color:#1e6454}small{letter-spacing:.2em;color:#a54b28}</style>
            <small>星轨　CODEX ORBIT</small><h1>此设备尚未获得访问权限</h1>
            <p>请在电脑看板的「手机访问」中检查账号和设备授权，并确认两端的 Tailscale 已连接。</p>
            <a href="/">重新检查</a></html>"""
            return self.reply(403, page.encode("utf8"), "text/html; charset=utf-8")
        return self.error("此设备未获授权或已断开。请在电脑上检查外出访问设置。", 403)

    def _report(self, snapshot, project, query, current):
        fields = parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=6)
        options = dict(fields)
        if len(options) != len(fields) or set(options) - {"issues"} != {
            "view",
            "format",
            "range",
            "images",
            "files",
        }:
            return self.error("报告选项不完整。")
        if options.get("issues", "1") not in ("0", "1"):
            return self.error("请选择是否附上问题。")
        if options["view"] != snapshot.manifest.get("view", "") or snapshot.manifest.get("warning"):
            return self.error("请重新同步任务。", 409)
        fmt = options["format"]
        if fmt not in reports.MIME or (fmt == "zip" and not self.server.local):
            return self.error("此格式不可用。", 404)
        try:
            report = reports.Report(
                snapshot,
                project,
                options["range"],
                images=options["images"] == "1",
                files=options["files"] == "1",
                issues=options.get("issues", "1") == "1",
            )
            if fmt == "zip":
                return self._export_archive(snapshot, current, report)
            if fmt == "html":
                data = report.html().encode()
            elif fmt == "md":
                data = report.markdown().encode()
            else:
                data = report_pdf.render(report, current)
        except ValueError as exc:
            return self.error(str(exc))
        if not current():
            return self.error("访问权限已更改。", 401)
        return self.reply(
            200,
            data,
            reports.MIME[fmt],
            headers={"Content-Disposition": f'attachment; filename="Orbit-report.{fmt}"'},
        )

    def _export_archive(self, snapshot, current, report=None):
        """Stream a portable export without writing a second copy of the archive to disk."""
        self.send_response(200)
        for name, value in WEB_HEADERS.items():
            self.send_header(name, value)
        self.send_header("Content-Type", "application/zip")
        name = "Orbit-report.zip" if report else "Orbit-archive.zip"
        self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            with zipfile.ZipFile(self.wfile, "w") as bundle:
                if report:
                    report.bundle(bundle, current)
                    return
                index = []
                files = set()
                for image in snapshot.manifest["archive"]["items"]:
                    if not current():
                        return
                    photo = snapshot.photos[image["id"]]
                    filename = "images/" + image["snapshot"]["digest"] + ".png"
                    if filename not in files:
                        data = photo.full()
                        if not data or not current():
                            return
                        bundle.writestr(filename, data)
                        files.add(filename)
                    task = snapshot.details[image["task"]]
                    index.append({**image, "file": filename, "turn": task["number"]})
                if current():
                    bundle.writestr("index.json", encode_json({"format": 1, "versions": index}))
        except (OSError, sqlite3.Error, ValueError):
            return

    def _read_data(self, path, query, post, body, grant, raw):
        app = self.server.app
        local = self.server.local
        machine = path.startswith("/api/computer/")
        if machine:
            if not local:
                return self.error("接口不存在", 404)
            path = "/api/" + path[len("/api/computer/") :]
        manage = (
            local
            and app.archiving
            and not machine
            and path
            in (
                "/api/archive/settings",
                "/api/archive/save",
                "/api/archive/remove",
                "/api/archive/import",
                "/api/archive/watch",
                "/api/project/edit",
                "/api/project/issue",
            )
        )
        relay = post and not machine and app.relay and (local or grant) and path.startswith("/api/relay/")
        collaboration = (
            post and not machine and app.collab and (local or grant) and path.startswith("/api/collab/")
        )
        control = (
            post and not machine and app.control and (local or grant) and path.startswith("/api/control/")
        )
        if post and path != "/api/search" and not manage and not relay and not collaboration and not control:
            return self.error("接口不存在", 404)
        if path == "/api/search":
            term = body.get("q")
            if not post or not isinstance(term, str) or len(term) > 240:
                return self.error("请输入不超过 240 个字符的搜索词")
        force = local and path == "/api/board" and query == "refresh=1"
        scope = None
        if app.accounts and not machine:
            app.accounts.interest()
            scope = app.accounts.current()
            if (
                not scope
                or (grant and grant.principal != scope.principal)
                or (not local and not grant and app.lan_owner != scope.principal)
            ):
                return self.error("账号已断开或正在切换，请重新连接。", 401)
            claimed = self.headers.get("X-Orbit-View")
            if claimed and claimed != scope.stamp:
                return self.error("账号已更改，请刷新。", 409)
            if force:
                app.accounts.request_check()
            snapshot = app.board.account(scope, force)
        else:
            snapshot = app.computer.get(force=force)

        viewer = None

        def current():
            nonlocal viewer
            if scope and app.accounts.current() != scope:
                return False
            if grant:
                if control:
                    viewer = app.remote.viewer(grant, raw)
                    return viewer is not None
                return app.remote.authenticated(grant, raw)
            return local or (app.lan_is_current() and app.share.check(raw))

        if not current():
            return self.error("访问权限已变化，请重新连接。", 401)
        if not local and snapshot.manifest.get("warning"):
            return self.error("暂时无法读取电脑上的记录。", 503)
        if control and scope:
            if self.headers.get("X-Orbit-View") != scope.stamp or snapshot.manifest.get("warning"):
                return self.error("账号或项目已变化，请刷新后再操作。", 409)
            try:
                data = app.control.act(
                    path.removeprefix("/api/control/"), body, scope, snapshot, grant, current, viewer=viewer
                )
                if path in ("/api/control/hub", "/api/control/summary") and app.relay:
                    # The text-only dialogue has an independent grant. Resolve its
                    # reminder only after leaving Control.lock, then recheck the viewer.
                    data["dialogue"] = app.relay.attention(scope, grant, snapshot)
            except CodexError as exc:
                return self.error(CONTROL_MESSAGES.get(exc.code, "无法执行这项操作，请检查电脑端。"), 409)
            except (OSError, sqlite3.Error):
                return self.error("暂时无法核对项目，请刷新后检查任务状态。", 503)
            except ValueError as exc:
                return self.error(str(exc))
            if not current():
                return self.error("任务控制权限已变化，请重新进入。", 401)
            return self.json(data)
        if collaboration and scope:
            if self.headers.get("X-Orbit-View") != scope.stamp or snapshot.manifest.get("warning"):
                return self.error("当前账号或项目已变化，请刷新看板。", 409)
            try:
                data = app.collab.act(
                    path.removeprefix("/api/collab/"), body, scope, snapshot, grant, current
                )
            except (OSError, sqlite3.Error):
                return self.error("无法读取协作数据，请检查电脑存储空间。", 503)
            except ValueError as exc:
                return self.error(str(exc))
            if not current():
                return self.error("协作权限已变化。", 401)
            return self.json(data)
        if relay and scope:
            if self.headers.get("X-Orbit-View") != scope.stamp or snapshot.manifest.get("warning"):
                return self.error("当前账号或项目已变化，请刷新看板。", 409)
            try:
                data = app.relay.act(path.removeprefix("/api/relay/"), body, scope, snapshot, grant, current)
            except CodexError as exc:
                return self.error(MESSAGES.get(exc.code, MESSAGES["failed"]), 409)
            except (OSError, sqlite3.Error):
                return self.error("无法读写对话历史，请检查电脑空间。请先刷新确认状态，避免重复发送。", 503)
            except ValueError as exc:
                return self.error(str(exc))
            if not current():
                return self.error("对话权限已变化。", 401)
            if accepts_gzip(self.headers.get("Accept-Encoding", "")) and data.get("history"):
                return self.reply(
                    200,
                    gzip.compress(encode_json(data), compresslevel=3, mtime=0),
                    headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"},
                )
            return self.json(data)
        if manage and post and scope:
            if self.headers.get("X-Orbit-View") != scope.stamp:
                return self.error("请刷新后再操作。", 409)
            with app.board.lock:
                if path == "/api/project/issue" and current():
                    # Re-read decisions after other writers release the lock.
                    snapshot = app.board.account(scope)
                if not current() or not app.board.archive or snapshot.manifest.get("warning"):
                    return self.error("资料已变化，请刷新重试。", 409)
                try:
                    if path == "/api/project/edit":
                        result = app.board.profiles.change(snapshot, body)
                    elif path == "/api/project/issue":
                        if not app.board.profiles or snapshot.manifest.get("profileWarning"):
                            return self.error("项目资料不可用，请稍后再试。", 409)
                        result = change_issue(app.board.profiles, snapshot, body)
                    else:
                        result = app.board.archive.change(snapshot, path.rsplit("/", 1)[1], body)
                except ValueError as exc:
                    return self.error(str(exc))
                except (OSError, sqlite3.Error):
                    return self.error("无法保存更改，请检查磁盘空间和图像是否可读。", 503)
            return self.json(result or {"ok": True})
        if post:
            return self.json(snapshot.search(term))
        report = re.fullmatch(r"/api/project/([a-f0-9]{24}|unassigned)/report", path)
        if report:
            return self._report(snapshot, report[1], query, current)
        project = re.fullmatch(r"/api/project/([a-f0-9]{24}|unassigned)/(files|assistant)", path)
        if project:
            if not any(p["id"] == project[1] for p in snapshot.manifest["projects"]):
                return self.error("找不到这个项目。", 404)
            if project[2] == "assistant":
                if snapshot.manifest.get("warning"):
                    return self.error("资料暂不可用，请重新同步。", 409)
                options = dict(
                    parse_qsl(query, keep_blank_values=True, strict_parsing=True, max_num_fields=1)
                )
                if set(options) - {"range"} or options.get("range", "7") not in (
                    "1",
                    "7",
                    "30",
                    "all",
                    "milestones",
                ):
                    return self.error("请选择有效的时间范围。")
                content = encode_json(assistant(snapshot, project[1], options.get("range", "7")))
            else:
                entries = [
                    {"task": d["id"], "changes": d["changes"]}
                    for d in snapshot.details.values()
                    if d["project"] == project[1] and d["changes"]
                ]
                content = encode_json({"entries": entries})
            if not current():
                return self.error("访问权限已变化。", 401)
            if len(content) > 1200 and accepts_gzip(self.headers.get("Accept-Encoding", "")):
                return self.reply(
                    200,
                    gzip.compress(content, compresslevel=3, mtime=0),
                    headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"},
                )
            return self.reply(200, content)
        if scope and path == "/api/archive/export" and local and "archive" in snapshot.manifest:
            if query != "view=" + scope.stamp:
                return self.error("当前账号已切换，请刷新。", 409)
            return self._export_archive(snapshot, current)
        download = re.fullmatch("/api/archive/file/" + ID, path)
        if scope and download:
            archived = snapshot.photos.get(download[1])
            data = archived.full() if isinstance(archived, StoredPhoto) else None
            if not current() or not data:
                return self.error("快照不可用。", 404)
            return self.reply(
                200,
                data,
                "image/png",
                headers={"Content-Disposition": f'attachment; filename="Orbit-{download[1]}.png"'},
            )
        if path == "/api/board":
            headers = {
                "ETag": snapshot.etag,
                "Vary": "Accept-Encoding, X-Orbit-View, X-Orbit-Delta, X-Orbit-Archive-Delta",
            }
            if app.relay and scope and (local or grant) and not snapshot.manifest.get("warning"):
                pulse = app.relay.pulse(scope, grant, snapshot)
                if pulse:
                    headers["X-Orbit-Dialogue"] = pulse
            previous = self.headers.get("If-None-Match")
            if previous == snapshot.etag:
                return self.reply(304, headers=headers)
            payload = snapshot
            if self.headers.get("X-Orbit-Delta") == "1" and (
                not scope or self.headers.get("X-Orbit-View") == scope.stamp
            ):
                if (
                    scope
                    and scope.principal
                    and snapshot.archive_patch
                    and previous == snapshot.archive_patch.base
                    and self.headers.get_all("X-Orbit-Archive-Delta") == ["1"]
                ):
                    payload = snapshot.archive_patch
                    headers["X-Orbit-Archive-Delta"] = "1"
                elif snapshot.patch and previous == snapshot.patch.base:
                    payload = snapshot.patch
                if payload is not snapshot:
                    headers["X-Orbit-Delta"] = "1"
            if accepts_gzip(self.headers.get("Accept-Encoding", "")):
                return self.reply(200, payload.zipped, headers={**headers, "Content-Encoding": "gzip"})
            return self.reply(200, payload.encoded, headers=headers)
        mobile_link = re.fullmatch("/api/mobile-link/" + ID, path)
        if mobile_link and local and scope and not machine:
            task = mobile_link[1]
            if self.headers.get("X-Orbit-View") != scope.stamp or task not in snapshot.details:
                return self.error("这条任务不在当前账号的记录中。", 404)
            private = app.remote_info()
            if not private.get("url") or private.get("account") != scope.stamp or not current():
                return self.error("请先在手机访问中检查外出设备和 Tailscale 连接。", 409)
            # The fragment selects a task after login. It grants no access and
            # contains no pairing secret, account, task title or filesystem path.
            url = private["url"] + "#task=" + task
            return self.json({"url": url, "qr": qr_url(url)})
        detail = re.fullmatch("/api/task/" + ID, path)
        if detail:
            task = snapshot.details.get(detail[1])
            if not task:
                return self.error("找不到这条记录", 404)
            content = encode_json(task)
            headers = {"Vary": "Accept-Encoding, X-Orbit-View"}
            if len(content) >= 1200 and accepts_gzip(self.headers.get("Accept-Encoding", "")):
                content = gzip.compress(content, compresslevel=3, mtime=0)
                headers["Content-Encoding"] = "gzip"
            return self.reply(200, content, headers=headers)
        location = re.fullmatch("/api/location/" + ID, path)
        if local and location:
            target = snapshot.locations.get(location[1])
            if target and project_file(str(target[0]), target[1]) == target[0]:
                return self.json({"path": str(target[0])})
            return self.error("文件已移动或不可访问", 404)
        image = re.fullmatch("/api/image/" + ID, path)
        if image:
            photo = snapshot.photos.get(image[1])
            preview = {"tile=1": "tile", "cover=1": "cover"}.get(query, "")
            data = photo.read(query == "large=1", preview) if photo else None
            if not current():
                return self.error("访问权限已变化。", 401)
            mime = "image/webp" if preview else "image/jpeg"
            return self.reply(200, data, mime) if data else self.error("图片已移动或不可读取", 404)
        return self.error("接口不存在", 404)

    def _maintenance(self, op, query, post, body):
        jobs = self.server.app.maintenance
        if not self.server.local or not jobs:
            return self.error("接口不存在", 404)
        stamp = self.headers.get("X-Orbit-View")
        try:
            if not post and op.startswith("file/"):
                values = parse_qsl(query, max_num_fields=1)
                if len(values) != 1 or values[0][0] != "view":
                    return self.error("需要当前账号。", 409)
                with jobs.operation(values[0][1]) as scope:
                    transfer = jobs.get(op[5:])
                    if transfer.preview is not None:
                        return self.error("请重新生成备份。", 404)
                    file = transfer.file
                    size = file.seek(0, 2)
                    file.seek(0)
                    try:
                        self.send_response(200)
                        for name, value in WEB_HEADERS.items():
                            self.send_header(name, value)
                        self.send_header("Content-Type", "application/zip")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(size))
                        self.send_header(
                            "Content-Disposition", f'attachment; filename="Orbit-backup-{VERSION}.zip"'
                        )
                        self.end_headers()
                        while chunk := file.read(CHUNK):
                            if not jobs.current(scope):
                                break
                            self.wfile.write(chunk)
                    except OSError:
                        self.close_connection = True
                return
            if post and op == "preview":
                if (
                    self.headers.get("X-Orbit") != "1"
                    or self.headers.get_content_type() != "application/octet-stream"
                    or "Transfer-Encoding" in self.headers
                    or len(self.headers.get_all("Content-Length", [])) != 1
                ):
                    return self.error("请在本机选择星轨备份。", 403)
                return self.json(
                    jobs.handle(op, stamp, body, self.rfile, int(self.headers["Content-Length"]))
                )
            allowed_ops = ("update", "check", "backup", "restore", "discard") if post else ("info",)
            if op not in allowed_ops:
                return self.error("接口不存在", 404)
            return self.json(jobs.handle(op, stamp, body))
        except Refused as exc:
            return self.error(str(exc), exc.status)

    def handle_request(self, post):
        try:
            app = self.server.app
            local = self.server.local
            host = self.headers.get("Host", "").lower()
            if len(self.headers.get_all("Host", [])) != 1 or host not in self.server.hosts:
                return self.error("地址无效", 403)
            origin = self.headers.get("Origin")
            if (
                len(self.headers.get_all("Origin", [])) > 1
                or (origin and origin != "http://" + host)
                or post
                and self.headers.get("Sec-Fetch-Site") == "cross-site"
            ):
                return self.error("请求来源无效", 403)
            url = urlsplit(self.path)
            path = url.path
            if url.netloc or url.scheme or not path.startswith("/") or "\\" in path:
                return self.error("请求无效")
            grant = None
            if self.server.tailnet:
                if not app.remote or self.server is not app.outside:
                    return self._untrusted(path)
                grant = app.remote.identify(
                    *self.client_address,
                    self.server.server_address[0],
                    fresh=post
                    and (
                        path in ("/api/remote/connect", "/api/remote/poll")
                        or path.startswith("/api/relay/")
                        and path != "/api/relay/status"
                        or path.startswith("/api/control/")
                        and path not in ("/api/control/status", "/api/control/summary", "/api/control/hub")
                        or path.startswith("/api/collab/")
                        and path not in ("/api/collab/status", "/api/collab/summary")
                    ),
                )
                if not grant:
                    return self._untrusted(path)
            elif not local and (self.server is not app.lan or not app.lan_is_current()):
                return self._untrusted(path)
            if not path.startswith("/api/"):
                return self.error("接口不存在", 404) if post else self.static(path, url.query)
            body = {}
            if post and path == "/api/maintenance/preview":
                return self._maintenance("preview", url.query, post, body)
            if post and local and app.archiving and path == "/api/archive/import":
                scope = app.accounts.current()
                if not scope or self.headers.get("X-Orbit-View") != scope.stamp:
                    return self.error("当前账号已切换，请刷新。", 409)
                if (
                    self.headers.get("X-Orbit") != "1"
                    or self.headers.get_content_type() != "application/octet-stream"
                    or self.headers.get("Transfer-Encoding")
                    or self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or len(self.headers.get_all("Content-Length", [])) != 1
                ):
                    return self.error("仅支持本机选择图片。", 403)
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_BYTES:
                    return self.error("图片文件需在 30 MB 以内。", 413)
                name = PureWindowsPath(unquote(self.headers.get("X-Orbit-Name", ""))).name
                task = self.headers.get("X-Orbit-Task", "")
                if not re.fullmatch(ID, task) or not name or len(name) > 255:
                    return self.error("请选择图片和当前轮次。")
                body = dict(task=task, name=name, raw=self.rfile.read(size))
                if len(body["raw"]) != size:
                    return self.error("图片传输不完整。")
            elif post:
                if (
                    self.headers.get("X-Orbit") != "1"
                    or self.headers.get_content_type() != "application/json"
                    or self.headers.get("Transfer-Encoding")
                    or len(self.headers.get_all("Content-Length", [])) != 1
                ):
                    return self.error("请求无效", 403)
                length = int(self.headers.get("Content-Length", "0"))
                limit = (
                    6 * 1024 * 1024
                    if path == "/api/control/preview" and (local or grant)
                    else 24576
                    if path.startswith("/api/control/")
                    or path in ("/api/relay/preview", "/api/relay/answer")
                    or path.startswith("/api/collab/")
                    else 4096
                )
                if not 0 < length <= limit:
                    return self.error("请求大小无效", 413)
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    return self.error("请求无效")
            raw = self.headers.get("Cookie")
            paired = app.remote.authenticated(grant, raw) if grant else local or app.share.check(raw)
            if path == "/api/info" and not post:
                info = {
                    "app": "codex-orbit",
                    "version": VERSION,
                    "role": "local" if local else "mobile" if paired else "guest",
                    "transport": "local" if local else "tailnet" if grant else "lan",
                }
                if local:
                    info.update(addresses=addresses(), share=app.share.info())
                    info["awake"] = app.awake.info()
                    if app.accounts:
                        info["account"] = app.accounts.info()
                        info["remoteEnabled"] = bool(app.outside)
                elif grant:
                    info["verification"] = grant.mode
                    if paired:
                        minutes = app.remote.session_minutes(grant, raw)
                        if minutes is None:
                            return self.error("请重新验证设备。", 401)
                        info["sessionMinutes"] = minutes
                    elif app.remote.has_pending(grant, raw):
                        info["resumeVerification"] = True
                if not local and paired and app.accounts:
                    scope = app.accounts.current()
                    if not scope:
                        return self.error("账号暂不可用。", 401)
                    info["view"] = scope.stamp
                return self.json(info)
            if grant and post and (path.startswith("/api/remote/") or path == "/api/logout"):
                return self._remote_login(grant, path, body, raw)
            if path == "/api/pair" and post and not local and not grant:
                token = app.share.grant(body.get("code"))
                if not token:
                    return self.error("配对码有误、已使用或已过期，请在电脑上重新生成。", 401)
                cookie = f"{COOKIE}={token}; Path=/; Max-Age={SESSION_TTL}; HttpOnly; SameSite=Strict"
                return self.json({"ok": True}, headers={"Set-Cookie": cookie})
            if not paired:
                return self.error("需要先验证此设备。", 401)
            if path == "/api/logout" and post and not local:
                app.share.revoke(raw)
                return self.json(
                    {"ok": True},
                    headers={"Set-Cookie": f"{COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict"},
                )
            if local and path.startswith("/api/remote/"):
                return self._remote_admin(path, body, post)
            if path.startswith("/api/maintenance/"):
                return self._maintenance(path.removeprefix("/api/maintenance/"), url.query, post, body)
            if local and post:
                if path == "/api/awake":
                    return self.json(app.awake.set(body.get("hours")))
                if path.startswith("/api/account/"):
                    return self._account(path, body)
                if path == "/api/share":
                    try:
                        return self.json(app.enable(body.get("ip")))
                    except (OSError, ValueError):
                        return self.error("无法在这个地址启动手机访问，请检查网络或切换地址。", 409)
                if path == "/api/share/end":
                    app.disable()
                    return self.json({"ok": True})
                if path == "/api/stop":
                    self.json({"ok": True})
                    threading.Thread(target=app.stop, daemon=True).start()
                    return
            return self._read_data(path, url.query, post, body, grant, raw)
        except RemoteDenied as exc:
            message = {
                "account": "请先在电脑看板关联当前 Codex 账号。",
                "missing": "未找到这台设备，请检查 Tailscale 状态。",
                "busy": "正在验证这台设备，请稍候再试。",
                "proof": "这台设备需要通过 ChatGPT 账号验证。",
                "invalid": "无法识别设备或验证方式。",
            }.get(exc.code, "设备授权已变化，请重新连接。")
            return self.error(message, 403 if exc.code in ("denied", "proof") else 409)
        except (ValueError, TypeError, RecursionError):
            return self.error("请求格式无效")
        except (TimeoutError, OSError):
            return self.error("读取超时，请重试", 503)
        except Exception as exc:
            print("Orbit:", type(exc).__name__, flush=True)
            return self.error("暂时无法读取，请稍后重试", 500)
