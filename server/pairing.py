"""Explicit, short-lived pairing on a selected private interface, off by default."""

from __future__ import annotations

import base64
import ipaddress
import secrets
import socket
import threading
import time
from http.cookies import CookieError, SimpleCookie
from io import BytesIO

import qrcode

PRIVATE = tuple(
    ipaddress.ip_network(net)
    for net in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
    )
)
PIN_TTL = 300
SESSION_TTL = 8 * 3600
COOKIE = "orbit_device"


def allowed(address: str) -> bool:
    try:
        ip = ipaddress.IPv4Address(address)
        return any(ip in net for net in PRIVATE)
    except ValueError:
        return False


def addresses() -> list[str]:
    found = set()
    try:
        for row in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM):
            addr = row[4][0]
            if allowed(addr):
                found.add(addr)
    except OSError:
        pass

    def priority(addr):
        return next(
            (
                idx
                for idx, prefix in enumerate(("192.168.", "10.", "172.", "100."))
                if addr.startswith(prefix)
            ),
            4,
        ), addr

    return sorted(found, key=priority)


def cookie_token(raw: str | None):
    parsed = SimpleCookie()
    try:
        parsed.load(raw or "")
        return parsed[COOKIE].value if COOKIE in parsed else ""
    except (CookieError, KeyError):
        return ""


def qr_url(url: str):
    qr = qrcode.QRCode(box_size=6, border=4, error_correction=qrcode.constants.ERROR_CORRECT_M)
    qr.add_data(url)
    qr.make(fit=True)
    out = BytesIO()
    qr.make_image(fill_color="#142f33", back_color="white").save(out, format="PNG")
    return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode("ascii")


class Pairing:
    def __init__(self):
        self.lock = threading.RLock()
        self.ip = ""
        self.port = 0
        self.pin = self.secret = self.qr = ""
        self.valid_until = 0
        self.attempts = 0
        self.devices = {}

    def begin(self, ip, port):
        with self.lock:
            if ip != self.ip or port != self.port:
                self.clear()
            self.ip, self.port = ip, port
            self.pin = f"{secrets.randbelow(1_000_000):06d}"
            self.secret = secrets.token_urlsafe(24)
            self.qr = qr_url(f"http://{ip}:{port}/#pair={self.secret}")
            self.valid_until = int(time.time()) + PIN_TTL
            self.attempts = 0
            return self.info()

    def _discard_code(self):
        self.pin = self.secret = self.qr = ""
        self.valid_until = 0

    def _expire(self):
        now = time.time()
        self.devices = {k: t for k, t in self.devices.items() if t > now}
        if now >= self.valid_until:
            self._discard_code()

    def info(self):
        with self.lock:
            self._expire()
            return {
                "ip": self.ip,
                "port": self.port,
                "paired": len(self.devices),
                "expires": self.valid_until * 1000,
                "pin": self.pin,
                "qr": self.qr,
            }

    def grant(self, code):
        with self.lock:
            self._expire()
            if not self.pin or not isinstance(code, str) or not code.isascii():
                return None
            if not (secrets.compare_digest(code, self.pin) or secrets.compare_digest(code, self.secret)):
                self.attempts += 1
                if self.attempts >= 6:
                    self._discard_code()
                return None
            token = secrets.token_urlsafe(32)
            self.devices[token] = int(time.time()) + SESSION_TTL
            self._discard_code()
            return token

    def check(self, raw):
        with self.lock:
            self._expire()
            return cookie_token(raw) in self.devices

    def revoke(self, raw):
        with self.lock:
            self.devices.pop(cookie_token(raw), None)

    def clear(self):
        with self.lock:
            self.ip, self.port = "", 0
            self._discard_code()
            self.devices.clear()
