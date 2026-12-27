"""Small Windows notification-area window for the portable, console-free app."""

from __future__ import annotations

import ctypes as c
import os
import sys
import threading
from collections.abc import Callable
from ctypes import wintypes as w

WM_TRAY = 0x8000 + 17
WM_CLOSE = 0x0010
WM_DESTROY = 0x0002
WM_CONTEXTMENU = 0x007B
NIN_SELECT = 0x0400
NIN_KEYSELECT = 0x0401
NIM_ADD, NIM_DELETE, NIM_SETFOCUS, NIM_SETVERSION = 0, 2, 3, 4
SELECT = {1: "", 2: "#phone", 3: "#settings"}
MENU = ((1, "打开星轨看板"), (2, "手机访问"), (3, "同步设置"), (0, None), (4, "退出星轨"))
WNDPROC = getattr(c, "WINFUNCTYPE", c.CFUNCTYPE)(c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM)


class _Window(c.Structure):
    _fields_ = [
        ("style", w.UINT),
        ("proc", WNDPROC),
        ("class_extra", c.c_int),
        ("window_extra", c.c_int),
        ("instance", w.HINSTANCE),
        ("icon", w.HICON),
        ("cursor", w.HANDLE),
        ("background", w.HBRUSH),
        ("menu", w.LPCWSTR),
        ("name", w.LPCWSTR),
    ]


class _Notify(c.Structure):
    _fields_ = [
        ("size", w.DWORD),
        ("window", w.HWND),
        ("id", w.UINT),
        ("flags", w.UINT),
        ("message", w.UINT),
        ("icon", w.HICON),
        ("tip", w.WCHAR * 128),
        ("state", w.DWORD),
        ("mask", w.DWORD),
        ("info", w.WCHAR * 256),
        ("version", w.UINT),
        ("title", w.WCHAR * 64),
        ("info_flags", w.DWORD),
        ("guid", c.c_byte * 16),
        ("balloon_icon", w.HICON),
    ]


def _call(lib, name, result, *types):
    fn = getattr(lib, name)
    fn.restype = result
    fn.argtypes = types
    return fn


class _Windows:
    """Declare pointer-sized Win32 arguments explicitly, including return values."""

    def __init__(self):
        user = c.WinDLL("user32", use_last_error=True)
        shell = c.WinDLL("shell32", use_last_error=True)
        kernel = c.WinDLL("kernel32", use_last_error=True)
        self.module = _call(kernel, "GetModuleHandleW", w.HINSTANCE, w.LPCWSTR)
        self.register = _call(user, "RegisterClassW", w.ATOM, c.POINTER(_Window))
        self.unregister = _call(user, "UnregisterClassW", w.BOOL, w.LPCWSTR, w.HINSTANCE)
        self.create = _call(
            user,
            "CreateWindowExW",
            w.HWND,
            w.DWORD,
            w.LPCWSTR,
            w.LPCWSTR,
            w.DWORD,
            c.c_int,
            c.c_int,
            c.c_int,
            c.c_int,
            w.HWND,
            w.HMENU,
            w.HINSTANCE,
            c.c_void_p,
        )
        self.destroy = _call(user, "DestroyWindow", w.BOOL, w.HWND)
        self.default = _call(user, "DefWindowProcW", c.c_ssize_t, w.HWND, w.UINT, w.WPARAM, w.LPARAM)
        self.message = _call(user, "RegisterWindowMessageW", w.UINT, w.LPCWSTR)
        self.read = _call(user, "GetMessageW", c.c_int, c.POINTER(w.MSG), w.HWND, w.UINT, w.UINT)
        self.dispatch = _call(user, "DispatchMessageW", c.c_ssize_t, c.POINTER(w.MSG))
        self.post = _call(user, "PostMessageW", w.BOOL, w.HWND, w.UINT, w.WPARAM, w.LPARAM)
        self.quit = _call(user, "PostQuitMessage", None, c.c_int)
        self.notify = _call(shell, "Shell_NotifyIconW", w.BOOL, w.DWORD, c.POINTER(_Notify))
        self.extract = _call(
            shell,
            "ExtractIconExW",
            w.UINT,
            w.LPCWSTR,
            c.c_int,
            c.POINTER(w.HICON),
            c.POINTER(w.HICON),
            w.UINT,
        )
        self.free = _call(user, "DestroyIcon", w.BOOL, w.HICON)
        self.menu = _call(user, "CreatePopupMenu", w.HMENU)
        self.append = _call(user, "AppendMenuW", w.BOOL, w.HMENU, w.UINT, c.c_size_t, w.LPCWSTR)
        self.show = _call(
            user, "TrackPopupMenu", w.UINT, w.HMENU, w.UINT, c.c_int, c.c_int, c.c_int, w.HWND, c.c_void_p
        )
        self.dismiss = _call(user, "DestroyMenu", w.BOOL, w.HMENU)
        self.cursor = _call(user, "GetCursorPos", w.BOOL, c.POINTER(w.POINT))
        self.focus = _call(user, "SetForegroundWindow", w.BOOL, w.HWND)


