"""Local HTTP service. Static frontend, read-only snapshots, optional LAN guest."""

from __future__ import annotations

import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from . import VERSION
from .board import Board, encode_json
from .media import project_file
from .pairing import COOKIE, SESSION_TTL, Pairing, addresses, allowed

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


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False
    request_queue_size = 48

    def __init__(self, app, ip, port, local):
        self.app = app
        self.local = local
        super().__init__((ip, port), Handler)
        self.hosts = {f"{ip}:{self.server_port}"}
        if local:
            self.hosts.add(f"localhost:{self.server_port}")

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(12)
        return sock, address

    def verify_request(self, request, client_address):
        return client_address[0] == "127.0.0.1" if self.local else allowed(client_address[0])


class App:
    def __init__(self, home: Path, static: Path, port=43127):
        self.board = Board(home)
        self.static = static.resolve()
        self.share = Pairing()
        self.guard = threading.RLock()
        self.lan = None
        self.local = Server(self, "127.0.0.1", port, True)
        self.stopping = threading.Event()

    def enable(self, ip):
        if ip not in addresses():
            raise ValueError("请在可用的网络列表中选择本机地址")
        with self.guard:
            if self.lan and self.lan.server_address[0] != ip:
                self.disable()
            if not self.lan:
                try:
                    self.lan = Server(self, ip, self.local.server_port, False)
                except OSError:
                    self.lan = Server(self, ip, 0, False)
                threading.Thread(target=self.lan.serve_forever, args=(0.2,), daemon=True).start()
            return self.share.begin(ip, self.lan.server_port)

    def disable(self):
        with self.guard:
            self.share.clear()
            if self.lan:
                self.lan.shutdown()
                self.lan.server_close()
                self.lan = None

    def reaper(self):
        while not self.stopping.wait(6):
            with self.guard:
                if self.lan:
                    status = self.share.info()
                    if not status["pin"] and not status["paired"]:
                        self.disable()

    def run(self):
        threading.Thread(target=self.reaper, daemon=True).start()
        try:
            self.local.serve_forever(0.2)
        finally:
            self.stopping.set()
            self.disable()
            self.local.server_close()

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

    def static(self, path):
        name = "index.html" if path == "/" else path.removeprefix("/")
        if not re.fullmatch(r"(?:assets/)?[\w.-]+", name, re.ASCII):
            return self.error("页面不存在", 404)
        base = self.server.app.static
        f = (base / name).resolve()
        if not f.is_relative_to(base) or not f.is_file() or f.suffix not in MIME:
            return self.error("页面不存在", 404)
        cache = "public, max-age=31536000, immutable" if name.startswith("assets/") else "no-cache"
        return self.reply(200, f.read_bytes(), MIME[f.suffix], cache=cache)

    def handle_request(self, post):
        try:
            host = self.headers.get("Host", "").lower()
            if host not in self.server.hosts:
                return self.error("地址无效", 403)
            origin = self.headers.get("Origin")
            if (
                (origin and origin != "http://" + host)
                or self.headers.get("Sec-Fetch-Site") == "cross-site"
                and post
            ):
                return self.error("请求来源无效", 403)
            url = urlsplit(self.path)
            if url.netloc or url.scheme or not url.path.startswith("/"):
                return self.error("请求无效")
            if not url.path.startswith("/api/"):
                return self.error("接口不存在", 404) if post else self.static(url.path)
            app = self.server.app
            local = self.server.local
            paired = local or app.share.check(self.headers.get("Cookie"))
            body = {}
            if post:
                if (
                    self.headers.get("X-Orbit") != "1"
                    or self.headers.get_content_type() != "application/json"
                    or self.headers.get("Transfer-Encoding")
                ):
                    return self.error("请求无效", 403)
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 4096:
                    return self.error("请求大小无效", 413)
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    return self.error("请求无效")
            path = url.path
            if path == "/api/info" and not post:
                info = {
                    "app": "codex-orbit",
                    "version": VERSION,
                    "role": "local" if local else "mobile" if paired else "guest",
                }
                if local:
                    info.update(addresses=addresses(), share=app.share.info())
                return self.json(info)
            if path == "/api/pair" and post and not local:
                token = app.share.grant(body.get("code"))
                if not token:
                    return self.error("配对码有误、已使用或已过期，请在电脑上重新生成。", 401)
                cookie = f"{COOKIE}={token}; Path=/; Max-Age={SESSION_TTL}; HttpOnly; SameSite=Strict"
                return self.json({"ok": True}, headers={"Set-Cookie": cookie})
            if not paired:
                return self.error("请先在电脑上配对", 401)
            if path == "/api/logout" and post and not local:
                app.share.revoke(self.headers.get("Cookie"))
                return self.json(
                    {"ok": True},
                    headers={"Set-Cookie": f"{COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict"},
                )
            if local and post:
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
            if path == "/api/search" and post:
                term = body.get("q")
                if not isinstance(term, str) or len(term) > 240:
                    return self.error("请输入不超过 240 个字符的搜索词")
                return self.json(app.board.get().search(term))
            if post:
                return self.error("接口不存在", 404)
            if path == "/api/board":
                snapshot = app.board.get(force=local and url.query == "refresh=1")
                headers = {"ETag": snapshot.etag, "Vary": "Accept-Encoding"}
                if self.headers.get("If-None-Match") == snapshot.etag:
                    return self.reply(304, headers=headers)
                if "gzip" in self.headers.get("Accept-Encoding", ""):
                    return self.reply(200, snapshot.zipped, headers={**headers, "Content-Encoding": "gzip"})
                return self.reply(200, snapshot.encoded, headers=headers)
            detail = re.fullmatch("/api/task/" + ID, path)
            if detail:
                task = app.board.get().details.get(detail[1])
                return self.json(task) if task else self.error("找不到这条记录", 404)
            location = re.fullmatch("/api/location/" + ID, path)
            if local and location:
                target = app.board.get().locations.get(location[1])
                if target and project_file(str(target[0]), target[1]) == target[0]:
                    return self.json({"path": str(target[0])})
                return self.error("文件已移动或不可访问", 404)
            image = re.fullmatch("/api/image/" + ID, path)
            if image:
                photo = app.board.get().photos.get(image[1])
                data = photo.read(url.query == "large=1") if photo else None
                return (
                    self.reply(200, data, "image/jpeg") if data else self.error("图片已移动或不可读取", 404)
                )
            return self.error("接口不存在", 404)
        except (ValueError, TypeError):
            return self.error("请求格式无效")
        except (TimeoutError, OSError):
            return self.error("读取超时，请重试", 503)
        except Exception as exc:
            print("Orbit:", type(exc).__name__, flush=True)
            return self.error("暂时无法读取，请稍后重试", 500)
