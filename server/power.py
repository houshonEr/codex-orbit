"""Bounded, desktop-only Windows power requests. No power plan or startup settings."""

from __future__ import annotations

import ctypes
import sys
import threading
import time
from typing import Protocol

HOURS = (1, 4, 8, 12)
ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001


class Driver(Protocol):
    def plugged_in(self) -> bool: ...

    def request(self, hold: bool) -> bool: ...


class SystemPowerStatus(ctypes.Structure):
    _fields_ = [
        ("ac_line", ctypes.c_ubyte),
        ("flags", ctypes.c_ubyte),
        ("percent", ctypes.c_ubyte),
        ("saver", ctypes.c_ubyte),
        ("remaining", ctypes.c_uint32),
        ("capacity", ctypes.c_uint32),
    ]


class WindowsPower:
    def __init__(self):
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self._source = kernel.GetSystemPowerStatus
        self._source.restype = ctypes.c_int
        self._source.argtypes = (ctypes.POINTER(SystemPowerStatus),)
        self._apply = kernel.SetThreadExecutionState
        self._apply.restype = ctypes.c_uint32
        self._apply.argtypes = (ctypes.c_uint32,)

    def plugged_in(self) -> bool:
        status = SystemPowerStatus()
        return bool(self._source(ctypes.byref(status))) and status.ac_line == 1

    def request(self, hold: bool) -> bool:
        return bool(self._apply(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if hold else 0)))


def platform_driver() -> Driver | None:
    if sys.platform == "win32":
        try:
            return WindowsPower()
        except (AttributeError, OSError):
            pass
    return None


class Awake:
    """Only the thread which set ES_CONTINUOUS can reliably clear its request."""

    def __init__(self, driver: Driver | None, *, interval=5.0):
        self.driver = driver
        self.interval = interval
        self._operation = threading.Lock()
        self._stop = threading.Event()
        self._initialized = threading.Event()
        self._worker: threading.Thread | None = None
        self._closed = False
        self._expires = 0
        self._failure = ""

    def _plugged_in(self):
        try:
            return self.driver is not None and self.driver.plugged_in()
        except OSError:
            return False

    def info(self) -> dict:
        return {
            "supported": self.driver is not None,
            "power": self._plugged_in(),
            "until": self._expires,
            "error": self._failure,
        }

    def _run(self, seconds: float):
        assert self.driver
        holding = False
        try:
            if not self._plugged_in():
                self._failure = "power"
                return
            if not self.driver.request(True):
                self._failure = "failed"
                return
            holding = True
            self._expires = int((time.time() + seconds) * 1000)
            end = time.monotonic() + seconds
            self._initialized.set()
            while (left := min(end - time.monotonic(), self._expires / 1000 - time.time())) > 0:
                if self._stop.wait(min(self.interval, left)):
                    break
                if not self._plugged_in():
                    self._failure = "power"
                    break
        except OSError:
            self._failure = "failed"
        finally:
            self._expires = 0
            if holding:
                try:
                    self.driver.request(False)
                except OSError:
                    pass  # thread exit also clears the execution state
            self._initialized.set()

    def _stop_previous(self):
        self._stop.set()
        if self._worker:
            self._worker.join(timeout=1)
            if self._worker.is_alive():
                raise TimeoutError
        self._worker = None
        self._failure = ""

    def set(self, hours: int) -> dict:
        if type(hours) is not int or hours not in (0, *HOURS):
            raise ValueError("invalid interval")
        with self._operation:
            if not self.driver or self._closed:
                raise ValueError("not available")
            self._stop_previous()
            if hours:
                self._initialized.clear()
                self._stop.clear()
                self._worker = threading.Thread(
                    target=self._run, args=(hours * 3600,), name="orbit-awake", daemon=True
                )
                self._worker.start()
                if not self._initialized.wait(timeout=1):
                    self._stop.set()
                    raise TimeoutError
            return self.info()

    def close(self):
        with self._operation:
            self._closed = True
            self._stop_previous()