class Tray:
    def __init__(self, url: str, open_page: Callable[[str], object], stop: Callable[[], None]):
        self.url = url
        self._open = open_page
        self._stop = stop
        self._thread = threading.Thread(target=self._run, name="orbit-tray", daemon=True)
        self._closing = threading.Event()
        self.ready = threading.Event()
        self._window = None
        self._modern = False
        self.visible = False
        self._data = _Notify()
        self._class = f"CodexOrbit_{os.getpid()}_{id(self)}"

    def start(self):
        if sys.platform == "win32":
            self._thread.start()

    def close(self):
        self._closing.set()
        if self._window:
            self._api.post(self._window, WM_CLOSE, 0, 0)
        if self._thread.is_alive():
            self._thread.join(timeout=2)

    def _add(self):
        self.visible = bool(self._api.notify(NIM_ADD, c.byref(self._data)))
        self._data.version = 4
        self._modern = self.visible and bool(self._api.notify(NIM_SETVERSION, c.byref(self._data)))

    def _choose(self, action):
        if self._closing.is_set():
            return
        if action in SELECT:
            # Opening the browser can be slow. Keep pumping the window's messages.
            threading.Thread(target=self._open, args=(self.url + SELECT[action],), daemon=True).start()
        elif action == 4:
            threading.Thread(target=self._stop, daemon=True).start()

    def _popup(self, hwnd):
        api = self._api
        point = w.POINT()
        if not api.cursor(c.byref(point)):
            return
        menu = api.menu()
        if not menu:
            return
        try:
            for item, title in MENU:
                api.append(menu, 0 if item else 0x0800, item, title)
            api.focus(hwnd)
            selected = api.show(menu, 0x0102, point.x, point.y, 0, hwnd, None)
            api.post(hwnd, 0, 0, 0)
            api.notify(NIM_SETFOCUS, c.byref(self._data))
            self._choose(selected)
        finally:
            api.dismiss(menu)

    def _handle(self, hwnd, msg, wp, lp):
        if msg == WM_TRAY:
            event = lp & 0xFFFF
            if event in (NIN_SELECT, NIN_KEYSELECT) or (not self._modern and event == 0x202):
                self._choose(1)
            elif event == WM_CONTEXTMENU or (not self._modern and event == 0x205):
                self._popup(hwnd)
            return 0
        if msg == WM_CLOSE:
            self._api.destroy(hwnd)
            return 0
        if msg == WM_DESTROY:
            if self.visible:
                self._api.notify(NIM_DELETE, c.byref(self._data))
            self.visible = False
            self._window = None
            self._api.quit(0)
            return 0
        if msg == self._restored and self._restored and self._window:
            self._add()
            return 0
        return self._api.default(hwnd, msg, wp, lp)

    def _run(self):
        try:
            self._api = _Windows()
            self._run_window()
        except (AttributeError, OSError, ValueError):
            # No desktop shell in this session. Loopback controls still work.
            self.visible = False
        finally:
            self.ready.set()

    def _run_window(self):
        api = self._api
        self._restored = api.message("TaskbarCreated")
        window = _Window()
        window.name = self._class
        window.instance = api.module(None)
        window.proc = WNDPROC(self._handle)
        if not api.register(c.byref(window)):
            return
        icon = w.HICON()
        try:
            self._window = api.create(
                0, self._class, "星轨 · Codex Orbit", 0, 0, 0, 0, 0, None, None, window.instance, None
            )
            if not self._window:
                return
            api.extract(sys.executable, 0, None, c.byref(icon), 1)
            if not icon:
                return
            self._data = _Notify(
                c.sizeof(_Notify), self._window, 1, 0x7, WM_TRAY, icon, "星轨 · Codex 任务看板"
            )
            self._add()
            self.ready.set()
            if self._closing.is_set():
                return
            msg = w.MSG()
            while api.read(c.byref(msg), None, 0, 0) > 0:
                api.dispatch(c.byref(msg))
        finally:
            if self._window:
                api.destroy(self._window)
            if icon:
                api.free(icon)
            api.unregister(self._class, window.instance)
